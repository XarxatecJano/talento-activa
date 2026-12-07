import {
  api, el, clear, avatar, campo, toast, toastOk, toastErr, modal, empty,
  MODALIDADES, ESTADOS_LAB,
} from './core.js';

let bookmarksSet = new Set(); // ids de alumnos guardados por la empresa

async function cargarBookmarks() {
  try {
    const bm = await api('/escaparate/bookmarks');
    bookmarksSet = new Set(bm.map((a) => a.id));
  } catch { bookmarksSet = new Set(); }
}

function metaChips(a) {
  const chips = [];
  if (a.modalidad) chips.push(el('span.tag', { text: MODALIDADES[a.modalidad] }));
  if (a.estado_laboral) chips.push(el('span.tag', { text: ESTADOS_LAB[a.estado_laboral] }));
  if (a.ubicacion) chips.push(el('span.tag', { text: '📍 ' + a.ubicacion }));
  if (a.disponibilidad_traslado) chips.push(el('span.tag', { text: '✈️ Dispuesto a trasladarse' }));
  return chips;
}

function studentCard(a, { onOpen }) {
  const bookBtn = el('button.bookmark-btn', {
    title: 'Guardar perfil',
    onclick: async (e) => {
      e.stopPropagation();
      const on = bookmarksSet.has(a.id);
      try {
        if (on) { await api(`/escaparate/bookmarks/${a.id}`, { method: 'DELETE' }); bookmarksSet.delete(a.id); }
        else { await api(`/escaparate/bookmarks/${a.id}`, { method: 'PUT' }); bookmarksSet.add(a.id); }
        bookBtn.classList.toggle('on', bookmarksSet.has(a.id));
        bookBtn.textContent = bookmarksSet.has(a.id) ? '★' : '☆';
      } catch (err) { toastErr(err.message); }
    },
  }, bookmarksSet.has(a.id) ? '★' : '☆');
  if (bookmarksSet.has(a.id)) bookBtn.classList.add('on');

  return el('div.card.student-card', { onclick: () => onOpen(a.id) }, [
    el('div.head', {}, [avatar(a.nombre, a.foto_url), el('div.grow', {}, [el('strong', { text: a.nombre }), el('div.muted', { style: 'font-size:.84rem', text: a.empresa ? ('Trabaja en ' + a.empresa.nombre) : '' })]), bookBtn]),
    a.bio ? el('p.bio', { text: a.bio }) : null,
    el('div.meta', {}, metaChips(a)),
  ]);
}

/* ------------------------------ Escaparate -------------------------------- */
export async function vistaEscaparate(root, { onOpen }) {
  clear(root);
  root.append(el('div.page-head', {}, [el('div', {}, [el('h1', { text: 'Escaparate de talento' }), el('p.sub', { text: 'Perfiles por edición de la formación. Haz clic para ver el detalle y contactar.' })])]));
  const cont = el('div.stack'); root.append(cont);
  cont.append(el('div.skeleton'));
  await cargarBookmarks();
  try {
    const ediciones = await api('/escaparate/ediciones');
    clear(cont);
    const conAlumnos = ediciones.filter((e) => e.alumnos.length);
    if (!conAlumnos.length) { cont.append(empty('🗂️', 'Aún no hay perfiles publicados', 'Cuando los alumnos activen y consientan su perfil, aparecerán aquí.')); return; }
    for (const ed of conAlumnos) {
      cont.append(el('div.row.spread', { style: 'margin-top:8px' }, [
        el('h2', { text: `${ed.nombre} · ${ed.anio}` }),
        el('span.badge.brand', { text: `${ed.alumnos.length} perfiles` }),
      ]));
      const grid = el('div.card-grid');
      ed.alumnos.forEach((a) => grid.append(studentCard(a, { onOpen })));
      cont.append(grid);
    }
  } catch (err) { clear(cont); cont.append(empty('⚠️', 'No se pudo cargar', err.message)); }
}

/* ----------------------------- Búsqueda ----------------------------------- */
export async function vistaBuscar(root, { onOpen }) {
  clear(root);
  root.append(el('div.page-head', {}, [el('div', {}, [el('h1', { text: 'Buscar perfiles' }), el('p.sub', { text: 'Filtra por skill, edición, modalidad y disponibilidad.' })])]));

  const fSkill = el('select'); fSkill.append(el('option', { value: '', text: 'Cualquier skill' }));
  const fEd = el('select'); fEd.append(el('option', { value: '', text: 'Cualquier edición' }));
  const fMod = el('select', {}, [el('option', { value: '', text: 'Cualquier modalidad' }), ...Object.entries(MODALIDADES).map(([v, t]) => el('option', { value: v, text: t }))]);
  const fLab = el('select', {}, [el('option', { value: '', text: 'Cualquier situación' }), ...Object.entries(ESTADOS_LAB).map(([v, t]) => el('option', { value: v, text: t }))]);
  const fDisp = el('select', {}, [el('option', { value: '', text: 'Traslado: indiferente' }), el('option', { value: 'true', text: 'Dispuesto a trasladarse' }), el('option', { value: 'false', text: 'No se traslada' })]);

  const resultados = el('div.stack');

  async function buscar() {
    const qs = new URLSearchParams();
    if (fSkill.value) qs.set('skill', fSkill.value);
    if (fEd.value) qs.set('edicion', fEd.value);
    if (fMod.value) qs.set('modalidad', fMod.value);
    if (fLab.value) qs.set('estado_laboral', fLab.value);
    if (fDisp.value) qs.set('disponibilidad', fDisp.value);
    clear(resultados); resultados.append(el('div.skeleton'));
    try {
      const alumnos = await api(`/escaparate/alumnos${qs.toString() ? '?' + qs : ''}`);
      clear(resultados);
      resultados.append(el('div.muted', { text: `${alumnos.length} resultado(s)` }));
      if (!alumnos.length) { resultados.append(empty('🔍', 'Sin coincidencias', 'Prueba a relajar los filtros.')); return; }
      const grid = el('div.card-grid');
      alumnos.forEach((a) => grid.append(studentCard(a, { onOpen })));
      resultados.append(grid);
    } catch (err) { clear(resultados); resultados.append(empty('⚠️', 'Error', err.message)); }
  }

  const filtros = el('div.card', {}, [
    el('div.grid-2', {}, [el('div.field', {}, [el('label', { text: 'Skill' }), fSkill]), el('div.field', {}, [el('label', { text: 'Edición' }), fEd])]),
    el('div.grid-2', {}, [el('div.field', {}, [el('label', { text: 'Modalidad' }), fMod]), el('div.field', {}, [el('label', { text: 'Situación laboral' }), fLab])]),
    el('div.field', {}, [el('label', { text: 'Disponibilidad de traslado' }), fDisp]),
    el('div.row', {}, [el('button.btn.primary', { onclick: buscar }, '🔍 Buscar'), el('button.btn.ghost', { onclick: () => { [fSkill, fEd, fMod, fLab, fDisp].forEach((s) => (s.value = '')); buscar(); } }, 'Limpiar')]),
  ]);
  root.append(filtros, resultados);

  await cargarBookmarks();
  try {
    const [skills, eds] = await Promise.all([api('/skills'), api('/escaparate/ediciones')]);
    skills.forEach((s) => fSkill.append(el('option', { value: s.id, text: s.nombre })));
    eds.forEach((e) => fEd.append(el('option', { value: e.id, text: `${e.nombre} · ${e.anio}` })));
  } catch { /* catálogos opcionales */ }
  buscar();
}

/* ----------------------------- Bookmarks ---------------------------------- */
export async function vistaBookmarks(root, { onOpen }) {
  clear(root);
  root.append(el('div.page-head', {}, [el('div', {}, [el('h1', { text: 'Perfiles guardados' }), el('p.sub', { text: 'Tu lista de talento de interés.' })])]));
  const cont = el('div'); root.append(cont); cont.append(el('div.skeleton'));
  await cargarBookmarks();
  try {
    const alumnos = await api('/escaparate/bookmarks');
    clear(cont);
    if (!alumnos.length) { cont.append(empty('★', 'Todavía no has guardado perfiles', 'Pulsa la estrella en cualquier perfil del escaparate.')); return; }
    const grid = el('div.card-grid');
    alumnos.forEach((a) => grid.append(studentCard(a, { onOpen })));
    cont.append(grid);
  } catch (err) { clear(cont); cont.append(empty('⚠️', 'Error', err.message)); }
}

/* -------------------------- Empresas socias ------------------------------- */
export async function vistaEmpresasSocias(root, { onOpen }) {
  clear(root);
  root.append(el('div.page-head', {}, [el('div', {}, [el('h1', { text: 'Alumnos en empresas socias' }), el('p.sub', { text: 'Talento que ya trabaja en el ecosistema de empresas socias.' })])]));
  const cont = el('div'); root.append(cont); cont.append(el('div.skeleton'));
  await cargarBookmarks();
  try {
    const alumnos = await api('/escaparate/empresas-socias');
    clear(cont);
    if (!alumnos.length) { cont.append(empty('🏢', 'Sin registros', 'Aún no hay alumnos asignados a empresas socias (o han ocultado su empleo).')); return; }
    const grid = el('div.card-grid');
    alumnos.forEach((a) => grid.append(studentCard(a, { onOpen })));
    cont.append(grid);
  } catch (err) { clear(cont); cont.append(empty('⚠️', 'Error', err.message)); }
}

/* ------------------------- Equipo de la empresa --------------------------- */
// Un socio puede invitar a más personas de su empresa a consultar la plataforma.
// El invitado nace sin verificar y recibe su email de verificación.
const thEq = (t) => el('th', { text: t });
const tdEq = (c) => el('td', {}, [c?.nodeType ? c : document.createTextNode(c == null ? '' : String(c))]);

export async function vistaEquipo(root) {
  clear(root);
  root.append(el('div.page-head', {}, [
    el('div', {}, [el('h1', { text: 'Equipo' }), el('p.sub', { text: 'Invita a más personas de tu empresa a consultar la plataforma.' })]),
    el('button.btn.primary', { onclick: () => formInvitar(root) }, '+ Invitar usuario'),
  ]));
  const cont = el('div'); root.append(cont); cont.append(el('div.skeleton'));
  try {
    const socios = await api('/empresas/mi/usuarios');
    clear(cont);
    if (!socios.length) { cont.append(empty('👥', 'Sin usuarios', 'Invita al primer compañero de tu empresa.')); return; }
    const tbody = el('tbody');
    socios.forEach((u) => tbody.append(el('tr', {}, [
      tdEq(el('strong', { text: u.email })),
      tdEq(u.email_verified ? el('span.badge.ok', { text: 'Verificado' }) : el('span.badge.warn', { text: 'Pendiente' })),
      tdEq(String(u.created_at).slice(0, 10)),
    ])));
    cont.append(el('div.table-wrap', {}, [el('table', {}, [
      el('thead', {}, el('tr', {}, [thEq('Usuario'), thEq('Estado'), thEq('Alta')])),
      tbody,
    ])]));
  } catch (err) {
    clear(cont);
    cont.append(empty('⚠️', 'No se pudo cargar el equipo', err.message));
  }
}

function formInvitar(root) {
  const email = el('input', { type: 'email', placeholder: 'persona@tuempresa.com' });
  const pass = el('input', { type: 'text', value: 'Password1234' });
  modal({
    title: 'Invitar usuario a tu empresa',
    body: el('div.stack', {}, [
      el('p.muted', { text: 'Se creará un acceso de empresa (SOCIO) con estas credenciales. La persona deberá verificar su email antes de entrar.' }),
      campo('Email de acceso', email),
      campo('Contraseña inicial', pass, 'Compártela con la persona; podrá cambiarla más adelante.'),
    ]),
    actions: [{ label: 'Invitar', cls: 'primary', onClick: async () => {
      // Devolver `true` mantiene el modal abierto (ver core.modal); `false`/undefined lo cierra.
      if (!email.value.trim()) { toastErr('Indica un email'); return true; }
      try {
        await api('/empresas/mi/usuarios', { method: 'POST', body: { email: email.value.trim(), password: pass.value } });
        toastOk('Usuario invitado');
        vistaEquipo(root);
        return false;
      } catch (err) {
        toastErr(err.status === 409 ? 'Ese email ya está registrado' : (err.message || 'No se pudo invitar'));
        return true;
      }
    } }],
  });
}

/* --------------------- Detalle del alumno (modal) ------------------------- */
export async function abrirAlumno(id) {
  let a;
  try { a = await api(`/escaparate/alumnos/${id}`); }
  catch (err) { toastErr(err.message || 'No se pudo abrir el perfil'); return; }

  const kv = el('dl.kv');
  const fila = (k, v) => { if (v == null || v === '') return; kv.append(el('dt', { text: k }), el('dd', {}, [v.nodeType ? v : document.createTextNode(String(v))])); };
  fila('Ubicación', a.ubicacion);
  if (a.modalidad) fila('Modalidad', MODALIDADES[a.modalidad]);
  if (a.estado_laboral) fila('Situación', ESTADOS_LAB[a.estado_laboral]);
  if (a.disponibilidad_traslado != null) fila('Traslado', a.disponibilidad_traslado ? 'Dispuesto a trasladarse' : 'No');
  if (a.linkedin) fila('LinkedIn', el('a', { href: a.linkedin, target: '_blank', text: 'Ver perfil ↗' }));
  if (a.github) fila('GitHub', el('a', { href: a.github, target: '_blank', text: 'Ver repos ↗' }));
  if (a.cv_url) fila('CV', el('a', { href: a.cv_url, target: '_blank', text: 'Descargar CV ↗' }));

  const contacto = a.email
    ? el('div.card', { style: 'background:var(--accent-tint);border-color:#f6c3d4' }, [
        el('div.row.spread', {}, [el('div', {}, [el('strong', { text: 'Contacto' }), el('div.muted', { text: a.email })]),
          el('a.btn.accent', { href: `mailto:${a.email}?subject=Oportunidad para ti (Xarxatec Activa)` }, '✉️ Escribir')]),
      ])
    : el('div.card', { style: 'background:var(--surface-2)' }, [el('small', { text: '🔒 Este alumno ha optado por no mostrar su contacto directo.' })]);

  const guardado = bookmarksSet.has(a.id);
  const body = el('div.stack', {}, [
    el('div.profile-head', {}, [avatar(a.nombre, a.foto_url, 'lg'), el('div.grow', {}, [el('h2', { text: a.nombre }), a.bio ? el('p.muted', { text: a.bio }) : null])]),
    kv,
    contacto,
  ]);

  modal({
    title: 'Perfil del alumno', size: 'lg', body,
    actions: [
      { label: guardado ? '★ Guardado' : '☆ Guardar', cls: 'ghost', onClick: async () => {
          try {
            if (bookmarksSet.has(a.id)) { await api(`/escaparate/bookmarks/${a.id}`, { method: 'DELETE' }); bookmarksSet.delete(a.id); toast('Quitado de guardados'); }
            else { await api(`/escaparate/bookmarks/${a.id}`, { method: 'PUT' }); bookmarksSet.add(a.id); toastOk('Perfil guardado'); }
          } catch (err) { toastErr(err.message); }
          return false;
        } },
      { label: 'Cerrar', cls: 'primary' },
    ],
  });
}
