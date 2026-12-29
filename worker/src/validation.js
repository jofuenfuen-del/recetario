/**
 * Validadores estrictos de entrada y salida JSON para los 6 endpoints de Workers AI
 * del Gran Recetario Editorial (Postres y Aperitivos).
 * Cero dependencias externas. Sin modos mock silenciosos.
 */

export const VALID_COLLECTIONS = new Set(['postres', 'aperitivos']);

export const CATEGORIES_BY_COLLECTION = {
  postres: [
    'Tartas y Pasteles',
    'Bizcochos y Masas Horneadas',
    'Bollería y Panes Dulces',
    'Postres de Cuchara y Sin Horno',
    'Galletas y Pequeños Dulces'
  ],
  aperitivos: [
    'Canapés y tostas',
    'Pinchos y brochetas',
    'Dips, patés y untables',
    'Bocados calientes y hojaldres',
    'Cucharitas y vasitos'
  ]
};

export const VALID_TIME_CATS = new Set(['fast', 'medium', 'long']);
export const VALID_DIFFS = new Set(['Fácil', 'Media', 'Avanzada']);
export const VALID_TEMPS = new Set(['Frío', 'Caliente', 'Templado']);
export const VALID_ADVANCE = new Set(['Apto con antelación', 'Al momento']);
export const VALID_NOTE_MODES = new Set(['clean', 'variant']);
export const MAX_BASE_UNITS = 200;

export const ENDPOINT_LIMITS = {
  '/v1/chef-ask': { maxBytes: 16384, maxTokens: 450 },
  '/v1/menu-plan': { maxBytes: 40960, maxTokens: 450 },
  '/v1/shopping-list': { maxBytes: 24576, maxTokens: 850 },
  '/v1/import-recipe': { maxBytes: 24576, maxTokens: 1200 },
  '/v1/semantic-search': { maxBytes: 40960, maxTokens: 350 },
  '/v1/note-review': { maxBytes: 12288, maxTokens: 350 }
};

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function cleanStr(v, maxLen = 500) {
  if (typeof v !== 'string') return '';
  return v.trim().slice(0, maxLen);
}

function toPosInt(v, fallback, min = 1, max = 10000) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function toNum(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : fallback;
}

function formatIngredientLine(ing) {
  if (typeof ing === 'string') return cleanStr(ing, 180);
  if (!isPlainObject(ing)) return '';
  if (typeof ing.text === 'string' && ing.text.trim()) return cleanStr(ing.text, 180);
  const name = cleanStr(ing.name, 140);
  if (!name) return '';
  const amt = toNum(ing.amount, 0);
  const unit = cleanStr(ing.unit, 24);
  return [amt > 0 ? String(amt) : '', unit, name].filter(Boolean).join(' ').slice(0, 180);
}

/**
 * Reconcilia valores textuales o booleanos de makeAhead al valor canónico de advance.
 * Evalúa primero negaciones ("sin antelación", "no se puede antes", "imposible", "al momento")
 * para evitar falsos positivos.
 */
export function normalizeMakeAhead(value) {
  if (typeof value === 'boolean') {
    return value ? 'Apto con antelación' : 'Al momento';
  }
  if (typeof value !== 'string') return 'Al momento';
  const s = value.trim().toLowerCase();
  if (!s) return 'Al momento';

  if (
    /^(no|false|0)\b/i.test(s) ||
    /\bno\s+/i.test(s) ||
    /\bsin\s+antelaci/i.test(s) ||
    /\bimposible\b/i.test(s) ||
    /\bal\s+momento\b/i.test(s) ||
    /\breci[eé]n\s+hech/i.test(s)
  ) {
    return 'Al momento';
  }

  if (
    /^(true|1)$/i.test(s) ||
    /(?:^|[^a-záéíóúñü])s[ií](?:$|[^a-záéíóúñü])/i.test(s) ||
    /antelaci|adelant|v[ií]spera|\bantes\b/i.test(s)
  ) {
    return 'Apto con antelación';
  }

  return 'Al momento';
}

export function computeExpectedTimeCat(collection, totalMin) {
  if (collection === 'aperitivos') {
    return totalMin < 20 ? 'fast' : (totalMin <= 45 ? 'medium' : 'long');
  }
  return totalMin < 45 ? 'fast' : (totalMin <= 90 ? 'medium' : 'long');
}

/**
 * Detecta si la respuesta de Workers AI se truncó por max_tokens.
 */
export function isModelOutputTruncated(raw) {
  if (!isPlainObject(raw)) return false;
  if (raw.finish_reason === 'length' || raw.stop_reason === 'max_tokens') return true;
  if (Array.isArray(raw.choices) && raw.choices[0]?.finish_reason === 'length') return true;
  return false;
}

/**
 * Extrae y parsea JSON estricto desde la respuesta textual de Workers AI.
 * Tolera bloques ```json ... ``` o texto envolvente mínimo, pero falla explícitamente
 * si no hay JSON válido o si la salida quedó truncada.
 */
export function extractJsonFromModel(raw) {
  const truncated = isModelOutputTruncated(raw);
  if (isPlainObject(raw)) {
    if (typeof raw.response === 'string') {
      try {
        return extractJsonFromModel(raw.response);
      } catch (err) {
        if (truncated) {
          const tErr = new Error('La respuesta de la IA se cortó por límite de longitud. Intenta reducir la consulta o el número de recetas.');
          tErr.code = 'model_output_truncated';
          throw tErr;
        }
        throw err;
      }
    }
    if (isPlainObject(raw.response)) return raw.response;
    if (Array.isArray(raw.choices) && raw.choices.length > 0) {
      const msg = raw.choices[0]?.message;
      const hasReasoning = typeof msg?.reasoning_content === 'string' || typeof msg?.reasoning === 'string';
      if (typeof msg?.content === 'string') {
        if (!msg.content.trim() && (truncated || hasReasoning)) {
          const tErr = new Error('La respuesta de la IA llegó vacía tras el razonamiento o se cortó por límite de longitud. Intenta reducir la consulta.');
          tErr.code = 'model_output_truncated';
          throw tErr;
        }
        try {
          return extractJsonFromModel(msg.content);
        } catch (err) {
          if (truncated) {
            const tErr = new Error('La respuesta de la IA se cortó por límite de longitud. Intenta reducir la consulta o el número de recetas.');
            tErr.code = 'model_output_truncated';
            throw tErr;
          }
          throw err;
        }
      }
      if ((msg?.content === null || msg?.content === undefined) && (truncated || hasReasoning)) {
        const tErr = new Error('La respuesta de la IA llegó vacía tras el razonamiento o se cortó por límite de longitud. Intenta reducir la consulta.');
        tErr.code = 'model_output_truncated';
        throw tErr;
      }
    }
    return raw;
  }
  if (typeof raw !== 'string') {
    throw new Error('La respuesta del modelo no contiene texto JSON.');
  }
  let text = raw.trim();
  if (!text) {
    const tErr = new Error('La respuesta de la IA llegó vacía (posible consumo de tokens en razonamiento interno). Intenta reducir la consulta.');
    tErr.code = 'model_output_truncated';
    throw tErr;
  }

  // Elimina posibles bloques de razonamiento interno (<think>, <thought>, <|thought|>)
  text = text
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<thought>[\s\S]*?<\/thought>/gi, '')
    .replace(/<\|thought\|>[\s\S]*?<\|\/thought\|>/gi, '')
    .trim();

  if (/<(?:think|thought|\|thought\|)>/i.test(text)) {
    const tErr = new Error('La respuesta de la IA se cortó durante el razonamiento interno. Intenta reducir la consulta.');
    tErr.code = 'model_output_truncated';
    throw tErr;
  }

  if (!text) {
    const tErr = new Error('La respuesta de la IA llegó vacía tras el razonamiento interno. Intenta reducir la consulta.');
    tErr.code = 'model_output_truncated';
    throw tErr;
  }

  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    text = fenceMatch[1].trim();
  } else if (text.startsWith('```')) {
    const tErr = new Error('La respuesta de la IA se cortó antes de cerrar el bloque JSON. Intenta reducir la consulta.');
    tErr.code = 'model_output_truncated';
    throw tErr;
  }

  try {
    return JSON.parse(text);
  } catch {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) {
      const slice = text.slice(start, end + 1);
      try {
        return JSON.parse(slice);
      } catch {
        // continúa al error explícito
      }
    }
    if (text.startsWith('{') && !text.endsWith('}')) {
      const tErr = new Error('La respuesta de la IA se cortó antes de cerrar el JSON. Intenta reducir la consulta.');
      tErr.code = 'model_output_truncated';
      throw tErr;
    }
    throw new Error('El modelo devolvió un formato JSON inválido.');
  }
}

/**
 * Rechaza el parámetro `model` enviado por el cliente (el modelo siempre lo fija el servidor).
 */
export function assertNoClientModel(body) {
  if (isPlainObject(body) && Object.prototype.hasOwnProperty.call(body, 'model')) {
    return 'El campo "model" no está permitido en la petición.';
  }
  return null;
}

function expandShortCollection(v, fallbackCol) {
  if (v === 'p' || v === 'postres') return 'postres';
  if (v === 'a' || v === 'aperitivos') return 'aperitivos';
  return fallbackCol;
}

function expandShortAdvance(v) {
  if (v === 'A') return 'Apto con antelación';
  if (v === 'M') return 'Al momento';
  return cleanStr(v, 40);
}

/**
 * Valida catálogo compacto enviado por el cliente para #2 y #5.
 * Acepta tanto tuplas compactas [id, 'p'|'a', title, type, country, totalMin, diff, temp?, adv?, noCook?, baseUnits?, unitLabel?]
 * como objetos estándar (compatibilidad).
 */
function validateCatalogInput(catalog, topCollection = null) {
  if (!Array.isArray(catalog) || catalog.length === 0) {
    return { error: 'Se requiere "catalog" con al menos una receta real.' };
  }
  if (catalog.length > 300) {
    return { error: 'El índice "catalog" supera el máximo de 300 recetas.' };
  }
  const fallbackCol = VALID_COLLECTIONS.has(topCollection) ? topCollection : null;
  const normalized = [];
  const validMap = new Map();

  for (const item of catalog) {
    let entry = null;
    if (Array.isArray(item)) {
      const id = Number(item[0]);
      const collection = expandShortCollection(item[1], fallbackCol);
      const title = cleanStr(item[2], 140);
      if (!Number.isInteger(id) || id <= 0 || !collection || !title) continue;
      entry = {
        id,
        collection,
        title,
        type: cleanStr(item[3], 80),
        country: cleanStr(item[4], 60),
        totalMin: toPosInt(item[5], 30, 1, 2000),
        diff: cleanStr(item[6], 24),
        temp: cleanStr(item[7], 24),
        advance: expandShortAdvance(item[8]),
        noCook: Boolean(item[9]),
        baseUnits: item[10] ? toPosInt(item[10], 12, 1, MAX_BASE_UNITS) : undefined,
        unitLabel: cleanStr(item[11], 30),
        tags: ''
      };
    } else if (isPlainObject(item)) {
      const id = Number(item.id ?? item.i);
      const collection = expandShortCollection(item.collection ?? item.c, fallbackCol);
      const title = cleanStr(item.title ?? item.t, 140);
      if (!Number.isInteger(id) || id <= 0 || !collection || !title) continue;
      entry = {
        id,
        collection,
        title,
        type: cleanStr(item.type ?? item.ty, 80),
        country: cleanStr(item.country ?? item.co, 60),
        totalMin: toPosInt(item.totalMin ?? item.m, 30, 1, 2000),
        diff: cleanStr(item.diff ?? item.d, 24),
        temp: cleanStr(item.temp ?? item.tp, 24),
        advance: expandShortAdvance(item.advance ?? item.ad),
        noCook: Boolean(item.noCook ?? item.nc),
        baseUnits: (item.baseUnits ?? item.u) ? toPosInt(item.baseUnits ?? item.u, 12, 1, MAX_BASE_UNITS) : undefined,
        unitLabel: cleanStr(item.unitLabel ?? item.ul, 30),
        tags: cleanStr(item.tags, 160)
      };
    } else {
      continue;
    }

    const key = `${entry.collection}:${entry.id}`;
    if (validMap.has(key)) continue;
    validMap.set(key, entry);
    normalized.push(entry);
  }
  if (normalized.length === 0) {
    return { error: 'Ninguna entrada de "catalog" tiene id, collection y title válidos.' };
  }
  return { catalog: normalized, validMap };
}

/* ── #1 /v1/chef-ask ── */
export function validateChefAskInput(body) {
  if (!isPlainObject(body)) return { error: 'El cuerpo debe ser un objeto JSON.' };
  const modelErr = assertNoClientModel(body);
  if (modelErr) return { error: modelErr };

  const question = cleanStr(body.question, 600);
  if (question.length < 3) {
    return { error: 'Escribe una pregunta de al menos 3 caracteres.' };
  }

  const recipe = body.recipe;
  if (!isPlainObject(recipe)) {
    return { error: 'Falta el objeto "recipe" con el contexto de la receta.' };
  }

  const id = Number(recipe.id);
  const title = cleanStr(recipe.title, 160);
  const collection = VALID_COLLECTIONS.has(recipe.collection) ? recipe.collection : 'postres';
  if (!Number.isInteger(id) || id <= 0 || !title) {
    return { error: 'La receta debe incluir un "id" entero positivo y "title".' };
  }

  const ingredients = Array.isArray(recipe.ingredients)
    ? recipe.ingredients.slice(0, 60).map(formatIngredientLine).filter(Boolean)
    : [];
  const steps = Array.isArray(recipe.steps)
    ? recipe.steps.slice(0, 30).map(s => cleanStr(s, 450)).filter(Boolean)
    : [];

  if (ingredients.length === 0 || steps.length === 0) {
    return { error: 'La receta debe incluir ingredientes escalados y pasos.' };
  }

  const rawScale = Number(recipe.scaleFactor);
  const scaleFactor = Number.isFinite(rawScale) && rawScale > 0
    ? Math.max(0.1, Math.min(50, Math.round(rawScale * 100) / 100))
    : 1;

  return {
    data: {
      question,
      recipe: {
        id,
        collection,
        title,
        country: cleanStr(recipe.country, 60),
        yieldText: cleanStr(recipe.yieldText || recipe.yieldLabel, 100),
        scaleFactor,
        ingredients,
        steps,
        subs: cleanStr(recipe.subs, 400),
        tip: cleanStr(recipe.tip, 400)
      }
    }
  };
}

export function validateChefAskOutput(parsed) {
  if (!isPlainObject(parsed)) {
    throw new Error('La respuesta de chef-ask debe ser un objeto JSON.');
  }
  const answer = cleanStr(parsed.answer, 1600);
  if (!answer) {
    throw new Error('La respuesta de chef-ask no incluye el campo "answer".');
  }
  const tips = Array.isArray(parsed.tips)
    ? parsed.tips.slice(0, 5).map(t => cleanStr(t, 240)).filter(Boolean)
    : [];
  return { ok: true, answer, tips };
}

/* ── #2 /v1/menu-plan ── */
export function validateMenuPlanInput(body) {
  if (!isPlainObject(body)) return { error: 'El cuerpo debe ser un objeto JSON.' };
  const modelErr = assertNoClientModel(body);
  if (modelErr) return { error: modelErr };

  const prompt = cleanStr(body.prompt, 500);
  if (prompt.length < 3) {
    return { error: 'Describe brevemente el menú o picoteo que necesitas.' };
  }
  const collection = body.collection === 'all' || VALID_COLLECTIONS.has(body.collection)
    ? body.collection
    : 'all';
  let guests = null;
  if (body.guests !== undefined && body.guests !== null && body.guests !== '') {
    const g = Number(body.guests);
    if (Number.isFinite(g) && g >= 1) {
      guests = Math.max(1, Math.min(60, Math.round(g)));
    }
  }
  const maxItems = toPosInt(body.maxItems, 5, 1, 8);
  const catRes = validateCatalogInput(body.catalog, collection);
  if (catRes.error) return { error: catRes.error };

  return {
    data: {
      prompt,
      collection,
      guests,
      maxItems,
      catalog: catRes.catalog,
      validMap: catRes.validMap
    }
  };
}

export function validateMenuPlanOutput(parsed, validMap, defaultCollection = null) {
  if (!isPlainObject(parsed) || !Array.isArray(parsed.items)) {
    throw new Error('La respuesta de menu-plan debe contener un array "items".');
  }

  const items = [];
  const discardedIds = [];
  const seen = new Set();

  for (const rawItem of parsed.items.slice(0, 12)) {
    if (!isPlainObject(rawItem)) continue;
    const id = Number(rawItem.id);
    const col = VALID_COLLECTIONS.has(rawItem.collection)
      ? rawItem.collection
      : defaultCollection;

    if (!Number.isInteger(id) || !col) {
      discardedIds.push({ id: rawItem.id ?? null, collection: rawItem.collection ?? col ?? null });
      continue;
    }

    const key = `${col}:${id}`;
    const real = validMap.get(key);
    if (!real) {
      discardedIds.push({ id, collection: col });
      continue;
    }
    if (seen.has(key)) continue;
    seen.add(key);

    items.push({
      id: real.id,
      collection: real.collection,
      suggestedUnits: rawItem.suggestedUnits !== undefined && rawItem.suggestedUnits !== null
        ? toPosInt(rawItem.suggestedUnits, real.baseUnits || 8, 1, MAX_BASE_UNITS)
        : (real.baseUnits || undefined),
      reason: cleanStr(rawItem.reason, 220) || 'Encaja con el criterio solicitado.'
    });
  }

  if (items.length === 0) {
    const err = new Error('El modelo no devolvió ningún ID real existente en el catálogo.');
    err.code = 'no_valid_ids';
    throw err;
  }

  return {
    ok: true,
    summary: cleanStr(parsed.summary, 400) || 'Propuesta equilibrada basada en tu recetario.',
    items,
    discardedIds
  };
}

/* ── #3 /v1/shopping-list ── */
export function validateShoppingListInput(body) {
  if (!isPlainObject(body)) return { error: 'El cuerpo debe ser un objeto JSON.' };
  const modelErr = assertNoClientModel(body);
  if (modelErr) return { error: modelErr };

  if (!Array.isArray(body.recipes) || body.recipes.length < 2 || body.recipes.length > 5) {
    return { error: 'Selecciona entre 2 y 5 recetas reales para consolidar la lista.' };
  }

  // Ningún elemento inválido (null, string, array...) se descarta en silencio.
  if (body.recipes.some(item => !isPlainObject(item))) {
    return { error: 'Cada receta de "recipes" debe ser un objeto válido.' };
  }

  const recipes = [];
  for (const r of body.recipes) {
    const id = Number(r.id);
    const collection = VALID_COLLECTIONS.has(r.collection) ? r.collection : 'postres';
    const title = cleanStr(r.title, 140);
    if (!Number.isInteger(id) || id <= 0 || !title) {
      return { error: 'Cada receta debe tener id válido y title.' };
    }
    const ingredients = Array.isArray(r.ingredients)
      ? r.ingredients.slice(0, 50).map(formatIngredientLine).filter(Boolean)
      : [];
    if (ingredients.length === 0) {
      return { error: `La receta "${title}" no incluye ingredientes.` };
    }
    recipes.push({
      id,
      collection,
      title,
      scaleLabel: cleanStr(r.scaleLabel || r.yieldLabel, 60),
      ingredients
    });
  }

  return { data: { recipes } };
}

export function validateShoppingListOutput(parsed) {
  if (!isPlainObject(parsed) || !Array.isArray(parsed.aisles)) {
    throw new Error('La respuesta de shopping-list debe contener un array "aisles".');
  }
  const aisles = parsed.aisles.slice(0, 14).map(a => {
    if (!isPlainObject(a)) return null;
    const name = cleanStr(a.name, 80);
    const items = Array.isArray(a.items)
      ? a.items.slice(0, 40).map(it => {
        if (!isPlainObject(it)) return null;
        const item = cleanStr(it.item, 140);
        if (!item) return null;
        const rawFrom = Array.isArray(it.fromRecipes) ? it.fromRecipes : (Array.isArray(it.recipes) ? it.recipes : []);
        return {
          item,
          qty: cleanStr(it.qty || it.quantity, 60) || 'Al gusto',
          fromRecipes: rawFrom.slice(0, 5).map(rn => cleanStr(rn, 90)).filter(Boolean)
        };
      }).filter(Boolean)
      : [];
    if (!name || items.length === 0) return null;
    return { name, items };
  }).filter(Boolean);

  if (aisles.length === 0) {
    throw new Error('La lista consolidada no contiene pasillos con ingredientes.');
  }

  const optimizations = Array.isArray(parsed.optimizations)
    ? parsed.optimizations.slice(0, 6).map(o => cleanStr(o, 260)).filter(Boolean)
    : [];

  return { ok: true, aisles, optimizations };
}

/* ── #4 /v1/import-recipe ── */
export function validateImportRecipeInput(body) {
  if (!isPlainObject(body)) return { error: 'El cuerpo debe ser un objeto JSON.' };
  const modelErr = assertNoClientModel(body);
  if (modelErr) return { error: modelErr };

  if (!VALID_COLLECTIONS.has(body.collection)) {
    return { error: 'El campo "collection" debe ser "postres" o "aperitivos".' };
  }
  const rawText = cleanStr(body.rawText, 14000);
  if (rawText.length < 30) {
    return { error: 'Pega al menos 30 caracteres con los ingredientes o pasos de la receta.' };
  }
  const nextId = toPosInt(body.nextId, 901, 1, 99999);
  return { data: { collection: body.collection, rawText, nextId } };
}

/**
 * Reconcilia el esquema de salida al contrato real de data/postres/ y data/aperitivos/.
 * En aperitivos: el esquema real usa `advance` ("Apto con antelación" | "Al momento"),
 * `baseUnits`, `unitLabel`, `temp` y `noCook` (sin `makeAhead` ni `veg`).
 * Si el modelo devuelve `makeAhead`, se canoniza a `advance` y se registra un aviso.
 */
export function normalizeImportedRecipe(parsed, collection, nextId) {
  if (!isPlainObject(parsed)) {
    throw new Error('La receta adaptada debe ser un objeto JSON.');
  }
  const src = isPlainObject(parsed.recipe) ? parsed.recipe : parsed;
  const warnings = [];
  const title = cleanStr(src.title, 120);
  if (!title) {
    throw new Error('La receta adaptada no contiene un título válido.');
  }

  const categories = CATEGORIES_BY_COLLECTION[collection] || CATEGORIES_BY_COLLECTION.postres;
  let type = categories[0];
  if (categories.includes(src.type)) {
    type = src.type;
  } else if (src.type) {
    warnings.push(`Categoría "${cleanStr(src.type, 40)}" ajustada a "${type}" para encajar con ${collection}.`);
  }

  const activeMin = toPosInt(src.activeMin, 20, 1, 600);
  const totalMin = Math.max(activeMin, toPosInt(src.totalMin, activeMin, 1, 2880));

  const expectedTimeCat = computeExpectedTimeCat(collection, totalMin);
  let timeCat = VALID_TIME_CATS.has(src.timeCat) ? src.timeCat : expectedTimeCat;
  if (timeCat !== expectedTimeCat) {
    warnings.push(`Campo "timeCat" ("${timeCat}") ajustado a "${expectedTimeCat}" para ser coherente con totalMin=${totalMin} min.`);
    timeCat = expectedTimeCat;
  }

  const diff = VALID_DIFFS.has(src.diff) ? src.diff : 'Media';

  const ingredients = Array.isArray(src.ingredients)
    ? src.ingredients.slice(0, 50).map(ing => {
      if (!isPlainObject(ing)) return null;
      const name = cleanStr(ing.name, 140);
      if (!name) return null;
      return {
        amount: Math.max(0, toNum(ing.amount, 0)),
        unit: cleanStr(ing.unit, 20),
        orig: cleanStr(ing.orig, 60),
        name
      };
    }).filter(Boolean)
    : [];

  const steps = Array.isArray(src.steps)
    ? src.steps.slice(0, 30).map(s => cleanStr(s, 500)).filter(Boolean)
    : [];

  if (ingredients.length === 0 || steps.length === 0) {
    throw new Error('La receta adaptada debe incluir al menos un ingrediente y un paso.');
  }

  let img = '';
  if (typeof src.img === 'string' && src.img.trim()) {
    if (/^https:\/\/[^\s"'<>]+$/i.test(src.img.trim())) {
      img = src.img.trim().slice(0, 300);
    } else {
      warnings.push('Se descartó una URL de imagen no HTTPS por seguridad.');
    }
  }

  const base = {
    id: nextId,
    title,
    country: cleanStr(src.country, 50) || 'España',
    type,
    activeMin,
    totalMin,
    timeCat,
    diff,
    yield: cleanStr(src.yield, 80) || (collection === 'aperitivos' ? '12 bocados' : '8 raciones'),
    img,
    emoji: cleanStr(src.emoji, 8) || (collection === 'aperitivos' ? '🍢' : '🍰'),
    desc: cleanStr(src.desc, 260) || `Receta casera de ${title}.`,
    ingredients,
    steps,
    subs: cleanStr(src.subs, 360) || 'Todos los ingredientes se encuentran habitualmente en supermercados en España.',
    tip: cleanStr(src.tip, 320) || 'Ajusta el punto final al gusto antes de servir.'
  };

  if (collection === 'aperitivos') {
    const baseUnits = toPosInt(src.baseUnits, 12, 1, MAX_BASE_UNITS);
    const unitLabel = cleanStr(src.unitLabel, 30) || 'bocados';
    const temp = VALID_TEMPS.has(src.temp) ? src.temp : 'Frío';
    const noCook = Boolean(src.noCook);

    let advance = 'Al momento';
    if (VALID_ADVANCE.has(src.advance)) {
      advance = src.advance;
    } else if (src.makeAhead !== undefined) {
      advance = normalizeMakeAhead(src.makeAhead);
      warnings.push(`Campo "makeAhead" reconciliado a "advance": "${advance}".`);
    } else if (src.advance !== undefined && String(src.advance).trim() !== '') {
      advance = normalizeMakeAhead(src.advance);
      warnings.push(`Campo "advance" normalizado de "${cleanStr(String(src.advance), 60)}" a "${advance}".`);
    }

    const recipe = {
      id: base.id,
      title: base.title,
      country: base.country,
      type: base.type,
      activeMin: base.activeMin,
      totalMin: base.totalMin,
      timeCat: base.timeCat,
      diff: base.diff,
      baseUnits,
      unitLabel,
      yield: cleanStr(src.yield, 80) || `${baseUnits} ${unitLabel}`,
      temp,
      advance,
      noCook,
      img: base.img,
      emoji: base.emoji,
      desc: base.desc,
      ingredients: base.ingredients,
      steps: base.steps,
      subs: base.subs,
      tip: base.tip
    };
    return { ok: true, collection, recipe, warnings };
  }

  return { ok: true, collection, recipe: base, warnings };
}

/* ── #5 /v1/semantic-search ── */
export function validateSemanticSearchInput(body) {
  if (!isPlainObject(body)) return { error: 'El cuerpo debe ser un objeto JSON.' };
  const modelErr = assertNoClientModel(body);
  if (modelErr) return { error: modelErr };

  const query = cleanStr(body.query, 240);
  if (query.length < 3) {
    return { error: 'Escribe al menos 3 caracteres para la búsqueda por antojo.' };
  }
  const collection = body.collection === 'all' || VALID_COLLECTIONS.has(body.collection)
    ? body.collection
    : 'all';
  const limit = toPosInt(body.limit, 6, 1, 10);
  const catRes = validateCatalogInput(body.catalog, collection);
  if (catRes.error) return { error: catRes.error };

  return {
    data: {
      query,
      collection,
      limit,
      catalog: catRes.catalog,
      validMap: catRes.validMap
    }
  };
}

export function validateSemanticSearchOutput(parsed, validMap, defaultCollection = null, limit = 6) {
  if (!isPlainObject(parsed) || !Array.isArray(parsed.results)) {
    throw new Error('La respuesta de semantic-search debe contener un array "results".');
  }

  const results = [];
  const discardedIds = [];
  const seen = new Set();

  for (const rawItem of parsed.results.slice(0, 15)) {
    if (!isPlainObject(rawItem)) continue;
    const id = Number(rawItem.id);
    const col = VALID_COLLECTIONS.has(rawItem.collection)
      ? rawItem.collection
      : defaultCollection;

    if (!Number.isInteger(id) || !col) {
      discardedIds.push({ id: rawItem.id ?? null, collection: rawItem.collection ?? col ?? null });
      continue;
    }

    const key = `${col}:${id}`;
    const real = validMap.get(key);
    if (!real) {
      discardedIds.push({ id, collection: col });
      continue;
    }
    if (seen.has(key)) continue;
    seen.add(key);

    results.push({
      id: real.id,
      collection: real.collection,
      reason: cleanStr(rawItem.reason, 180) || 'Coincidencia semántica con tu búsqueda.'
    });
    if (results.length >= limit) break;
  }

  return { ok: true, results, discardedIds };
}

/* ── #6 /v1/note-review ── */
export function validateNoteReviewInput(body) {
  if (!isPlainObject(body)) return { error: 'El cuerpo debe ser un objeto JSON.' };
  const modelErr = assertNoClientModel(body);
  if (modelErr) return { error: modelErr };

  const mode = typeof body.mode === 'string' ? body.mode.trim() : '';
  if (!VALID_NOTE_MODES.has(mode)) {
    return { error: 'El campo "mode" debe ser "clean" o "variant".' };
  }
  const note = cleanStr(body.note, 2500);
  if (note.length < 5) {
    return { error: 'Escribe una nota personal de al menos 5 caracteres antes de revisarla.' };
  }

  const recObj = isPlainObject(body.recipe) ? body.recipe : null;
  const recipeTitle = cleanStr(recObj?.title || body.recipeTitle, 140);
  if (!recipeTitle) {
    return { error: 'Falta el título de la receta asociada a la nota.' };
  }
  const collection = VALID_COLLECTIONS.has(recObj?.collection)
    ? recObj.collection
    : (VALID_COLLECTIONS.has(body.collection) ? body.collection : 'postres');
  const recipeId = recObj?.id !== undefined ? toPosInt(recObj.id, 1, 1, 99999) : null;
  const ingredients = Array.isArray(recObj?.ingredients)
    ? recObj.ingredients.slice(0, 30).map(formatIngredientLine).filter(Boolean)
    : [];
  const steps = Array.isArray(recObj?.steps)
    ? recObj.steps.slice(0, 15).map(s => cleanStr(s, 300)).filter(Boolean)
    : [];

  return {
    data: {
      mode,
      note,
      recipe: { id: recipeId, title: recipeTitle, collection, ingredients, steps }
    }
  };
}

export function validateNoteReviewOutput(parsed, mode) {
  if (!isPlainObject(parsed)) {
    throw new Error('La respuesta de note-review debe ser un objeto JSON.');
  }
  const result = cleanStr(parsed.result || parsed.suggestion, 1500);
  if (!result) {
    throw new Error('La respuesta de note-review no incluye "result".');
  }
  const rawChanges = Array.isArray(parsed.changes)
    ? parsed.changes
    : (Array.isArray(parsed.highlights) ? parsed.highlights : []);
  const changes = rawChanges.slice(0, 5).map(h => cleanStr(h, 200)).filter(Boolean);
  return { ok: true, mode, result, changes };
}
