import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { resetLimiters, estimateNeurons } from '../src/index.js';

const ORIGIN_OK = 'https://recetario.example.com';
const ORIGIN_BAD = 'https://evil.example.net';

function makeEnv(aiRunImpl, overrides = {}) {
  return {
    ALLOWED_ORIGINS: `${ORIGIN_OK},http://localhost:8080`,
    AI_MODEL: '@cf/google/gemma-4-26b-a4b-it',
    DAILY_NEURON_BUDGET: '8500',
    DAILY_REQUEST_LIMIT: '250',
    RATE_LIMIT_PER_MIN: '20',
    AI: {
      run: aiRunImpl || (async () => ({ response: '{}' }))
    },
    ...overrides
  };
}

function makeReq(path, { method = 'POST', body = undefined, origin = ORIGIN_OK, ip = '198.51.100.10', headers = {} } = {}) {
  const h = new Headers(headers);
  if (origin) h.set('Origin', origin);
  if (ip) h.set('CF-Connecting-IP', ip);
  if (body !== undefined && !h.has('Content-Type')) {
    h.set('Content-Type', 'application/json');
  }
  const init = { method, headers: h };
  if (body !== undefined) {
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
  }
  return new Request(`https://worker.example.com${path}`, init);
}

const SAMPLE_CATALOG = [
  { id: 1, collection: 'postres', title: 'Kringel de Cardamomo', type: 'Bollería y Panes Dulces', country: 'Estonia', totalMin: 135, diff: 'Media' },
  { id: 2, collection: 'postres', title: 'Tarta de Limón sin Horno', type: 'Postres de Cuchara y Sin Horno', country: 'España', totalMin: 30, diff: 'Fácil', noCook: true },
  { id: 1, collection: 'aperitivos', title: 'Bruschetta Clásica', type: 'Canapés y tostas', country: 'Italia', totalMin: 20, diff: 'Fácil', temp: 'Templado', advance: 'Al momento', noCook: false, baseUnits: 8, unitLabel: 'tostas' },
  { id: 5, collection: 'aperitivos', title: 'Hummus de Remolacha', type: 'Dips, patés y untables', country: 'Líbano', totalMin: 15, diff: 'Fácil', temp: 'Frío', advance: 'Apto con antelación', noCook: true, baseUnits: 10, unitLabel: 'raciones' }
];

test('GET /health cumple el contrato compartido y nunca usa ACAO *', async () => {
  resetLimiters();
  const res = await worker.fetch(makeReq('/health', { method: 'GET' }), makeEnv());
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), ORIGIN_OK);
  assert.notEqual(res.headers.get('Access-Control-Allow-Origin'), '*');
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.status, 'ok');
  assert.equal(data.model, '@cf/google/gemma-4-26b-a4b-it');
  assert.equal(data.limits.dailyRequestLimit, 250);
  assert.equal(data.limits.dailyNeuronBudget, 8500);
  assert.equal(data.limits.rateLimitPerMin, 20);
});

test('CORS: OPTIONS permitido devuelve 204 y origen prohibido devuelve 403 {ok:false}', async () => {
  resetLimiters();
  const preOk = await worker.fetch(makeReq('/v1/chef-ask', { method: 'OPTIONS', origin: ORIGIN_OK }), makeEnv());
  assert.equal(preOk.status, 204);
  assert.equal(preOk.headers.get('Access-Control-Allow-Origin'), ORIGIN_OK);

  const preBad = await worker.fetch(makeReq('/v1/chef-ask', { method: 'OPTIONS', origin: ORIGIN_BAD }), makeEnv());
  assert.equal(preBad.status, 403);
  assert.equal(preBad.headers.get('Access-Control-Allow-Origin'), null);
  assert.equal((await preBad.json()).ok, false);

  const postBad = await worker.fetch(makeReq('/v1/chef-ask', { method: 'POST', origin: ORIGIN_BAD, body: {} }), makeEnv());
  assert.equal(postBad.status, 403);
  assert.equal((await postBad.json()).ok, false);
});

test('Rechaza payload oversize (413), JSON malformado (400), campo model del cliente (400) y AI sin binding (503)', async () => {
  resetLimiters();
  const big = 'a'.repeat(25000);
  const res413 = await worker.fetch(makeReq('/v1/note-review', { body: { note: big, recipe: { id: 1, title: 'Test' } } }), makeEnv());
  assert.equal(res413.status, 413);
  assert.equal((await res413.json()).ok, false);

  const res400 = await worker.fetch(makeReq('/v1/chef-ask', { body: '{malformed json' }), makeEnv());
  assert.equal(res400.status, 400);
  assert.equal((await res400.json()).ok, false);

  const resModel = await worker.fetch(
    makeReq('/v1/note-review', { body: { model: '@cf/evil/model', mode: 'clean', note: 'Nota de prueba larga', recipe: { id: 1, title: 'Kringel' } } }),
    makeEnv()
  );
  assert.equal(resModel.status, 400);
  const dm = await resModel.json();
  assert.equal(dm.ok, false);
  assert.match(dm.error, /model/i);

  const res503 = await worker.fetch(
    makeReq('/v1/note-review', { body: { mode: 'clean', note: 'Nota de prueba larga', recipe: { id: 1, title: 'Kringel' } } }),
    makeEnv(null, { AI: null })
  );
  assert.equal(res503.status, 503);
  assert.equal((await res503.json()).code, 'ai_not_configured');
});

test('#1 /v1/chef-ask acepta ingredientes objeto/string y devuelve {ok:true, answer, tips}', async () => {
  resetLimiters();
  let calledModel = null;
  const env = makeEnv(async (model, opts) => {
    calledModel = model;
    assert.ok(opts.max_tokens <= 450);
    return {
      response: JSON.stringify({
        answer: 'Para un molde de 20 cm reduce el horneado unos 5 minutos.',
        tips: ['Comprueba con palillo a los 20 min.']
      })
    };
  });

  const res = await worker.fetch(makeReq('/v1/chef-ask', {
    body: {
      question: '¿Sirve un molde de 20 cm?',
      recipe: {
        id: 1,
        collection: 'postres',
        title: 'Kringel de Cardamomo',
        yieldText: '2 trenzas (2x)',
        ingredients: [{ amount: 1000, unit: 'g', name: 'harina de fuerza' }, '500 ml leche'],
        steps: ['Templa la leche.', 'Hornea a 190 °C.'],
        tip: 'Corte hacia arriba'
      }
    }
  }), env);

  assert.equal(res.status, 200);
  assert.equal(calledModel, '@cf/google/gemma-4-26b-a4b-it');
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.match(data.answer, /molde de 20 cm/);
  assert.equal(data.tips.length, 1);
});

test('#2 /v1/menu-plan descarta IDs alucinados en discardedIds:[{id,collection}] y devuelve solo IDs reales', async () => {
  resetLimiters();
  const env = makeEnv(async () => ({
    response: JSON.stringify({
      summary: 'Picoteo frío y rápido para 6 personas.',
      items: [
        { id: 5, collection: 'aperitivos', suggestedUnits: 12, reason: 'Sin cocción y con antelación' },
        { id: 9999, collection: 'aperitivos', suggestedUnits: 12, reason: 'ID inventado' }
      ]
    })
  }));

  const res = await worker.fetch(makeReq('/v1/menu-plan', {
    body: {
      prompt: 'Picoteo sin horno para 6 personas',
      collection: 'aperitivos',
      guests: 6,
      catalog: SAMPLE_CATALOG
    }
  }), env);

  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.items.length, 1);
  assert.equal(data.items[0].id, 5);
  assert.deepEqual(data.discardedIds, [{ id: 9999, collection: 'aperitivos' }]);
});

test('#2 /v1/menu-plan devuelve 502 si todos los IDs son alucinados (sin mock silencioso)', async () => {
  resetLimiters();
  const env = makeEnv(async () => ({
    response: JSON.stringify({
      summary: 'Menú inventado',
      items: [{ id: 8888, collection: 'postres', reason: 'Falso' }]
    })
  }));
  const res = await worker.fetch(makeReq('/v1/menu-plan', {
    body: { prompt: 'Postres sin gluten', guests: 4, catalog: SAMPLE_CATALOG }
  }), env);
  assert.equal(res.status, 502);
  const data = await res.json();
  assert.equal(data.ok, false);
  assert.equal(data.code, 'no_valid_ids');
});

test('#3 /v1/shopping-list devuelve {ok:true, aisles:[{name,items:[{item,qty,fromRecipes}]}], optimizations}', async () => {
  resetLimiters();
  const badRes = await worker.fetch(makeReq('/v1/shopping-list', {
    body: { recipes: [{ id: 1, title: 'Solo una', ingredients: [{ amount: 100, unit: 'g', name: 'harina' }] }] }
  }), makeEnv());
  assert.equal(badRes.status, 400);

  const env = makeEnv(async () => ({
    response: JSON.stringify({
      aisles: [
        { name: 'Despensa', items: [{ item: 'aceite de oliva virgen extra', qty: '90 ml', fromRecipes: ['Bruschetta', 'Hummus'] }] }
      ],
      optimizations: ['Aprovecha el mismo bote de garbanzos y limón entre recetas.']
    })
  }));
  const okRes = await worker.fetch(makeReq('/v1/shopping-list', {
    body: {
      recipes: [
        { id: 1, collection: 'aperitivos', title: 'Bruschetta', scaleLabel: '8 tostas', ingredients: [{ amount: 45, unit: 'ml', name: 'aceite de oliva' }] },
        { id: 5, collection: 'aperitivos', title: 'Hummus', scaleLabel: '10 raciones', ingredients: [{ amount: 45, unit: 'ml', name: 'aceite de oliva' }] }
      ]
    }
  }), env);
  assert.equal(okRes.status, 200);
  const data = await okRes.json();
  assert.equal(data.ok, true);
  assert.equal(data.aisles[0].items[0].qty, '90 ml');
  assert.deepEqual(data.aisles[0].items[0].fromRecipes, ['Bruschetta', 'Hummus']);
  assert.equal(data.optimizations.length, 1);
});

test('#4 /v1/import-recipe reconcilia makeAhead->advance, bloquea img insegura y devuelve warnings', async () => {
  resetLimiters();
  const envAp = makeEnv(async () => ({
    response: JSON.stringify({
      title: 'Tosta de Ventresca y Pimiento',
      country: 'España',
      type: 'Canapés y tostas',
      activeMin: 10,
      totalMin: 15,
      diff: 'Fácil',
      baseUnits: 8,
      unitLabel: 'tostas',
      temp: 'Frío',
      makeAhead: true,
      noCook: true,
      img: 'javascript:alert(1)',
      ingredients: [{ amount: 8, unit: 'ud', orig: '8 rebanadas', name: 'pan de pueblo' }],
      steps: ['Monta el pimiento y la ventresca sobre el pan.']
    })
  }));

  const resAp = await worker.fetch(makeReq('/v1/import-recipe', {
    body: {
      collection: 'aperitivos',
      rawText: 'Tosta de ventresca y pimiento asado: 8 rebanadas de pan, ventresca de bonito y pimientos asados en tiras.'
    }
  }), envAp);
  assert.equal(resAp.status, 200);
  const apData = await resAp.json();
  assert.equal(apData.ok, true);
  assert.equal(apData.recipe.advance, 'Apto con antelación');
  assert.equal(apData.recipe.makeAhead, undefined);
  assert.equal(apData.recipe.baseUnits, 8);
  assert.equal(apData.recipe.unitLabel, 'tostas');
  assert.equal(apData.recipe.img, '');
  assert.ok(apData.warnings.length >= 2);
});

test('#5 /v1/semantic-search filtra IDs inexistentes y devuelve {ok:true, results, discardedIds}', async () => {
  resetLimiters();
  const env = makeEnv(async () => ({
    response: JSON.stringify({
      results: [
        { id: 2, collection: 'postres', reason: 'Cítrico, fresco y sin horno' },
        { id: 404, collection: 'postres', reason: 'No existe' }
      ]
    })
  }));
  const res = await worker.fetch(makeReq('/v1/semantic-search', {
    body: { query: 'algo cítrico y fresco sin horno', collection: 'all', catalog: SAMPLE_CATALOG }
  }), env);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.results.length, 1);
  assert.equal(data.results[0].id, 2);
  assert.deepEqual(data.discardedIds, [{ id: 404, collection: 'postres' }]);
});

test('#6 /v1/note-review devuelve {ok:true, mode, result, changes} con contrato recipe:{id,title,...}', async () => {
  resetLimiters();
  const env = makeEnv(async () => ({
    response: JSON.stringify({
      result: 'Reduce el azúcar a 70 g y hornea 23 minutos con calor arriba y abajo.',
      changes: ['Menos azúcar (70 g)', '23 min de horneado']
    })
  }));
  const res = await worker.fetch(makeReq('/v1/note-review', {
    body: {
      mode: 'clean',
      recipe: { id: 1, title: 'Kringel de Cardamomo', collection: 'postres' },
      note: 'la prox vez poner 70g azucar pq salio muy dulce y 23 min horno perfecto'
    }
  }), env);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.mode, 'clean');
  assert.match(data.result, /70 g/);
  assert.equal(data.changes.length, 2);
});

test('Maneja salida corrupta / no-JSON del modelo devolviendo 502 {ok:false} sin modo mock', async () => {
  resetLimiters();
  const env = makeEnv(async () => ({ response: 'Lo siento, no puedo devolver JSON hoy.' }));
  const res = await worker.fetch(makeReq('/v1/note-review', {
    body: { mode: 'clean', recipe: { id: 1, title: 'Kringel' }, note: 'Nota de prueba suficientemente larga' }
  }), env);
  assert.equal(res.status, 502);
  const data = await res.json();
  assert.equal(data.ok, false);
  assert.equal(data.code, 'invalid_model_output');
});

test('Rate limit por IP (429 + Retry-After) y cuota diaria global (429)', async () => {
  resetLimiters();
  const okPayload = { mode: 'clean', recipe: { id: 1, title: 'Kringel' }, note: 'Nota de prueba suficientemente larga' };
  const envLowIp = makeEnv(
    async () => ({ response: JSON.stringify({ result: 'Ok', changes: [] }) }),
    { RATE_LIMIT_PER_MIN: '2', DAILY_REQUEST_LIMIT: '100' }
  );

  const r1 = await worker.fetch(makeReq('/v1/note-review', { body: okPayload, ip: '203.0.113.5' }), envLowIp);
  const r2 = await worker.fetch(makeReq('/v1/note-review', { body: okPayload, ip: '203.0.113.5' }), envLowIp);
  const r3 = await worker.fetch(makeReq('/v1/note-review', { body: okPayload, ip: '203.0.113.5' }), envLowIp);
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.equal(r3.status, 429);
  assert.ok(Number(r3.headers.get('Retry-After')) >= 1);
  assert.equal((await r3.json()).code, 'rate_limited');

  resetLimiters();
  const envLowDay = makeEnv(
    async () => ({ response: JSON.stringify({ result: 'Ok', changes: [] }) }),
    { RATE_LIMIT_PER_MIN: '20', DAILY_REQUEST_LIMIT: '1' }
  );
  const d1 = await worker.fetch(makeReq('/v1/note-review', { body: okPayload, ip: '203.0.113.6' }), envLowDay);
  const d2 = await worker.fetch(makeReq('/v1/note-review', { body: okPayload, ip: '203.0.113.7' }), envLowDay);
  assert.equal(d1.status, 200);
  assert.equal(d2.status, 429);
  assert.equal((await d2.json()).code, 'daily_quota_exceeded');
});

test('CORS: Access-Control-Expose-Headers incluye Retry-After en preflight, 200 y 429 (ACAO nunca *)', async () => {
  resetLimiters();
  const pre = await worker.fetch(makeReq('/v1/chef-ask', { method: 'OPTIONS' }), makeEnv());
  assert.equal(pre.status, 204);
  assert.match(pre.headers.get('Access-Control-Expose-Headers') || '', /Retry-After/);

  const health = await worker.fetch(makeReq('/health', { method: 'GET' }), makeEnv());
  assert.equal(health.status, 200);
  assert.match(health.headers.get('Access-Control-Expose-Headers') || '', /Retry-After/);

  const okPayload = { mode: 'clean', recipe: { id: 1, title: 'Kringel' }, note: 'Nota de prueba suficientemente larga' };
  const envLow = makeEnv(
    async () => ({ response: JSON.stringify({ result: 'Ok', changes: [] }) }),
    { RATE_LIMIT_PER_MIN: '1' }
  );
  const ok = await worker.fetch(makeReq('/v1/note-review', { body: okPayload, ip: '203.0.113.50' }), envLow);
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('Access-Control-Expose-Headers') || '', /Retry-After/);
  const limited = await worker.fetch(makeReq('/v1/note-review', { body: okPayload, ip: '203.0.113.50' }), envLow);
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('Access-Control-Allow-Origin'), ORIGIN_OK);
  assert.notEqual(limited.headers.get('Access-Control-Allow-Origin'), '*');
  assert.match(limited.headers.get('Access-Control-Expose-Headers') || '', /Retry-After/);
  assert.ok(Number(limited.headers.get('Retry-After')) >= 1);

  // Origen no permitido: 403 sin cabeceras CORS (ni ACAO ni exposición)
  const bad = await worker.fetch(makeReq('/health', { method: 'GET', origin: ORIGIN_BAD }), makeEnv());
  assert.equal(bad.status, 403);
  assert.equal(bad.headers.get('Access-Control-Allow-Origin'), null);
  assert.equal(bad.headers.get('Access-Control-Expose-Headers'), null);
});

test('#1 /v1/chef-ask formatea ingredientes objeto (text o amount/unit/name) sin JSON.stringify', async () => {
  resetLimiters();
  let userMsg = '';
  const env = makeEnv(async (_model, opts) => {
    userMsg = opts.messages.find(m => m.role === 'user').content;
    return { response: JSON.stringify({ answer: 'Sí.', tips: [] }) };
  });
  const res = await worker.fetch(makeReq('/v1/chef-ask', {
    body: {
      question: '¿Puedo usar otro molde?',
      recipe: {
        id: 1, collection: 'postres', title: 'Kringel',
        ingredients: [
          { text: '500 g — harina de fuerza', amount: 500, unit: 'g', name: 'harina de fuerza' },
          { amount: 250, unit: 'ml', name: 'leche' },
          '2 huevos'
        ],
        steps: ['Mezcla.']
      }
    }
  }), env);
  assert.equal(res.status, 200);
  assert.ok(userMsg.includes('- 500 g — harina de fuerza'));
  assert.ok(userMsg.includes('- 250 ml leche'));
  assert.ok(userMsg.includes('- 2 huevos'));
  assert.ok(!userMsg.includes('{"'));
  assert.ok(!userMsg.includes('"name"'));
});

test('#2 /v1/menu-plan usa prompt sin forzar guests=6 cuando se omite', async () => {
  resetLimiters();
  let userPrompt = '';
  const env = makeEnv(async (_model, opts) => {
    userPrompt = opts.messages.find(m => m.role === 'user').content;
    return { response: JSON.stringify({ summary: 'Ok', items: [{ id: 5, collection: 'aperitivos', reason: 'Frío' }] }) };
  });
  const a = await worker.fetch(makeReq('/v1/menu-plan', { body: { prompt: 'Picoteo frío variado', catalog: SAMPLE_CATALOG } }), env);
  assert.equal(a.status, 200);
  assert.equal((await a.json()).ok, true);
  assert.ok(userPrompt.includes('Picoteo frío variado'));
  assert.ok(userPrompt.includes('Comensales: no especificado'));
});

test('#3 y #6 normalizan alias heredados (quantity/recipes, suggestion/highlights) al contrato qty/fromRecipes y result/changes', async () => {
  resetLimiters();
  const shop = await worker.fetch(makeReq('/v1/shopping-list', {
    body: {
      recipes: [
        { id: 1, collection: 'aperitivos', title: 'Bruschetta', ingredients: ['aceite'] },
        { id: 5, collection: 'aperitivos', title: 'Hummus', ingredients: ['aceite'] }
      ]
    }
  }), makeEnv(async () => ({ response: JSON.stringify({ aisles: [{ name: 'Despensa', items: [{ item: 'aceite', quantity: '90 ml', recipes: ['Bruschetta'] }] }] }) })));
  assert.equal(shop.status, 200);
  const sd = await shop.json();
  assert.equal(sd.ok, true);
  assert.equal(sd.aisles[0].items[0].qty, '90 ml');
  assert.deepEqual(sd.aisles[0].items[0].fromRecipes, ['Bruschetta']);
  assert.equal(sd.aisles[0].items[0].quantity, undefined);

  const note = await worker.fetch(makeReq('/v1/note-review', {
    body: { mode: 'variant', recipe: { id: 1, title: 'Kringel' }, note: 'Nota de prueba suficientemente larga' }
  }), makeEnv(async () => ({ response: JSON.stringify({ suggestion: 'Prueba con naranja.', highlights: ['Toque cítrico'] }) })));
  assert.equal(note.status, 200);
  const nd = await note.json();
  assert.deepEqual(nd, { ok: true, mode: 'variant', result: 'Prueba con naranja.', changes: ['Toque cítrico'] });
});


/* ═══════════════════════════════════════════════════════════════════════
 * Tests unitarios de la ronda 2 de auditoría (P0 / P1 / P2)
 * ═══════════════════════════════════════════════════════════════════════ */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { readJsonWithLimit } from '../src/index.js';
import { ENDPOINT_LIMITS, normalizeMakeAhead, normalizeImportedRecipe, extractJsonFromModel } from '../src/validation.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');

function loadAiClientInVm() {
  const code = fs.readFileSync(path.join(REPO_ROOT, 'ai-client.js'), 'utf8');
  const storage = new Map();
  const sandbox = {
    window: {},
    document: {
      querySelector: () => null,
      addEventListener: () => {},
      body: { contains: () => false, appendChild: () => {}, style: {} }
    },
    localStorage: {
      getItem: k => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: k => storage.delete(k)
    },
    URL,
    console
  };
  sandbox.window.addEventListener = () => {};
  vm.runInNewContext(code, sandbox);
  return sandbox.window.RecetarioAI;
}

test('R2-1: catálogo real de 220 recetas (8 JSON) pesa bajo maxBytes de #2 y #5 y pasa 200 con collection="all"', async () => {
  resetLimiters();
  const AI = loadAiClientInVm();
  const postresFiles = [1, 2, 3, 4].map(n => path.join(REPO_ROOT, `data/postres/recetas_${n}.json`));
  const aperFiles = [1, 2, 3, 4].map(n => path.join(REPO_ROOT, `data/aperitivos/aperitivos_${n}.json`));
  const all = [];
  for (const f of postresFiles) {
    for (const r of JSON.parse(fs.readFileSync(f, 'utf8'))) all.push({ ...r, collection: 'postres' });
  }
  for (const f of aperFiles) {
    for (const r of JSON.parse(fs.readFileSync(f, 'utf8'))) all.push({ ...r, collection: 'aperitivos' });
  }
  assert.equal(all.length, 220);

  const catalog = AI.buildCompactCatalog(all, 'postres');
  assert.equal(catalog.length, 220);

  const menuPayload = JSON.stringify({
    prompt: 'Cena informal para 8 personas con picoteo sin horno y un postre de chocolate',
    collection: 'all',
    guests: 8,
    catalog
  });
  const searchPayload = JSON.stringify({
    query: 'algo fresco con cítricos para después de comer',
    collection: 'all',
    catalog
  });
  const menuBytes = Buffer.byteLength(menuPayload, 'utf8');
  const searchBytes = Buffer.byteLength(searchPayload, 'utf8');

  assert.ok(menuBytes < ENDPOINT_LIMITS['/v1/menu-plan'].maxBytes, `menu-plan ${menuBytes} >= ${ENDPOINT_LIMITS['/v1/menu-plan'].maxBytes}`);
  assert.ok(searchBytes < ENDPOINT_LIMITS['/v1/semantic-search'].maxBytes, `semantic-search ${searchBytes} >= ${ENDPOINT_LIMITS['/v1/semantic-search'].maxBytes}`);

  const env = makeEnv(async () => ({
    response: JSON.stringify({
      summary: 'Menú completo',
      items: [
        { id: 1, collection: 'aperitivos', suggestedUnits: 16, reason: 'Bocado inicial' },
        { id: 1, collection: 'postres', reason: 'Postre clásico' }
      ]
    })
  }));
  const res = await worker.fetch(makeReq('/v1/menu-plan', { body: JSON.parse(menuPayload) }), env);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.items.length, 2);
});

test('R2-2: #1 /v1/chef-ask propaga scaleFactor y subs al prompt del modelo', async () => {
  resetLimiters();
  let userMsg = '';
  const env = makeEnv(async (_m, opts) => {
    userMsg = opts.messages.find(m => m.role === 'user').content;
    return { response: JSON.stringify({ answer: 'Usa molde de 26 cm.', tips: [] }) };
  });
  const res = await worker.fetch(makeReq('/v1/chef-ask', {
    body: {
      question: '¿Qué molde uso para esta cantidad?',
      recipe: {
        id: 1,
        collection: 'postres',
        title: 'Kringel Estonia',
        yieldText: '2x la receta base',
        scaleFactor: 2,
        ingredients: [{ text: '600 g — harina de fuerza', amount: 600, unit: 'g', name: 'harina de fuerza' }],
        steps: ['Amasa y hornea.'],
        subs: 'Puedes usar mantequilla sin lactosa o margarina.'
      }
    }
  }), env);
  assert.equal(res.status, 200);
  assert.ok(userMsg.includes('(escala 2x)'), `expected escala 2x in: ${userMsg}`);
  assert.ok(userMsg.includes('Sustituciones: Puedes usar mantequilla sin lactosa o margarina.'));
});

test('R2-3: error upstream 4006 y 3036 se mapean a 429 daily_quota_exceeded; 503 y 502 upstream no queman cuota', async () => {
  resetLimiters();
  const baseBody = {
    question: '¿Temperatura del horno?',
    recipe: { id: 1, collection: 'postres', title: 'Tarta', ingredients: ['100 g harina'], steps: ['Hornear.'] }
  };

  // 1) 503 sin binding env.AI NO debe consumir cuota diaria (con DAILY_REQUEST_LIMIT=1)
  const envNoAi = { ALLOWED_ORIGINS: ORIGIN_OK, DAILY_REQUEST_LIMIT: '1', RATE_LIMIT_PER_MIN: '10' };
  const r503 = await worker.fetch(makeReq('/v1/chef-ask', { body: baseBody }), envNoAi);
  assert.equal(r503.status, 503);
  assert.equal((await r503.json()).code, 'ai_not_configured');

  // 2) 502 por fallo upstream tampoco debe consumir la cuota diaria
  const env502 = {
    ALLOWED_ORIGINS: ORIGIN_OK,
    DAILY_REQUEST_LIMIT: '1',
    RATE_LIMIT_PER_MIN: '10',
    AI: { run: async () => { throw new Error('temporary network glitch'); } }
  };
  const r502 = await worker.fetch(makeReq('/v1/chef-ask', { body: baseBody }), env502);
  assert.equal(r502.status, 502);
  assert.equal((await r502.json()).code, 'upstream_ai_error');

  // 3) Error upstream 4006 -> 429 daily_quota_exceeded con Retry-After
  const env4006 = {
    ALLOWED_ORIGINS: ORIGIN_OK,
    DAILY_REQUEST_LIMIT: '1',
    RATE_LIMIT_PER_MIN: '10',
    AI: { run: async () => { const e = new Error('Daily neurons limit exceeded (4006)'); e.code = 4006; throw e; } }
  };
  const r4006 = await worker.fetch(makeReq('/v1/chef-ask', { body: baseBody }), env4006);
  assert.equal(r4006.status, 429);
  assert.ok(Number(r4006.headers.get('Retry-After')) > 0);
  assert.equal((await r4006.json()).code, 'daily_quota_exceeded');

  // 4) Error oficial actual 3036 -> 429 daily_quota_exceeded
  const env3036 = {
    ALLOWED_ORIGINS: ORIGIN_OK,
    DAILY_REQUEST_LIMIT: '1',
    RATE_LIMIT_PER_MIN: '10',
    AI: { run: async () => { const e = new Error('3036: You have used up your daily free allocation of 10,000 neurons.'); e.code = 3036; throw e; } }
  };
  const r3036 = await worker.fetch(makeReq('/v1/chef-ask', { body: baseBody }), env3036);
  assert.equal(r3036.status, 429);
  assert.equal((await r3036.json()).code, 'daily_quota_exceeded');

  // 5) Y como ni 503 ni 502 ni 4006/3036 quemaron cuota, una llamada válida aún pasa con DAILY_REQUEST_LIMIT=1
  const envOk = {
    ALLOWED_ORIGINS: ORIGIN_OK,
    DAILY_REQUEST_LIMIT: '1',
    RATE_LIMIT_PER_MIN: '10',
    AI: { run: async () => ({ response: JSON.stringify({ answer: '180 °C.', tips: [] }) }) }
  };
  const rOk = await worker.fetch(makeReq('/v1/chef-ask', { body: baseBody }), envOk);
  assert.equal(rOk.status, 200);
  // La siguiente ya sí choca con la cuota diaria de 1
  const rAfter = await worker.fetch(makeReq('/v1/chef-ask', { body: baseBody }), envOk);
  assert.equal(rAfter.status, 429);
  assert.equal((await rAfter.json()).code, 'daily_quota_exceeded');
});

test('R2-4: makeAhead con negaciones ("sin antelación", "no se puede antes", "imposible") -> "Al momento"', () => {
  const AI = loadAiClientInVm();
  for (const neg of ['sin antelación', 'no se puede antes', 'imposible preparar antes', 'No, al momento']) {
    assert.equal(normalizeMakeAhead(neg), 'Al momento', `Worker falló con: ${neg}`);
    assert.equal(AI.reconcileAdvance({ makeAhead: neg }), 'Al momento', `Cliente falló con: ${neg}`);
  }
  for (const pos of ['sí, la víspera', 'Si, con antelación', 'true', true]) {
    assert.equal(normalizeMakeAhead(pos), 'Apto con antelación', `Worker falló con: ${pos}`);
    assert.equal(AI.reconcileAdvance({ makeAhead: pos }), 'Apto con antelación', `Cliente falló con: ${pos}`);
  }
});

test('R2-5: #3 /v1/shopping-list rechaza [recetaValida, null] con 400', async () => {
  resetLimiters();
  const env = makeEnv(async () => ({ response: '{}' }));
  const res = await worker.fetch(makeReq('/v1/shopping-list', {
    body: {
      recipes: [
        { id: 1, collection: 'postres', title: 'Tarta', ingredients: ['200 g harina'] },
        null
      ]
    }
  }), env);
  assert.equal(res.status, 400);
  assert.equal((await res.json()).code, 'validation_error');

  // Dos recetas válidas + un null extra: antes se descartaba el null en silencio y devolvía 200.
  let aiCalls = 0;
  const envExtra = makeEnv(async () => {
    aiCalls += 1;
    return { response: JSON.stringify({ aisles: [], optimizations: [] }) };
  });
  const resExtra = await worker.fetch(makeReq('/v1/shopping-list', {
    body: {
      recipes: [
        { id: 1, collection: 'postres', title: 'Tarta', ingredients: ['200 g harina'] },
        { id: 2, collection: 'postres', title: 'Flan', ingredients: ['500 ml leche'] },
        null
      ]
    }
  }), envExtra);
  assert.equal(resExtra.status, 400);
  const extraData = await resExtra.json();
  assert.equal(extraData.ok, false);
  assert.equal(extraData.code, 'validation_error');
  assert.match(extraData.error, /objeto válido/);
  assert.equal(aiCalls, 0, 'No debe llamarse al modelo con elementos inválidos');

  // Cinco recetas válidas + un null (6 elementos) también se rechaza.
  const five = [1, 2, 3, 4, 5].map(id => ({ id, collection: 'postres', title: `Receta ${id}`, ingredients: ['100 g azúcar'] }));
  const resSix = await worker.fetch(makeReq('/v1/shopping-list', { body: { recipes: [...five, null] } }), envExtra);
  assert.equal(resSix.status, 400);
  assert.equal((await resSix.json()).code, 'validation_error');
  assert.equal(aiCalls, 0);
});

test('R2-6: cleanUrl rechaza http://evil.test y acepta http://localhost:8080, http://127.0.0.1:8085 y https://', () => {
  const AI = loadAiClientInVm();
  assert.equal(AI.cleanUrl('http://evil.test'), '');
  assert.equal(AI.cleanUrl('http://evil.test/api'), '');
  assert.equal(AI.cleanUrl('javascript:alert(1)'), '');
  assert.equal(AI.cleanUrl('http://localhost:8080/'), 'http://localhost:8080');
  assert.equal(AI.cleanUrl('http://127.0.0.1:8085/'), 'http://127.0.0.1:8085');
  assert.equal(AI.cleanUrl('https://recetario-ai.example.workers.dev/?x=1#y'), 'https://recetario-ai.example.workers.dev');
});

test('R2-7: readJsonWithLimit corta en streaming peticiones chunked oversize sin Content-Length', async () => {
  let chunksPulled = 0;
  let canceled = false;
  const stream = new ReadableStream({
    pull(controller) {
      chunksPulled += 1;
      controller.enqueue(new Uint8Array(600).fill(97)); // 'a' * 600
      if (chunksPulled >= 20) controller.close();
    },
    cancel() {
      canceled = true;
    }
  });
  const req = new Request('https://worker.test/v1/chef-ask', {
    method: 'POST',
    body: stream,
    duplex: 'half'
  });
  const out = await readJsonWithLimit(req, 1000);
  assert.equal(out.status, 413);
  assert.equal(out.code, 'payload_too_large');
  assert.ok(canceled, 'El ReadableStream debe cancelarse al superar maxBytes');
  assert.ok(chunksPulled <= 3, `No debe leer todo el stream (leyó ${chunksPulled} chunks)`);
});

test('R2-8: #6 /v1/note-review devuelve 400 ante mode inválido', async () => {
  resetLimiters();
  const env = makeEnv(async () => ({ response: '{}' }));
  const res = await worker.fetch(makeReq('/v1/note-review', {
    body: { mode: 'invalid_mode', recipe: { id: 1, title: 'Tarta' }, note: 'Subir 5 minutos el horno.' }
  }), env);
  assert.equal(res.status, 400);
  assert.equal((await res.json()).code, 'validation_error');
});

test('R2-9: #4 import-recipe recalcula timeCat incoherente con totalMin y avisa; detecta salida truncada', () => {
  const res = normalizeImportedRecipe({
    title: 'Bocado rápido',
    type: 'Canapés y tostas',
    activeMin: 10,
    totalMin: 12,
    timeCat: 'long',
    ingredients: [{ amount: 12.345, unit: 'g', orig: '', name: 'queso' }],
    steps: ['Montar y servir.']
  }, 'aperitivos', 101);
  assert.equal(res.recipe.timeCat, 'fast');
  assert.equal(res.recipe.ingredients[0].amount, 12.35);
  assert.ok(res.warnings.some(w => w.includes('timeCat')));
  assert.throws(
    () => extractJsonFromModel({ response: '{"title":"Cortado', finish_reason: 'length' }),
    (err) => err?.code === 'model_output_truncated'
  );
});

test('R3-1: extractJsonFromModel detecta finish_reason=length, stop_reason=max_tokens, JSON abierto, valla sin cerrar y razonamiento Gemma 4', () => {
  assert.throws(
    () => extractJsonFromModel({ response: '{"answer":"cortado', finish_reason: 'length' }),
    (err) => err?.code === 'model_output_truncated'
  );
  assert.throws(
    () => extractJsonFromModel({ response: 'texto sin json', stop_reason: 'max_tokens' }),
    (err) => err?.code === 'model_output_truncated'
  );
  assert.throws(
    () => extractJsonFromModel({ choices: [{ message: { content: '{"answer":' }, finish_reason: 'length' }] }),
    (err) => err?.code === 'model_output_truncated'
  );
  assert.throws(
    () => extractJsonFromModel('{"answer":"sin cierre"'),
    (err) => err?.code === 'model_output_truncated'
  );
  assert.throws(
    () => extractJsonFromModel('```json\n{"answer":"valla abierta"'),
    (err) => err?.code === 'model_output_truncated'
  );
  // Gemma 4 OpenAI-compatible choices[0].message.content con bloque de pensamiento
  const parsed = extractJsonFromModel({
    choices: [{ message: { content: '<thought>pensando en silencio</thought>{"answer":"ok","tips":[]}' }, finish_reason: 'stop' }]
  });
  assert.equal(parsed.answer, 'ok');
  // Contenido vacío tras razonamiento -> model_output_truncated
  assert.throws(
    () => extractJsonFromModel({
      choices: [{ message: { content: '', reasoning_content: 'gastó todos los tokens pensando' }, finish_reason: 'length' }]
    }),
    (err) => err?.code === 'model_output_truncated'
  );
});

test('R3-2: #4 normalizeImportedRecipe normaliza advance sin tilde con warning y maxBytes=/v1/import-recipe es 24576', () => {
  assert.equal(ENDPOINT_LIMITS['/v1/import-recipe'].maxBytes, 24576);
  const res = normalizeImportedRecipe({
    title: 'Croquetas de jamón',
    type: 'Croquetas y fritos',
    activeMin: 35,
    totalMin: 60,
    timeCat: 'long',
    advance: 'Apto con antelacion',
    ingredients: [{ amount: 200, unit: 'g', orig: '', name: 'jamón' }],
    steps: ['Preparar bechamel, enfriar y freír.']
  }, 'aperitivos', 102);
  assert.equal(res.recipe.advance, 'Apto con antelación');
  assert.ok(res.warnings.some(w => w.includes('advance') && w.includes('normalizado')));
});

test('R3-3: 502 post-inferencia (invalid_model_output, model_output_truncated, no_valid_ids) registran cuota/IP y usan result.usage', async () => {
  // estimateNeurons usa tokens reales de result.usage cuando existen
  const realNeurons = estimateNeurons([{ role: 'user', content: 'hola' }], 350, { prompt_tokens: 100000, completion_tokens: 50000 });
  // (0.1 * 9091) + (0.05 * 27273) = 909.1 + 1363.65 = 2272.75 -> 2273
  assert.equal(realNeurons, 2273);

  // 1) invalid_model_output consume 1 petición diaria y bloquea la siguiente con DAILY_REQUEST_LIMIT=1
  resetLimiters();
  const envInvalid = makeEnv(async () => ({
    response: 'no es json',
    usage: { prompt_tokens: 100, completion_tokens: 50 }
  }), { DAILY_REQUEST_LIMIT: '1' });
  const r1 = await worker.fetch(makeReq('/v1/chef-ask', {
    body: { question: '¿A qué temperatura horneo?', recipe: { id: 1, title: 'Flan', collection: 'postres', ingredients: ['500 ml leche', '4 huevos'], steps: ['Hornear al baño maría'] } }
  }), envInvalid);
  assert.equal(r1.status, 502);
  assert.equal((await r1.json()).code, 'invalid_model_output');

  const r1Next = await worker.fetch(makeReq('/v1/chef-ask', {
    body: { question: '¿A qué temperatura horneo?', recipe: { id: 1, title: 'Flan', collection: 'postres', ingredients: ['500 ml leche', '4 huevos'], steps: ['Hornear al baño maría'] } }
  }), envInvalid);
  assert.equal(r1Next.status, 429);
  assert.equal((await r1Next.json()).code, 'daily_quota_exceeded');

  // 2) model_output_truncated consume Neurons reales (result.usage) y agota DAILY_NEURON_BUDGET
  resetLimiters();
  const envTrunc = makeEnv(async () => ({
    response: '{"answer":"cortado',
    finish_reason: 'length',
    usage: { prompt_tokens: 100000, completion_tokens: 50000 }
  }), { DAILY_NEURON_BUDGET: '2000', DAILY_REQUEST_LIMIT: '10' });
  const r2 = await worker.fetch(makeReq('/v1/chef-ask', {
    body: { question: '¿A qué temperatura horneo?', recipe: { id: 1, title: 'Flan', collection: 'postres', ingredients: ['500 ml leche', '4 huevos'], steps: ['Hornear al baño maría'] } }
  }), envTrunc);
  assert.equal(r2.status, 502);
  assert.equal((await r2.json()).code, 'model_output_truncated');

  const r2Next = await worker.fetch(makeReq('/v1/chef-ask', {
    body: { question: '¿A qué temperatura horneo?', recipe: { id: 1, title: 'Flan', collection: 'postres', ingredients: ['500 ml leche', '4 huevos'], steps: ['Hornear al baño maría'] } }
  }), envTrunc);
  assert.equal(r2Next.status, 429);
  assert.equal((await r2Next.json()).code, 'daily_quota_exceeded');

  // 3) no_valid_ids también registra el intento en el rate-limit por IP
  resetLimiters();
  const envNoIds = makeEnv(async () => ({
    choices: [{ message: { content: JSON.stringify({ summary: 'Menú', items: [{ id: 9999, collection: 'postres', reason: 'inventada' }] }) } }],
    usage: { prompt_tokens: 200, completion_tokens: 80 }
  }), { RATE_LIMIT_PER_MIN: '1', DAILY_REQUEST_LIMIT: '10' });
  const r3 = await worker.fetch(makeReq('/v1/menu-plan', {
    body: {
      prompt: 'Cena',
      collection: 'postres',
      catalog: [{ id: 1, collection: 'postres', title: 'Tarta de queso', type: 'Tartas' }]
    }
  }), envNoIds);
  assert.equal(r3.status, 502);
  assert.equal((await r3.json()).code, 'no_valid_ids');

  const r3Next = await worker.fetch(makeReq('/v1/menu-plan', {
    body: {
      prompt: 'Cena',
      collection: 'postres',
      catalog: [{ id: 1, collection: 'postres', title: 'Tarta de queso', type: 'Tartas' }]
    }
  }), envNoIds);
  assert.equal(r3Next.status, 429);
  assert.equal((await r3Next.json()).code, 'rate_limited');
});

test('R3-4: Gemma 4 recibe chat_template_kwargs.enable_thinking=false en env.AI.run', async () => {
  resetLimiters();
  let capturedParams = null;
  const env = makeEnv(async (_model, params) => {
    capturedParams = params;
    return {
      choices: [{ message: { content: JSON.stringify({ answer: '180 °C', tips: [] }) } }],
      usage: { prompt_tokens: 120, completion_tokens: 30 }
    };
  });
  const res = await worker.fetch(makeReq('/v1/chef-ask', {
    body: { question: '¿A qué temperatura horneo?', recipe: { id: 1, title: 'Flan', collection: 'postres', ingredients: ['500 ml leche', '4 huevos'], steps: ['Hornear al baño maría'] } }
  }), env);
  assert.equal(res.status, 200);
  assert.deepEqual(capturedParams?.chat_template_kwargs, { enable_thinking: false });
});

test('R4-1: si RATE_LIMIT_KV.put falla, una llamada válida sigue devolviendo 200 {ok:true} sin falso 502 ni doble escritura', async () => {
  resetLimiters();
  const store = new Map();
  let putCalls = 0;
  const kv = {
    get: async (k) => (store.has(k) ? store.get(k) : null),
    put: async () => {
      putCalls += 1;
      const e = new Error('KV PUT failed: daily write limit exceeded');
      e.name = 'KVError';
      throw e;
    }
  };
  const logged = [];
  const origError = console.error;
  console.error = (...args) => { logged.push(args); };
  try {
    const env = makeEnv(
      async () => ({ response: JSON.stringify({ answer: '180 °C.', tips: [] }) }),
      { RATE_LIMIT_KV: kv }
    );
    const res = await worker.fetch(makeReq('/v1/chef-ask', {
      body: {
        question: '¿Temperatura del horno?',
        recipe: { id: 1, collection: 'postres', title: 'Tarta', ingredients: ['100 g harina'], steps: ['Hornear.'] }
      }
    }), env);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.answer, '180 °C.');
  } finally {
    console.error = origError;
  }
  // Las 3 escrituras (día, Neurons, IP) se intentan una sola vez: no hay segunda llamada desde el catch principal.
  assert.equal(putCalls, 3);
  const quotaLogs = logged.filter(a => a[0] === '[recetario-ai] quota persist error');
  assert.equal(quotaLogs.length, 1);
  assert.deepEqual(quotaLogs[0][1], { errorName: 'KVError' });
  assert.equal(logged.filter(a => a[0] === '[recetario-ai] upstream error').length, 0);
});
