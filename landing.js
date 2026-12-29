(function () {
  const COLLECTIONS = window.RECETARIOS || [];
  const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const FINE_POINTER = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  const DATA_BY_COL = {};
  let ALL_INDEX = [];
  let favFilter = 'all';
  let lastFavsTriggerEl = null;

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function loadFavs(key) {
    try {
      const arr = JSON.parse(localStorage.getItem(key) || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }

  function getTotalFavCount() {
    return COLLECTIONS.reduce((sum, col) => sum + loadFavs(col.storage.favsKey).length, 0);
  }

  function updateGlobalFavBadge() {
    const count = getTotalFavCount();
    const el = document.getElementById('globalFavCount');
    if (el) el.textContent = count;
  }

  function animateCounter(el, target) {
    if (!el) return;
    if (REDUCED_MOTION || target === 0) {
      el.textContent = String(target);
      return;
    }
    const duration = 900;
    const start = performance.now();
    function tick(now) {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      el.textContent = String(Math.round(target * eased));
      if (t < 1) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  function pickDeckItems(recipes, fallbackLabels) {
    if (recipes.length >= 3) {
      // Elegir 3 recetas variadas de distintos tipos
      const seen = new Set();
      const picks = [];
      for (const r of recipes) {
        if (!seen.has(r.type)) {
          seen.add(r.type);
          picks.push(r);
        }
        if (picks.length === 3) break;
      }
      while (picks.length < 3) picks.push(recipes[picks.length]);
      return picks;
    }
    return fallbackLabels.slice(0, 3).map(lbl => ({ title: lbl, img: '' }));
  }

  function renderPortals() {
    const grid = document.getElementById('portalGrid');
    if (!grid) return;

    const cardsHtml = COLLECTIONS.map((col, idx) => {
      const recipes = DATA_BY_COL[col.id] || [];
      const countries = new Set(recipes.map(r => r.country).filter(Boolean)).size;
      const favCount = loadFavs(col.storage.favsKey).length;
      const deck = pickDeckItems(recipes, col.categories.slice(0, 3));

      const statusText = recipes.length > 0
        ? `${recipes.length} recetas · ${countries} ${countries === 1 ? 'país' : 'países'}${favCount > 0 ? ` · ${favCount} ♥` : ''}`
        : `Pendiente de subir datos JSON`;

      const sheetsHtml = deck.map((item, sIdx) => {
        if (item.img) {
          return `
            <div class="mini-sheet mini-sheet-${sIdx + 1}">
              <img src="${escapeHtml(item.img)}" referrerpolicy="no-referrer" alt="" loading="lazy" onerror="this.remove();this.parentElement.classList.add('mini-sheet-fallback');">
              <span>${escapeHtml(item.title)}</span>
            </div>`;
        }
        return `
          <div class="mini-sheet mini-sheet-${sIdx + 1} mini-sheet-fallback">
            <span>${escapeHtml(item.title)}</span>
          </div>`;
      }).join('');

      return `
        <a
          class="portal-card"
          href="${escapeHtml(col.href)}"
          data-mood-trigger="${escapeHtml(col.theme)}"
          data-cursor="ABRIR"
          style="--card-accent:${escapeHtml(col.accent)};--card-soft:${escapeHtml(col.accentSoft)};--delay:${260 + idx * 140}ms;"
        >
          <div class="portal-sheen" aria-hidden="true"></div>

          <div class="portal-top">
            <span class="portal-index tabular">${escapeHtml(col.orderNumber)} / ${String(COLLECTIONS.length).padStart(2, '0')}</span>
            <span class="portal-badge">${escapeHtml(col.badge)}</span>
          </div>

          <div class="portal-visual" aria-hidden="true">
            <div class="mini-deck">${sheetsHtml}</div>
          </div>

          <div class="portal-bottom">
            <h2 class="portal-title">${escapeHtml(col.title)}</h2>
            <p class="portal-desc">${escapeHtml(col.description)}</p>
            <div class="portal-meta tabular">
              <span>${escapeHtml(statusText)}</span>
              <span class="portal-arrow" aria-hidden="true">→</span>
            </div>
          </div>
        </a>`;
    }).join('');

    const nextNum = String(COLLECTIONS.length + 1).padStart(2, '0');
    const ghostHtml = `
      <div class="portal-ghost">
        <div>
          <strong class="tabular">${nextNum} · Espacio reservado para nuevos recetarios</strong>
          <p>Estructura preparada para añadir ensaladas, platos de cuchara, salsas o bebidas editando únicamente <code>collections.js</code>.</p>
        </div>
        <span class="col-pill" style="color:var(--text-muted);">${COLLECTIONS.length} activos</span>
      </div>`;

    grid.innerHTML = cardsHtml + ghostHtml;
    bindPortalInteractions();
  }

  function renderMarquee() {
    const track = document.getElementById('marqueeTrack');
    if (!track) return;

    const terms = new Set();
    ALL_INDEX.forEach(r => {
      if (r.country) terms.add(r.country);
      if (r.type) terms.add(r.type);
    });

    if (terms.size === 0) {
      ['Postres', 'Tartas', 'Canapés', 'Pinchos', 'Dips y patés', 'Bocados calientes', 'España', 'Japón', 'Francia', 'Estonia', 'Italia', 'México']
        .forEach(t => terms.add(t));
    }

    const list = [...terms].slice(0, 22);
    const chunk = list.map(t => `<span class="marquee-item">${escapeHtml(t)}</span>`).join('');
    // Duplicar pista para desplazamiento infinito sin salto
    track.innerHTML = chunk + chunk;
  }

  function bindPortalInteractions() {
    const body = document.body;
    const halo = document.getElementById('cursorHalo');
    const cursorLabel = halo ? halo.querySelector('.cursor-label') : null;

    document.querySelectorAll('.portal-card').forEach(card => {
      const mood = card.dataset.moodTrigger;

      const enterMood = () => body.setAttribute('data-mood', mood);
      const leaveMood = () => body.removeAttribute('data-mood');

      card.addEventListener('mouseenter', () => {
        enterMood();
        if (cursorLabel) cursorLabel.textContent = card.dataset.cursor || 'ABRIR';
        if (halo) halo.classList.add('is-active');
      });
      card.addEventListener('focusin', enterMood);
      card.addEventListener('mouseleave', () => {
        leaveMood();
        card.style.setProperty('--rx', '0deg');
        card.style.setProperty('--ry', '0deg');
        if (halo) halo.classList.remove('is-active');
      });
      card.addEventListener('focusout', leaveMood);

      if (FINE_POINTER && !REDUCED_MOTION) {
        card.addEventListener('mousemove', e => {
          const rect = card.getBoundingClientRect();
          const x = (e.clientX - rect.left) / rect.width;
          const y = (e.clientY - rect.top) / rect.height;
          const rx = (0.5 - y) * 9;
          const ry = (x - 0.5) * 11;
          card.style.setProperty('--rx', `${rx.toFixed(2)}deg`);
          card.style.setProperty('--ry', `${ry.toFixed(2)}deg`);
          card.style.setProperty('--mx', `${(x * 100).toFixed(1)}%`);
          card.style.setProperty('--my', `${(y * 100).toFixed(1)}%`);
        });
      }
    });
  }

  function bindAmbientCursorAndParallax() {
    if (!FINE_POINTER || REDUCED_MOTION) return;

    const halo = document.getElementById('cursorHalo');
    const watermark = document.getElementById('parallaxWatermark');

    let targetX = -100, targetY = -100;
    let curX = -100, curY = -100;

    document.addEventListener('mousemove', e => {
      targetX = e.clientX;
      targetY = e.clientY;
      if (watermark) {
        const px = (e.clientX / window.innerWidth - 0.5) * -28;
        const py = (e.clientY / window.innerHeight - 0.5) * -22;
        watermark.style.transform = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0)`;
      }
    });

    function loop() {
      curX += (targetX - curX) * 0.16;
      curY += (targetY - curY) * 0.16;
      if (halo) {
        halo.style.transform = `translate3d(${curX.toFixed(1)}px, ${curY.toFixed(1)}px, 0)`;
      }
      requestAnimationFrame(loop);
    }
    requestAnimationFrame(loop);
  }

  /* ── Buscador global instantáneo ── */
  function bindGlobalSearch() {
    const input = document.getElementById('globalSearchInput');
    const resultsBox = document.getElementById('globalSearchResults');
    if (!input || !resultsBox) return;

    const run = () => {
      const q = input.value.toLowerCase().trim();
      if (q.length < 2) {
        resultsBox.classList.remove('open');
        resultsBox.innerHTML = '';
        input.setAttribute('aria-expanded', 'false');
        return;
      }

      const matches = ALL_INDEX.filter(r => r._hay.includes(q)).slice(0, 10);
      if (matches.length === 0) {
        resultsBox.innerHTML = `<div class="gsearch-empty">Sin coincidencias para «${escapeHtml(input.value)}».</div>`;
      } else {
        resultsBox.innerHTML = matches.map(r => `
          <a class="gsearch-item" role="option" href="${escapeHtml(r._href)}#receta=${r.id}">
            <span>
              <span class="gsearch-item-title">${escapeHtml(r.title)}</span>
              <span class="gsearch-item-meta tabular">${escapeHtml(r.country)} · ${escapeHtml(r.type)} · ${r.totalMin} min</span>
            </span>
            <span class="col-pill" style="color:${escapeHtml(r._accent)};background-color:${escapeHtml(r._soft)};">${escapeHtml(r._colShort)}</span>
          </a>`).join('');
      }
      resultsBox.classList.add('open');
      input.setAttribute('aria-expanded', 'true');
    };

    input.addEventListener('input', run);
    input.addEventListener('focus', run);

    document.addEventListener('click', e => {
      if (!e.target.closest('.gsearch-wrap')) {
        resultsBox.classList.remove('open');
        input.setAttribute('aria-expanded', 'false');
      }
    });

    document.addEventListener('keydown', e => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        input.focus();
      }
      if (e.key === 'Escape') {
        const aiModal = document.getElementById('aiToolModal');
        if (aiModal && aiModal.classList.contains('open')) return;
        resultsBox.classList.remove('open');
        input.setAttribute('aria-expanded', 'false');
        closeFavsDrawer();
      }
    });
  }

  /* ── Cajón unificado de favoritas ── */
  function openFavsDrawer(triggerEl) {
    lastFavsTriggerEl = triggerEl || document.activeElement;
    renderFavsDrawer();
    const drawer = document.getElementById('favsDrawerBackdrop');
    if (drawer) {
      drawer.classList.add('open');
      document.body.style.overflow = 'hidden';
    }
  }

  function closeFavsDrawer() {
    const drawer = document.getElementById('favsDrawerBackdrop');
    if (!drawer || !drawer.classList.contains('open')) return;
    drawer.classList.remove('open');
    document.body.style.overflow = '';
    if (lastFavsTriggerEl && typeof lastFavsTriggerEl.focus === 'function') {
      lastFavsTriggerEl.focus();
      lastFavsTriggerEl = null;
    }
  }

  function renderFavsDrawer() {
    const tabsEl = document.getElementById('favsDrawerTabs');
    const bodyEl = document.getElementById('favsDrawerBody');
    if (!tabsEl || !bodyEl) return;

    const total = getTotalFavCount();
    tabsEl.innerHTML = [
      `<button type="button" class="btn btn-sm ${favFilter === 'all' ? 'btn-primary' : 'btn-outline'}" onclick="window._landing.setFavFilter('all')">Todas (<span class="tabular">${total}</span>)</button>`,
      ...COLLECTIONS.map(col => {
        const count = loadFavs(col.storage.favsKey).length;
        return `<button type="button" class="btn btn-sm ${favFilter === col.id ? 'btn-primary' : 'btn-outline'}" onclick="window._landing.setFavFilter('${escapeHtml(col.id)}')">${escapeHtml(col.shortTitle)} (<span class="tabular">${count}</span>)</button>`;
      })
    ].join('');

    const rows = [];
    COLLECTIONS.forEach(col => {
      if (favFilter !== 'all' && favFilter !== col.id) return;
      const favIds = loadFavs(col.storage.favsKey);
      const recipes = DATA_BY_COL[col.id] || [];
      favIds.forEach(id => {
        const rec = recipes.find(r => r.id === id);
        rows.push({
          col,
          id,
          title: rec ? rec.title : `Receta #${id} (pendiente de cargar JSON)`,
          meta: rec ? `${rec.country} · ${rec.type} · ${rec.totalMin} min` : col.title,
          href: `${col.href}#receta=${id}`
        });
      });
    });

    if (rows.length === 0) {
      bodyEl.innerHTML = `<div class="gsearch-empty">Aún no tienes recetas guardadas aquí. Entra en cualquier recetario y marca con ♡ tus favoritas.</div>`;
      return;
    }

    bodyEl.innerHTML = rows.map(item => `
      <div class="fav-row">
        <a class="fav-row-link" href="${escapeHtml(item.href)}">
          <span class="fav-row-title">${escapeHtml(item.title)}</span>
          <span class="fav-row-meta tabular">
            <strong style="color:${escapeHtml(item.col.accent)};">${escapeHtml(item.col.shortTitle)}</strong> · ${escapeHtml(item.meta)}
          </span>
        </a>
        <button type="button" class="btn btn-ghost btn-sm" aria-label="Quitar de favoritas" onclick="window._landing.removeFav('${escapeHtml(item.col.id)}', ${item.id})">Quitar</button>
      </div>`).join('');
  }

  function removeFav(colId, id) {
    const col = COLLECTIONS.find(c => c.id === colId);
    if (!col) return;
    const next = loadFavs(col.storage.favsKey).filter(x => x !== id);
    try {
      localStorage.setItem(col.storage.favsKey, JSON.stringify(next));
    } catch {
      /* almacenamiento bloqueado */
    }
    updateGlobalFavBadge();
    renderFavsDrawer();
    renderPortals();
  }

  function setFavFilter(val) {
    favFilter = val;
    renderFavsDrawer();
  }

  async function init() {
    mountLandingAiBar();
    updateGlobalFavBadge();
    bindGlobalSearch();
    bindAmbientCursorAndParallax();
    renderPortals(); // Pintar de inmediato antes de esperar red

    await Promise.all(
      COLLECTIONS.map(async col => {
        const chunks = await Promise.all(
          col.dataFiles.map(f =>
            fetch(f)
              .then(res => (res.ok ? res.json() : []))
              .catch(() => [])
          )
        );
        const list = chunks.flat().filter(r => r && typeof r === 'object' && r.id !== undefined);
        DATA_BY_COL[col.id] = list;
        list.forEach(r => {
          ALL_INDEX.push({
            id: r.id,
            title: r.title,
            country: r.country || '',
            type: r.type || '',
            totalMin: r.totalMin || 0,
            _colShort: col.shortTitle,
            _href: col.href,
            _accent: col.accent,
            _soft: col.accentSoft,
            _hay: [r.title, r.country, r.type, r.desc, ...(r.ingredients || []).map(i => i.name)].join(' ').toLowerCase()
          });
        });
      })
    );

    const uniqueCountries = new Set(ALL_INDEX.map(r => r.country).filter(Boolean)).size;
    animateCounter(document.getElementById('metricRecipes'), ALL_INDEX.length);
    animateCounter(document.getElementById('metricCountries'), uniqueCountries);
    animateCounter(document.getElementById('metricCollections'), COLLECTIONS.length);

    renderPortals();
    renderMarquee();
    mountLandingAiBar();
  }

  window.addEventListener('pageshow', event => {
    if (event.persisted) {
      updateGlobalFavBadge();
      renderPortals();
      const drawer = document.getElementById('favsDrawerBackdrop');
      if (drawer && drawer.classList.contains('open')) {
        renderFavsDrawer();
      }
    }
  });

  /* ══════════ Funciones de IA opcionales en la portada (vía ai-client.js) ══════════ */
  const AI = window.RecetarioAI || null;
  const landingShopSelection = new Map();

  function allCatalogEntries() {
    const entries = [];
    COLLECTIONS.forEach(col => {
      (DATA_BY_COL[col.id] || []).forEach(r => entries.push(Object.assign({}, r, { collection: col.id })));
    });
    return entries;
  }

  function allCompactCatalog(collection) {
    const entries = allCatalogEntries().filter(r => !collection || collection === 'all' || r.collection === collection);
    return AI.buildCompactCatalog(entries, null);
  }

  function colById(id) {
    return COLLECTIONS.find(c => c.id === id) || null;
  }

  function landingResultCard(item) {
    const r = item._recipe || {};
    const col = colById(item.collection);
    const href = (col ? col.href : item.collection + '.html') + '#receta=' + Number(item.id);
    const meta = [r.country, r.type, r.totalMin ? r.totalMin + ' min' : ''].filter(Boolean).join(' · ');
    const link = AI.el('a', { class: 'ai-result-card gsearch-item', role: 'option', href }, [
      AI.el('span', { class: 'ai-result-main' }, [
        AI.el('span', { class: 'gsearch-item-title ai-result-title', text: r.title || ('Receta #' + item.id) }),
        AI.el('span', { class: 'gsearch-item-meta tabular', text: meta })
      ]),
      col ? AI.el('span', { class: 'col-pill', text: col.shortTitle }) : null
    ]);
    if (col) {
      link.lastChild.style.color = col.accent;
      link.lastChild.style.backgroundColor = col.accentSoft;
    }
    const li = AI.el('li', { class: 'ai-result-item', role: 'none' }, [link]);
    if (item.reason) li.appendChild(AI.el('p', { class: 'ai-result-reason', text: String(item.reason) }));
    const units = Number(item.suggestedUnits);
    if (Number.isFinite(units) && units > 0 && r.baseUnits) {
      li.appendChild(AI.el('p', { class: 'ai-result-units tabular', text: 'Sugerido: ' + units + ' ' + (r.unitLabel || 'unidades') }));
    }
    return li;
  }

  function landingDiscardedNote(discarded) {
    if (!discarded || !discarded.length) return null;
    const text = discarded.length === 1
      ? 'Se descartó 1 sugerencia de la IA que no corresponde a una receta real del recetario.'
      : 'Se descartaron ' + discarded.length + ' sugerencias de la IA que no corresponden a recetas reales del recetario.';
    return AI.el('p', { class: 'ai-discarded', text });
  }

  function collectionSelect(id, includeAll) {
    const opts = [];
    if (includeAll) opts.push(AI.el('option', { value: 'all', text: 'Todos los recetarios' }));
    COLLECTIONS.forEach(c => opts.push(AI.el('option', { value: c.id, text: c.shortTitle })));
    return AI.el('select', { id, class: 'ai-input' }, opts);
  }

  function mountLandingAiBar() {
    if (!AI || document.getElementById('aiLandingBar')) return;
    const anchor = document.querySelector('.gsearch-wrap');
    if (!anchor) return;
    const bar = AI.el('div', { id: 'aiLandingBar', class: 'ai-landing-bar no-print', role: 'group', 'aria-label': 'Herramientas de IA opcionales' }, [
      AI.el('button', { type: 'button', class: 'btn btn-outline ai-btn', text: 'Buscar por antojo (IA)', onclick: e => openLandingSemantic(e.currentTarget) }),
      AI.el('button', { type: 'button', class: 'btn btn-outline ai-btn', text: 'Planear menú (IA)', onclick: e => openLandingMenu(e.currentTarget) }),
      AI.el('button', { type: 'button', class: 'btn btn-outline ai-btn', text: 'Lista de la compra (IA)', onclick: e => openLandingShopping(e.currentTarget) }),
      AI.el('button', { type: 'button', class: 'btn btn-outline ai-btn', text: 'Adaptar receta (IA)', onclick: e => openLandingImport(e.currentTarget) }),
      AI.el('button', { type: 'button', class: 'btn btn-ghost ai-btn', text: 'Ajustes de IA', onclick: e => AI.openSettings(e.currentTarget) })
    ]);
    anchor.insertAdjacentElement('afterend', bar);
  }

  function openLandingSemantic(triggerEl) {
    const body = AI.openTool('Buscar por antojo (IA)', triggerEl);
    const input = AI.el('input', { type: 'search', id: 'aiLandingSemanticQuery', class: 'ai-input', maxlength: '240', placeholder: 'Ej. algo fresco con cítricos para después de comer' });
    const global = document.getElementById('globalSearchInput');
    if (global && global.value.trim()) input.value = global.value.trim();
    const colSel = collectionSelect('aiLandingSemanticCol', true);
    const status = AI.el('p', { class: 'ai-status', role: 'status', 'aria-live': 'polite', hidden: true });
    const out = AI.el('div', { class: 'ai-output', 'aria-live': 'polite' });
    const btn = AI.el('button', { type: 'button', class: 'btn btn-primary ai-btn', text: 'Buscar por antojo (IA)' });
    const run = async () => {
      const query = input.value.trim();
      if (query.length < 3) {
        AI.showMessage(status, 'Escribe al menos 3 letras para buscar por antojo.', true);
        return;
      }
      const collection = colSel.value || 'all';
      const catalog = allCompactCatalog(collection);
      if (!catalog.length) {
        AI.showMessage(status, 'Todavía no hay recetas cargadas.', true);
        return;
      }
      btn.disabled = true;
      AI.clear(out);
      const data = await AI.runWithStatus(AI.request('/v1/semantic-search', { query, collection, catalog }), status, 'Buscando recetas afines…');
      btn.disabled = false;
      if (!data) return;
      let res;
      try {
        res = AI.normalizeSemanticSearch(data);
      } catch (err) {
        AI.showMessage(status, err.message, true);
        return;
      }
      const entries = allCatalogEntries().filter(r => collection === 'all' || r.collection === collection);
      const checked = AI.validateCatalogItems(res.results, entries, res.discardedIds, collection === 'all' ? '' : collection);
      if (!checked.valid.length) {
        out.appendChild(AI.el('p', { class: 'ai-help', text: 'La IA no encontró recetas reales que encajen con ese antojo.' }));
      } else {
        out.appendChild(AI.el('ul', { class: 'ai-result-list', role: 'listbox', 'aria-label': 'Resultados por antojo' }, checked.valid.map(landingResultCard)));
      }
      const note = landingDiscardedNote(checked.discardedIds);
      if (note) out.appendChild(note);
    };
    btn.addEventListener('click', run);
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        run();
      }
    });
    body.appendChild(AI.el('p', { class: 'ai-help', text: 'Complementa el buscador global: describe lo que te apetece y pulsa el botón. No se consulta a la IA mientras escribes.' }));
    body.appendChild(AI.el('div', { class: 'field ai-field' }, [AI.el('label', { for: 'aiLandingSemanticQuery', text: 'Tu antojo' }), input]));
    body.appendChild(AI.el('div', { class: 'field ai-field' }, [AI.el('label', { for: 'aiLandingSemanticCol', text: 'Recetario' }), colSel]));
    body.appendChild(AI.el('div', { class: 'ai-actions' }, [btn]));
    body.appendChild(status);
    body.appendChild(out);
  }

  function openLandingMenu(triggerEl) {
    const body = AI.openTool('Planear menú o picoteo (IA)', triggerEl);
    const prompt = AI.el('textarea', { id: 'aiLandingMenuPrompt', class: 'ai-textarea', rows: '3', maxlength: '500', placeholder: 'Ej. Cena informal para 6: un picoteo que se pueda preparar antes y un postre de chocolate.' });
    const guests = AI.el('input', { type: 'number', id: 'aiLandingMenuGuests', class: 'ai-input', min: '1', max: '60', placeholder: 'Opcional' });
    const colSel = collectionSelect('aiLandingMenuCol', true);
    const status = AI.el('p', { class: 'ai-status', role: 'status', 'aria-live': 'polite', hidden: true });
    const out = AI.el('div', { class: 'ai-output', 'aria-live': 'polite' });
    const btn = AI.el('button', { type: 'button', class: 'btn btn-primary ai-btn', text: 'Proponer menú' });
    btn.addEventListener('click', async () => {
      const text = prompt.value.trim();
      if (text.length < 3) {
        AI.showMessage(status, 'Describe brevemente qué menú o picoteo necesitas.', true);
        return;
      }
      const collection = colSel.value || 'all';
      const catalog = allCompactCatalog(collection);
      if (!catalog.length) {
        AI.showMessage(status, 'Todavía no hay recetas cargadas.', true);
        return;
      }
      const payload = { prompt: text, collection, catalog };
      const g = Number(guests.value);
      if (guests.value && Number.isFinite(g) && g > 0) payload.guests = Math.round(g);
      btn.disabled = true;
      AI.clear(out);
      const data = await AI.runWithStatus(AI.request('/v1/menu-plan', payload), status, 'Preparando una propuesta…');
      btn.disabled = false;
      if (!data) return;
      let plan;
      try {
        plan = AI.normalizeMenuPlan(data);
      } catch (err) {
        AI.showMessage(status, err.message, true);
        return;
      }
      const entries = allCatalogEntries().filter(r => collection === 'all' || r.collection === collection);
      const checked = AI.validateCatalogItems(plan.items, entries, plan.discardedIds, collection === 'all' ? '' : collection);
      if (plan.summary) out.appendChild(AI.el('p', { class: 'ai-answer', text: plan.summary }));
      if (!checked.valid.length) {
        out.appendChild(AI.el('p', { class: 'ai-help', text: 'La IA no propuso ninguna receta real del recetario.' }));
      } else {
        out.appendChild(AI.el('ul', { class: 'ai-result-list', role: 'listbox', 'aria-label': 'Recetas propuestas' }, checked.valid.map(landingResultCard)));
      }
      if (plan.prepOrder.length) {
        out.appendChild(AI.el('h4', { class: 'ai-subtitle', text: 'Orden de preparación' }));
        out.appendChild(AI.el('ol', { class: 'ai-tips' }, plan.prepOrder.map(p => AI.el('li', { text: p }))));
      }
      const note = landingDiscardedNote(checked.discardedIds);
      if (note) out.appendChild(note);
    });
    body.appendChild(AI.el('p', { class: 'ai-help', text: 'Aviso: el filtrado de alérgenos o dietas por IA es orientativo (las fichas del recetario no incluyen campos de alérgenos ni dieta vegetariana). Revisa siempre los ingredientes.' }));
    body.appendChild(AI.el('div', { class: 'field ai-field' }, [AI.el('label', { for: 'aiLandingMenuPrompt', text: '¿Qué necesitas? (restricciones, ocasión, tiempo…)' }), prompt]));
    body.appendChild(AI.el('div', { class: 'ai-field-row' }, [
      AI.el('div', { class: 'field ai-field' }, [AI.el('label', { for: 'aiLandingMenuGuests', text: 'Comensales (opcional)' }), guests]),
      AI.el('div', { class: 'field ai-field' }, [AI.el('label', { for: 'aiLandingMenuCol', text: 'Recetario' }), colSel])
    ]));
    body.appendChild(AI.el('div', { class: 'ai-actions' }, [btn]));
    body.appendChild(status);
    body.appendChild(out);
  }

  function landingScaledIngredients(recipe, scale) {
    return (recipe.ingredients || []).map(ing => {
      const amount = typeof ing.amount === 'number' ? Math.round(ing.amount * scale * 10) / 10 : undefined;
      const qty = amount ? String(amount).replace('.', ',') + (ing.unit ? ' ' + ing.unit : '') : '';
      const out = { text: (qty ? qty + ' — ' : '') + (ing.name || '') };
      if (amount !== undefined) out.amount = amount;
      if (ing.unit) out.unit = String(ing.unit);
      if (ing.name) out.name = String(ing.name);
      return out;
    });
  }

  function openLandingShopping(triggerEl) {
    const body = AI.openTool('Lista de la compra inteligente (IA)', triggerEl);
    const status = AI.el('p', { class: 'ai-status', role: 'status', 'aria-live': 'polite', hidden: true });
    const out = AI.el('div', { class: 'ai-output', 'aria-live': 'polite' });
    const countEl = AI.el('p', { class: 'ai-help tabular', 'aria-live': 'polite' });
    const updateCount = () => {
      countEl.textContent = 'Seleccionadas: ' + landingShopSelection.size + ' de 5 (mínimo 2).';
    };
    const filterInput = AI.el('input', { type: 'search', id: 'aiLandingShopFilter', class: 'ai-input', placeholder: 'Filtrar recetas por nombre…', 'aria-label': 'Filtrar recetas de la lista de la compra' });
    filterInput.addEventListener('input', () => {
      const q = filterInput.value.toLowerCase().trim();
      body.querySelectorAll('.ai-shop-row').forEach(row => {
        const title = (row.dataset.title || '').toLowerCase();
        row.hidden = Boolean(q && !title.includes(q));
      });
    });
    body.appendChild(AI.el('p', { class: 'ai-help', text: 'Elige de 2 a 5 recetas de cualquier recetario y ajusta su escala. Se enviarán los ingredientes ya escalados.' }));
    body.appendChild(countEl);
    body.appendChild(AI.el('div', { class: 'field ai-field' }, [filterInput]));

    COLLECTIONS.forEach(col => {
      const recipes = DATA_BY_COL[col.id] || [];
      if (!recipes.length) return;
      body.appendChild(AI.el('h3', { class: 'ai-subtitle', text: col.shortTitle }));
      const list = AI.el('ul', { class: 'ai-shop-list' });
      recipes.forEach(r => {
        const key = col.id + ':' + r.id;
        const cbId = 'aiLShop_' + col.id + '_' + r.id;
        const cb = AI.el('input', { type: 'checkbox', id: cbId });
        cb.checked = landingShopSelection.has(key);
        const stored = landingShopSelection.get(key);
        let control;
        if (col.scalerMode === 'units') {
          control = AI.el('input', { type: 'number', class: 'ai-input ai-scale-input', min: '1', max: '200', 'aria-label': 'Unidades de ' + r.title });
          control.value = stored ? stored.value : (Number(r.baseUnits) || 12);
        } else {
          control = AI.el('select', { class: 'ai-input ai-scale-input', 'aria-label': 'Escala de ' + r.title },
            [0.5, 1, 1.5, 2, 3].map(s => AI.el('option', { value: String(s), text: String(s).replace('.', ',') + 'x' })));
          control.value = String(stored ? stored.value : 1);
        }
        cb.addEventListener('change', () => {
          if (cb.checked) {
            if (landingShopSelection.size >= 5) {
              cb.checked = false;
              AI.showMessage(status, 'Puedes seleccionar como máximo 5 recetas.', true);
              return;
            }
            landingShopSelection.set(key, { recipe: r, col, value: control.value });
          } else {
            landingShopSelection.delete(key);
          }
          updateCount();
        });
        control.addEventListener('change', () => {
          if (landingShopSelection.has(key)) landingShopSelection.set(key, { recipe: r, col, value: control.value });
        });
        list.appendChild(AI.el('li', { class: 'ai-shop-row', dataset: { title: r.title } }, [
          AI.el('label', { for: cbId, class: 'ai-shop-label' }, [cb, AI.el('span', { text: r.title })]),
          control
        ]));
      });
      body.appendChild(list);
    });

    const btn = AI.el('button', { type: 'button', class: 'btn btn-primary ai-btn', text: 'Generar lista de la compra' });
    btn.addEventListener('click', async () => {
      if (landingShopSelection.size < 2 || landingShopSelection.size > 5) {
        AI.showMessage(status, 'Selecciona entre 2 y 5 recetas.', true);
        return;
      }
      const recipes = [...landingShopSelection.values()].map(({ recipe, col, value }) => {
        let scale = 1;
        let label;
        if (col.scalerMode === 'units') {
          const base = Number(recipe.baseUnits) || 12;
          const units = Math.max(1, Math.min(200, Math.round(Number(value) || base)));
          scale = units / base;
          label = units + ' ' + (recipe.unitLabel || col.defaultYieldUnit || 'unidades');
        } else {
          scale = Number(value) || 1;
          label = String(scale).replace('.', ',') + '×' + (recipe.yield ? ' · ' + recipe.yield : '');
        }
        return {
          id: Number(recipe.id),
          title: String(recipe.title),
          collection: col.id,
          scaleLabel: label,
          yieldLabel: label,
          ingredients: landingScaledIngredients(recipe, scale)
        };
      });
      btn.disabled = true;
      AI.clear(out);
      const data = await AI.runWithStatus(AI.request('/v1/shopping-list', { recipes }), status, 'Agrupando ingredientes por pasillos…');
      btn.disabled = false;
      if (!data) return;
      let shop;
      try {
        shop = AI.normalizeShoppingList(data);
      } catch (err) {
        AI.showMessage(status, err.message, true);
        return;
      }
      AI.clear(out);
      if (!shop.aisles.length) {
        out.appendChild(AI.el('p', { class: 'ai-help', text: 'La IA no devolvió ingredientes para la lista.' }));
        return;
      }
      const lines = ['Lista de la compra'];
      shop.aisles.forEach(a => {
        out.appendChild(AI.el('h4', { class: 'ai-subtitle', text: a.name }));
        lines.push('', a.name);
        out.appendChild(AI.el('ul', { class: 'ai-aisle-list' }, a.items.map(it => {
          lines.push('- ' + it.item + (it.qty ? ': ' + it.qty : '') + (it.fromRecipes.length ? ' (' + it.fromRecipes.join(', ') + ')' : ''));
          return AI.el('li', {}, [
            AI.el('span', { class: 'ai-aisle-item', text: it.item }),
            it.qty ? AI.el('span', { class: 'ai-aisle-qty tabular', text: it.qty }) : null,
            it.fromRecipes.length ? AI.el('span', { class: 'ai-aisle-from', text: it.fromRecipes.join(', ') }) : null
          ]);
        })));
      });
      if (shop.optimizations.length) {
        out.appendChild(AI.el('h4', { class: 'ai-subtitle', text: 'Consejos de aprovechamiento' }));
        out.appendChild(AI.el('ul', { class: 'ai-tips' }, shop.optimizations.map(o => AI.el('li', { text: o }))));
        lines.push('', 'Consejos de aprovechamiento');
        shop.optimizations.forEach(o => lines.push('- ' + o));
      }
      const feedback = AI.el('span', { class: 'ai-inline-feedback', role: 'status' });
      out.appendChild(AI.el('div', { class: 'ai-actions' }, [
        AI.el('button', { type: 'button', class: 'btn btn-outline ai-btn', text: 'Copiar lista', onclick: async () => { feedback.textContent = (await AI.copyText(lines.join('\n'))) ? 'Lista copiada.' : 'No se pudo copiar.'; } }),
        feedback
      ]));
    });
    body.appendChild(AI.el('div', { class: 'ai-actions' }, [btn]));
    body.appendChild(status);
    body.appendChild(out);
    updateCount();
  }

  function openLandingImport(triggerEl) {
    const body = AI.openTool('Adaptar receta externa (JSON)', triggerEl);
    const raw = AI.el('textarea', { id: 'aiLandingImportText', class: 'ai-textarea', rows: '8', maxlength: '14000', placeholder: 'Pega aquí el texto de la receta de un blog, vídeo o mensaje (mín. 30 caracteres, máx. 14.000)…' });
    const colSel = collectionSelect('aiLandingImportCol', false);
    const status = AI.el('p', { class: 'ai-status', role: 'status', 'aria-live': 'polite', hidden: true });
    const out = AI.el('div', { class: 'ai-output', 'aria-live': 'polite' });
    const btn = AI.el('button', { type: 'button', class: 'btn btn-primary ai-btn', text: 'Adaptar al formato del recetario' });
    btn.addEventListener('click', async () => {
      const text = raw.value.trim();
      if (text.length < 30) {
        AI.showMessage(status, 'Pega al menos 30 caracteres con los ingredientes o pasos de la receta.', true);
        return;
      }
      const collection = colSel.value === 'aperitivos' ? 'aperitivos' : 'postres';
      const loadedCol = DATA_BY_COL[collection] || [];
      const nextId = loadedCol.length
        ? Math.max(0, ...loadedCol.map(r => Number(r.id) || 0)) + 1
        : (collection === 'aperitivos' ? 101 : 121);
      btn.disabled = true;
      AI.clear(out);
      const data = await AI.runWithStatus(AI.request('/v1/import-recipe', { collection, rawText: text, nextId }), status, 'Adaptando la receta…');
      btn.disabled = false;
      if (!data) return;
      let imported;
      try {
        imported = AI.normalizeImport(data, collection);
      } catch (err) {
        AI.showMessage(status, err.message, true);
        return;
      }
      const target = imported.collection || collection;
      const check = AI.validateImportedRecipe(imported.recipe, target);
      const rec = check.recipe;
      const col = colById(target);
      if (!check.ok) {
        out.appendChild(AI.el('div', { class: 'ai-notice ai-status-error' }, [
          AI.el('strong', { text: 'La receta adaptada no cumple el esquema:' }),
          AI.el('ul', { class: 'ai-tips' }, check.errors.map(e => AI.el('li', { text: e })))
        ]));
      }
      const preview = AI.el('article', { class: 'ai-import-preview' });
      preview.appendChild(AI.el('p', { class: 'ai-result-meta', text: [col ? col.shortTitle : target, rec.country, rec.type].filter(Boolean).join(' · ') }));
      preview.appendChild(AI.el('h3', { class: 'ai-import-title', text: (rec.emoji ? rec.emoji + ' ' : '') + (rec.title || 'Sin título') }));
      if (rec.desc) preview.appendChild(AI.el('p', { text: rec.desc }));
      const facts = ['Activo: ' + rec.activeMin + ' min', 'Total: ' + rec.totalMin + ' min', 'Dificultad: ' + rec.diff, 'Cantidad: ' + rec.yield];
      if (target === 'aperitivos') facts.push('Base: ' + rec.baseUnits + ' ' + rec.unitLabel, 'Servicio: ' + rec.temp, 'Preparación: ' + rec.advance + (rec.noCook ? ' · Sin cocción' : ''));
      preview.appendChild(AI.el('p', { class: 'ai-result-meta tabular', text: facts.join(' · ') }));
      preview.appendChild(AI.el('h4', { class: 'ai-subtitle', text: 'Ingredientes' }));
      preview.appendChild(AI.el('ul', { class: 'ai-tips' }, rec.ingredients.map(i => {
        const qty = i.amount ? String(i.amount).replace('.', ',') + (i.unit ? ' ' + i.unit : '') : '';
        return AI.el('li', { text: [qty, i.orig ? '(' + i.orig + ')' : '', i.name].filter(Boolean).join(' ') });
      })));
      preview.appendChild(AI.el('h4', { class: 'ai-subtitle', text: 'Elaboración' }));
      preview.appendChild(AI.el('ol', { class: 'ai-tips' }, rec.steps.map(s => AI.el('li', { text: s }))));
      if (rec.subs) preview.appendChild(AI.el('p', {}, [AI.el('strong', { text: 'Sustituciones: ' }), rec.subs]));
      if (rec.tip) preview.appendChild(AI.el('p', {}, [AI.el('strong', { text: 'Consejo: ' }), rec.tip]));
      out.appendChild(preview);
      const warnings = [...imported.warnings, ...check.warnings];
      if (warnings.length) {
        out.appendChild(AI.el('h4', { class: 'ai-subtitle', text: 'Avisos' }));
        out.appendChild(AI.el('ul', { class: 'ai-tips ai-warnings' }, warnings.map(w => AI.el('li', { text: w }))));
      }
      const json = JSON.stringify(rec, null, 2);
      const feedback = AI.el('span', { class: 'ai-inline-feedback', role: 'status' });
      const slug = (rec.title || 'receta').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'receta';
      out.appendChild(AI.el('div', { class: 'ai-actions' }, [
        AI.el('button', { type: 'button', class: 'btn btn-outline ai-btn', text: 'Copiar JSON', onclick: async () => { feedback.textContent = (await AI.copyText(json)) ? 'JSON copiado.' : 'No se pudo copiar.'; } }),
        AI.el('button', { type: 'button', class: 'btn btn-primary ai-btn', text: 'Descargar JSON', onclick: () => AI.downloadJson(target + '-' + slug + '.json', rec) }),
        feedback
      ]));
      out.appendChild(AI.el('details', { class: 'ai-json-details' }, [AI.el('summary', { text: 'Ver JSON' }), AI.el('pre', { class: 'ai-json', text: json })]));
    });
    body.appendChild(AI.el('div', { class: 'field ai-field' }, [AI.el('label', { for: 'aiLandingImportCol', text: 'Colección destino' }), colSel]));
    body.appendChild(AI.el('div', { class: 'field ai-field' }, [AI.el('label', { for: 'aiLandingImportText', text: 'Texto de la receta externa' }), raw]));
    body.appendChild(AI.el('div', { class: 'ai-actions' }, [btn]));
    body.appendChild(status);
    body.appendChild(out);
    body.appendChild(AI.el('p', { class: 'ai-help', text: 'El resultado solo se muestra para copiarlo o descargarlo; nunca se guarda en el recetario.' }));
  }

  window._landing = { openFavsDrawer, closeFavsDrawer, removeFav, setFavFilter };
  init();
})();
