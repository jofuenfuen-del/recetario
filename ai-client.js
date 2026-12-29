/* ai-client.js — Cliente de IA opcional para Gran Recetario Editorial.
 * Sin dependencias externas. Si no hay URL de Worker configurada o no hay red,
 * el recetario sigue funcionando igual: este módulo solo informa del estado.
 *
 * Resolución de URL (en orden):
 *   1. window.RECETARIO_AI_URL
 *   2. <meta name="recetario-ai-url" content="...">
 *   3. localStorage['recetario_ai_worker_url']
 */
(function () {
  'use strict';

  const STORAGE_KEY = 'recetario_ai_worker_url';
  const DEFAULT_TIMEOUT_MS = 28000;
  const VALID_COLLECTIONS = ['postres', 'aperitivos'];

  class AIError extends Error {
    constructor(message, kind, extra) {
      super(message);
      this.name = 'AIError';
      this.kind = kind || 'unknown';
      if (extra) Object.assign(this, extra);
    }
  }

  function cleanUrl(value) {
    const raw = String(value ?? '').trim();
    if (!raw) return '';
    let parsed;
    try {
      parsed = new URL(raw);
    } catch {
      return '';
    }
    if (parsed.protocol === 'http:') {
      const host = parsed.hostname.toLowerCase();
      if (host !== 'localhost' && host !== '127.0.0.1') return '';
    } else if (parsed.protocol !== 'https:') {
      return '';
    }
    parsed.hash = '';
    parsed.search = '';
    return parsed.href.replace(/\/+$/, '');
  }

  function readStoredUrl() {
    try {
      return localStorage.getItem(STORAGE_KEY) || '';
    } catch {
      return '';
    }
  }

  function getConfig() {
    const fromWindow = cleanUrl(window.RECETARIO_AI_URL);
    if (fromWindow) return { url: fromWindow, source: 'window' };
    const meta = document.querySelector('meta[name="recetario-ai-url"]');
    const fromMeta = cleanUrl(meta ? meta.getAttribute('content') : '');
    if (fromMeta) return { url: fromMeta, source: 'meta' };
    const fromStorage = cleanUrl(readStoredUrl());
    if (fromStorage) return { url: fromStorage, source: 'localStorage' };
    return { url: '', source: 'none' };
  }

  function getWorkerUrl() {
    return getConfig().url;
  }

  function isConfigured() {
    return Boolean(getWorkerUrl());
  }

  function setWorkerUrl(value) {
    const raw = String(value ?? '').trim();
    if (!raw) {
      clearWorkerUrl();
      return '';
    }
    const url = cleanUrl(raw);
    if (!url) {
      throw new AIError('La dirección del servicio de IA no es válida. Debe empezar por https:// (o http:// en local).', 'invalid_url');
    }
    try {
      localStorage.setItem(STORAGE_KEY, url);
    } catch {
      throw new AIError('Este navegador no permite guardar la configuración (almacenamiento bloqueado).', 'storage');
    }
    return url;
  }

  function clearWorkerUrl() {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      /* almacenamiento bloqueado */
    }
  }

  function formatRetry(seconds) {
    if (!Number.isFinite(seconds) || seconds <= 0) return '';
    if (seconds < 90) return ' Espera unos ' + Math.ceil(seconds) + ' segundos.';
    if (seconds < 5400) return ' Espera unos ' + Math.ceil(seconds / 60) + ' minutos.';
    return ' Vuelve a intentarlo en unas ' + Math.round(seconds / 3600) + ' horas.';
  }

  function parseRetryAfter(headerValue) {
    if (!headerValue) return null;
    const secs = Number(headerValue);
    if (Number.isFinite(secs)) return secs;
    const date = Date.parse(headerValue);
    if (!Number.isNaN(date)) return Math.max(0, Math.round((date - Date.now()) / 1000));
    return null;
  }

  function errorForStatus(status, data, retryAfterHeader) {
    const serverMsg = data && typeof data.error === 'string' ? data.error : '';
    const code = data && typeof data.code === 'string' ? data.code : '';
    if (status === 429) {
      const retry = parseRetryAfter(retryAfterHeader);
      const daily = /daily|quota|cuota|diari/i.test(code + ' ' + serverMsg);
      const msg = daily
        ? 'Se ha agotado la cuota diaria de consultas de IA. Vuelve a probar mañana.' + formatRetry(retry)
        : 'Demasiadas consultas de IA seguidas (límite por minuto).' + (formatRetry(retry) || ' Espera un minuto.');
      return new AIError(msg, daily ? 'daily_quota' : 'rate_limited', { status, retryAfter: retry, code });
    }
    if (status === 413) {
      return new AIError('El texto enviado es demasiado largo para la IA. Acórtalo e inténtalo de nuevo.', 'too_large', { status, code });
    }
    if (status === 403) {
      return new AIError('El servicio de IA ha rechazado la petición desde este origen (403). Revisa la dirección configurada.', 'forbidden', { status, code });
    }
    if (status === 400) {
      return new AIError('La IA no pudo procesar la petición' + (serverMsg ? ': ' + serverMsg : ' (datos no válidos).'), 'bad_request', { status, code });
    }
    if (status === 404) {
      return new AIError('El servicio de IA no reconoce esta función (404). Revisa la dirección configurada.', 'not_found', { status, code });
    }
    if (status === 503) {
      return new AIError('El servicio de IA no está disponible ahora mismo (503). El recetario sigue funcionando sin IA.', 'unavailable', { status, code });
    }
    if (status >= 500) {
      return new AIError('La IA ha devuelto una respuesta no válida o ha fallado (' + status + '). Inténtalo de nuevo en un momento.', 'upstream', { status, code });
    }
    return new AIError('Error inesperado del servicio de IA (' + status + ').', 'http', { status, code });
  }

  function request(path, body, options) {
    const opts = options || {};
    const controller = new AbortController();
    let cancelReason = null;
    const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : DEFAULT_TIMEOUT_MS;
    const timer = setTimeout(() => {
      cancelReason = 'timeout';
      controller.abort();
    }, timeoutMs);

    if (opts.signal) {
      if (opts.signal.aborted) {
        cancelReason = 'cancelled';
        controller.abort();
      } else {
        opts.signal.addEventListener('abort', () => {
          cancelReason = 'cancelled';
          controller.abort();
        }, { once: true });
      }
    }

    const promise = (async () => {
      const base = getWorkerUrl();
      if (!base) {
        throw new AIError('La IA no está configurada. Añade la dirección del servicio en «Ajustes de IA». El recetario funciona igual sin ella.', 'unconfigured');
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        throw new AIError('Sin conexión a internet. Las funciones de IA necesitan red; el resto del recetario funciona sin conexión.', 'offline');
      }

      const method = body === undefined ? 'GET' : 'POST';
      let response;
      try {
        response = await fetch(base + path, {
          method,
          headers: method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
          body: method === 'POST' ? JSON.stringify(body) : undefined,
          signal: controller.signal,
          credentials: 'omit',
          cache: 'no-store',
          referrerPolicy: 'no-referrer'
        });
      } catch (err) {
        if (cancelReason === 'timeout') {
          throw new AIError('La IA ha tardado demasiado en responder (más de ' + Math.round(timeoutMs / 1000) + ' s). Inténtalo de nuevo.', 'timeout');
        }
        if (cancelReason === 'cancelled' || (err && err.name === 'AbortError')) {
          throw new AIError('Consulta de IA cancelada.', 'cancelled');
        }
        throw new AIError('No se pudo conectar con el servicio de IA. Comprueba tu conexión o la dirección configurada.', 'network');
      }

      let data = null;
      let parseFailed = false;
      try {
        const text = await response.text();
        data = text ? JSON.parse(text) : null;
      } catch (err) {
        if (cancelReason === 'timeout') {
          throw new AIError('La IA ha tardado demasiado en responder. Inténtalo de nuevo.', 'timeout');
        }
        if (cancelReason === 'cancelled') {
          throw new AIError('Consulta de IA cancelada.', 'cancelled');
        }
        parseFailed = true;
      }

      if (!response.ok) {
        throw errorForStatus(response.status, data, response.headers.get('Retry-After'));
      }
      if (parseFailed || !data || typeof data !== 'object') {
        throw new AIError('El servicio de IA devolvió una respuesta ilegible.', 'bad_response', { status: response.status });
      }
      if (data.ok === false) {
        throw errorForStatus(Number(data.status) || 502, data, response.headers.get('Retry-After'));
      }
      return data;
    })().finally(() => clearTimeout(timer));

    return {
      promise,
      controller,
      cancel() {
        cancelReason = 'cancelled';
        controller.abort();
      }
    };
  }

  function health(options) {
    return request('/health', undefined, options);
  }

  /* ── Catálogo compacto y validación de IDs ── */

  function normalizeMakeAheadText(val) {
    if (typeof val === 'boolean') return val ? 'Apto con antelación' : 'Al momento';
    const s = String(val ?? '').trim().toLowerCase();
    if (!s) return '';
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
    return '';
  }

  function reconcileAdvance(r) {
    if (!r || typeof r !== 'object') return '';
    if (typeof r.advance === 'string' && r.advance.trim()) {
      const parsed = normalizeMakeAheadText(r.advance);
      return parsed || r.advance.trim();
    }
    if (typeof r.advance === 'boolean') return r.advance ? 'Apto con antelación' : 'Al momento';
    const m = r.makeAhead;
    if (m === undefined || m === null || m === '') return '';
    return normalizeMakeAheadText(m) || 'Al momento';
  }

  /* Tupla compacta sin claves redundantes (timeCat, makeAhead, veg) para respetar el límite de payload
   * y minimizar el gasto de Neurons incluso con las 220 recetas (collection: "all"):
   *   Postres:    [id, "p", title, type, country, totalMin, diff]
   *   Aperitivos: [id, "a", title, type, country, totalMin, diff, temp, "A"|"M"|"", noCook(1|0), baseUnits, unitLabel] */
  function buildCompactCatalog(recipes, collection) {
    const list = Array.isArray(recipes) ? recipes : [];
    const out = [];
    const seen = new Set();
    list.forEach(r => {
      if (!r || typeof r !== 'object') return;
      const id = Number(r.id);
      const col = VALID_COLLECTIONS.includes(r.collection) ? r.collection : collection;
      if (!Number.isInteger(id) || id <= 0 || !VALID_COLLECTIONS.includes(col) || !r.title) return;
      const key = col + ':' + id;
      if (seen.has(key)) return;
      seen.add(key);
      const cCode = col === 'aperitivos' ? 'a' : 'p';
      const row = [
        id,
        cCode,
        String(r.title),
        String(r.type || ''),
        String(r.country || ''),
        Number(r.totalMin) || 0,
        String(r.diff || '')
      ];
      if (col === 'aperitivos') {
        const adv = reconcileAdvance(r);
        const advCode = adv === 'Apto con antelación' ? 'A' : (adv === 'Al momento' ? 'M' : '');
        row.push(
          String(r.temp || ''),
          advCode,
          r.noCook ? 1 : 0,
          Number(r.baseUnits) || 0,
          String(r.unitLabel || '')
        );
      }
      out.push(row);
    });
    return out;
  }

  function catalogKey(collection, id) {
    return String(collection || '') + ':' + String(Number(id));
  }

  function validateCatalogItems(items, catalog, serverDiscarded, defaultCollection) {
    const real = new Map();
    const collections = new Set();
    (Array.isArray(catalog) ? catalog : []).forEach(c => {
      if (!c) return;
      real.set(catalogKey(c.collection, c.id), c);
      collections.add(c.collection);
    });
    const fallback = defaultCollection || (collections.size === 1 ? [...collections][0] : '');
    const valid = [];
    const clientDiscardedIds = [];
    const seen = new Set();

    (Array.isArray(items) ? items : []).forEach(raw => {
      const obj = (raw && typeof raw === 'object') ? raw : { id: raw };
      const id = Number(obj.id);
      const col = VALID_COLLECTIONS.includes(obj.collection) ? obj.collection : fallback;
      const key = catalogKey(col, id);
      if (!Number.isInteger(id) || id <= 0 || !col || !real.has(key)) {
        clientDiscardedIds.push({ id: obj.id ?? null, collection: obj.collection ?? col ?? null });
        return;
      }
      if (seen.has(key)) return;
      seen.add(key);
      valid.push(Object.assign({}, obj, { id, collection: col, _recipe: real.get(key) }));
    });

    const discardedIds = [];
    const pushDiscarded = d => {
      const entry = (d && typeof d === 'object') ? { id: d.id ?? null, collection: d.collection ?? null } : { id: d ?? null, collection: null };
      if (!discardedIds.some(x => String(x.id) === String(entry.id) && String(x.collection) === String(entry.collection))) {
        discardedIds.push(entry);
      }
    };
    (Array.isArray(serverDiscarded) ? serverDiscarded : []).forEach(pushDiscarded);
    clientDiscardedIds.forEach(pushDiscarded);

    return { valid, clientDiscardedIds, discardedIds };
  }

  function validateCatalogIds(ids, catalog, serverDiscarded, defaultCollection) {
    return validateCatalogItems(ids, catalog, serverDiscarded, defaultCollection);
  }

  /* ── Normalización de respuestas (contrato cerrado + alias tolerados) ── */

  function str(v) {
    return typeof v === 'string' ? v : (v === undefined || v === null ? '' : String(v));
  }

  function strList(v) {
    return Array.isArray(v) ? v.map(str).map(s => s.trim()).filter(Boolean) : [];
  }

  function normalizeChefAsk(data) {
    const answer = str(data.answer).trim();
    if (!answer) throw new AIError('La IA no devolvió ninguna respuesta.', 'bad_response');
    return { answer, tips: strList(data.tips), warnings: strList(data.warnings) };
  }

  function normalizeMenuPlan(data) {
    if (!Array.isArray(data.items)) throw new AIError('La IA no devolvió una lista de recetas para el menú.', 'bad_response');
    return {
      summary: str(data.summary).trim(),
      items: data.items,
      discardedIds: Array.isArray(data.discardedIds) ? data.discardedIds : [],
      prepOrder: strList(data.prepOrder)
    };
  }

  function normalizeShoppingList(data) {
    if (!Array.isArray(data.aisles)) throw new AIError('La IA no devolvió una lista de la compra.', 'bad_response');
    const aisles = data.aisles.map(a => {
      if (!a || typeof a !== 'object') return null;
      const items = (Array.isArray(a.items) ? a.items : []).map(it => {
        if (!it || typeof it !== 'object') return null;
        const item = str(it.item).trim();
        if (!item) return null;
        return {
          item,
          qty: str(it.qty ?? it.quantity).trim(),
          fromRecipes: strList(it.fromRecipes ?? it.recipes)
        };
      }).filter(Boolean);
      return { name: str(a.name).trim() || 'Otros', items };
    }).filter(a => a && a.items.length);
    return { aisles, optimizations: strList(data.optimizations) };
  }

  function normalizeSemanticSearch(data) {
    if (!Array.isArray(data.results)) throw new AIError('La IA no devolvió resultados de búsqueda.', 'bad_response');
    return { results: data.results, discardedIds: Array.isArray(data.discardedIds) ? data.discardedIds : [] };
  }

  function normalizeNoteReview(data, mode) {
    const result = str(data.result ?? data.suggestion).trim();
    if (!result) throw new AIError('La IA no devolvió ninguna sugerencia para la nota.', 'bad_response');
    return { mode: str(data.mode) || mode, result, changes: strList(data.changes ?? data.highlights) };
  }

  function normalizeImport(data, collection) {
    const recipe = data.recipe && typeof data.recipe === 'object' ? data.recipe : null;
    if (!recipe) throw new AIError('La IA no devolvió ninguna receta adaptada.', 'bad_response');
    return {
      collection: VALID_COLLECTIONS.includes(data.collection) ? data.collection : collection,
      recipe,
      warnings: strList(data.warnings)
    };
  }

  /* Valida y reconcilia una receta importada contra el esquema real.
   * Canónico en aperitivos: `advance` ("Apto con antelación" | "Al momento"); `makeAhead` se acepta y se convierte. */
  function validateImportedRecipe(recipe, collection) {
    const errors = [];
    const warnings = [];
    const src = recipe && typeof recipe === 'object' ? recipe : {};
    const s = (v, max) => str(v).trim().slice(0, max || 1000);
    const posInt = (v, fallback) => {
      const n = Math.round(Number(v));
      return Number.isFinite(n) && n > 0 ? n : fallback;
    };

    const title = s(src.title, 120);
    if (!title) errors.push('Falta el título.');

    const ingredients = (Array.isArray(src.ingredients) ? src.ingredients : []).map(ing => {
      if (typeof ing === 'string') return ing.trim() ? { amount: 0, unit: '', orig: '', name: ing.trim() } : null;
      if (!ing || typeof ing !== 'object') return null;
      const name = s(ing.name, 140);
      if (!name) return null;
      const amount = Number(ing.amount);
      return {
        amount: Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) / 100 : 0,
        unit: s(ing.unit, 20),
        orig: s(ing.orig, 60),
        name
      };
    }).filter(Boolean);
    if (!ingredients.length) errors.push('No hay ingredientes válidos.');

    const steps = (Array.isArray(src.steps) ? src.steps : [])
      .map(st => (st && typeof st === 'object' ? s(st.text, 500) : s(st, 500)))
      .filter(Boolean);
    if (!steps.length) errors.push('No hay pasos de elaboración.');

    const activeMin = posInt(src.activeMin, 20);
    const totalMin = Math.max(activeMin, posInt(src.totalMin, activeMin));
    const expectedTimeCat = collection === 'aperitivos'
      ? (totalMin < 20 ? 'fast' : (totalMin <= 45 ? 'medium' : 'long'))
      : (totalMin < 45 ? 'fast' : (totalMin <= 90 ? 'medium' : 'long'));
    let timeCat = ['fast', 'medium', 'long'].includes(src.timeCat) ? src.timeCat : '';
    if (!timeCat) {
      timeCat = expectedTimeCat;
      warnings.push('Se ha deducido «timeCat» a partir del tiempo total.');
    } else if (timeCat !== expectedTimeCat) {
      warnings.push('Se ajustó «timeCat» («' + timeCat + '» → «' + expectedTimeCat + '») para coincidir con totalMin=' + totalMin + ' min.');
      timeCat = expectedTimeCat;
    }
    const diff = ['Fácil', 'Media', 'Avanzada'].includes(src.diff) ? src.diff : 'Media';

    let img = '';
    if (typeof src.img === 'string' && /^https:\/\/[^\s"'<>]+$/i.test(src.img.trim())) img = src.img.trim().slice(0, 300);
    else if (src.img) warnings.push('La imagen no era una URL https válida y se ha omitido.');

    const idNum = Number(src.id);
    const out = {
      id: Number.isInteger(idNum) && idNum > 0 ? idNum : (collection === 'aperitivos' ? 101 : 121),
      title,
      country: s(src.country, 50) || 'España',
      type: s(src.type, 80),
      activeMin,
      totalMin,
      timeCat,
      diff,
      yield: s(src.yield, 80),
      img,
      emoji: s(src.emoji, 8) || (collection === 'aperitivos' ? '🍢' : '🍰'),
      desc: s(src.desc, 260),
      ingredients,
      steps,
      subs: s(src.subs, 360),
      tip: s(src.tip, 320)
    };
    if (!out.type) warnings.push('Falta la categoría («type»).');

    if (collection === 'aperitivos') {
      const baseUnits = Math.min(200, posInt(src.baseUnits, 12));
      const unitLabel = s(src.unitLabel, 30) || 'bocados';
      let advance = reconcileAdvance(src);
      if (!advance) {
        advance = 'Al momento';
        warnings.push('No se indicaba preparación («advance»); se asume «Al momento».');
      } else if (src.advance === undefined && src.makeAhead !== undefined) {
        warnings.push('Se ha convertido «makeAhead» al campo canónico «advance».');
      }
      if (!['Apto con antelación', 'Al momento'].includes(advance)) {
        warnings.push('Valor de «advance» no reconocido: ' + advance);
      }
      Object.assign(out, {
        baseUnits,
        unitLabel,
        yield: out.yield || (baseUnits + ' ' + unitLabel),
        temp: ['Frío', 'Caliente', 'Templado'].includes(src.temp) ? src.temp : 'Frío',
        advance,
        noCook: Boolean(src.noCook)
      });
    } else {
      out.yield = out.yield || '8 raciones';
      ['makeAhead', 'advance', 'baseUnits', 'unitLabel'].forEach(k => {
        if (src[k] !== undefined) warnings.push('Se ha omitido «' + k + '», que no forma parte del esquema de postres.');
      });
    }

    return { ok: errors.length === 0, errors, warnings, recipe: out };
  }

  /* ── Utilidades DOM compartidas (siempre textContent / createElement) ── */

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(k => {
        const v = attrs[k];
        if (v === undefined || v === null || v === false) return;
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
        else if (k === 'dataset') Object.assign(node.dataset, v);
        else node.setAttribute(k, v === true ? '' : String(v));
      });
    }
    (Array.isArray(children) ? children : (children ? [children] : [])).forEach(c => {
      if (c === undefined || c === null || c === false) return;
      node.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
    });
    return node;
  }

  function clear(node) {
    if (!node) return;
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      /* fallback abajo */
    }
    try {
      const ta = el('textarea', { class: 'ai-clipboard-helper', 'aria-hidden': 'true', tabindex: '-1' });
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }

  function downloadJson(filename, obj) {
    const blob = new Blob([JSON.stringify(obj, null, 2) + '\n'], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: filename });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  async function runWithStatus(handle, statusEl, loadingText) {
    if (statusEl) {
      clear(statusEl);
      statusEl.classList.remove('ai-status-error');
      statusEl.hidden = false;
      statusEl.appendChild(el('span', { class: 'ai-spinner', 'aria-hidden': 'true' }));
      statusEl.appendChild(el('span', { text: loadingText || 'Consultando a la IA…' }));
      statusEl.appendChild(el('button', {
        type: 'button',
        class: 'btn btn-outline ai-btn ai-cancel-btn',
        text: 'Cancelar',
        onclick: () => handle.cancel()
      }));
    }
    try {
      const data = await handle.promise;
      if (statusEl) {
        clear(statusEl);
        statusEl.hidden = true;
      }
      return data;
    } catch (err) {
      if (statusEl) {
        clear(statusEl);
        statusEl.hidden = false;
        const cancelled = err && err.kind === 'cancelled';
        statusEl.classList.toggle('ai-status-error', !cancelled);
        statusEl.appendChild(el('span', { text: (err && err.message) || 'Error inesperado al consultar la IA.' }));
        if (err && err.kind === 'unconfigured') {
          statusEl.appendChild(el('button', { type: 'button', class: 'btn btn-outline ai-btn', text: 'Ajustes de IA', onclick: e => openSettings(e.currentTarget) }));
        }
      }
      return null;
    }
  }

  function showMessage(statusEl, text, isError) {
    if (!statusEl) return;
    clear(statusEl);
    statusEl.hidden = !text;
    statusEl.classList.toggle('ai-status-error', Boolean(isError));
    if (text) statusEl.appendChild(el('span', { text }));
  }

  /* ── Modal genérico de herramientas IA ── */
  let toolModal = null;
  let toolLastTrigger = null;

  function ensureToolModal() {
    if (toolModal && document.body.contains(toolModal)) return toolModal;
    const title = el('h2', { id: 'aiToolTitle', class: 'modal-title', text: 'Herramienta de IA' });
    const closeBtn = el('button', { type: 'button', class: 'btn btn-primary btn-sm ai-btn', text: 'Cerrar', onclick: () => closeTool() });
    const body = el('div', { id: 'aiToolBody', class: 'modal-body' });
    const dialog = el('div', { class: 'modal-dialog modal-medium ai-dialog' }, [
      el('div', { class: 'modal-header' }, [title, closeBtn]),
      body
    ]);
    toolModal = el('div', {
      id: 'aiToolModal',
      class: 'modal-backdrop ai-modal no-print',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'aiToolTitle',
      onclick: e => { if (e.target === toolModal) closeTool(); }
    }, [dialog]);
    document.body.appendChild(toolModal);
    return toolModal;
  }

  function openTool(titleText, triggerEl) {
    const modal = ensureToolModal();
    toolLastTrigger = triggerEl || document.activeElement;
    modal.querySelector('#aiToolTitle').textContent = titleText;
    const body = modal.querySelector('#aiToolBody');
    clear(body);
    modal.classList.add('open');
    document.body.style.overflow = 'hidden';
    return body;
  }

  function closeTool() {
    if (!toolModal || !toolModal.classList.contains('open')) return;
    toolModal.classList.remove('open');
    if (!document.querySelector('.modal-backdrop.open, .drawer-backdrop.open')) document.body.style.overflow = '';
    if (toolLastTrigger && typeof toolLastTrigger.focus === 'function') toolLastTrigger.focus();
    toolLastTrigger = null;
  }

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && toolModal && toolModal.classList.contains('open')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      closeTool();
    }
  });

  window.addEventListener('pageshow', e => {
    if (e.persisted && toolModal && toolModal.classList.contains('open')) closeTool();
  });

  /* ── Panel de ajustes de IA (discreto) ── */
  function renderSettings(container) {
    clear(container);
    const cfg = getConfig();
    const inputId = 'aiWorkerUrlInput_' + Math.random().toString(36).slice(2, 7);
    const status = el('p', { class: 'ai-status', role: 'status', 'aria-live': 'polite' });
    const input = el('input', {
      type: 'url',
      id: inputId,
      class: 'ai-input',
      placeholder: 'https://tu-worker.example.workers.dev',
      autocomplete: 'off',
      spellcheck: 'false'
    });
    input.value = readStoredUrl();

    const sourceText = cfg.url
      ? 'Servicio configurado desde ' + ({ window: 'window.RECETARIO_AI_URL', meta: 'la etiqueta meta', localStorage: 'este navegador' }[cfg.source] || cfg.source) + ': ' + cfg.url
      : 'Sin servicio de IA configurado. El recetario funciona completo sin IA.';
    const fixed = cfg.source === 'window' || cfg.source === 'meta';

    const saveBtn = el('button', {
      type: 'button', class: 'btn btn-primary ai-btn', text: 'Guardar',
      onclick: () => {
        try {
          const saved = setWorkerUrl(input.value);
          showMessage(status, saved ? 'Dirección guardada en este navegador.' : 'Dirección borrada.', false);
        } catch (err) {
          showMessage(status, err.message, true);
        }
      }
    });
    const clearBtn = el('button', {
      type: 'button', class: 'btn btn-outline ai-btn', text: 'Borrar',
      onclick: () => {
        clearWorkerUrl();
        input.value = '';
        showMessage(status, 'Dirección borrada de este navegador.', false);
      }
    });
    const checkBtn = el('button', {
      type: 'button', class: 'btn btn-outline ai-btn', text: 'Comprobar conexión',
      onclick: async () => {
        checkBtn.disabled = true;
        const data = await runWithStatus(health(), status, 'Comprobando el servicio de IA…');
        checkBtn.disabled = false;
        if (!data) return;
        if (data.aiBound === false) {
          showMessage(status, 'El Worker responde, pero el binding AI no está configurado.', true);
          return;
        }
        const limits = data.limits && typeof data.limits === 'object' ? data.limits : data;
        const parts = ['Servicio de IA disponible'];
        if (data.model) parts.push('modelo ' + str(data.model));
        if (limits.dailyRequestLimit !== undefined) parts.push('límite diario ' + str(limits.dailyRequestLimit) + ' consultas');
        else if (limits.dailyTurnLimit !== undefined) parts.push('cuota diaria ' + str(limits.dailyTurnLimit));
        if (limits.dailyNeuronBudget !== undefined) parts.push('presupuesto ' + str(limits.dailyNeuronBudget) + ' Neurons/día');
        if (limits.rateLimitPerMin !== undefined) parts.push(str(limits.rateLimitPerMin) + ' consultas/min');
        showMessage(status, parts.join(' · ') + '.', false);
      }
    });

    container.appendChild(el('p', { class: 'ai-help', text: sourceText }));
    if (fixed) {
      container.appendChild(el('p', { class: 'ai-help', text: 'La dirección está fijada por la configuración de la página y tiene prioridad sobre la guardada aquí.' }));
    }
    container.appendChild(el('div', { class: 'field ai-field' }, [
      el('label', { for: inputId, text: 'Dirección del servicio de IA (Cloudflare Worker)' }),
      input
    ]));
    container.appendChild(el('div', { class: 'ai-actions' }, [saveBtn, clearBtn, checkBtn]));
    container.appendChild(status);
    container.appendChild(el('p', { class: 'ai-help', text: 'Solo se envían al servicio el texto de tu consulta y los datos de las recetas implicadas. Tus notas personales solo salen si pulsas «Limpiar nota» o «Proponer variante».' }));
  }

  function openSettings(triggerEl) {
    const body = openTool('Ajustes de IA', triggerEl);
    renderSettings(body);
  }

  window.RecetarioAI = {
    AIError,
    STORAGE_KEY,
    cleanUrl,
    getConfig,
    getWorkerUrl,
    isConfigured,
    setWorkerUrl,
    clearWorkerUrl,
    request,
    health,
    reconcileAdvance,
    buildCompactCatalog,
    validateCatalogItems,
    validateCatalogIds,
    validateImportedRecipe,
    normalizeChefAsk,
    normalizeMenuPlan,
    normalizeShoppingList,
    normalizeSemanticSearch,
    normalizeNoteReview,
    normalizeImport,
    el,
    clear,
    copyText,
    downloadJson,
    runWithStatus,
    showMessage,
    openTool,
    closeTool,
    openSettings,
    renderSettings
  };
})();
