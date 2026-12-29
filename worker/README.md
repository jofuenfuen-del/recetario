# Gran Recetario Editorial · Cloudflare Workers AI

Worker puente stateless (sin D1 ni R2) para las 6 funciones de IA del Gran Recetario Editorial, diseñado para respetar el plan gratuito de **Cloudflare Workers AI (10.000 Neurons/día, con reinicio a las 00:00 UTC)**.

## Modelo y cuota en Neurons
- **Modelo por defecto:** `@cf/google/gemma-4-26b-a4b-it` (verificado activo en el catálogo oficial de Workers AI; `@cf/meta/llama-3.1-8b-instruct` y `@cf/meta/llama-3.1-8b-instruct-fp8-fast` figuran como deprecados/retirados). Alternativa ultracompacta de menor consumo: `@cf/ibm-granite/granite-4.0-h-micro`.
- **Presupuesto diario:** `DAILY_NEURON_BUDGET=8500` Neurons/día (margen bajo los 10.000 Neurons gratuitos) y `DAILY_REQUEST_LIMIT=250` consultas/día.
- **Rate-limit por IP:** `RATE_LIMIT_PER_MIN=20` usando exclusivamente la cabecera `CF-Connecting-IP` (sin fallback falseable a `X-Forwarded-For`).
- **Errores de infraestructura vs. post-inferencia:** la existencia del binding `env.AI` (`503`) se comprueba antes de consultar la cuota y ni `503` ni los fallos upstream previos a la respuesta (`upstream_ai_error`) descuentan cuota. Los `502` post-inferencia (`invalid_model_output`, `model_output_truncated`, `no_valid_ids`) sí registran el intento en el rate-limit por IP y en el presupuesto de Neurons (usando `result.usage` cuando Workers AI devuelve tokens reales). En Gemma 4 se envía `chat_template_kwargs: { enable_thinking: false }` para evitar que el razonamiento interno consuma `max_tokens`.

## Endpoints
- `GET /health` — Estado, modelo activo y límites públicos (sin secretos).
- `POST /v1/chef-ask` — Asistente de cocina con receta escalada (#1).
- `POST /v1/menu-plan` — Generador de menús y picoteo anclado a IDs reales (#2).
- `POST /v1/shopping-list` — Lista de la compra consolidada por pasillos (#3).
- `POST /v1/import-recipe` — Adaptador de texto externo al JSON del recetario (#4).
- `POST /v1/semantic-search` — Búsqueda semántica / por «antojo» anclada a IDs reales (#5).
- `POST /v1/note-review` — Revisión bajo demanda de notas personales (#6).

## Códigos de respuesta
- `200` — Respuesta JSON válida y anclada a IDs reales.
- `400` — JSON malformado, campo `model` enviado por el cliente o error de validación.
- `403` — Origen (`Origin`) fuera de `ALLOWED_ORIGINS`.
- `404` — Ruta o endpoint no encontrado (`not_found`).
- `405` — Método HTTP no permitido (`method_not_allowed`, se requiere `POST` en `/v1/*`).
- `413` — Cuerpo demasiado grande (cortado en streaming al superar `maxBytes`).
- `429` — Rate-limit por IP (`rate_limited`) o cuota diaria / Neurons agotados (`daily_quota_exceeded`, incluido el error upstream `3036`/`4006` de Cloudflare), con cabecera `Retry-After` expuesta en CORS.
- `502` — Error upstream de Workers AI o respuesta truncada / JSON inválido del modelo (sin modo mock).
- `503` — Binding `env.AI` no configurado.

## Notas de seguridad, CORS y KV
- **CORS:** `Vary: Origin` en todas las respuestas; nunca se usa `*`. Si incrustas la web en **Google Sites** dentro de un `iframe` con sandbox, el navegador puede enviar `Origin: null`: evita depender de `Origin: null` (no es seguro incluirlo en `ALLOWED_ORIGINS`); sirve el recetario en GitHub Pages, Cloudflare Pages o tu Raspberry Pi por HTTPS.
- **Cliente (`ai-client.js`):** solo acepta URLs `https://` para el Worker, salvo `http://localhost` y `http://127.0.0.1` en desarrollo local.
- **`RATE_LIMIT_KV` (opcional):** el patrón `get`/`put` en KV no es atómico (puede haber carreras leves bajo tráfico concurrente) y consume lecturas + escrituras por consulta válida (3 lecturas + 3 escrituras al registrar peticiones, Neurons e IP).

## Despliegue rápido
1. Edita `wrangler.toml` y fija `ALLOWED_ORIGINS` con los orígenes reales donde sirves el frontend estático (por ejemplo, `https://tu-usuario.github.io`).
2. Verifica en `developers.cloudflare.com/workers-ai/models/` que el modelo en `AI_MODEL` sigue activo en tu cuenta.
3. Ejecuta:
   ```bash
   npx wrangler login
   npx wrangler deploy
   ```
4. Copia la URL HTTPS del Worker en `<meta name="recetario-ai-url" content="https://...">` de `index.html`, `postres.html` y `aperitivos.html` (o configúrala en «Ajustes de IA»).

## Tests locales
```bash
npm test
```
