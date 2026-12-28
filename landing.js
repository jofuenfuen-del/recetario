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
    track.innerHTML = chunk + chunk;
  }

  function bindPortalInteractions() {
    const body = document.body;
    const halo = document.getElementById('cursorHalo');
    const cursorLabel = halo ? halo.querySelector('.cursor-label') : null;
card.addEventListener('mouseenter', () => {
  enterMood();
  if (cursorLabel) cursorLabel.textContent = card.dataset.cursor || 'ABRIR';
  if (halo) halo.classList.add('is-active');
});

    document.querySelectorAll('.portal-card').forEach(card => {
      const mood = card.dataset.moodTrigger;

      const enterMood = () => body.setAttribute('data-mood', mood);
      const leaveMood = () => body.removeAttribute('data-mood');

      card.addEventListener('mouseenter', () => {
        enterMood();
        if (halo) {
          if (cursorLabel && card.dataset.cursor) {
            cursorLabel.textContent = card.dataset.cursor;
          }
          halo.classList.add('is-active');
        }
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

  function bindGlobalSearch() {
    const input = document.getElementById('globalSearchInput');
    const resultsBox = document.getElementById('globalSearchResults');
    if (!input || !resultsBox) return;

    const run = () => {
      const q = input.value.toLowerCase().trim();
      if (q.length < 2) {
        resultsBox.classList.remove('open');
        resultsBox.innerHTML = '';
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
    };

    input.addEventListener('input', run);
    input.addEventListener('focus', run);

    document.addEventListener('click', e => {
      if (!e.target.closest('.gsearch-wrap')) {
        resultsBox.classList.remove('open');
      }
    });

    document.addEventListener('keydown', e => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        input.focus();
      }
      if (e.key === 'Escape') {
        resultsBox.classList.remove('open');
        closeFavsDrawer();
      }
    });
  }
  
let lastFavsTriggerEl = null;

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
    localStorage.setItem(col.storage.favsKey, JSON.stringify(next));
    updateGlobalFavBadge();
    renderFavsDrawer();
    renderPortals();
  }

  function setFavFilter(val) {
    favFilter = val;
    renderFavsDrawer();
  }

  window.addEventListener('pageshow', () => {
    updateGlobalFavBadge();
    renderPortals();
  });

  async function init() {
    updateGlobalFavBadge();
    bindGlobalSearch();
    bindAmbientCursorAndParallax();
    renderPortals();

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
  }

  window._landing = { openFavsDrawer, closeFavsDrawer, removeFav, setFavFilter };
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
  init();
})();
