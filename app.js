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
    try {
      localStorage.setItem(CONFIG.storage.favsKey, JSON.stringify(favorites));
    } catch {
      /* almacenamiento bloqueado */
    }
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
        return `<a class="switcher-pill ${isActive ? 'active' : ''}" href="${escapeHtml(col.href)}">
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
      mountAiToolbar();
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
    const matchRecipe = hash.match(/receta[=-](\d+)/);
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
      if (recipeAdvanceValue(r) === 'Apto con antelación') advanceCounts.antelacion++;
      if (r.noCook) advanceCounts.nocook++;
      if (recipeAdvanceValue(r) === 'Al momento') advanceCounts.momento++;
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
      if (adv === 'antelacion' && recipeAdvanceValue(r) !== 'Apto con antelación') return false;
      if (adv === 'nocook' && !r.noCook) return false;
      if (adv === 'momento' && recipeAdvanceValue(r) !== 'Al momento') return false;
      if (q) {
        const hay = [
          r.title, r.country, r.type, r.desc, r.temp || '', recipeAdvanceValue(r),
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
    let savedNote = '';
    try {
      savedNote = localStorage.getItem(noteKey) || '';
    } catch {
      savedNote = '';
    }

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

    const prepParts = [];
    if (r.noCook) prepParts.push('Sin cocción');
    if (recipeAdvanceValue(r)) prepParts.push(recipeAdvanceValue(r));

    const extraStrip = CONFIG.features.extraFilters
      ? `
        <div class="info-item"><strong>Servicio</strong>${escapeHtml(r.temp || '—')}</div>
        <div class="info-item"><strong>Preparación</strong>${escapeHtml(prepParts.join(' · ') || '—')}</div>`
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
        try {
          localStorage.setItem(noteKey, noteEl.value);
        } catch {
          /* almacenamiento bloqueado */
        }
      });
    }

    attachRecipeAiPanels();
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
      if (plannerMode === 'advance') return recipeAdvanceValue(r) === 'Apto con antelación';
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
    const catPool = pool.filter(r => r.type === slot.category);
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
    if (id === 'recipeModal' && history.replaceState && /receta[=-]\d+/.test(window.location.hash)) {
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
        const aiModal = document.getElementById('aiToolModal');
        if (aiModal && aiModal.classList.contains('open')) return;
        const openModals = ['plannerModal', 'equivModal', 'indexModal', 'recipeModal']
          .map(id => ({ id, el: document.getElementById(id) }))
          .filter(m => m.el && m.el.classList.contains('open'));
        if (openModals.length) closeModal(openModals[0].id);
      }
    });
  }

  /* ══════════ Funciones de IA opcionales (Cloudflare Worker vía ai-client.js) ══════════ */
  const AI = window.RecetarioAI || null;
  const aiState = { recipeId: null, question: '', chef: null, chefScaleLabel: '', note: null };
  const shopSelection = new Map(); // key -> { recipe, value }

  function aiKey(col, id) { return col + ':' + Number(id); }

  function recipeAdvanceValue(r) {
    if (AI) return AI.reconcileAdvance(r);
    return (r && r.advance) || '';
  }

  function scaledAmount(amount, scale) {
    if (typeof amount !== 'number' || Number.isNaN(amount)) return undefined;
    return Math.round(amount * scale * 10) / 10;
  }

  function formatNum(n) {
    return Number.isInteger(n) ? String(n) : String(n).replace('.', ',');
  }

  /** Ingredientes ya escalados con el factor indicado. */
  function scaledIngredients(recipe, scale) {
    return (recipe.ingredients || []).map(ing => {
      const amount = scaledAmount(ing.amount, scale);
      const parts = [];
      if (amount) parts.push(formatNum(amount) + (ing.unit ? ' ' + ing.unit : ''));
      if (ing.orig && scale === 1) parts.push('(' + ing.orig + ')');
      const text = (parts.length ? parts.join(' ') + ' — ' : '') + (ing.name || '');
      const out = { text };
      if (amount !== undefined) out.amount = amount;
      if (ing.unit) out.unit = String(ing.unit);
      if (ing.name) out.name = String(ing.name);
      return out;
    });
  }

  function currentYieldText(recipe) {
    if (CONFIG.scalerMode === 'units') {
      return currentUnits + ' ' + (recipe.unitLabel || CONFIG.defaultYieldUnit) + ' (' + formatFactor(currentScale) + ' la base de ' + (Number(recipe.baseUnits) || 12) + ')';
    }
    return formatFactor(currentScale) + ' la receta base' + (recipe.yield ? ' (' + recipe.yield + ')' : '');
  }

  function recipeHref(col, id) {
    const c = window.getCollectionById ? window.getCollectionById(col) : null;
    const href = c && c.href ? c.href : (col === 'aperitivos' ? 'aperitivos.html' : 'postres.html');
    return href + '#receta=' + Number(id);
  }

  function collectionShort(col) {
    const c = (window.RECETARIOS || []).find(x => x.id === col);
    return c ? c.shortTitle : col;
  }

  function localCatalogEntries() {
    return RECIPES.map(r => Object.assign({}, r, { collection: CONFIG.id }));
  }

  function discardedNote(discarded) {
    if (!discarded || !discarded.length) return null;
    const text = discarded.length === 1
      ? 'Se descartó 1 sugerencia de la IA que no corresponde a una receta real del recetario.'
      : 'Se descartaron ' + discarded.length + ' sugerencias de la IA que no corresponden a recetas reales del recetario.';
    return AI.el('p', { class: 'ai-discarded', text });
  }

  function aiRecipeCard(item, opts) {
    const o = opts || {};
    const r = item._recipe || {};
    const sameCollection = item.collection === CONFIG.id;
    const meta = [collectionShort(item.collection), r.country, r.type, r.totalMin ? r.totalMin + ' min' : ''].filter(Boolean).join(' · ');
    const title = AI.el('span', { class: 'ai-result-title', text: r.title || ('Receta #' + item.id) });
    const metaEl = AI.el('span', { class: 'ai-result-meta tabular', text: meta });
    const children = [AI.el('span', { class: 'ai-result-main' }, [title, metaEl])];
    if (o.suggested) children.push(AI.el('span', { class: 'ai-result-units tabular', text: o.suggested }));
    let card;
    if (sameCollection) {
      card = AI.el('button', {
        type: 'button', class: 'ai-result-card', role: o.role || null,
        onclick: e => {
          AI.closeTool();
          openRecipe(item.id, o.units || null, null);
        }
      }, children);
    } else {
      card = AI.el('a', { class: 'ai-result-card', role: o.role || null, href: recipeHref(item.collection, item.id) }, children);
    }
    const wrap = AI.el('li', { class: 'ai-result-item', role: o.role === 'option' ? 'none' : null }, [card]);
    if (item.reason) wrap.appendChild(AI.el('p', { class: 'ai-result-reason', text: String(item.reason) }));
    return wrap;
  }

  function mountAiToolbar() {
    if (!AI || document.getElementById('aiMenuBtn')) return;
    const actions = document.querySelector('.header-actions');
    if (actions) {
      actions.appendChild(AI.el('button', { type: 'button', id: 'aiMenuBtn', class: 'btn btn-outline ai-btn ai-toolbar-btn no-print', text: CONFIG.id === 'aperitivos' ? 'Menú con IA' : 'Planear menú (IA)', onclick: e => openAiMenuPlanner(e.currentTarget) }));
      actions.appendChild(AI.el('button', { type: 'button', id: 'aiShopBtn', class: 'btn btn-outline ai-btn ai-toolbar-btn no-print', text: 'Lista de la compra (IA)', onclick: e => openAiShoppingList(e.currentTarget) }));
      actions.appendChild(AI.el('button', { type: 'button', id: 'aiImportBtn', class: 'btn btn-outline ai-btn ai-toolbar-btn no-print', text: 'Adaptar receta (IA)', onclick: e => openAiImport(e.currentTarget) }));
      actions.appendChild(AI.el('button', { type: 'button', id: 'aiSettingsBtn', class: 'btn btn-ghost ai-btn ai-toolbar-btn no-print', text: 'Ajustes de IA', 'aria-label': 'Ajustes de IA', onclick: e => AI.openSettings(e.currentTarget) }));
    }
    const searchRow = document.querySelector('.controls-panel .search-row');
    if (searchRow) {
      searchRow.appendChild(AI.el('button', { type: 'button', id: 'aiSemanticBtn', class: 'btn btn-outline ai-btn no-print', text: 'Buscar por antojo (IA)', onclick: e => openAiSemantic(e.currentTarget) }));
    }
  }

  /* ── #1 Preguntar al chef + #6 revisión de notas (dentro de la ficha) ── */
  function attachRecipeAiPanels() {
    if (!AI || !currentRecipe) return;
    const body = document.getElementById('mBody');
    if (!body) return;
    const r = currentRecipe;
    if (aiState.recipeId !== r.id) {
      aiState.recipeId = r.id;
      aiState.question = '';
      aiState.chef = null;
      aiState.chefScaleLabel = '';
      aiState.note = null;
    }

    // #1 Preguntar al chef
    const chefStatus = AI.el('p', { class: 'ai-status', role: 'status', 'aria-live': 'polite', hidden: true });
    const chefOut = AI.el('div', { class: 'ai-output', 'aria-live': 'polite' });
    const qInput = AI.el('textarea', { id: 'aiChefQuestion', class: 'ai-textarea', rows: '2', maxlength: '600', placeholder: 'Ej. ¿Puedo preparar la masa la víspera? ¿Con qué sustituyo la nata?' });
    qInput.value = aiState.question;
    qInput.addEventListener('input', () => { aiState.question = qInput.value; });
    const askBtn = AI.el('button', { type: 'button', class: 'btn btn-primary ai-btn', text: 'Preguntar al chef' });
    askBtn.addEventListener('click', async () => {
      const question = qInput.value.trim();
      if (question.length < 3) {
        AI.showMessage(chefStatus, 'Escribe una pregunta para el chef.', true);
        return;
      }
      const askedYieldText = currentYieldText(r);
      const payload = {
        recipe: {
          id: Number(r.id),
          title: String(r.title),
          collection: CONFIG.id,
          yieldText: askedYieldText,
          scaleFactor: Math.round(currentScale * 100) / 100,
          ingredients: scaledIngredients(r, currentScale),
          steps: (r.steps || []).map(String),
          subs: r.subs ? String(r.subs) : undefined,
          tip: r.tip ? String(r.tip) : undefined
        },
        question
      };
      if (r.country) payload.recipe.country = String(r.country);
      askBtn.disabled = true;
      AI.clear(chefOut);
      const data = await AI.runWithStatus(AI.request('/v1/chef-ask', payload), chefStatus, 'El chef está pensando…');
      askBtn.disabled = false;
      if (!data) return;
      try {
        aiState.chef = AI.normalizeChefAsk(data);
        aiState.chefScaleLabel = askedYieldText;
        renderChefAnswer(chefOut);
      } catch (err) {
        AI.showMessage(chefStatus, err.message, true);
      }
    });
    const chefPanel = AI.el('section', { class: 'ai-panel no-print', 'aria-labelledby': 'aiChefTitle' }, [
      AI.el('h3', { id: 'aiChefTitle', class: 'section-title ai-panel-title', text: 'Preguntar al chef (IA)' }),
      AI.el('p', { class: 'ai-help', text: 'La pregunta se envía con los ingredientes ya ajustados a la cantidad seleccionada arriba.' }),
      AI.el('label', { for: 'aiChefQuestion', class: 'ai-label', text: 'Tu pregunta sobre esta receta' }),
      qInput,
      AI.el('div', { class: 'ai-actions' }, [askBtn]),
      chefStatus,
      chefOut
    ]);
    if (aiState.chef) renderChefAnswer(chefOut);

    const noteBlock = body.querySelector('.personal-note-block');
    if (noteBlock) body.insertBefore(chefPanel, noteBlock);
    else body.appendChild(chefPanel);

    // #6 Revisión de notas bajo demanda
    if (noteBlock) {
      const noteStatus = AI.el('p', { class: 'ai-status', role: 'status', 'aria-live': 'polite', hidden: true });
      const noteOut = AI.el('div', { class: 'ai-output', 'aria-live': 'polite' });
      const review = async (mode, btn) => {
        const noteEl = document.getElementById('personalNote');
        const note = noteEl ? noteEl.value.trim() : '';
        if (note.length < 5) {
          AI.showMessage(noteStatus, 'Escribe una nota personal de al menos 5 caracteres para revisarla.', true);
          return;
        }
        btn.disabled = true;
        AI.clear(noteOut);
        const payload = {
          mode,
          recipe: {
            id: Number(r.id),
            title: String(r.title),
            collection: CONFIG.id,
            ingredients: (r.ingredients || []).slice(0, 30).map(i => ({ text: [i.amount ? formatNum(i.amount) + (i.unit ? ' ' + i.unit : '') : '', i.name || ''].filter(Boolean).join(' '), name: i.name || '' })),
            steps: (r.steps || []).slice(0, 15).map(s => String(s).slice(0, 300))
          },
          note
        };
        const data = await AI.runWithStatus(AI.request('/v1/note-review', payload), noteStatus, mode === 'variant' ? 'Pensando una variante…' : 'Pasando la nota a limpio…');
        btn.disabled = false;
        if (!data) return;
        try {
          aiState.note = AI.normalizeNoteReview(data, mode);
          renderNoteSuggestion(noteOut);
        } catch (err) {
          AI.showMessage(noteStatus, err.message, true);
        }
      };
      const cleanBtn = AI.el('button', { type: 'button', class: 'btn btn-outline ai-btn', text: 'Limpiar nota' });
      const variantBtn = AI.el('button', { type: 'button', class: 'btn btn-outline ai-btn', text: 'Proponer variante' });
      cleanBtn.addEventListener('click', () => review('clean', cleanBtn));
      variantBtn.addEventListener('click', () => review('variant', variantBtn));
      const reviewBar = AI.el('div', { class: 'ai-note-review no-print' }, [
        AI.el('div', { class: 'ai-actions' }, [cleanBtn, variantBtn]),
        AI.el('p', { class: 'ai-help', text: 'La IA solo revisa tu nota cuando pulsas uno de estos botones y nunca la sustituye.' }),
        noteStatus,
        noteOut
      ]);
      noteBlock.appendChild(reviewBar);
      if (aiState.note) renderNoteSuggestion(noteOut);
    }
  }

  function renderChefAnswer(container) {
    AI.clear(container);
    const res = aiState.chef;
    if (!res) return;
    if (aiState.chefScaleLabel) {
      const nowLabel = currentRecipe ? currentYieldText(currentRecipe) : aiState.chefScaleLabel;
      const changed = nowLabel !== aiState.chefScaleLabel;
      container.appendChild(AI.el('p', {
        class: 'ai-help ai-scale-badge tabular',
        text: 'Respuesta calculada para: ' + aiState.chefScaleLabel + (changed ? ' · Has cambiado la cantidad a ' + nowLabel + ' (vuelve a preguntar si quieres recalcular).' : '')
      }));
    }
    container.appendChild(AI.el('p', { class: 'ai-answer', text: res.answer }));
    if (res.tips.length) {
      container.appendChild(AI.el('ul', { class: 'ai-tips' }, res.tips.map(t => AI.el('li', { text: t }))));
    }
    if (res.warnings.length) {
      container.appendChild(AI.el('ul', { class: 'ai-tips ai-warnings' }, res.warnings.map(t => AI.el('li', { text: t }))));
    }
  }

  function renderNoteSuggestion(container) {
    AI.clear(container);
    const sug = aiState.note;
    if (!sug) return;
    const feedback = AI.el('span', { class: 'ai-inline-feedback', role: 'status' });
    const copyBtn = AI.el('button', {
      type: 'button', class: 'btn btn-outline ai-btn', text: 'Copiar',
      onclick: async () => { feedback.textContent = (await AI.copyText(sug.result)) ? 'Copiado.' : 'No se pudo copiar.'; }
    });
    const appendBtn = AI.el('button', {
      type: 'button', class: 'btn btn-primary ai-btn', text: 'Añadir debajo',
      onclick: () => {
        const noteEl = document.getElementById('personalNote');
        if (!noteEl || !currentRecipe) return;
        const base = noteEl.value.replace(/\s+$/, '');
        noteEl.value = (base ? base + '\n\n' : '') + sug.result;
        // Guardado explícito: solo al pulsar «Añadir debajo», con el prefijo propio de la colección
        try {
          localStorage.setItem(CONFIG.storage.notePrefix + currentRecipe.id, noteEl.value);
        } catch { /* almacenamiento bloqueado */ }
        feedback.textContent = 'Añadido debajo de tu nota y guardado.';
      }
    });
    container.appendChild(AI.el('div', { class: 'ai-suggestion' }, [
      AI.el('strong', { class: 'ai-suggestion-label', text: sug.mode === 'variant' ? 'Variante propuesta por la IA' : 'Nota pasada a limpio por la IA' }),
      AI.el('p', { class: 'ai-suggestion-text', text: sug.result }),
      sug.changes.length ? AI.el('ul', { class: 'ai-tips' }, sug.changes.map(c => AI.el('li', { text: c }))) : null,
      AI.el('div', { class: 'ai-actions' }, [copyBtn, appendBtn, feedback])
    ]));
  }

  /* ── #2 Planear menú / picoteo ── */
  function openAiMenuPlanner(triggerEl) {
    if (!AI) return;
    const body = AI.openTool(CONFIG.id === 'aperitivos' ? 'Planear picoteo con IA' : 'Planear menú con IA', triggerEl);
    const prompt = AI.el('textarea', { id: 'aiMenuPrompt', class: 'ai-textarea', rows: '3', maxlength: '500', placeholder: CONFIG.id === 'aperitivos' ? 'Ej. Picoteo para vermut, algo frío que se pueda hacer antes y un bocado caliente.' : 'Ej. Una tarta de chocolate para una celebración, sin horno si puede ser.' });
    const guests = AI.el('input', { type: 'number', id: 'aiMenuGuests', class: 'ai-input', min: '1', max: '60', placeholder: 'Opcional' });
    const status = AI.el('p', { class: 'ai-status', role: 'status', 'aria-live': 'polite', hidden: true });
    const out = AI.el('div', { class: 'ai-output', 'aria-live': 'polite' });
    const btn = AI.el('button', { type: 'button', class: 'btn btn-primary ai-btn', text: 'Proponer menú' });
    btn.addEventListener('click', async () => {
      const text = prompt.value.trim();
      if (text.length < 3) {
        AI.showMessage(status, 'Describe brevemente qué menú o picoteo necesitas.', true);
        return;
      }
      if (!RECIPES.length) {
        AI.showMessage(status, 'Todavía no hay recetas cargadas.', true);
        return;
      }
      const payload = {
        prompt: text,
        collection: CONFIG.id,
        catalog: AI.buildCompactCatalog(RECIPES, CONFIG.id)
      };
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
      const checked = AI.validateCatalogItems(plan.items, localCatalogEntries(), plan.discardedIds, CONFIG.id);
      if (plan.summary) out.appendChild(AI.el('p', { class: 'ai-answer', text: plan.summary }));
      if (!checked.valid.length) {
        out.appendChild(AI.el('p', { class: 'ai-help', text: 'La IA no propuso ninguna receta real del recetario.' }));
      } else {
        out.appendChild(AI.el('ul', { class: 'ai-result-list', role: 'listbox', 'aria-label': 'Recetas propuestas' }, checked.valid.map(item => {
          const units = Number(item.suggestedUnits);
          const label = item._recipe.unitLabel || CONFIG.defaultYieldUnit;
          const useUnits = CONFIG.scalerMode === 'units' && Number.isFinite(units) && units > 0;
          return aiRecipeCard(item, { role: 'option', units: useUnits ? units : null, suggested: useUnits ? 'Sugerido: ' + units + ' ' + label : '' });
        })));
      }
      if (plan.prepOrder.length) {
        out.appendChild(AI.el('h4', { class: 'ai-subtitle', text: 'Orden de preparación' }));
        out.appendChild(AI.el('ol', { class: 'ai-tips' }, plan.prepOrder.map(p => AI.el('li', { text: p }))));
      }
      const note = discardedNote(checked.discardedIds);
      if (note) out.appendChild(note);
    });
    body.appendChild(AI.el('p', { class: 'ai-help', text: 'Aviso: el filtrado de alérgenos o dietas por IA es orientativo (las fichas del recetario no incluyen campos de alérgenos ni dieta vegetariana). Revisa siempre los ingredientes.' }));
    body.appendChild(AI.el('div', { class: 'field ai-field' }, [AI.el('label', { for: 'aiMenuPrompt', text: '¿Qué necesitas? (restricciones, ocasión, tiempo…)' }), prompt]));
    body.appendChild(AI.el('div', { class: 'field ai-field' }, [AI.el('label', { for: 'aiMenuGuests', text: 'Comensales (opcional)' }), guests]));
    body.appendChild(AI.el('div', { class: 'ai-actions' }, [btn]));
    body.appendChild(status);
    body.appendChild(out);
  }

  /* ── #3 Lista de la compra inteligente ── */
  function shopScaleInfo(recipe, value) {
    if (CONFIG.scalerMode === 'units') {
      const base = Number(recipe.baseUnits) || 12;
      const units = Math.max(1, Math.min(200, Math.round(Number(value) || base)));
      return { scale: units / base, label: units + ' ' + (recipe.unitLabel || CONFIG.defaultYieldUnit) };
    }
    const scale = Number(value) || 1;
    return { scale, label: formatFactor(scale) + (recipe.yield ? ' · ' + recipe.yield : '') };
  }

  function openAiShoppingList(triggerEl) {
    if (!AI) return;
    const body = AI.openTool('Lista de la compra inteligente (IA)', triggerEl);
    const status = AI.el('p', { class: 'ai-status', role: 'status', 'aria-live': 'polite', hidden: true });
    const out = AI.el('div', { class: 'ai-output', 'aria-live': 'polite' });
    const countEl = AI.el('p', { class: 'ai-help tabular', 'aria-live': 'polite' });
    const filterInput = AI.el('input', { type: 'search', id: 'aiShopFilter', class: 'ai-input', placeholder: 'Filtrar recetas por nombre…', 'aria-label': 'Filtrar recetas de la lista de la compra' });
    const list = AI.el('ul', { class: 'ai-shop-list' });
    filterInput.addEventListener('input', () => {
      const q = filterInput.value.toLowerCase().trim();
      list.querySelectorAll('.ai-shop-row').forEach(row => {
        const title = (row.dataset.title || '').toLowerCase();
        row.hidden = Boolean(q && !title.includes(q));
      });
    });
    const updateCount = () => {
      countEl.textContent = 'Seleccionadas: ' + shopSelection.size + ' de 5 (mínimo 2).';
    };

    RECIPES.forEach(r => {
      const key = aiKey(CONFIG.id, r.id);
      const cbId = 'aiShop_' + r.id;
      const cb = AI.el('input', { type: 'checkbox', id: cbId });
      cb.checked = shopSelection.has(key);
      let scaleControl;
      const stored = shopSelection.get(key);
      if (CONFIG.scalerMode === 'units') {
        const base = Number(r.baseUnits) || 12;
        scaleControl = AI.el('input', { type: 'number', class: 'ai-input ai-scale-input', min: '1', max: '200', 'aria-label': 'Unidades de ' + r.title });
        scaleControl.value = stored ? stored.value : (currentRecipe && currentRecipe.id === r.id ? currentUnits : base);
      } else {
        scaleControl = AI.el('select', { class: 'ai-input ai-scale-input', 'aria-label': 'Escala de ' + r.title },
          [0.5, 1, 1.5, 2, 3].map(s => AI.el('option', { value: String(s), text: String(s).replace('.', ',') + 'x' })));
        scaleControl.value = String(stored ? stored.value : (currentRecipe && currentRecipe.id === r.id ? currentScale : 1));
      }
      cb.addEventListener('change', () => {
        if (cb.checked) {
          if (shopSelection.size >= 5) {
            cb.checked = false;
            AI.showMessage(status, 'Puedes seleccionar como máximo 5 recetas.', true);
            return;
          }
          shopSelection.set(key, { recipe: r, value: scaleControl.value });
        } else {
          shopSelection.delete(key);
        }
        updateCount();
      });
      scaleControl.addEventListener('change', () => {
        if (shopSelection.has(key)) shopSelection.set(key, { recipe: r, value: scaleControl.value });
      });
      list.appendChild(AI.el('li', { class: 'ai-shop-row', dataset: { title: r.title } }, [
        AI.el('label', { for: cbId, class: 'ai-shop-label' }, [cb, AI.el('span', { text: r.title })]),
        scaleControl
      ]));
    });

    const btn = AI.el('button', { type: 'button', class: 'btn btn-primary ai-btn', text: 'Generar lista de la compra' });
    btn.addEventListener('click', async () => {
      if (shopSelection.size < 2 || shopSelection.size > 5) {
        AI.showMessage(status, 'Selecciona entre 2 y 5 recetas.', true);
        return;
      }
      const recipes = [...shopSelection.values()].map(({ recipe, value }) => {
        const info = shopScaleInfo(recipe, value);
        return {
          id: Number(recipe.id),
          title: String(recipe.title),
          collection: CONFIG.id,
          scaleLabel: info.label,
          yieldLabel: info.label,
          ingredients: scaledIngredients(recipe, info.scale)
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
      renderShoppingResult(out, shop);
    });

    body.appendChild(AI.el('p', { class: 'ai-help', text: 'Elige de 2 a 5 recetas y ajusta la cantidad de cada una. Se enviarán los ingredientes ya escalados.' }));
    body.appendChild(countEl);
    body.appendChild(AI.el('div', { class: 'field ai-field' }, [filterInput]));
    body.appendChild(list);
    body.appendChild(AI.el('div', { class: 'ai-actions' }, [btn]));
    body.appendChild(status);
    body.appendChild(out);
    updateCount();
  }

  function shoppingToText(shop) {
    const lines = ['Lista de la compra'];
    shop.aisles.forEach(a => {
      lines.push('', a.name);
      a.items.forEach(it => {
        lines.push('- ' + it.item + (it.qty ? ': ' + it.qty : '') + (it.fromRecipes.length ? ' (' + it.fromRecipes.join(', ') + ')' : ''));
      });
    });
    if (shop.optimizations.length) {
      lines.push('', 'Consejos de aprovechamiento');
      shop.optimizations.forEach(o => lines.push('- ' + o));
    }
    return lines.join('\n');
  }

  function renderShoppingResult(out, shop) {
    AI.clear(out);
    if (!shop.aisles.length) {
      out.appendChild(AI.el('p', { class: 'ai-help', text: 'La IA no devolvió ingredientes para la lista.' }));
      return;
    }
    shop.aisles.forEach(a => {
      out.appendChild(AI.el('h4', { class: 'ai-subtitle', text: a.name }));
      out.appendChild(AI.el('ul', { class: 'ai-aisle-list' }, a.items.map(it => AI.el('li', {}, [
        AI.el('span', { class: 'ai-aisle-item', text: it.item }),
        it.qty ? AI.el('span', { class: 'ai-aisle-qty tabular', text: it.qty }) : null,
        it.fromRecipes.length ? AI.el('span', { class: 'ai-aisle-from', text: it.fromRecipes.join(', ') }) : null
      ]))));
    });
    if (shop.optimizations.length) {
      out.appendChild(AI.el('h4', { class: 'ai-subtitle', text: 'Consejos de aprovechamiento' }));
      out.appendChild(AI.el('ul', { class: 'ai-tips' }, shop.optimizations.map(o => AI.el('li', { text: o }))));
    }
    const feedback = AI.el('span', { class: 'ai-inline-feedback', role: 'status' });
    out.appendChild(AI.el('div', { class: 'ai-actions' }, [
      AI.el('button', { type: 'button', class: 'btn btn-outline ai-btn', text: 'Copiar lista', onclick: async () => { feedback.textContent = (await AI.copyText(shoppingToText(shop))) ? 'Lista copiada.' : 'No se pudo copiar.'; } }),
      feedback
    ]));
  }

  /* ── #4 Adaptar receta externa (JSON) ── */
  function openAiImport(triggerEl) {
    if (!AI) return;
    const body = AI.openTool('Adaptar receta externa (JSON)', triggerEl);
    const raw = AI.el('textarea', { id: 'aiImportText', class: 'ai-textarea', rows: '8', maxlength: '14000', placeholder: 'Pega aquí el texto de la receta de un blog, vídeo o mensaje (mín. 30 caracteres, máx. 14.000)…' });
    const col = AI.el('select', { id: 'aiImportCollection', class: 'ai-input' }, [
      AI.el('option', { value: 'postres', text: 'Postres' }),
      AI.el('option', { value: 'aperitivos', text: 'Aperitivos' })
    ]);
    col.value = CONFIG.id;
    const status = AI.el('p', { class: 'ai-status', role: 'status', 'aria-live': 'polite', hidden: true });
    const out = AI.el('div', { class: 'ai-output', 'aria-live': 'polite' });
    const btn = AI.el('button', { type: 'button', class: 'btn btn-primary ai-btn', text: 'Adaptar al formato del recetario' });
    btn.addEventListener('click', async () => {
      const text = raw.value.trim();
      if (text.length < 30) {
        AI.showMessage(status, 'Pega al menos 30 caracteres con los ingredientes o pasos de la receta.', true);
        return;
      }
      const collection = col.value === 'aperitivos' ? 'aperitivos' : 'postres';
      const nextId = collection === CONFIG.id && RECIPES.length
        ? Math.max(0, ...RECIPES.map(r => Number(r.id) || 0)) + 1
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
      renderImportPreview(out, imported, collection);
    });
    body.appendChild(AI.el('div', { class: 'field ai-field' }, [AI.el('label', { for: 'aiImportCollection', text: 'Colección destino' }), col]));
    body.appendChild(AI.el('div', { class: 'field ai-field' }, [AI.el('label', { for: 'aiImportText', text: 'Texto de la receta externa' }), raw]));
    body.appendChild(AI.el('div', { class: 'ai-actions' }, [btn]));
    body.appendChild(status);
    body.appendChild(out);
    body.appendChild(AI.el('p', { class: 'ai-help', text: 'El resultado solo se muestra para copiarlo o descargarlo; nunca se guarda en el recetario.' }));
  }

  function renderImportPreview(out, imported, requestedCollection) {
    AI.clear(out);
    const collection = imported.collection || requestedCollection;
    const check = AI.validateImportedRecipe(imported.recipe, collection);
    const rec = check.recipe;
    const warnings = [...imported.warnings, ...check.warnings];

    if (!check.ok) {
      out.appendChild(AI.el('div', { class: 'ai-notice ai-status-error' }, [
        AI.el('strong', { text: 'La receta adaptada no cumple el esquema:' }),
        AI.el('ul', { class: 'ai-tips' }, check.errors.map(e => AI.el('li', { text: e })))
      ]));
    }

    const preview = AI.el('article', { class: 'ai-import-preview' });
    preview.appendChild(AI.el('p', { class: 'ai-result-meta', text: [collectionShort(collection), rec.country, rec.type].filter(Boolean).join(' · ') }));
    preview.appendChild(AI.el('h3', { class: 'ai-import-title', text: (rec.emoji ? rec.emoji + ' ' : '') + (rec.title || 'Sin título') }));
    if (rec.desc) preview.appendChild(AI.el('p', { text: rec.desc }));
    const facts = [
      'Activo: ' + rec.activeMin + ' min',
      'Total: ' + rec.totalMin + ' min',
      'Dificultad: ' + rec.diff,
      'Cantidad: ' + rec.yield
    ];
    if (collection === 'aperitivos') {
      facts.push('Base: ' + rec.baseUnits + ' ' + rec.unitLabel, 'Servicio: ' + rec.temp, 'Preparación: ' + rec.advance + (rec.noCook ? ' · Sin cocción' : ''));
    }
    preview.appendChild(AI.el('p', { class: 'ai-result-meta tabular', text: facts.join(' · ') }));
    preview.appendChild(AI.el('h4', { class: 'ai-subtitle', text: 'Ingredientes' }));
    preview.appendChild(AI.el('ul', { class: 'ai-tips' }, rec.ingredients.map(i => {
      const qty = i.amount ? formatNum(i.amount) + (i.unit ? ' ' + i.unit : '') : '';
      return AI.el('li', { text: [qty, i.orig ? '(' + i.orig + ')' : '', i.name].filter(Boolean).join(' ') });
    })));
    preview.appendChild(AI.el('h4', { class: 'ai-subtitle', text: 'Elaboración' }));
    preview.appendChild(AI.el('ol', { class: 'ai-tips' }, rec.steps.map(s => AI.el('li', { text: s }))));
    if (rec.subs) preview.appendChild(AI.el('p', {}, [AI.el('strong', { text: 'Sustituciones: ' }), rec.subs]));
    if (rec.tip) preview.appendChild(AI.el('p', {}, [AI.el('strong', { text: 'Consejo: ' }), rec.tip]));
    out.appendChild(preview);

    if (warnings.length) {
      out.appendChild(AI.el('h4', { class: 'ai-subtitle', text: 'Avisos' }));
      out.appendChild(AI.el('ul', { class: 'ai-tips ai-warnings' }, warnings.map(w => AI.el('li', { text: w }))));
    }

    const json = JSON.stringify(rec, null, 2);
    const feedback = AI.el('span', { class: 'ai-inline-feedback', role: 'status' });
    const slug = (rec.title || 'receta').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'receta';
    out.appendChild(AI.el('div', { class: 'ai-actions' }, [
      AI.el('button', { type: 'button', class: 'btn btn-outline ai-btn', text: 'Copiar JSON', onclick: async () => { feedback.textContent = (await AI.copyText(json)) ? 'JSON copiado.' : 'No se pudo copiar.'; } }),
      AI.el('button', { type: 'button', class: 'btn btn-primary ai-btn', text: 'Descargar JSON', onclick: () => AI.downloadJson(collection + '-' + slug + '.json', rec) }),
      feedback
    ]));
    const details = AI.el('details', { class: 'ai-json-details' }, [AI.el('summary', { text: 'Ver JSON' }), AI.el('pre', { class: 'ai-json', text: json })]);
    out.appendChild(details);
  }

  /* ── #5 Buscador semántico / por antojo ── */
  function openAiSemantic(triggerEl) {
    if (!AI) return;
    const body = AI.openTool('Buscar por antojo (IA)', triggerEl);
    const input = AI.el('input', { type: 'search', id: 'aiSemanticQuery', class: 'ai-input', maxlength: '240', placeholder: 'Ej. algo de chocolate sin horno para llevar a una cena' });
    const exact = document.getElementById('searchInput');
    if (exact && exact.value.trim()) input.value = exact.value.trim();
    const status = AI.el('p', { class: 'ai-status', role: 'status', 'aria-live': 'polite', hidden: true });
    const out = AI.el('div', { class: 'ai-output', 'aria-live': 'polite' });
    const btn = AI.el('button', { type: 'button', class: 'btn btn-primary ai-btn', text: 'Buscar por antojo (IA)' });
    const run = async () => {
      const query = input.value.trim();
      if (query.length < 3) {
        AI.showMessage(status, 'Escribe al menos 3 letras para buscar por antojo.', true);
        return;
      }
      btn.disabled = true;
      AI.clear(out);
      const data = await AI.runWithStatus(AI.request('/v1/semantic-search', {
        query,
        collection: CONFIG.id,
        catalog: AI.buildCompactCatalog(RECIPES, CONFIG.id)
      }), status, 'Buscando recetas afines…');
      btn.disabled = false;
      if (!data) return;
      let res;
      try {
        res = AI.normalizeSemanticSearch(data);
      } catch (err) {
        AI.showMessage(status, err.message, true);
        return;
      }
      const checked = AI.validateCatalogItems(res.results, localCatalogEntries(), res.discardedIds, CONFIG.id);
      if (!checked.valid.length) {
        out.appendChild(AI.el('p', { class: 'ai-help', text: 'La IA no encontró recetas reales que encajen con ese antojo.' }));
      } else {
        out.appendChild(AI.el('ul', { class: 'ai-result-list', role: 'listbox', 'aria-label': 'Resultados por antojo' },
          checked.valid.map(item => aiRecipeCard(item, { role: 'option' }))));
      }
      const note = discardedNote(checked.discardedIds);
      if (note) out.appendChild(note);
    };
    btn.addEventListener('click', run);
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        run();
      }
    });
    body.appendChild(AI.el('p', { class: 'ai-help', text: 'Complementa el buscador exacto: describe lo que te apetece y pulsa el botón. No se consulta a la IA mientras escribes.' }));
    body.appendChild(AI.el('div', { class: 'field ai-field' }, [AI.el('label', { for: 'aiSemanticQuery', text: 'Tu antojo' }), input]));
    body.appendChild(AI.el('div', { class: 'ai-actions' }, [btn]));
    body.appendChild(status);
    body.appendChild(out);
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
})();
