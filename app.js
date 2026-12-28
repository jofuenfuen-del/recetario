(function () {
  const collectionId = document.body.dataset.collection || 'postres';
  const CONFIG = window.getCollectionById(collectionId);

  let RECIPES = [];
  let favorites = loadFavs();
  let showOnlyFavs = false;
  let currentRecipe = null;
  let currentScale = 1;
  let currentUnits = 12;
  let lastTriggerEl = null;

  // Estado del planificador de picoteo
  let plannerGuests = 6;
  let plannerOccasion = 'coctel';
  let plannerMode = 'all';
  let plannerSlots = [];

  const OCCASIONS = {
    vermut: { label: 'Entrante o vermut', perPerson: 4 },
    coctel: { label: 'Cóctel o reunión de pie', perPerson: 8 },
    picoteo: { label: 'Cena de picoteo', perPerson: 11 }
  };

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function loadFavs() {
    try {
      const parsed = JSON.parse(localStorage.getItem(CONFIG.storage.favsKey) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveFavs() {
    localStorage.setItem(CONFIG.storage.favsKey, JSON.stringify(favorites));
  }

  function hydrateChrome() {
    document.documentElement.setAttribute('data-theme', CONFIG.theme);
    document.title = CONFIG.title + ' · Gran Recetario';

    const setEl = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };

    setEl('pageEyebrow', CONFIG.eyebrow);
    setEl('pageTitle', CONFIG.title);
    setEl('pageSubtitle', CONFIG.subtitle);
    setEl('footerText', CONFIG.footerText);

    const searchInput = document.getElementById('searchInput');
    if (searchInput) searchInput.placeholder = CONFIG.searchPlaceholder;

    // Selector rápido superior entre todos los recetarios
    const switcher = document.getElementById('collectionSwitcher');
    if (switcher && Array.isArray(window.RECETARIOS)) {
      switcher.innerHTML = window.RECETARIOS.map(col => {
        const isActive = col.id === CONFIG.id;
        return `<a class="switcher-pill ${isActive ? 'active' : ''}" href="${escapeHtml(col.href)}" style="${isActive ? '' : `color:var(--text-muted);`}">
          <span class="switcher-dot" style="background-color:${escapeHtml(col.accent)};"></span>
          ${escapeHtml(col.shortTitle)}
        </a>`;
      }).join('');
    }
  }

  async function init() {
    hydrateChrome();
    bindKeyboard();

    try {
      const results = await Promise.all(
        CONFIG.dataFiles.map(file =>
          fetch(file)
            .then(res => (res.ok ? res.json() : []))
            .catch(() => [])
        )
      );

      RECIPES = results.flat().filter(r => r && typeof r === 'object' && r.id !== undefined);

      populateFiltersWithCounts();
      updateFavCount();
      renderRecipes();
      handleInitialHash();
    } catch (err) {
      document.getElementById('resultCounter').textContent = 'Error cargando los datos.';
      document.getElementById('recipeGrid').innerHTML = `
        <div class="empty-state">
          <h3>No se pudieron cargar las recetas</h3>
          <p>${escapeHtml(err.message)}</p>
        </div>`;
    }
  }

  function handleInitialHash() {
    const hash = window.location.hash || '';
    const matchRecipe = hash.match(/receta=(\d+)/);
    if (matchRecipe) {
      const id = Number(matchRecipe[1]);
      if (RECIPES.some(r => r.id === id)) {
        openRecipe(id);
      }
    } else if (hash.includes('favs=1')) {
      toggleFavView(true);
    }
  }

  function populateFiltersWithCounts() {
    const countryCounts = {};
    const typeCounts = {};
    const timeCounts = { fast: 0, medium: 0, long: 0 };
    const diffCounts = {};
    const tempCounts = {};
    const advanceCounts = { antelacion: 0, nocook: 0, momento: 0 };

    RECIPES.forEach(r => {
      if (r.country) countryCounts[r.country] = (countryCounts[r.country] || 0) + 1;
      if (r.type) typeCounts[r.type] = (typeCounts[r.type] || 0) + 1;
      if (timeCounts[r.timeCat] !== undefined) timeCounts[r.timeCat]++;
      if (r.diff) diffCounts[r.diff] = (diffCounts[r.diff] || 0) + 1;
      if (r.temp) tempCounts[r.temp] = (tempCounts[r.temp] || 0) + 1;
      if (r.advance === 'Apto con antelación') advanceCounts.antelacion++;
      if (r.noCook) advanceCounts.nocook++;
      if (r.advance === 'Al momento') advanceCounts.momento++;
    });

    const tSelect = document.getElementById('typeFilter');
    const orderedTypes = [...CONFIG.categories];
    Object.keys(typeCounts).forEach(t => {
      if (!orderedTypes.includes(t)) orderedTypes.push(t);
    });
    tSelect.innerHTML = `<option value="">Todos los tipos (${RECIPES.length})</option>` +
      orderedTypes
        .filter(t => typeCounts[t] > 0 || CONFIG.categories.includes(t))
        .map(t => `<option value="${escapeHtml(t)}">${escapeHtml(t)} (${typeCounts[t] || 0})</option>`)
        .join('');

    const cSelect = document.getElementById('countryFilter');
    cSelect.innerHTML = `<option value="">Todos los países (${RECIPES.length})</option>` +
      Object.keys(countryCounts).sort((a, b) => a.localeCompare(b, 'es'))
        .map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)} (${countryCounts[c]})</option>`)
        .join('');

    const timeSelect = document.getElementById('timeFilter');
    timeSelect.innerHTML = `
      <option value="">Cualquier tiempo (${RECIPES.length})</option>
      <option value="fast">${escapeHtml(CONFIG.timeLabels.fast)} (${timeCounts.fast})</option>
      <option value="medium">${escapeHtml(CONFIG.timeLabels.medium)} (${timeCounts.medium})</option>
      <option value="long">${escapeHtml(CONFIG.timeLabels.long)} (${timeCounts.long})</option>
    `;

    const dSelect = document.getElementById('diffFilter');
    dSelect.innerHTML = `
      <option value="">Cualquier dificultad (${RECIPES.length})</option>
      <option value="Fácil">Fácil (${diffCounts['Fácil'] || 0})</option>
      <option value="Media">Media (${diffCounts['Media'] || 0})</option>
      <option value="Avanzada">Avanzada (${diffCounts['Avanzada'] || 0})</option>
    `;

    if (CONFIG.features.extraFilters) {
      const tempSelect = document.getElementById('tempFilter');
      if (tempSelect) {
        tempSelect.innerHTML = `
          <option value="">Todas las temperaturas (${RECIPES.length})</option>
          <option value="Frío">Frío (${tempCounts['Frío'] || 0})</option>
          <option value="Caliente">Caliente (${tempCounts['Caliente'] || 0})</option>
          <option value="Templado">Templado / Ambos (${tempCounts['Templado'] || 0})</option>
        `;
      }

      const advSelect = document.getElementById('advanceFilter');
      if (advSelect) {
        advSelect.innerHTML = `
          <option value="">Cualquier preparación (${RECIPES.length})</option>
          <option value="antelacion">Apto con antelación (${advanceCounts.antelacion})</option>
          <option value="nocook">Sin cocción (${advanceCounts.nocook})</option>
          <option value="momento">Al momento (${advanceCounts.momento})</option>
        `;
      }
    }
  }

  function updateFavCount() {
    const el = document.getElementById('favCount');
    if (el) el.textContent = favorites.length;
  }

  function toggleFav(e, id) {
    e.stopPropagation();
    if (favorites.includes(id)) {
      favorites = favorites.filter(f => f !== id);
    } else {
      favorites.push(id);
    }
    saveFavs();
    updateFavCount();
    renderRecipes();
  }

  function toggleFavView(onlyFavs) {
    showOnlyFavs = onlyFavs;
    const btnAll = document.getElementById('btnAll');
    const btnFavs = document.getElementById('btnFavs');
    if (btnAll) {
      btnAll.classList.toggle('active', !onlyFavs);
      btnAll.setAttribute('aria-pressed', String(!onlyFavs));
    }
    if (btnFavs) {
      btnFavs.classList.toggle('active', onlyFavs);
      btnFavs.setAttribute('aria-pressed', String(onlyFavs));
    }
    renderRecipes();
  }

  function resetFilters() {
    document.getElementById('searchInput').value = '';
    document.getElementById('typeFilter').value = '';
    document.getElementById('countryFilter').value = '';
    document.getElementById('timeFilter').value = '';
    document.getElementById('diffFilter').value = '';
    const temp = document.getElementById('tempFilter');
    if (temp) temp.value = '';
    const adv = document.getElementById('advanceFilter');
    if (adv) adv.value = '';
    toggleFavView(false);
  }

  function renderRecipes() {
    const grid = document.getElementById('recipeGrid');
    const counter = document.getElementById('resultCounter');

    if (RECIPES.length === 0) {
      counter.textContent = '0 recetas cargadas todavía';
      grid.innerHTML = `
        <div class="empty-state">
          <h3>Este recetario aún no tiene archivos de datos</h3>
          <p>La interfaz ya está lista. Sube los bloques JSON a <code>${escapeHtml(CONFIG.dataFiles[0].replace(/\/[^/]+$/, '/'))}</code> (${CONFIG.dataFiles.map(f => `<code>${escapeHtml(f.split('/').pop())}</code>`).join(', ')}) y recarga la página.</p>
          <a class="btn btn-outline" href="index.html">← Volver al selector</a>
        </div>`;
      return;
    }

    const q = document.getElementById('searchInput').value.toLowerCase().trim();
    const type = document.getElementById('typeFilter').value;
    const country = document.getElementById('countryFilter').value;
    const timeCat = document.getElementById('timeFilter').value;
    const diff = document.getElementById('diffFilter').value;
    const temp = document.getElementById('tempFilter')?.value || '';
    const adv = document.getElementById('advanceFilter')?.value || '';

    const filtered = RECIPES.filter(r => {
      if (showOnlyFavs && !favorites.includes(r.id)) return false;
      if (type && r.type !== type) return false;
      if (country && r.country !== country) return false;
      if (timeCat && r.timeCat !== timeCat) return false;
      if (diff && r.diff !== diff) return false;
      if (temp && r.temp !== temp) return false;
      if (adv === 'antelacion' && r.advance !== 'Apto con antelación') return false;
      if (adv === 'nocook' && !r.noCook) return false;
      if (adv === 'momento' && r.advance !== 'Al momento') return false;
      if (q) {
        const hay = [
          r.title, r.country, r.type, r.desc, r.temp || '', r.advance || '',
          ...(r.ingredients || []).map(i => i.name)
        ].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    counter.textContent = `Mostrando ${filtered.length} de ${RECIPES.length} recetas`;

    if (filtered.length === 0) {
      grid.innerHTML = `
        <div class="empty-state">
          <h3>Sin resultados con estos filtros</h3>
          <p>${showOnlyFavs ? 'Todavía no tienes favoritas que coincidan con la búsqueda.' : 'Prueba a limpiar los filtros o buscar otro ingrediente o país.'}</p>
          <button type="button" class="btn btn-primary" onclick="resetFilters()">Ver todas las recetas</button>
        </div>`;
      return;
    }

    grid.innerHTML = filtered.map(r => {
      const isFav = favorites.includes(r.id);
      const yieldInfo = (CONFIG.scalerMode === 'units' && r.baseUnits)
        ? ` · ${r.baseUnits} ${escapeHtml(r.unitLabel || CONFIG.defaultYieldUnit)}`
        : '';
      const tempBadge = (CONFIG.features.extraFilters && r.temp)
        ? `<span class="badge-temp">${escapeHtml(r.temp)}</span>`
        : '';

      return `
        <article class="card" tabindex="0" role="button" aria-label="Abrir receta: ${escapeHtml(r.title)}" data-recipe-id="${r.id}">
          <div class="card-img-wrap">
            ${r.img
              ? `<img src="${escapeHtml(r.img)}" referrerpolicy="no-referrer" alt="${escapeHtml(r.title)}" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display='flex';">`
              : ''}
            <div class="card-fallback" style="display:${r.img ? 'none' : 'flex'};">
              <span class="card-fallback-emoji" aria-hidden="true">${escapeHtml(r.emoji || '🍽️')}</span>
              <span>${escapeHtml(r.type || '')}</span>
            </div>
            <div class="badge-row">
              <span class="badge-country">${escapeHtml(r.country)}</span>
              ${tempBadge}
            </div>
            <button type="button" class="fav-btn ${isFav ? 'is-fav' : ''}" aria-label="${isFav ? 'Quitar de favoritas' : 'Guardar en favoritas'}: ${escapeHtml(r.title)}" aria-pressed="${isFav}" data-fav-id="${r.id}">
              ${isFav ? '♥' : '♡'}
            </button>
          </div>
          <div class="card-body">
            <p class="card-meta-line tabular">${escapeHtml(r.type)} · ${r.totalMin} min · ${escapeHtml(r.diff)}${yieldInfo}</p>
            <h2 class="card-title">${escapeHtml(r.title)}</h2>
            <p class="card-desc">${escapeHtml(r.desc)}</p>
          </div>
        </article>`;
    }).join('');
  }

  // Delegación de eventos en la rejilla (evita problemas con comillas en títulos)
  document.addEventListener('click', e => {
    const favBtn = e.target.closest('[data-fav-id]');
    if (favBtn) {
      toggleFav(e, Number(favBtn.dataset.favId));
      return;
    }
    const card = e.target.closest('[data-recipe-id]');
    if (card) {
      openRecipe(Number(card.dataset.recipeId), null, card);
      return;
    }
    const chip = e.target.closest('[data-index-filter]');
    if (chip) {
      filterFromIndex(chip.dataset.indexSelect, chip.dataset.indexFilter);
    }
  });

  document.addEventListener('keydown', e => {
    const card = e.target.closest && e.target.closest('.card[data-recipe-id]');
    if (card && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      openRecipe(Number(card.dataset.recipeId), null, card);
    }
  });

  function formatAmount(val, scale) {
    if (typeof val !== 'number' || Number.isNaN(val) || val === 0) return '';
    const rounded = Math.round(val * scale * 10) / 10;
    return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace('.', ',');
  }

  function formatFactor(factor) {
    const rounded = Math.round(factor * 100) / 100;
    return Number.isInteger(rounded) ? `${rounded}×` : `${String(rounded).replace('.', ',')}×`;
  }

  function openRecipe(id, overrideUnits = null, triggerEl = null) {
    const found = RECIPES.find(r => r.id === id);
    if (!found) return;
    lastTriggerEl = triggerEl || document.activeElement;
    currentRecipe = found;
    if (CONFIG.scalerMode === 'units') {
      const base = Number(found.baseUnits) || 12;
      currentUnits = (overrideUnits && overrideUnits > 0) ? Math.round(overrideUnits) : base;
      currentScale = currentUnits / base;
    } else {
      currentScale = 1;
    }
    renderRecipeModal();
    openModal('recipeModal');
    if (history.replaceState) {
      history.replaceState(null, '', `#receta=${id}`);
    }
  }

  function setScale(s) {
    currentScale = s;
    renderRecipeModal();
  }

  function setUnits(u) {
    if (!currentRecipe) return;
    const base = Number(currentRecipe.baseUnits) || 12;
    currentUnits = Math.max(1, Math.min(200, Math.round(u)));
    currentScale = currentUnits / base;
    renderRecipeModal();
  }

  function getUnitPresets(base) {
    const raw = [Math.max(2, Math.round(base / 2)), base, base * 2, base * 3];
    return [...new Set(raw)].sort((a, b) => a - b);
  }

  function renderRecipeModal() {
    const r = currentRecipe;
    if (!r) return;

    document.getElementById('mTitle').textContent = `${r.title} (${r.country})`;
    const noteKey = CONFIG.storage.notePrefix + r.id;
    const savedNote = localStorage.getItem(noteKey) || '';

    const unitLabel = r.unitLabel || CONFIG.defaultYieldUnit;
    const baseUnits = Number(r.baseUnits) || 12;
    const yieldDisplay = (CONFIG.scalerMode === 'units')
      ? `${currentUnits} ${unitLabel}`
      : r.yield;

    const ingHtml = (r.ingredients || []).map((ing, idx) => {
      const amt = formatAmount(ing.amount, currentScale);
      const qtyBlock = amt
        ? `<strong>${amt} ${escapeHtml(ing.unit || '')}</strong> `
        : '';
      const origBlock = ing.orig
        ? `<span class="ing-orig">(${escapeHtml(ing.orig)})</span> `
        : '';
      const sep = (amt || ing.orig) ? '— ' : '';
      return `
        <li>
          <label class="ing-item" for="ing_${idx}">
            <input type="checkbox" id="ing_${idx}" onchange="this.parentElement.classList.toggle('checked', this.checked)">
            <span class="ing-text tabular">${qtyBlock}${origBlock}${sep}${escapeHtml(ing.name)}</span>
          </label>
        </li>`;
    }).join('');

    const stepsHtml = (r.steps || []).map(s => `<li>${escapeHtml(s)}</li>`).join('');

    let scalerHtml = '';
    if (CONFIG.scalerMode === 'units') {
      const presets = getUnitPresets(baseUnits);
      const step = baseUnits >= 10 ? 2 : 1;
      scalerHtml = `
        <div class="scaler-bar no-print">
          <span class="scaler-label">Unidades:</span>
          <div class="unit-stepper">
            <button type="button" class="stepper-btn" aria-label="Menos ${step} ${escapeHtml(unitLabel)}" onclick="window._app.setUnits(${currentUnits - step})">−</button>
            <span class="unit-readout tabular">${currentUnits} ${escapeHtml(unitLabel)}</span>
            <button type="button" class="stepper-btn" aria-label="Más ${step} ${escapeHtml(unitLabel)}" onclick="window._app.setUnits(${currentUnits + step})">+</button>
          </div>
          ${presets.map(p => `<button type="button" class="scale-btn tabular ${currentUnits === p ? 'active' : ''}" onclick="window._app.setUnits(${p})">${p}</button>`).join('')}
          <span class="ing-orig tabular">(${formatFactor(currentScale)} base)</span>
          <button type="button" class="btn btn-outline btn-sm scaler-equiv" onclick="window._app.openEquivModal()">Equivalencias</button>
        </div>`;
    } else {
      scalerHtml = `
        <div class="scaler-bar no-print">
          <span class="scaler-label">Ajustar cantidades:</span>
          ${[0.5, 1, 1.5, 2].map(s => `<button type="button" class="scale-btn tabular ${currentScale === s ? 'active' : ''}" onclick="window._app.setScale(${s})">${String(s).replace('.', ',')}x</button>`).join('')}
          <button type="button" class="btn btn-outline btn-sm scaler-equiv" onclick="window._app.openEquivModal()">Equivalencias</button>
        </div>`;
    }

    const extraStrip = CONFIG.features.extraFilters
      ? `
        <div class="info-item"><strong>Servicio</strong>${escapeHtml(r.temp || '—')}</div>
        <div class="info-item"><strong>Preparación</strong>${escapeHtml(r.noCook ? 'Sin cocción' : (r.advance || '—'))}</div>`
      : '';

    document.getElementById('mBody').innerHTML = `
      ${r.img ? `<img class="modal-hero" src="${escapeHtml(r.img)}" referrerpolicy="no-referrer" alt="${escapeHtml(r.title)}" onerror="this.style.display='none'">` : ''}

      <div class="info-strip tabular">
        <div class="info-item"><strong>País</strong>${escapeHtml(r.country)}</div>
        <div class="info-item"><strong>Categoría</strong>${escapeHtml(r.type)}</div>
        <div class="info-item"><strong>Tiempo activo</strong>${r.activeMin} min</div>
        <div class="info-item"><strong>Tiempo total</strong>${r.totalMin} min</div>
        <div class="info-item"><strong>Dificultad</strong>${escapeHtml(r.diff)}</div>
        <div class="info-item"><strong>Cantidad</strong>${escapeHtml(yieldDisplay)}</div>
        ${extraStrip}
      </div>

      ${scalerHtml}

      <h3 class="section-title first">Ingredientes</h3>
      <ul class="ing-list">${ingHtml}</ul>

      <h3 class="section-title">Elaboración paso a paso (${(r.steps || []).length} pasos)</h3>
      <ol class="steps-list">${stepsHtml}</ol>

      <div class="note-box">
        <strong>Disponibilidad y sustituciones en España</strong>
        ${escapeHtml(r.subs || 'Todos los ingredientes se encuentran fácilmente en supermercados habituales en España.')}
      </div>

      <div class="note-box">
        <strong>${escapeHtml(CONFIG.tipLabel)}</strong>
        ${escapeHtml(r.tip || '')}
      </div>

      <div class="personal-note-block no-print">
        <label for="personalNote">Mis notas personales</label>
        <textarea id="personalNote" rows="3" placeholder="Anota ajustes de punto de sal, horno, presentación o comentarios...">${escapeHtml(savedNote)}</textarea>
      </div>
    `;

    const noteEl = document.getElementById('personalNote');
    if (noteEl) {
      noteEl.addEventListener('input', () => {
        localStorage.setItem(noteKey, noteEl.value);
      });
    }
  }

  function openIndexModal() {
    lastTriggerEl = document.activeElement;
    const byCountry = {};
    const byType = {};
    const byTemp = {};
    RECIPES.forEach(r => {
      if (r.country) byCountry[r.country] = (byCountry[r.country] || 0) + 1;
      if (r.type) byType[r.type] = (byType[r.type] || 0) + 1;
      if (r.temp) byTemp[r.temp] = (byTemp[r.temp] || 0) + 1;
    });

    const tempBlock = CONFIG.features.extraFilters
      ? `
        <h3 class="section-title">Por temperatura de servicio</h3>
        <div class="index-chips">
          ${Object.keys(byTemp).map(t => `<button type="button" class="chip tabular" data-index-select="tempFilter" data-index-filter="${escapeHtml(t)}">${escapeHtml(t)} (${byTemp[t]})</button>`).join('')}
        </div>
        <h3 class="section-title">Por comodidad en casa</h3>
        <div class="index-chips">
          <button type="button" class="chip" data-index-select="advanceFilter" data-index-filter="antelacion">Apto con antelación</button>
          <button type="button" class="chip" data-index-select="advanceFilter" data-index-filter="nocook">Sin cocción</button>
          <button type="button" class="chip" data-index-select="advanceFilter" data-index-filter="momento">Al momento</button>
        </div>`
      : '';

    document.getElementById('indexBody').innerHTML = `
      <h3 class="section-title first">Por país o región</h3>
      <div class="index-chips">
        ${Object.keys(byCountry).sort((a, b) => a.localeCompare(b, 'es'))
          .map(c => `<button type="button" class="chip tabular" data-index-select="countryFilter" data-index-filter="${escapeHtml(c)}">${escapeHtml(c)} (${byCountry[c]})</button>`).join('')}
      </div>

      <h3 class="section-title">Por categoría</h3>
      <div class="index-chips">
        ${Object.keys(byType).sort((a, b) => a.localeCompare(b, 'es'))
          .map(t => `<button type="button" class="chip tabular" data-index-select="typeFilter" data-index-filter="${escapeHtml(t)}">${escapeHtml(t)} (${byType[t]})</button>`).join('')}
      </div>

      ${tempBlock}

      <h3 class="section-title">Por tiempo estimado</h3>
      <div class="index-chips">
        <button type="button" class="chip" data-index-select="timeFilter" data-index-filter="fast">${escapeHtml(CONFIG.timeLabels.fast)}</button>
        <button type="button" class="chip" data-index-select="timeFilter" data-index-filter="medium">${escapeHtml(CONFIG.timeLabels.medium)}</button>
        <button type="button" class="chip" data-index-select="timeFilter" data-index-filter="long">${escapeHtml(CONFIG.timeLabels.long)}</button>
      </div>
    `;
    openModal('indexModal');
  }

  function filterFromIndex(selectId, val) {
    resetFilters();
    const sel = document.getElementById(selectId);
    if (sel) sel.value = val;
    renderRecipes();
    closeModal('indexModal');
  }

  function openEquivModal() {
    lastTriggerEl = document.activeElement;
    openModal('equivModal');
  }

  /* ── Planificador inteligente de picoteo ── */
  function pickRandom(pool, excludeIds) {
    const clean = pool.filter(r => !excludeIds.has(r.id));
    const list = clean.length ? clean : pool;
    if (!list.length) return null;
    return list[Math.floor(Math.random() * list.length)];
  }

  function getPlannerPool() {
    return RECIPES.filter(r => {
      if (plannerMode === 'fast') return r.totalMin <= 30;
      if (plannerMode === 'advance') return r.advance === 'Apto con antelación';
      if (plannerMode === 'nocook') return Boolean(r.noCook);
      return true;
    });
  }

  function generatePlannerMenu() {
    const pool = getPlannerPool();
    const usedIds = new Set();
    plannerSlots = CONFIG.categories.map(cat => {
      const catPool = pool.filter(r => r.type === cat);
      let chosen = pickRandom(catPool, usedIds);
      let note = '';
      if (!chosen && pool.length) {
        chosen = pickRandom(pool, usedIds);
        if (chosen) note = `Sustituto (${chosen.type}) por filtro activo`;
      }
      if (chosen) usedIds.add(chosen.id);
      return { category: cat, recipe: chosen, note };
    });
    renderPlannerBody();
  }

  function rerollPlannerSlot(idx) {
    const slot = plannerSlots[idx];
    if (!slot) return;
    const pool = getPlannerPool();
    const usedIds = new Set(plannerSlots.map(s => s.recipe?.id).filter(Boolean));
    let catPool = pool.filter(r => r.type === slot.category);
    let chosen = pickRandom(catPool, usedIds);
    let note = '';
    if (!chosen) {
      chosen = pickRandom(pool, usedIds);
      if (chosen) note = `Sustituto (${chosen.type})`;
    }
    slot.recipe = chosen;
    slot.note = note;
    renderPlannerBody();
  }

  function openPlannerModal() {
    lastTriggerEl = document.activeElement;
    if (plannerSlots.length === 0 && RECIPES.length > 0) {
      generatePlannerMenu();
    } else {
      renderPlannerBody();
    }
    openModal('plannerModal');
  }

  function renderPlannerBody() {
    const body = document.getElementById('plannerBody');
    if (!body) return;

    if (RECIPES.length === 0) {
      body.innerHTML = `<p>Cuando subas los archivos JSON de aperitivos podrás generar propuestas equilibradas de mesa automáticamente.</p>`;
      return;
    }

    const occ = OCCASIONS[plannerOccasion] || OCCASIONS.coctel;
    const totalPieces = plannerGuests * occ.perPerson;
    const activeSlots = plannerSlots.filter(s => s.recipe).length || 5;
    const perDish = Math.max(4, Math.ceil(totalPieces / activeSlots));

    const itemsHtml = plannerSlots.map((slot, idx) => {
      const r = slot.recipe;
      if (!r) {
        return `<div class="planner-item"><div><div class="planner-item-meta">${escapeHtml(slot.category)}</div><p class="planner-item-sub">No hay recetas disponibles con este filtro.</p></div></div>`;
      }
      const label = r.unitLabel || CONFIG.defaultYieldUnit;
      return `
        <div class="planner-item">
          <div>
            <div class="planner-item-meta">${escapeHtml(slot.category)}${slot.note ? ` · ${escapeHtml(slot.note)}` : ''}</div>
            <h3 class="planner-item-title">${escapeHtml(r.title)}</h3>
            <p class="planner-item-sub tabular">${escapeHtml(r.country)} · ${escapeHtml(r.temp || '—')} · ${r.totalMin} min · Calcular <strong>${perDish} ${escapeHtml(label)}</strong></p>
          </div>
          <div class="planner-item-actions no-print">
            <button type="button" class="btn btn-outline btn-sm" onclick="window._app.rerollPlannerSlot(${idx})">Cambiar</button>
            <button type="button" class="btn btn-primary btn-sm" onclick="window._app.openRecipeFromPlanner(${r.id}, ${perDish})">Ver (${perDish})</button>
          </div>
        </div>`;
    }).join('');

    body.innerHTML = `
      <div class="planner-controls no-print">
        <div class="field">
          <label for="plannerGuestsInput">Invitados</label>
          <input type="number" id="plannerGuestsInput" min="2" max="40" value="${plannerGuests}">
        </div>
        <div class="field">
          <label for="plannerOccasionSelect">Tipo de ocasión</label>
          <select id="plannerOccasionSelect">
            <option value="vermut" ${plannerOccasion === 'vermut' ? 'selected' : ''}>Entrante / vermut (4/pers.)</option>
            <option value="coctel" ${plannerOccasion === 'coctel' ? 'selected' : ''}>Cóctel de pie (8/pers.)</option>
            <option value="picoteo" ${plannerOccasion === 'picoteo' ? 'selected' : ''}>Cena de picoteo (11/pers.)</option>
          </select>
        </div>
        <div class="field">
          <label for="plannerModeSelect">Priorizar</label>
          <select id="plannerModeSelect">
            <option value="all" ${plannerMode === 'all' ? 'selected' : ''}>Variedad total</option>
            <option value="fast" ${plannerMode === 'fast' ? 'selected' : ''}>Rápidas (≤ 30 min)</option>
            <option value="advance" ${plannerMode === 'advance' ? 'selected' : ''}>Aptas con antelación</option>
            <option value="nocook" ${plannerMode === 'nocook' ? 'selected' : ''}>Sin cocción</option>
          </select>
        </div>
      </div>

      <p class="planner-summary tabular">
        ${plannerGuests} personas · ${escapeHtml(occ.label)}: unas <strong>${totalPieces} piezas en total</strong> (~${perDish} por plato). Al pulsar «Ver», la receta se abre ya escalada a esa cantidad.
      </p>

      <div class="planner-list">${itemsHtml}</div>

      <div class="planner-footer-actions no-print">
        <button type="button" class="btn btn-primary" onclick="window._app.generatePlannerMenu()">Generar otro menú completo</button>
        <button type="button" class="btn btn-outline" onclick="window.print()">Imprimir menú</button>
      </div>
    `;

    document.getElementById('plannerGuestsInput').addEventListener('change', e => {
      plannerGuests = Math.max(2, Math.min(40, Number(e.target.value) || 6));
      renderPlannerBody();
    });
    document.getElementById('plannerOccasionSelect').addEventListener('change', e => {
      plannerOccasion = e.target.value;
      renderPlannerBody();
    });
    document.getElementById('plannerModeSelect').addEventListener('change', e => {
      plannerMode = e.target.value;
      generatePlannerMenu();
    });
  }

  function openRecipeFromPlanner(id, units) {
    closeModal('plannerModal');
    openRecipe(id, units);
  }

  function openModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.add('open');
    document.body.style.overflow = 'hidden';
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.remove('open');
    const anyOpen = document.querySelector('.modal-backdrop.open');
    if (!anyOpen) document.body.style.overflow = '';
    if (id === 'recipeModal' && history.replaceState && window.location.hash.includes('receta=')) {
      history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    if (lastTriggerEl && typeof lastTriggerEl.focus === 'function') {
      lastTriggerEl.focus();
      lastTriggerEl = null;
    }
  }

  function closeOnBackdrop(e, id) {
    if (e.target.id === id) closeModal(id);
  }

  function bindKeyboard() {
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        ['recipeModal', 'indexModal', 'equivModal', 'plannerModal'].forEach(id => {
          const el = document.getElementById(id);
          if (el && el.classList.contains('open')) closeModal(id);
        });
      }
    });
  }

  // Exponer funciones públicas para controles HTML
  window.toggleFavView = toggleFavView;
  window.resetFilters = resetFilters;
  window.renderRecipes = renderRecipes;
  window.openIndexModal = openIndexModal;
  window.openEquivModal = openEquivModal;
  window.openPlannerModal = openPlannerModal;
  window.closeModal = closeModal;
  window.closeOnBackdrop = closeOnBackdrop;
  window._app = {
    setScale,
    setUnits,
    openEquivModal,
    rerollPlannerSlot,
    generatePlannerMenu,
    openRecipeFromPlanner
  };

  init();
})();const DATA_FILES = [
  'data/recetas_1.json',
  'data/recetas_2.json',
  'data/recetas_3.json',
  'data/recetas_4.json'
];

let RECIPES = [];
let favorites = JSON.parse(localStorage.getItem('recetario_favs') || '[]');
let showOnlyFavs = false;
let currentRecipe = null;
let currentScale = 1;

async function init() {
  try {
    const results = await Promise.all(
      DATA_FILES.map(file =>
        fetch(file)
          .then(res => (res.ok ? res.json() : []))
          .catch(() => [])
      )
    );
    RECIPES = results.flat();
    if (RECIPES.length === 0) {
      throw new Error('No se encontraron recetas en data/recetas_1.json ... recetas_4.json');
    }
    populateFiltersWithCounts();
    updateFavCount();
    renderRecipes();
  } catch (err) {
    document.getElementById('resultCounter').textContent = 'Error cargando los archivos JSON.';
    document.getElementById('recipeGrid').innerHTML = `<div style="grid-column:1/-1;padding:2rem;background:#fff;border-radius:12px;border:1px solid #d9822b;">
      <strong>Aviso técnico:</strong> ${err.message}. Comprueba que los archivos estén dentro de <code>~/recetario/data/</code>.
    </div>`;
  }
}

function populateFiltersWithCounts() {
  // 1. Países con contador
  const countryCounts = {};
  const typeCounts = {};
  const timeCounts = { fast: 0, medium: 0, long: 0 };
  const diffCounts = {};

  RECIPES.forEach(r => {
    countryCounts[r.country] = (countryCounts[r.country] || 0) + 1;
    typeCounts[r.type] = (typeCounts[r.type] || 0) + 1;
    if (timeCounts[r.timeCat] !== undefined) timeCounts[r.timeCat]++;
    diffCounts[r.diff] = (diffCounts[r.diff] || 0) + 1;
  });

  const cSelect = document.getElementById('countryFilter');
  cSelect.innerHTML = `<option value="">Todos los países (${RECIPES.length})</option>`;
  Object.keys(countryCounts).sort().forEach(c => {
    const opt = document.createElement('option');
    opt.value = c;
    opt.textContent = `${c} (${countryCounts[c]})`;
    cSelect.appendChild(opt);
  });

  // 2. Tipos con contador
  const tSelect = document.getElementById('typeFilter');
  const typesOrder = [
    'Tartas y Pasteles',
    'Bizcochos y Masas Horneadas',
    'Bollería y Panes Dulces',
    'Postres de Cuchara y Sin Horno',
    'Galletas y Pequeños Dulces'
  ];
  tSelect.innerHTML = `<option value="">Todos los tipos (${RECIPES.length})</option>`;
  typesOrder.forEach(t => {
    const count = typeCounts[t] || 0;
    const opt = document.createElement('option');
    opt.value = t;
    opt.textContent = `${t} (${count})`;
    tSelect.appendChild(opt);
  });

  // 3. Tiempos con contador
  const timeSelect = document.getElementById('timeFilter');
  timeSelect.innerHTML = `
    <option value="">Cualquier tiempo (${RECIPES.length})</option>
    <option value="fast">Menos de 45 min (${timeCounts.fast})</option>
    <option value="medium">45 a 90 min (${timeCounts.medium})</option>
    <option value="long">Más de 90 min / Con reposo (${timeCounts.long})</option>
  `;

  // 4. Dificultad con contador
  const dSelect = document.getElementById('diffFilter');
  dSelect.innerHTML = `
    <option value="">Cualquier dificultad (${RECIPES.length})</option>
    <option value="Fácil">Fácil (${diffCounts['Fácil'] || 0})</option>
    <option value="Media">Media (${diffCounts['Media'] || 0})</option>
    <option value="Avanzada">Avanzada (${diffCounts['Avanzada'] || 0})</option>
  `;
}

function updateFavCount() {
  document.getElementById('favCount').textContent = favorites.length;
}

function toggleFav(e, id) {
  e.stopPropagation();
  if (favorites.includes(id)) {
    favorites = favorites.filter(f => f !== id);
  } else {
    favorites.push(id);
  }
  localStorage.setItem('recetario_favs', JSON.stringify(favorites));
  updateFavCount();
  renderRecipes();
}

function toggleFavView(onlyFavs) {
  showOnlyFavs = onlyFavs;
  document.getElementById('btnAll').classList.toggle('active', !onlyFavs);
  document.getElementById('btnFavs').classList.toggle('active', onlyFavs);
  renderRecipes();
}

function resetFilters() {
  document.getElementById('searchInput').value = '';
  document.getElementById('typeFilter').value = '';
  document.getElementById('countryFilter').value = '';
  document.getElementById('timeFilter').value = '';
  document.getElementById('diffFilter').value = '';
  toggleFavView(false);
}

function renderRecipes() {
  const q = document.getElementById('searchInput').value.toLowerCase().trim();
  const type = document.getElementById('typeFilter').value;
  const country = document.getElementById('countryFilter').value;
  const timeCat = document.getElementById('timeFilter').value;
  const diff = document.getElementById('diffFilter').value;

  const filtered = RECIPES.filter(r => {
    if (showOnlyFavs && !favorites.includes(r.id)) return false;
    if (type && r.type !== type) return false;
    if (country && r.country !== country) return false;
    if (timeCat && r.timeCat !== timeCat) return false;
    if (diff && r.diff !== diff) return false;
    if (q) {
      const hay = (r.title + ' ' + r.country + ' ' + r.type + ' ' + r.desc + ' ' + r.ingredients.map(i => i.name).join(' ')).toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  document.getElementById('resultCounter').textContent = `Mostrando ${filtered.length} de ${RECIPES.length} recetas`;

  const grid = document.getElementById('recipeGrid');
  if (filtered.length === 0) {
    grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:2.5rem;background:#fff;border-radius:12px;border:1px solid var(--border);">
      <p style="font-size:1.1rem;font-weight:600;">No hay recetas que coincidan con los filtros actuales.</p>
      <button class="btn btn-primary" style="margin-top:0.8rem;" onclick="resetFilters()">Ver todas las recetas</button>
    </div>`;
    return;
  }

  grid.innerHTML = filtered.map(r => {
    const isFav = favorites.includes(r.id);
    return `
      <div class="card" onclick="openRecipe(${r.id})">
        <div class="card-img-wrap">
          <img src="${r.img}" referrerpolicy="no-referrer" alt="${r.title}" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display='block';">
          <span class="card-fallback" style="display:none;">${r.emoji}</span>
          <span class="badge-country">${r.country}</span>
          <button class="fav-btn" title="Guardar favorita" onclick="toggleFav(event, ${r.id})">${isFav ? '❤️' : '🤍'}</button>
        </div>
        <div class="card-body">
          <div class="card-title">${r.title}</div>
          <div class="card-meta">
            <span class="tag">${r.type}</span>
            <span class="tag">⏱️ ${r.totalMin} min</span>
            <span class="tag">📊 ${r.diff}</span>
          </div>
          <p class="card-desc">${r.desc}</p>
        </div>
      </div>
    `;
  }).join('');
}

function formatAmount(val, scale) {
  const res = val * scale;
  return Number.isInteger(res) ? res : res.toFixed(1).replace('.0', '');
}

function openRecipe(id) {
  currentRecipe = RECIPES.find(r => r.id === id);
  currentScale = 1;
  renderRecipeModal();
  document.getElementById('recipeModal').classList.add('open');
}

function setScale(s) {
  currentScale = s;
  renderRecipeModal();
}

function renderRecipeModal() {
  const r = currentRecipe;
  if (!r) return;
  document.getElementById('mTitle').textContent = `${r.title} (${r.country})`;
  const savedNote = localStorage.getItem('recetario_note_' + r.id) || '';

  const ingHtml = r.ingredients.map((ing, idx) => `
    <li id="ing_${idx}">
      <input type="checkbox" onchange="document.getElementById('ing_${idx}').classList.toggle('checked', this.checked)">
      <span><strong>${formatAmount(ing.amount, currentScale)} ${ing.unit}</strong> <small style="color:var(--muted);">(${ing.orig})</small> — ${ing.name}</span>
    </li>
  `).join('');

  const stepsHtml = r.steps.map(s => `<li>${s}</li>`).join('');

  document.getElementById('mBody').innerHTML = `
    <img class="modal-hero" src="${r.img}" referrerpolicy="no-referrer" alt="${r.title}" onerror="this.style.display='none'">
    <div class="info-strip">
      <div class="info-item"><strong>País</strong>${r.country}</div>
      <div class="info-item"><strong>Categoría</strong>${r.type}</div>
      <div class="info-item"><strong>Tiempo Activo</strong>${r.activeMin} min</div>
      <div class="info-item"><strong>Tiempo Total</strong>${r.totalMin} min</div>
      <div class="info-item"><strong>Dificultad</strong>${r.diff}</div>
      <div class="info-item"><strong>Raciones</strong>${r.yield}</div>
    </div>

    <div class="scaler-bar no-print">
      <span style="font-weight:700;font-size:0.85rem;">Ajustar cantidades:</span>
      ${[0.5, 1, 1.5, 2].map(s => `<button class="scale-btn ${currentScale === s ? 'active' : ''}" onclick="setScale(${s})">${s}x</button>`).join('')}
      <button class="btn btn-outline" style="margin-left:auto;padding:0.28rem 0.65rem;font-size:0.8rem;" onclick="openEquivModal()">⚖️ Equivalencias</button>
    </div>

    <h3 class="section-title">Ingredientes</h3>
    <ul class="ing-list">${ingHtml}</ul>

    <h3 class="section-title">Elaboración paso a paso (${r.steps.length} pasos)</h3>
    <ol class="steps-list">${stepsHtml}</ol>

    <div class="box-alert">
      <strong>🇪🇸 Disponibilidad y sustituciones en España:</strong> ${r.subs}
    </div>
    <div class="box-tip">
      <strong>💡 Consejo del pastelero:</strong> ${r.tip}
    </div>

    <div class="no-print">
      <h3 class="section-title">📝 Mis notas personales</h3>
      <textarea rows="2" placeholder="Anota tus ajustes de horno, molde o sabor..." oninput="localStorage.setItem('recetario_note_${r.id}', this.value)">${savedNote}</textarea>
    </div>
  `;
}

function openEquivModal() {
  document.getElementById('equivModal').classList.add('open');
}

function openIndexModal() {
  const byCountry = {};
  const byType = {};
  RECIPES.forEach(r => {
    byCountry[r.country] = (byCountry[r.country] || 0) + 1;
    byType[r.type] = (byType[r.type] || 0) + 1;
  });

  document.getElementById('indexBody').innerHTML = `
    <h3 class="section-title">Por País / Región</h3>
    <div class="index-chips">
      ${Object.keys(byCountry).sort().map(c => `<span class="chip" onclick="filterFromIndex('countryFilter','${c}')">${c} (${byCountry[c]})</span>`).join('')}
    </div>
    <h3 class="section-title">Por Tipo de Repostería</h3>
    <div class="index-chips">
      ${Object.keys(byType).sort().map(t => `<span class="chip" onclick="filterFromIndex('typeFilter','${t}')">${t} (${byType[t]})</span>`).join('')}
    </div>
    <h3 class="section-title">Por Tiempo Estimado</h3>
    <div class="index-chips">
      <span class="chip" onclick="filterFromIndex('timeFilter','fast')">⚡ Rápidas (menos de 45 min)</span>
      <span class="chip" onclick="filterFromIndex('timeFilter','medium')">⏱️ Medias (45 a 90 min)</span>
      <span class="chip" onclick="filterFromIndex('timeFilter','long')">🕰️ Elaboradas / Con reposo (+90 min)</span>
    </div>
  `;
  document.getElementById('indexModal').classList.add('open');
}

function filterFromIndex(selectId, val) {
  resetFilters();
  document.getElementById(selectId).value = val;
  renderRecipes();
  closeModal('indexModal');
}

function closeModal(id) {
  document.getElementById(id).classList.remove('open');
}

function closeOnBackdrop(e, id) {
  if (e.target.id === id) closeModal(id);
}

init();
