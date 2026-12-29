window.RECETARIOS = [
  {
    id: 'postres',
    orderNumber: '01',
    title: 'Postres, Tartas y Bizcochos',
    shortTitle: 'Postres',
    badge: 'Repostería',
    eyebrow: 'Cuaderno de Repostería Internacional',
    subtitle: 'Medidas en gramos y mililitros, escalador de raciones y sustituciones reales en España.',
    description: 'Tartas clásicas, bizcochos, bollería fermentada, postres de cuchara y galletas de todo el mundo.',
    href: 'postres.html',
    icon: 'icon.svg',
    theme: 'postres',
    accent: '#A64322',
    accentSoft: '#F3E2DA',
    dataFiles: [
      'data/postres/recetas_1.json',
      'data/postres/recetas_2.json',
      'data/postres/recetas_3.json',
      'data/postres/recetas_4.json'
    ],
    storage: {
      favsKey: 'recetario_favs',
      notePrefix: 'recetario_note_'
    },
    scalerMode: 'multiplier',
    features: {
      extraFilters: false,
      partyPlanner: false,
      picoteoGuide: false
    },
    categories: [
      'Tartas y Pasteles',
      'Bizcochos y Masas Horneadas',
      'Bollería y Panes Dulces',
      'Postres de Cuchara y Sin Horno',
      'Galletas y Pequeños Dulces'
    ],
    timeLabels: {
      fast: 'Menos de 45 min',
      medium: '45 a 90 min',
      long: 'Más de 90 min / Con reposo'
    },
    searchPlaceholder: 'Ej. cardamomo, Estonia, meronpan, almendra...',
    tipLabel: 'Consejo del pastelero',
    defaultYieldUnit: 'raciones',
    footerText: 'Recetario doméstico de repostería adaptado a utensilios habituales y medidas métricas.'
  },
  {
    id: 'aperitivos',
    orderNumber: '02',
    title: 'Aperitivos y Canapés',
    shortTitle: 'Aperitivos',
    badge: 'Salado y Picoteo',
    eyebrow: 'Cuaderno de Picoteo y Bocados',
    subtitle: 'Clásicos de picoteo casero español y bocados del mundo, escalables por unidades y con planificador de mesa.',
    description: 'Tostas, pinchos, dips y untables, bocados calientes, cucharitas y vasitos pensados para compartir.',
    href: 'aperitivos.html',
    icon: 'icon-aperitivos.svg',
    theme: 'aperitivos',
    accent: '#3F5E36',
    accentSoft: '#E4ECE0',
    dataFiles: [
      'data/aperitivos/aperitivos_1.json',
      'data/aperitivos/aperitivos_2.json',
      'data/aperitivos/aperitivos_3.json',
      'data/aperitivos/aperitivos_4.json'
    ],
    storage: {
      favsKey: 'recetario_aperitivos_favs',
      notePrefix: 'recetario_aperitivos_note_'
    },
    scalerMode: 'units',
    features: {
      extraFilters: true,
      partyPlanner: true,
      picoteoGuide: true
    },
    categories: [
      'Canapés y tostas',
      'Pinchos y brochetas',
      'Dips, patés y untables',
      'Bocados calientes y hojaldres',
      'Cucharitas y vasitos'
    ],
    timeLabels: {
      fast: 'Rápidas (menos de 20 min)',
      medium: '20 a 45 min',
      long: 'Más de 45 min / Con reposo'
    },
    searchPlaceholder: 'Ej. gilda, anchoa, hojaldre, hummus, aguacate...',
    tipLabel: 'Consejo de cocina',
    defaultYieldUnit: 'unidades',
    footerText: 'Recetario doméstico de aperitivos con cantidades por unidades y guía para reuniones.'
  }
];

/* PLANTILLA PARA FUTUROS RECETARIOS:
1. Copia un bloque de arriba y cambia id, orderNumber, title, href, theme, accent, dataFiles y storage.
2. Añade una regla [data-theme="tu-tema"] en styles.css (4 variables CSS) y las reglas .landing-body[data-mood="tu-tema"] en landing.css.
3. Duplica postres.html como tu-seccion.html y cambia data-collection="tu-id". */
window.getCollectionById = function (id) {
  return window.RECETARIOS.find(c => c.id === id) || window.RECETARIOS[0];
};
