/**
 * Gran Recetario Editorial · Cloudflare Workers AI Bridge
 * Stateless, CORS acotado (sin "*"), lectura en streaming con límite de bytes,
 * rate-limit por CF-Connecting-IP + presupuesto diario en Neurons (plan gratuito 10.000 Neurons/día, reset 00:00 UTC),
 * validación estricta de contratos JSON y anclaje de IDs reales.
 */

import {
  ENDPOINT_LIMITS,
  CATEGORIES_BY_COLLECTION,
  extractJsonFromModel,
  validateChefAskInput,
  validateChefAskOutput,
  validateMenuPlanInput,
  validateMenuPlanOutput,
  validateShoppingListInput,
  validateShoppingListOutput,
  validateImportRecipeInput,
  normalizeImportedRecipe,
  validateSemanticSearchInput,
  validateSemanticSearchOutput,
  validateNoteReviewInput,
  validateNoteReviewOutput
} from './validation.js';

// Modelo verificado activo en el catálogo oficial de Cloudflare Workers AI
// (llama-3.1-8b-instruct y llama-3.1-8b-instruct-fp8-fast están deprecados/retirados)
const DEFAULT_MODEL = '@cf/google/gemma-4-26b-a4b-it';
const DEFAULT_RATE_LIMIT_PER_MIN = 20;
const DEFAULT_DAILY_NEURON_BUDGET = 8500;
const DEFAULT_DAILY_REQUEST_LIMIT = 250;

// Coste publicado en developers.cloudflare.com/workers-ai/platform/pricing/ para gemma-4-26b-a4b-it:
// 9.091 Neurons / 1M tokens entrada, 27.273 Neurons / 1M tokens salida
const NEURONS_PER_M_INPUT = 9091;
const NEURONS_PER_M_OUTPUT = 27273;

// Estado en memoria por isolate (respaldado opcionalmente por RATE_LIMIT_KV si se configura)
const ipWindows = new Map();
let dailyState = { day: '', requests: 0, neurons: 0 };

export function resetLimiters() {
  ipWindows.clear();
  dailyState = { day: '', requests: 0, neurons: 0 };
}

function getUtcDayKey(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

function secondsUntilUtcMidnight(now = Date.now()) {
  const d = new Date(now);
  const nextMidnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 0, 0);
  return Math.max(60, Math.ceil((nextMidnight - now) / 1000));
}

function secondsUntilNextMinute(now = Date.now()) {
  return Math.max(1, 60 - Math.floor((now % 60000) / 1000));
}

function parseAllowedOrigins(env) {
  const raw = typeof env?.ALLOWED_ORIGINS === 'string' ? env.ALLOWED_ORIGINS : '';
  return new Set(
    raw
      .split(',')
      .map(s => s.trim().replace(/\/+$/, ''))
      .filter(s => s && s !== '*')
  );
}

function buildCorsHeaders(origin) {
  const headers = {
    'Vary': 'Origin',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store'
  };
  if (origin) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type';
    // Permite al frontend cross-origin leer los segundos de espera en respuestas 429
    headers['Access-Control-Expose-Headers'] = 'Retry-After';
    headers['Access-Control-Max-Age'] = '86400';
  }
  return headers;
}

function jsonResponse(payload, status = 200, corsHeaders = {}, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders,
      ...extraHeaders
    }
  });
}

function errorResponse(error, code, status, corsHeaders = {}, extraHeaders = {}) {
  return jsonResponse({ ok: false, error, code }, status, corsHeaders, extraHeaders);
}

/**
 * Lee el cuerpo JSON en streaming cortando inmediatamente si supera maxBytes
 * (también en peticiones chunked sin Content-Length).
 */
export async function readJsonWithLimit(request, maxBytes) {
  const contentLength = request.headers.get('Content-Length');
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return { status: 413, code: 'payload_too_large', error: `El cuerpo supera el máximo permitido (${maxBytes} bytes).` };
    }
  }

  let totalBytes = 0;
  const chunks = [];

  if (request.body && typeof request.body.getReader === 'function') {
    const reader = request.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          try { await reader.cancel(); } catch { /* noop */ }
          return { status: 413, code: 'payload_too_large', error: `El cuerpo supera el máximo permitido (${maxBytes} bytes).` };
        }
        chunks.push(value);
      }
    } catch {
      return { status: 400, code: 'invalid_body', error: 'No se pudo leer el cuerpo de la petición.' };
    }
  } else {
    let buf;
    try {
      buf = await request.arrayBuffer();
    } catch {
      return { status: 400, code: 'invalid_body', error: 'No se pudo leer el cuerpo de la petición.' };
    }
    if (buf.byteLength > maxBytes) {
      return { status: 413, code: 'payload_too_large', error: `El cuerpo supera el máximo permitido (${maxBytes} bytes).` };
    }
    totalBytes = buf.byteLength;
    chunks.push(new Uint8Array(buf));
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  const text = new TextDecoder('utf-8', { fatal: false }).decode(merged).trim();
  if (!text) {
    return { status: 400, code: 'invalid_json', error: 'El cuerpo JSON está vacío.' };
  }

  try {
    return { body: JSON.parse(text) };
  } catch {
    return { status: 400, code: 'invalid_json', error: 'JSON malformado en la petición.' };
  }
}

function getQuotaConfig(env) {
  const perMin = Math.max(1, Number(env?.RATE_LIMIT_PER_MIN) || DEFAULT_RATE_LIMIT_PER_MIN);
  const dailyNeuronBudget = Math.max(1, Number(env?.DAILY_NEURON_BUDGET) || DEFAULT_DAILY_NEURON_BUDGET);
  const dailyRequestLimit = Math.max(
    1,
    Number(env?.DAILY_REQUEST_LIMIT) || Number(env?.DAILY_TURN_LIMIT) || DEFAULT_DAILY_REQUEST_LIMIT
  );
  return { perMin, dailyNeuronBudget, dailyRequestLimit };
}

export function estimateNeurons(messages, maxTokens, usage = null) {
  const list = Array.isArray(messages) ? messages : [];
  const promptChars = list.reduce((sum, m) => sum + (typeof m?.content === 'string' ? m.content.length : 0), 0);
  let inputTokens = Math.ceil(promptChars / 4);
  let outputTokens = Math.max(64, Number(maxTokens) || 350);

  if (usage && typeof usage === 'object') {
    const realIn = Number(usage.prompt_tokens ?? usage.input_tokens);
    const realOut = Number(usage.completion_tokens ?? usage.output_tokens);
    const hasRealIn = Number.isFinite(realIn) && realIn >= 0;
    const hasRealOut = Number.isFinite(realOut) && realOut >= 0;
    if (hasRealIn && hasRealOut && (realIn > 0 || realOut > 0)) {
      inputTokens = realIn;
      outputTokens = realOut;
    } else if (hasRealIn && realIn > 0) {
      inputTokens = realIn;
    } else if (hasRealOut && realOut > 0) {
      outputTokens = realOut;
    }
  }

  const est = (inputTokens / 1e6) * NEURONS_PER_M_INPUT + (outputTokens / 1e6) * NEURONS_PER_M_OUTPUT;
  return Math.max(1, Math.ceil(est));
}

/**
 * Comprueba rate-limit por CF-Connecting-IP (sin fallback a X-Forwarded-For) y presupuesto diario
 * SIN descontar todavía: el descuento se aplica solo tras respuesta válida (nunca en 503/502).
 */
async function checkRateAndQuota(request, env) {
  const now = Date.now();
  const { perMin, dailyNeuronBudget, dailyRequestLimit } = getQuotaConfig(env);
  const ip = request.headers.get('CF-Connecting-IP')?.trim() || 'unknown';
  const dayKey = getUtcDayKey(now);

  if (env?.RATE_LIMIT_KV && typeof env.RATE_LIMIT_KV.get === 'function') {
    const kvDayKey = `quota:${dayKey}`;
    const kvNeuronKey = `neurons:${dayKey}`;
    const minBucket = Math.floor(now / 60000);
    const kvIpKey = `rl:${ip}:${minBucket}`;
    const [rawDaily, rawNeurons, rawIp] = await Promise.all([
      env.RATE_LIMIT_KV.get(kvDayKey),
      env.RATE_LIMIT_KV.get(kvNeuronKey),
      env.RATE_LIMIT_KV.get(kvIpKey)
    ]);
    const currentDaily = Number(rawDaily) || 0;
    const currentNeurons = Number(rawNeurons) || 0;
    const currentIp = Number(rawIp) || 0;

    if (currentDaily >= dailyRequestLimit || currentNeurons >= dailyNeuronBudget) {
      return {
        blocked: true,
        code: 'daily_quota_exceeded',
        retryAfter: secondsUntilUtcMidnight(now),
        error: 'Se ha alcanzado el presupuesto diario de consultas de IA (se reinicia a las 00:00 UTC).'
      };
    }
    if (currentIp >= perMin) {
      return {
        blocked: true,
        code: 'rate_limited',
        retryAfter: secondsUntilNextMinute(now),
        error: 'Demasiadas consultas seguidas. Espera un momento.'
      };
    }
    return {
      blocked: false,
      ctx: { mode: 'kv', kvDayKey, kvNeuronKey, kvIpKey, currentDaily, currentNeurons, currentIp }
    };
  }

  if (dailyState.day !== dayKey) {
    dailyState = { day: dayKey, requests: 0, neurons: 0 };
  }
  if (dailyState.requests >= dailyRequestLimit || dailyState.neurons >= dailyNeuronBudget) {
    return {
      blocked: true,
      code: 'daily_quota_exceeded',
      retryAfter: secondsUntilUtcMidnight(now),
      error: 'Se ha alcanzado el presupuesto diario de consultas de IA (se reinicia a las 00:00 UTC).'
    };
  }

  const windowStart = now - 60000;
  const stamps = (ipWindows.get(ip) || []).filter(t => t > windowStart);
  if (stamps.length >= perMin) {
    const retryAfter = Math.max(1, Math.ceil((stamps[0] + 60000 - now) / 1000));
    ipWindows.set(ip, stamps);
    return {
      blocked: true,
      code: 'rate_limited',
      retryAfter,
      error: 'Demasiadas consultas seguidas. Espera un momento.'
    };
  }

  return { blocked: false, ctx: { mode: 'memory', ip, dayKey, now } };
}

async function recordQuotaUsage(ctx, env, neuronsUsed = 1) {
  if (!ctx) return;
  const neurons = Math.max(1, Math.round(Number(neuronsUsed) || 1));

  if (ctx.mode === 'kv' && env?.RATE_LIMIT_KV && typeof env.RATE_LIMIT_KV.put === 'function') {
    try {
      await Promise.all([
        env.RATE_LIMIT_KV.put(ctx.kvDayKey, String(ctx.currentDaily + 1), { expirationTtl: 90000 }),
        env.RATE_LIMIT_KV.put(ctx.kvNeuronKey, String(ctx.currentNeurons + neurons), { expirationTtl: 90000 }),
        env.RATE_LIMIT_KV.put(ctx.kvIpKey, String(ctx.currentIp + 1), { expirationTtl: 120 })
      ]);
    } catch (kvErr) {
      // Un fallo de KV (p. ej. límite diario de escrituras o error transitorio) no debe
      // convertir una respuesta válida en un falso 502 ni provocar una segunda escritura.
      console.error('[recetario-ai] quota persist error', { errorName: kvErr?.name || 'Error' });
    }
    return;
  }

  if (dailyState.day !== ctx.dayKey) {
    dailyState = { day: ctx.dayKey, requests: 0, neurons: 0 };
  }
  const windowStart = ctx.now - 60000;
  const stamps = (ipWindows.get(ctx.ip) || []).filter(t => t > windowStart);
  stamps.push(ctx.now);
  ipWindows.set(ctx.ip, stamps);
  if (ipWindows.size > 2000) {
    const oldestKey = ipWindows.keys().next().value;
    ipWindows.delete(oldestKey);
  }
  dailyState.requests += 1;
  dailyState.neurons += neurons;
}

function isUpstreamDailyQuotaError(upstreamErr) {
  const code = String(upstreamErr?.code ?? upstreamErr?.status ?? '');
  const msg = String(upstreamErr?.message ?? '');
  // 3036 es el código oficial actual de Workers AI ("Account limited: 10,000 neurons/day");
  // 4006 también se mapea explícitamente por compatibilidad.
  if (code === '3036' || code === '4006') return true;
  if (/\b(3036|4006)\b/.test(msg)) return true;
  if (/10,?000\s+neurons|daily\s+(free\s+)?(allocation|quota|limit)/i.test(msg)) return true;
  return false;
}

async function runModelJson(env, messages, maxTokens, endpoint) {
  const model = (typeof env.AI_MODEL === 'string' && env.AI_MODEL.trim()) || DEFAULT_MODEL;
  const aiParams = {
    messages,
    max_tokens: maxTokens,
    temperature: 0.25
  };
  // Gemma 4 activa razonamiento interno por defecto (enable_thinking: true);
  // desactivarlo evita gastar max_tokens en thinking y devolver contenido vacío.
  if (/gemma-4/i.test(model)) {
    aiParams.chat_template_kwargs = { enable_thinking: false };
  }

  let result;
  try {
    result = await env.AI.run(model, aiParams);
  } catch (upstreamErr) {
    const errCode = upstreamErr?.code ?? upstreamErr?.status ?? 'unknown';
    // Diagnóstico seguro: sin prompts, sin texto del usuario ni secretos
    console.error('[recetario-ai] upstream error', {
      endpoint,
      model,
      errorName: upstreamErr?.name || 'Error',
      errorCode: String(errCode)
    });

    if (isUpstreamDailyQuotaError(upstreamErr)) {
      const err = new Error('Se ha agotado la cuota diaria gratuita de Neurons en Cloudflare Workers AI (se reinicia a las 00:00 UTC).');
      err.status = 429;
      err.code = 'daily_quota_exceeded';
      err.retryAfter = secondsUntilUtcMidnight();
      throw err;
    }

    const err = new Error('No se pudo obtener respuesta de Workers AI en este momento.');
    err.status = 502;
    err.code = 'upstream_ai_error';
    err.postInference = false;
    throw err;
  }

  const usage = result && typeof result.usage === 'object' ? result.usage : null;
  try {
    return { parsed: extractJsonFromModel(result), usage };
  } catch (parseErr) {
    const err = new Error(parseErr.message || 'Respuesta JSON inválida del modelo.');
    err.status = 502;
    err.code = parseErr.code || 'invalid_model_output';
    err.postInference = true;
    err.usage = usage;
    throw err;
  }
}

function compactCatalogLines(catalog) {
  return catalog.map(c => {
    const extra = [c.temp, c.advance, c.noCook ? 'sin cocción' : '', c.baseUnits ? `${c.baseUnits} ${c.unitLabel || 'ud'}` : '']
      .filter(Boolean)
      .join(', ');
    return `[${c.collection}:${c.id}] ${c.title} | ${c.type} | ${c.country} | ${c.totalMin}m | ${c.diff}${extra ? ` | ${extra}` : ''}${c.tags ? ` | ${c.tags}` : ''}`;
  }).join('\n');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const origin = request.headers.get('Origin')?.replace(/\/+$/, '') || '';
    const allowedOrigins = parseAllowedOrigins(env);

    // Validación estricta de CORS: si hay Origin, DEBE estar en ALLOWED_ORIGINS (nunca "*")
    if (origin && !allowedOrigins.has(origin)) {
      return errorResponse('Origen no permitido por CORS.', 'origin_not_allowed', 403, buildCorsHeaders(''));
    }
    const corsHeaders = buildCorsHeaders(origin);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (path === '/health' && request.method === 'GET') {
      const model = (typeof env?.AI_MODEL === 'string' && env.AI_MODEL.trim()) || DEFAULT_MODEL;
      const { perMin, dailyNeuronBudget, dailyRequestLimit } = getQuotaConfig(env);
      return jsonResponse({
        ok: true,
        status: 'ok',
        model,
        aiBound: Boolean(env?.AI && typeof env.AI.run === 'function'),
        limits: {
          dailyNeuronBudget,
          dailyRequestLimit,
          rateLimitPerMin: perMin
        }
      }, 200, corsHeaders);
    }

    const limitCfg = ENDPOINT_LIMITS[path];
    if (!limitCfg) {
      return errorResponse('Endpoint no encontrado.', 'not_found', 404, corsHeaders);
    }
    if (request.method !== 'POST') {
      return errorResponse('Método no permitido. Usa POST.', 'method_not_allowed', 405, corsHeaders);
    }

    const readRes = await readJsonWithLimit(request, limitCfg.maxBytes);
    if (readRes.error) {
      return errorResponse(readRes.error, readRes.code, readRes.status, corsHeaders);
    }
    const body = readRes.body;

    let validated;
    if (path === '/v1/chef-ask') validated = validateChefAskInput(body);
    else if (path === '/v1/menu-plan') validated = validateMenuPlanInput(body);
    else if (path === '/v1/shopping-list') validated = validateShoppingListInput(body);
    else if (path === '/v1/import-recipe') validated = validateImportRecipeInput(body);
    else if (path === '/v1/semantic-search') validated = validateSemanticSearchInput(body);
    else if (path === '/v1/note-review') validated = validateNoteReviewInput(body);

    if (!validated || validated.error) {
      return errorResponse(validated?.error || 'Entrada inválida.', 'validation_error', 400, corsHeaders);
    }

    // Comprobar binding env.AI (503) ANTES de comprobar o descontar cuota
    if (!env?.AI || typeof env.AI.run !== 'function') {
      return errorResponse('El binding AI de Cloudflare no está configurado.', 'ai_not_configured', 503, corsHeaders);
    }

    const quota = await checkRateAndQuota(request, env);
    if (quota.blocked) {
      return errorResponse(quota.error, quota.code, 429, corsHeaders, {
        'Retry-After': String(quota.retryAfter)
      });
    }

    const POST_INFERENCE_502_CODES = new Set(['invalid_model_output', 'model_output_truncated', 'no_valid_ids']);
    let messages;
    let modelUsage = null;
    let inferenceCompleted = false;
    try {
      let output;

      /* ── #1 Asistente de cocina en ficha ── */
      if (path === '/v1/chef-ask') {
        const { question, recipe } = validated.data;
        const sys = 'Eres un pastelero y cocinero doméstico en España. Responde SIEMPRE en español claro y conciso, únicamente en JSON válido con el esquema: {"answer":"texto breve y práctico","tips":["consejo opcional"]}. Usa medidas métricas (g, ml, °C) y respeta las cantidades ya escaladas de la receta.';
        const usr = `Receta: ${recipe.title} (${recipe.collection}, ${recipe.country || 'internacional'})
Cantidad actual: ${recipe.yieldText || 'base'} (escala ${recipe.scaleFactor}x)
Ingredientes escalados:
- ${recipe.ingredients.join('\n- ')}
Pasos:
${recipe.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}
Sustituciones: ${recipe.subs || 'Ninguna'}
Consejo: ${recipe.tip || 'Ninguno'}

Pregunta del cocinero: ${question}`;

        messages = [
          { role: 'system', content: sys },
          { role: 'user', content: usr }
        ];
        const modelRes = await runModelJson(env, messages, limitCfg.maxTokens, path);
        inferenceCompleted = true;
        modelUsage = modelRes.usage;
        const raw = modelRes.parsed;
        output = validateChefAskOutput(raw);
      }

      /* ── #2 Generador de menús y picoteo ── */
      else if (path === '/v1/menu-plan') {
        const { prompt, collection, guests, maxItems, catalog, validMap } = validated.data;
        const defaultCol = collection === 'all' ? null : collection;
        const guestsLine = guests !== null ? String(guests) : 'no especificado';
        const sys = `Eres un planificador gastronómico para un recetario doméstico en España.
REGLA CRÍTICA: SOLO puedes proponer recetas cuyo id y collection aparezcan EXACTAMENTE en el catálogo proporcionado. NUNCA inventes IDs ni recetas.
Devuelve ÚNICAMENTE JSON válido:
{"summary":"resumen breve en español","items":[{"id":1,"collection":"postres","suggestedUnits":12,"reason":"motivo breve"}]}`;
        const usr = `Petición: ${prompt}
Comensales: ${guestsLine}
Colección permitida: ${collection}
Máximo de recetas: ${maxItems}

Catálogo real disponible:
${compactCatalogLines(catalog)}`;

        messages = [
          { role: 'system', content: sys },
          { role: 'user', content: usr }
        ];
        const modelRes = await runModelJson(env, messages, limitCfg.maxTokens, path);
        inferenceCompleted = true;
        modelUsage = modelRes.usage;
        const raw = modelRes.parsed;
        output = validateMenuPlanOutput(raw, validMap, defaultCol);
      }

      /* ── #3 Lista de la compra consolidada ── */
      else if (path === '/v1/shopping-list') {
        const { recipes } = validated.data;
        const sys = `Eres un asistente de compras en supermercados de España. Consolida y suma ingredientes equivalentes de las recetas dadas (ya escaladas), agrupa por pasillos de supermercado (Frutería, Lácteos y huevos, Despensa y harinas, Carnicería/Pescadería, Panadería, Otros) y sugiere optimizaciones para aprovechar envases o sobras.
Devuelve ÚNICAMENTE JSON válido:
{"aisles":[{"name":"Lácteos y huevos","items":[{"item":"Mantequilla sin sal","qty":"320 g","fromRecipes":["Receta A","Receta B"]}]}],"optimizations":["consejo práctico"]}`;
        const usr = recipes.map((r, idx) =>
          `Receta ${idx + 1}: ${r.title} (${r.collection}${r.scaleLabel ? `, ${r.scaleLabel}` : ''})\n- ${r.ingredients.join('\n- ')}`
        ).join('\n\n');

        messages = [
          { role: 'system', content: sys },
          { role: 'user', content: usr }
        ];
        const modelRes = await runModelJson(env, messages, limitCfg.maxTokens, path);
        inferenceCompleted = true;
        modelUsage = modelRes.usage;
        const raw = modelRes.parsed;
        output = validateShoppingListOutput(raw);
      }

      /* ── #4 Traductor / adaptador de recetas externas ── */
      else if (path === '/v1/import-recipe') {
        const { collection, rawText, nextId } = validated.data;
        const cats = CATEGORIES_BY_COLLECTION[collection].join(' | ');
        const extraFields = collection === 'aperitivos'
          ? '"baseUnits":12,"unitLabel":"bocados","temp":"Frío|Caliente|Templado","advance":"Apto con antelación|Al momento","noCook":false,'
          : '';
        const sys = `Eres un editor culinario en España. Adapta el texto externo al JSON del Gran Recetario Editorial en español con medidas métricas (g, ml, °C) y sustituciones fáciles en supermercados de España.
Categorías válidas para ${collection}: ${cats}.
Devuelve ÚNICAMENTE un objeto JSON válido con estas claves exactas:
{"title":"","country":"","type":"","activeMin":20,"totalMin":45,"timeCat":"fast|medium|long","diff":"Fácil|Media|Avanzada",${extraFields}"yield":"","img":"","emoji":"","desc":"","ingredients":[{"amount":100,"unit":"g","orig":"","name":""}],"steps":["Paso 1"],"subs":"","tip":""}`;
        const usr = `Colección destino: ${collection}\nTexto original de la receta:\n${rawText}`;

        messages = [
          { role: 'system', content: sys },
          { role: 'user', content: usr }
        ];
        const modelRes = await runModelJson(env, messages, limitCfg.maxTokens, path);
        inferenceCompleted = true;
        modelUsage = modelRes.usage;
        const raw = modelRes.parsed;
        output = normalizeImportedRecipe(raw, collection, nextId);
      }

      /* ── #5 Búsqueda semántica / por antojo ── */
      else if (path === '/v1/semantic-search') {
        const { query, collection, limit, catalog, validMap } = validated.data;
        const defaultCol = collection === 'all' ? null : collection;
        const sys = `Eres un recomendador culinario.
REGLA CRÍTICA: SOLO puedes devolver IDs y colecciones que existan EXACTAMENTE en el catálogo proporcionado. NUNCA inventes IDs.
Devuelve ÚNICAMENTE JSON válido:
{"results":[{"id":1,"collection":"postres","reason":"motivo breve en español"}]}`;
        const usr = `Antojo o búsqueda: ${query}
Colección permitida: ${collection}
Máximo de resultados: ${limit}

Catálogo real disponible:
${compactCatalogLines(catalog)}`;

        messages = [
          { role: 'system', content: sys },
          { role: 'user', content: usr }
        ];
        const modelRes = await runModelJson(env, messages, limitCfg.maxTokens, path);
        inferenceCompleted = true;
        modelUsage = modelRes.usage;
        const raw = modelRes.parsed;
        output = validateSemanticSearchOutput(raw, validMap, defaultCol, limit);
      }

      /* ── #6 Revisión bajo demanda de notas personales ── */
      else if (path === '/v1/note-review') {
        const { mode, note, recipe } = validated.data;
        const task = mode === 'variant'
          ? 'Propón una variante práctica y realista inspirada en la nota personal del cocinero (sin contradecir el estilo casero).'
          : 'Resume y pasa a limpio la nota personal del cocinero en español claro, conservando todos sus datos útiles.';
        const sys = `Eres un editor de cuadernos de cocina. ${task} Devuelve ÚNICAMENTE JSON válido: {"result":"texto limpio en español","changes":["ajuste o punto clave 1"]}.`;
        const extraCtx = [
          recipe.ingredients.length ? `Ingredientes: ${recipe.ingredients.slice(0, 12).join(', ')}` : '',
          recipe.steps.length ? `Pasos (resumen): ${recipe.steps.slice(0, 5).join(' | ')}` : ''
        ].filter(Boolean).join('\n');
        const usr = `Receta: ${recipe.title} (${recipe.collection})${extraCtx ? `\n${extraCtx}` : ''}\nNota personal original:\n${note}`;

        messages = [
          { role: 'system', content: sys },
          { role: 'user', content: usr }
        ];
        const modelRes = await runModelJson(env, messages, limitCfg.maxTokens, path);
        inferenceCompleted = true;
        modelUsage = modelRes.usage;
        const raw = modelRes.parsed;
        output = validateNoteReviewOutput(raw, mode);
      }

      if (output) {
        await recordQuotaUsage(quota.ctx, env, estimateNeurons(messages, limitCfg.maxTokens, modelUsage));
        return jsonResponse(output, 200, corsHeaders);
      }
    } catch (err) {
      const status = err?.status || 502;
      const code = err?.code || 'invalid_model_output';
      if (status === 502 && code !== 'upstream_ai_error' && (inferenceCompleted || err?.postInference || POST_INFERENCE_502_CODES.has(code))) {
        await recordQuotaUsage(quota.ctx, env, estimateNeurons(messages || [], limitCfg.maxTokens, err?.usage || modelUsage));
      }
      const extraHeaders = err?.retryAfter ? { 'Retry-After': String(err.retryAfter) } : {};
      return errorResponse(err?.message || 'Error procesando la respuesta de IA.', code, status, corsHeaders, extraHeaders);
    }

    return errorResponse('Ruta no gestionada.', 'not_found', 404, corsHeaders);
  }
};
