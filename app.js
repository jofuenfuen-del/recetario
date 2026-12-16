const DATA_FILES = [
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
    openRecipeFromHash();
  } catch (err) {
    document.getElementById('resultCounter').textContent = 'Error cargando los archivos JSON.';
    document.getElementById('recipeGrid').innerHTML = `
      <div class="empty-state">
        <p><strong>No se pudieron cargar las recetas:</strong> ${err.message}.</p>
        <p>Comprueba que la carpeta <code>data/</code> esté subida junto a <code>index.html</code> en tu repositorio de GitHub Pages.</p>
      </div>
    `;
  }
}

function populateFiltersWithCounts() {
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

  // 1. Países con contador
  const cSelect = document.getElementById('countryFilter');
  cSelect.innerHTML = `<option value="">Todos los países (${RECIPES.length})</option>`;
  Object.keys(countryCounts).sort((a, b) => a.localeCompare(b, 'es')).forEach(c => {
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
      const hay = (
        r.title + ' ' +
        r.country + ' ' +
        r.type + ' ' +
        r.desc + ' ' +
        r.ingredients.map(i => i.name).join(' ')
      ).toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  document.getElementById('resultCounter').textContent = `Mostrando ${filtered.length} de ${RECIPES.length} recetas`;

  const grid = document.getElementById('recipeGrid');
  if (filtered.length === 0) {
    grid.innerHTML = `
      <div class="empty-state">
        <p><strong>No hay recetas que coincidan con los filtros seleccionados.</strong></p>
        <button type="button" class="btn btn-primary" onclick="resetFilters()">Ver todas las recetas</button>
      </div>
    `;
    return;
  }

  grid.innerHTML = filtered.map(r => {
    const isFav = favorites.includes(r.id);
    return `
      <article class="card" tabindex="0" role="button" aria-label="Abrir receta ${r.title}" onclick="openRecipe(${r.id})" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();openRecipe(${r.id});}">
        <div class="card-img-wrap">
          <img src="${r.img}" referrerpolicy="no-referrer" alt="${r.title}" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display='block';">
          <span class="card-fallback" style="display:none;" aria-hidden="true">${r.emoji}</span>
          <span class="badge-country">${r.country}</span>
          <button type="button" class="fav-btn ${isFav ? 'is-fav' : ''}" aria-pressed="${isFav}" title="${isFav ? 'Quitar de favoritas' : 'Guardar en favoritas'}" onclick="toggleFav(event, ${r.id})">${isFav ? '♥' : '♡'}</button>
        </div>
        <div class="card-body">
          <p class="card-meta-line tabular">${r.type} · ${r.totalMin} min · ${r.diff}</p>
          <h2 class="card-title">${r.title}</h2>
          <p class="card-desc">${r.desc}</p>
        </div>
      </article>
    `;
  }).join('');
}

function formatAmount(val, scale) {
  const res = val * scale;
  return Number.isInteger(res) ? res : res.toFixed(1).replace('.0', '');
}

function openRecipe(id) {
  currentRecipe = RECIPES.find(r => r.id === id);
  if (!currentRecipe) return;
  currentScale = 1;
  history.replaceState(null, '', `#receta-${id}`);
  renderRecipeModal();
  document.getElementById('recipeModal').classList.add('open');
}

function openRecipeFromHash() {
  const match = window.location.hash.match(/^#receta-(\d+)$/);
  if (match) {
    const id = Number(match[1]);
    if (RECIPES.some(r => r.id === id)) openRecipe(id);
  }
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
    <li>
      <label class="ing-item" id="ing_${idx}">
        <input type="checkbox" onchange="document.getElementById('ing_${idx}').classList.toggle('checked', this.checked)">
        <span class="ing-text">
          <strong class="tabular">${formatAmount(ing.amount, currentScale)} ${ing.unit}</strong>
          <span class="ing-orig tabular">(${ing.orig})</span> — ${ing.name}
        </span>
      </label>
    </li>
  `).join('');

  const stepsHtml = r.steps.map(s => `<li>${s}</li>`).join('');

  document.getElementById('mBody').innerHTML = `
    <img class="modal-hero" src="${r.img}" referrerpolicy="no-referrer" alt="${r.title}" onerror="this.style.display='none'">

    <div class="info-strip tabular">
      <div class="info-item"><strong>País</strong>${r.country}</div>
      <div class="info-item"><strong>Categoría</strong>${r.type}</div>
      <div class="info-item"><strong>Tiempo activo</strong>${r.activeMin} min</div>
      <div class="info-item"><strong>Tiempo total</strong>${r.totalMin} min</div>
      <div class="info-item"><strong>Dificultad</strong>${r.diff}</div>
      <div class="info-item"><strong>Raciones</strong>${r.yield}</div>
    </div>

    <div class="scaler-bar no-print">
      <span class="scaler-label">Escalar raciones:</span>
      ${[0.5, 1, 1.5, 2].map(s => `<button type="button" class="scale-btn tabular ${currentScale === s ? 'active' : ''}" onclick="setScale(${s})">${s}x</button>`).join('')}
      <button type="button" class="btn btn-outline btn-sm scaler-equiv" onclick="openEquivModal()">Equivalencias</button>
    </div>

    <h3 class="section-title first">Ingredientes</h3>
    <ul class="ing-list">${ingHtml}</ul>

    <h3 class="section-title">Elaboración paso a paso (${r.steps.length} pasos)</h3>
    <ol class="steps-list">${stepsHtml}</ol>

    <div class="note-box">
      <strong>Disponibilidad y sustituciones en España</strong>
      ${r.subs}
    </div>

    <div class="note-box">
      <strong>Consejo del pastelero</strong>
      ${r.tip}
    </div>

    <div class="personal-note-block no-print">
      <label for="personalNote">Mis notas personales</label>
      <textarea id="personalNote" rows="3" placeholder="Anota tus ajustes de horno, molde o punto de azúcar..." oninput="localStorage.setItem('recetario_note_${r.id}', this.value)">${savedNote}</textarea>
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
    <h3 class="section-title first">Por país o región</h3>
    <div class="index-chips tabular">
      ${Object.keys(byCountry).sort((a, b) => a.localeCompare(b, 'es')).map(c => `<button type="button" class="chip" onclick="filterFromIndex('countryFilter','${c}')">${c} (${byCountry[c]})</button>`).join('')}
    </div>

    <h3 class="section-title">Por categoría</h3>
    <div class="index-chips tabular">
      ${Object.keys(byType).sort((a, b) => a.localeCompare(b, 'es')).map(t => `<button type="button" class="chip" onclick="filterFromIndex('typeFilter','${t}')">${t} (${byType[t]})</button>`).join('')}
    </div>

    <h3 class="section-title">Por tiempo total</h3>
    <div class="index-chips">
      <button type="button" class="chip" onclick="filterFromIndex('timeFilter','fast')">Rápidas (menos de 45 min)</button>
      <button type="button" class="chip" onclick="filterFromIndex('timeFilter','medium')">Medias (45 a 90 min)</button>
      <button type="button" class="chip" onclick="filterFromIndex('timeFilter','long')">Con reposo (más de 90 min)</button>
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
  if (id === 'recipeModal' && window.location.hash.startsWith('#receta-')) {
    history.replaceState(null, '', window.location.pathname + window.location.search);
  }
}

function closeOnBackdrop(e, id) {
  if (e.target.id === id) closeModal(id);
}

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    ['equivModal', 'indexModal', 'recipeModal'].forEach(id => {
      if (document.getElementById(id).classList.contains('open')) {
        closeModal(id);
      }
    });
  }
});

init();
