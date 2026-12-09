import {
  api, el, clear, campo, toastOk, toastErr, confirmar, modal, empty, estadoBadge,
  MODALIDADES, ESTADOS_LAB,
} from './core.js';

// Niveles del catálogo (coinciden con los del backend / ficha del alumno).
const NIVELES = { skills: ['basico', 'medio', 'avanzado'], idiomas: ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'nativo'] };

export function vistaAdmin(root) {
  clear(root);
  root.append(el('div.page-head', {}, [el('div', {}, [el('h1', { text: 'Administración' }), el('p.sub', { text: 'Gestiona ediciones, alumnos y empresas del programa.' })])]));
  const panel = el('div');
  const bar = el('div.tabs');
  const tabs = {
    'Resumen': () => tabResumen(panel),
    'Ediciones': () => tabEdiciones(panel),
    'Alumnos': () => tabAlumnos(panel),
    'Empresas': () => tabEmpresas(panel),
    'Catálogos': () => tabCatalogos(panel),
  };
  const btns = Object.entries(tabs).map(([label, render], i) => {
    const b = el('button', { text: label, onclick: () => { btns.forEach((x) => x.classList.remove('active')); b.classList.add('active'); render(); } });
    if (i === 0) b.classList.add('active');
    return b;
  });
  btns.forEach((b) => bar.append(b));
  root.append(bar, panel);
  tabs['Resumen']();
}

/* ------------------------------- Resumen --------------------------------- */
async function tabResumen(panel) {
  clear(panel);
  const stats = el('div.stat-row'); panel.append(stats);
  try {
    const [eds, emps] = await Promise.all([api('/ediciones'), api('/empresas')]);
    const socias = emps.filter((e) => e.es_socia).length;
    const card = (n, l) => el('div.card.stat', {}, [el('span.n', { text: String(n) }), el('span.l', { text: l })]);
    stats.append(card(eds.length, 'Ediciones'), card(eds.filter((e) => e.estado === 'abierta').length, 'Ediciones abiertas'), card(emps.length, 'Empresas'), card(socias, 'Empresas socias'));
    panel.append(el('div.card', { style: 'margin-top:18px' }, [
      el('h3', { text: 'Atajos' }),
      el('div.row.wrap', {}, [
        el('button.btn.primary', { onclick: () => document.querySelectorAll('.tabs button')[1]?.click() }, '+ Nueva edición'),
        el('button.btn', { onclick: () => document.querySelectorAll('.tabs button')[2]?.click() }, '+ Alta de alumno'),
        el('button.btn', { onclick: () => document.querySelectorAll('.tabs button')[3]?.click() }, '+ Alta de empresa'),
      ]),
    ]));
  } catch (err) { panel.append(empty('⚠️', 'Error', err.message)); }
}

/* ------------------------------ Ediciones -------------------------------- */
async function tabEdiciones(panel) {
  clear(panel);
  panel.append(el('div.row.spread', { style: 'margin-bottom:14px' }, [el('h3', { text: 'Ediciones' }), el('button.btn.primary.sm', { onclick: () => formEdicion(panel) }, '+ Nueva edición')]));
  const wrap = el('div'); panel.append(wrap); wrap.append(el('div.skeleton'));
  try {
    const eds = await api('/ediciones');
    clear(wrap);
    if (!eds.length) { wrap.append(empty('🗂️', 'Sin ediciones', 'Crea la primera edición del programa.')); return; }
    const table = el('table', {}, [el('thead', {}, el('tr', {}, [th('Nombre'), th('Año'), th('Inicio'), th('Fin'), th('Estado'), th('')]))]);
    const tb = el('tbody'); table.append(tb);
    for (const e of eds) {
      tb.append(el('tr', {}, [
        td(el('strong', { text: e.nombre })), td(String(e.anio)), td(e.fecha_inicio || '—'), td(e.fecha_fin || '—'), td(estadoBadge(e.estado)),
        td(el('div.row', { style: 'gap:6px' }, [
          el('button.btn.sm.ghost', { onclick: () => formEdicion(panel, e) }, 'Editar'),
          e.estado === 'abierta' ? el('button.btn.sm.ghost', { onclick: async () => { if (await confirmar('Cerrar edición', `¿Cerrar “${e.nombre}”?`)) { try { await api(`/ediciones/${e.id}/cerrar`, { method: 'POST' }); toastOk('Edición cerrada'); tabEdiciones(panel); } catch (err) { toastErr(err.message); } } } }, 'Cerrar') : null,
        ])),
      ]));
    }
    wrap.append(el('div.table-wrap', {}, [table]));
  } catch (err) { clear(wrap); wrap.append(empty('⚠️', 'Error', err.message)); }
}

function formEdicion(panel, e) {
  const nombre = el('input', { value: e?.nombre || '', placeholder: 'Edición Primavera' });
  const anio = el('input', { type: 'number', value: e?.anio ?? new Date().getFullYear() });
  const ini = el('input', { type: 'date', value: e?.fecha_inicio || '' });
  const fin = el('input', { type: 'date', value: e?.fecha_fin || '' });
  const estado = e ? el('select', {}, [el('option', { value: 'abierta', text: 'Abierta', selected: e.estado === 'abierta' }), el('option', { value: 'cerrada', text: 'Cerrada', selected: e.estado === 'cerrada' })]) : null;
  modal({
    title: e ? 'Editar edición' : 'Nueva edición',
    body: el('div.stack', {}, [campo('Nombre', nombre), el('div.grid-2', {}, [campo('Año', anio), campo('Inicio', ini)]), campo('Fin', fin), e ? campo('Estado', estado, 'Cerrada la oculta del escaparate; puedes reabrirla aquí.') : null]),
    actions: [{ label: 'Cancelar', cls: 'ghost' }, { label: e ? 'Guardar' : 'Crear', cls: 'primary', onClick: async () => {
      const body = { nombre: nombre.value.trim(), anio: Number(anio.value), fecha_inicio: ini.value || null, fecha_fin: fin.value || null };
      try {
        if (e) { body.estado = estado.value; await api(`/ediciones/${e.id}`, { method: 'PATCH', body }); toastOk('Edición actualizada'); }
        else { await api('/ediciones', { method: 'POST', body }); toastOk('Edición creada'); }
        tabEdiciones(panel); return false;
      } catch (err) { toastErr(err.message); return true; }
    } }],
  });
}

/* ------------------------------- Alumnos --------------------------------- */
async function tabAlumnos(panel) {
  clear(panel);
  panel.append(el('div.row.spread', { style: 'margin-bottom:14px' }, [el('h3', { text: 'Alumnos' }), el('button.btn.primary.sm', { onclick: () => formAlumno(cargar) }, '+ Alta de alumno')]));

  const q = el('input', { placeholder: 'Buscar por nombre o email…' });
  const edSel = el('select'); edSel.append(el('option', { value: '', text: 'Todas las ediciones' }));
  api('/ediciones').then((eds) => { eds.forEach((e) => edSel.append(el('option', { value: e.id, text: `${e.nombre} · ${e.anio}` }))); }).catch(() => {});
  panel.append(el('div.row.wrap', { style: 'margin-bottom:14px' }, [el('div.grow', {}, [q]), edSel]));

  const wrap = el('div'); panel.append(wrap);

  async function cargar() {
    clear(wrap); wrap.append(el('div.skeleton'));
    try {
      const params = new URLSearchParams();
      if (q.value.trim()) params.set('q', q.value.trim());
      if (edSel.value) params.set('edicion', edSel.value);
      const qs = params.toString();
      const alumnos = await api(`/alumnos${qs ? `?${qs}` : ''}`);
      clear(wrap);
      if (!alumnos.length) { wrap.append(empty('🧑‍🎓', 'Sin alumnos', (q.value.trim() || edSel.value) ? 'Prueba con otra búsqueda.' : 'Da de alta al primer alumno finalizado.')); return; }
      const table = el('table', {}, [el('thead', {}, el('tr', {}, [th('Nombre'), th('Email'), th('Edición'), th('Estado'), th('Ficha'), th('')]))]);
      const tb = el('tbody'); table.append(tb);
      for (const a of alumnos) {
        tb.append(el('tr', {}, [
          td(el('strong', { text: a.nombre || '—' })),
          td(el('span.mono', { text: a.email })),
          td(a.nombre_edicion || '—'),
          td(estadoBadge(a.estado)),
          td(el('div.row', { style: 'gap:6px' }, [
            a.consent_at ? el('span.badge.ok', { text: 'Consentido' }) : el('span.badge', { text: 'Sin consentir' }),
            a.filled_at ? el('span.badge.brand', { text: 'Relleno' }) : el('span.badge.warn', { text: 'Pendiente' }),
          ])),
          td(el('button.btn.sm.ghost', { onclick: () => editarAlumno(a.id, cargar) }, 'Editar')),
        ]));
      }
      wrap.append(el('div.table-wrap', {}, [table]));
    } catch (err) { clear(wrap); wrap.append(empty('⚠️', 'Error', err.message)); }
  }

  let timer;
  q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(cargar, 300); });
  edSel.addEventListener('change', cargar);
  cargar();
}

/* --- Alta de alumno (modal) --- */
function formAlumno(onCreated) {
  const nombre = el('input');
  const email = el('input', { type: 'email' });
  const pass = el('input', { type: 'text', value: 'Password1234' });
  const edSel = el('select'); edSel.append(el('option', { value: '', text: 'Cargando ediciones…' }));
  api('/ediciones').then((eds) => { clear(edSel); edSel.append(el('option', { value: '', text: '— Selecciona edición —' })); eds.forEach((e) => edSel.append(el('option', { value: e.id, text: `${e.nombre} · ${e.anio}` }))); }).catch(() => {});
  modal({
    title: 'Alta de alumno finalizado',
    body: el('div.stack', {}, [
      el('div.grid-2', {}, [campo('Nombre', nombre), campo('Edición', edSel)]),
      el('div.grid-2', {}, [campo('Email', email), campo('Contraseña inicial', pass)]),
      el('small.muted', { text: 'Se enviará la verificación y la invitación a rellenar la ficha. Deberá cambiar la contraseña en el primer acceso.' }),
    ]),
    actions: [{ label: 'Cancelar', cls: 'ghost' }, { label: 'Dar de alta', cls: 'primary', onClick: async () => {
      if (!edSel.value) { toastErr('Selecciona una edición'); return true; }
      try {
        await api('/alumnos', { method: 'POST', body: { nombre: nombre.value.trim(), email: email.value.trim(), password: pass.value, edition_id: edSel.value } });
        toastOk('Alumno creado (pendiente de verificar email)');
        onCreated?.(); return false;
      } catch (err) { toastErr(err.message); return true; }
    } }],
  });
}

/* --- Editor de un alumno (modal con secciones) --- */
async function editarAlumno(id, refrescar) {
  let ficha;
  try { ficha = await api(`/alumnos/${id}`); }
  catch (err) { return toastErr(err.message); }

  let cerrar;
  const body = subTabs({
    'Ficha': (p) => subFicha(p, ficha),
    'Skills e idiomas': (p) => subCatalogos(p, ficha),
    'Acceso': (p) => subAcceso(p, ficha),
    'Estado y datos': (p) => subEstado(p, ficha, () => { refrescar?.(); }, () => cerrar?.()),
  });
  cerrar = modal({ title: `Editar · ${ficha.nombre || 'alumno'}`, body, size: 'lg', actions: [{ label: 'Cerrar', cls: 'ghost' }] });
}

// Barra de pestañas interna del editor; devuelve un contenedor (barra + panel).
function subTabs(map) {
  const bar = el('div.tabs', { style: 'margin-bottom:16px' });
  const panel = el('div');
  const entries = Object.entries(map);
  const btns = entries.map(([label, render], i) => {
    const b = el('button', { text: label, onclick: () => { btns.forEach((x) => x.classList.remove('active')); b.classList.add('active'); render(panel); } });
    if (i === 0) b.classList.add('active');
    return b;
  });
  btns.forEach((b) => bar.append(b));
  entries[0][1](panel);
  return el('div', {}, [bar, panel]);
}

function subFicha(panel, f) {
  clear(panel);
  const nombre = el('input', { value: f.nombre || '' });
  const bio = el('textarea', { value: f.bio || '' });
  const ubicacion = el('input', { value: f.ubicacion || '' });
  const foto = el('input', { value: f.foto_url || '', placeholder: 'https://…' });
  const cv = el('input', { value: f.cv_url || '', placeholder: 'https://…' });
  const linkedin = el('input', { value: f.linkedin || '', placeholder: 'https://linkedin.com/in/…' });
  const github = el('input', { value: f.github || '', placeholder: 'https://github.com/…' });
  const modalidad = el('select', {}, [el('option', { value: '', text: '—' }), ...Object.entries(MODALIDADES).map(([v, t]) => el('option', { value: v, text: t, selected: f.modalidad === v }))]);
  const lab = el('select', {}, [el('option', { value: '', text: '—' }), ...Object.entries(ESTADOS_LAB).map(([v, t]) => el('option', { value: v, text: t, selected: f.estado_laboral === v }))]);
  const traslado = el('input', { type: 'checkbox', checked: !!f.disponibilidad_traslado });

  async function guardar() {
    const body = {
      nombre: nombre.value.trim(), bio: bio.value || null, ubicacion: ubicacion.value || null,
      foto_url: foto.value || null, cv_url: cv.value || null, linkedin: linkedin.value || null, github: github.value || null,
      modalidad: modalidad.value || null, estado_laboral: lab.value || null, disponibilidad_traslado: traslado.checked,
    };
    try { Object.assign(f, await api(`/alumnos/${f.id}`, { method: 'PATCH', body })); toastOk('Ficha guardada'); }
    catch (err) { toastErr(err.message); }
  }

  panel.append(el('div.stack', {}, [
    el('small.muted', { text: 'El admin ve y edita todos los campos (sin filtro de privacidad). La subida de foto/CV la hace el propio alumno; aquí se pega la URL.' }),
    campo('Nombre', nombre),
    campo('Biografía', bio),
    el('div.grid-2', {}, [campo('Ubicación', ubicacion), campo('Foto (URL)', foto)]),
    el('div.grid-2', {}, [campo('Modalidad preferida', modalidad), campo('Situación laboral', lab)]),
    el('div.grid-2', {}, [campo('LinkedIn', linkedin), campo('GitHub', github)]),
    campo('CV (URL)', cv),
    el('label.check', {}, [traslado, 'Dispuesto a trasladarse por trabajo']),
    el('div.row', {}, [el('button.btn.primary', { onclick: guardar }, 'Guardar ficha')]),
  ]));
}

function subCatalogos(panel, f) {
  clear(panel);
  panel.append(bloqueCatalogoAlumno('skills', 'Skills', f), bloqueCatalogoAlumno('idiomas', 'Idiomas', f));
}

// Edita las asociaciones skill/idioma de un alumno concreto (vista admin).
function bloqueCatalogoAlumno(tipo, titulo, f) {
  const mios = (tipo === 'skills' ? f.skills : f.idiomas) || [];
  const wrap = el('div.card.stack', { style: 'margin-bottom:18px;box-shadow:none' }, [el('h3', { text: titulo })]);
  const chips = el('div.row.wrap'); wrap.append(chips, el('div.skeleton', { style: 'height:40px' }));
  const render = () => {
    clear(chips);
    if (!mios.length) chips.append(el('small.muted', { text: 'Sin añadir.' }));
    mios.forEach((m) => chips.append(el('span.chip', {}, [m.nombre, el('span.lvl', { text: (m.nivel || '').toUpperCase() }),
      el('span', { style: 'cursor:pointer;margin-left:2px', title: 'Quitar', onclick: async () => {
        try { await api(`/alumnos/${f.id}/${tipo}/${m.id}`, { method: 'DELETE' }); mios.splice(mios.indexOf(m), 1); render(); } catch (err) { toastErr(err.message); }
      } }, '✕')])));
  };
  (async () => {
    try {
      const todos = await api(`/${tipo}`);
      wrap.lastChild.remove();
      render();
      const sel = el('select', {}, [el('option', { value: '', text: `Añadir ${titulo.toLowerCase()}…` }), ...todos.map((t) => el('option', { value: t.id, text: t.nombre }))]);
      const nivel = el('select', {}, NIVELES[tipo].map((n) => el('option', { value: n, text: n.toUpperCase() })));
      const add = el('button.btn.sm.primary', { onclick: async () => {
        if (!sel.value) return;
        try {
          await api(`/alumnos/${f.id}/${tipo}/${sel.value}`, { method: 'PUT', body: { nivel: nivel.value } });
          const item = todos.find((t) => t.id === sel.value);
          const ex = mios.find((m) => m.id === sel.value);
          if (ex) ex.nivel = nivel.value; else mios.push({ id: item.id, nombre: item.nombre, nivel: nivel.value });
          render(); toastOk('Añadido');
        } catch (err) { toastErr(err.message); }
      } }, 'Añadir');
      wrap.append(el('div.row.wrap', { style: 'margin-top:8px' }, [el('div.grow', {}, [sel]), nivel, add]));
    } catch (err) { if (wrap.lastChild.className === 'skeleton') wrap.lastChild.remove(); wrap.append(el('small.muted', { text: err.message })); }
  })();
  return wrap;
}

function subAcceso(panel, f) {
  clear(panel);
  const email = el('input', { type: 'email', value: f.email || '' });
  const pass = el('input', { type: 'text', value: '' });
  panel.append(el('div.stack', {}, [
    el('div.card.stack', { style: 'box-shadow:none' }, [
      el('h3', { text: 'Email de acceso' }),
      el('small.muted', { text: 'Cambiarlo marca el email como no verificado y reenvía el enlace de verificación.' }),
      campo('Email', email),
      el('div.row', {}, [el('button.btn.primary', { onclick: async () => {
        try { await api(`/alumnos/${f.id}/email`, { method: 'PATCH', body: { email: email.value.trim() } }); f.email = email.value.trim(); f.email_verified = false; toastOk('Email actualizado (reverificación enviada)'); }
        catch (err) { toastErr(err.message); }
      } }, 'Cambiar email')]),
    ]),
    el('div.card.stack', { style: 'box-shadow:none;margin-top:18px' }, [
      el('h3', { text: 'Resetear contraseña' }),
      el('small.muted', { text: 'El alumno deberá cambiarla en su primer acceso. Longitud 12–256.' }),
      campo('Nueva contraseña', pass),
      el('div.row', {}, [el('button.btn.primary', { onclick: async () => {
        if (!pass.value) return toastErr('Escribe la nueva contraseña');
        try { await api(`/alumnos/${f.id}/password`, { method: 'PATCH', body: { password: pass.value } }); pass.value = ''; toastOk('Contraseña reseteada'); }
        catch (err) { toastErr(err.message); }
      } }, 'Resetear contraseña')]),
    ]),
  ]));
}

function subEstado(panel, f, onChange, cerrar) {
  clear(panel);
  const activo = f.estado === 'activo';
  const estadoLbl = el('strong', { text: activo ? 'Perfil activo' : 'Perfil inactivo' });
  const compSel = el('select'); compSel.append(el('option', { value: '', text: 'Cargando empresas socias…' }));
  api('/empresas').then((emps) => {
    clear(compSel); compSel.append(el('option', { value: '', text: '— Empresa socia —' }));
    emps.filter((e) => e.es_socia).forEach((e) => compSel.append(el('option', { value: e.id, text: e.nombre, selected: f.current_company_id === e.id })));
  }).catch(() => {});

  const btnEstado = el('button.btn.ghost');
  const pintarEstado = () => {
    const act = f.estado === 'activo';
    estadoLbl.textContent = act ? 'Perfil activo' : 'Perfil inactivo';
    btnEstado.textContent = act ? 'Desactivar' : 'Activar';
  };
  btnEstado.addEventListener('click', async () => {
    const nuevo = f.estado === 'activo' ? 'inactivo' : 'activo';
    try { const r = await api(`/alumnos/${f.id}/estado`, { method: 'PATCH', body: { estado: nuevo } }); f.estado = r.estado || nuevo; pintarEstado(); toastOk(`Alumno ${f.estado}`); onChange?.(); }
    catch (err) { toastErr(err.message); }
  });
  pintarEstado();

  panel.append(el('div.stack', {}, [
    el('div.card.stack', { style: 'box-shadow:none' }, [
      el('h3', { text: 'Visibilidad' }),
      el('div.row.spread.wrap', {}, [el('div', {}, [estadoLbl, el('div.muted', { text: 'Inactivo oculta al alumno de todo el escaparate.' })]), btnEstado]),
    ]),
    el('div.card.stack', { style: 'box-shadow:none;margin-top:18px' }, [
      el('h3', { text: 'Empresa socia donde trabaja' }),
      el('div.row.wrap', {}, [el('div.grow', {}, [compSel]),
        el('button.btn.sm.primary', { onclick: async () => {
          if (!compSel.value) return toastErr('Selecciona una empresa socia');
          try { await api(`/alumnos/${f.id}/empresa-actual`, { method: 'PUT', body: { company_id: compSel.value } }); f.current_company_id = compSel.value; toastOk('Empresa asignada'); onChange?.(); }
          catch (err) { toastErr(err.message); }
        } }, 'Asignar'),
        el('button.btn.sm.ghost', { onclick: async () => {
          try { await api(`/alumnos/${f.id}/empresa-actual`, { method: 'DELETE' }); f.current_company_id = null; compSel.value = ''; toastOk('Empresa retirada'); onChange?.(); }
          catch (err) { toastErr(err.message); }
        } }, 'Quitar'),
      ]),
    ]),
    el('div.card.stack', { style: 'box-shadow:none;margin-top:18px;border-color:#f0c7c3' }, [
      el('h3', { text: 'Derecho al olvido', style: 'color:var(--danger)' }),
      el('p.muted', { text: 'Borra al alumno y todos sus datos (ficha, proyectos, skills, idiomas, bookmarks). Irreversible.' }),
      el('div.row', {}, [el('button.btn.danger', { onclick: async () => {
        if (!(await confirmar('Borrar alumno', 'Derecho al olvido: se eliminan al alumno y todos sus datos. ¿Continuar?', { peligro: true, ok: 'Borrar' }))) return;
        try { await api(`/alumnos/${f.id}`, { method: 'DELETE' }); toastOk('Alumno borrado'); cerrar?.(); onChange?.(); }
        catch (err) { toastErr(err.message); }
      } }, 'Borrar (olvido)')]),
    ]),
  ]));
}

/* ------------------------------- Empresas -------------------------------- */
async function tabEmpresas(panel) {
  clear(panel);
  panel.append(el('div.row.spread', { style: 'margin-bottom:14px' }, [el('h3', { text: 'Empresas' }), el('button.btn.primary.sm', { onclick: () => formEmpresa(panel) }, '+ Alta de empresa')]));
  const wrap = el('div'); panel.append(wrap); wrap.append(el('div.skeleton'));
  try {
    const emps = await api('/empresas');
    clear(wrap);
    if (!emps.length) { wrap.append(empty('🏢', 'Sin empresas', 'Da de alta la primera empresa.')); return; }
    const table = el('table', {}, [el('thead', {}, el('tr', {}, [th('Empresa'), th('Contacto'), th('Socia'), th('')]))]);
    const tb = el('tbody'); table.append(tb);
    for (const e of emps) {
      const toggle = el('button.btn.sm.ghost', { onclick: async () => { try { await api(`/empresas/${e.id}`, { method: 'PATCH', body: { es_socia: !e.es_socia } }); toastOk('Actualizada'); tabEmpresas(panel); } catch (err) { toastErr(err.message); } } }, e.es_socia ? 'Quitar socia' : 'Marcar socia');
      tb.append(el('tr', {}, [td(el('strong', { text: e.nombre })), td(e.contacto || '—'), td(e.es_socia ? el('span.badge.brand', { text: 'Socia' }) : el('span.badge', { text: 'No' })),
        td(el('div.row', { style: 'gap:6px' }, [el('button.btn.sm.ghost', { onclick: () => formEmpresa(panel, e) }, 'Editar'), toggle]))]));
    }
    wrap.append(el('div.table-wrap', {}, [table]));
  } catch (err) { clear(wrap); wrap.append(empty('⚠️', 'Error', err.message)); }
}

function formEmpresa(panel, e) {
  if (e) {
    const nombre = el('input', { value: e.nombre || '' });
    const contacto = el('input', { value: e.contacto || '', placeholder: 'rrhh@empresa.com' });
    const socia = el('input', { type: 'checkbox', checked: !!e.es_socia });
    modal({
      title: 'Editar empresa',
      body: el('div.stack', {}, [campo('Nombre', nombre), campo('Contacto (email público)', contacto), el('label.check', {}, [socia, 'Es empresa socia'])]),
      actions: [{ label: 'Cancelar', cls: 'ghost' }, { label: 'Guardar', cls: 'primary', onClick: async () => {
        try { await api(`/empresas/${e.id}`, { method: 'PATCH', body: { nombre: nombre.value.trim(), contacto: contacto.value || null, es_socia: socia.checked } }); toastOk('Empresa actualizada'); tabEmpresas(panel); return false; }
        catch (err) { toastErr(err.message); return true; }
      } }],
    });
    return;
  }
  const nombre = el('input'); const contacto = el('input', { placeholder: 'rrhh@empresa.com' });
  const email = el('input', { type: 'email', placeholder: 'login de la empresa' }); const pass = el('input', { type: 'text', value: 'Password1234' });
  const socia = el('input', { type: 'checkbox' });
  modal({
    title: 'Alta de empresa',
    body: el('div.stack', {}, [campo('Nombre', nombre), campo('Contacto (email público)', contacto), el('div.grid-2', {}, [campo('Email de acceso', email), campo('Contraseña inicial', pass)]), el('label.check', {}, [socia, 'Es empresa socia'])]),
    actions: [{ label: 'Cancelar', cls: 'ghost' }, { label: 'Crear', cls: 'primary', onClick: async () => {
      try { await api('/empresas', { method: 'POST', body: { nombre: nombre.value.trim(), contacto: contacto.value || null, email: email.value.trim(), password: pass.value, es_socia: socia.checked } }); toastOk('Empresa creada'); tabEmpresas(panel); return false; }
      catch (err) { toastErr(err.message); return true; }
    } }],
  });
}

/* ------------------------------ Catálogos -------------------------------- */
async function tabCatalogos(panel) {
  clear(panel);
  panel.append(bloque('skills', 'Skills'), bloque('idiomas', 'Idiomas'));
}
function bloque(tipo, titulo) {
  const singular = titulo.toLowerCase().replace(/s$/, '');
  const wrap = el('div.card.stack', { style: 'margin-bottom:18px' }, [el('div.row.spread', {}, [el('h3', { text: titulo })])]);
  const list = el('div.row.wrap'); wrap.append(list, el('div.skeleton', { style: 'height:40px' }));
  const nuevo = el('input', { placeholder: `Nuevo ${singular}` });
  const refrescar = async () => {
    try {
      const items = await api(`/${tipo}`); clear(list);
      if (!items.length) { list.append(el('small.muted', { text: 'Sin elementos.' })); return; }
      items.forEach((i) => list.append(el('span.tag', { style: 'display:inline-flex;align-items:center;gap:6px' }, [
        i.nombre,
        el('span', { style: 'cursor:pointer', title: 'Renombrar', onclick: () => renombrar(tipo, i, refrescar) }, '✎'),
        el('span', { style: 'cursor:pointer;color:var(--danger)', title: 'Borrar', onclick: async () => {
          if (!(await confirmar(`Borrar ${singular}`, `¿Borrar “${i.nombre}”? Es en cascada: se quita de todos los alumnos que lo tengan.`, { peligro: true, ok: 'Borrar' }))) return;
          try { await api(`/${tipo}/${i.id}`, { method: 'DELETE' }); toastOk('Borrado'); refrescar(); } catch (err) { toastErr(err.message); }
        } }, '✕'),
      ])));
    } catch { /* */ }
  };
  wrap.append(el('div.row', { style: 'margin-top:8px' }, [el('div.grow', {}, [nuevo]), el('button.btn.sm.primary', { onclick: async () => { if (!nuevo.value.trim()) return; try { await api(`/${tipo}`, { method: 'POST', body: { nombre: nuevo.value.trim() } }); nuevo.value = ''; toastOk('Añadido'); refrescar(); } catch (err) { toastErr(err.message); } } }, 'Añadir')]));
  wrap.querySelector('.skeleton').remove(); refrescar();
  return wrap;
}

function renombrar(tipo, item, refrescar) {
  const nombre = el('input', { value: item.nombre });
  modal({
    title: 'Renombrar',
    body: el('div.stack', {}, [campo('Nombre', nombre)]),
    actions: [{ label: 'Cancelar', cls: 'ghost' }, { label: 'Guardar', cls: 'primary', onClick: async () => {
      try { await api(`/${tipo}/${item.id}`, { method: 'PATCH', body: { nombre: nombre.value.trim() } }); toastOk('Renombrado'); refrescar(); return false; }
      catch (err) { toastErr(err.message); return true; }
    } }],
  });
}

const th = (t) => el('th', { text: t });
const td = (c) => el('td', {}, [c?.nodeType ? c : document.createTextNode(c == null ? '' : String(c))]);
