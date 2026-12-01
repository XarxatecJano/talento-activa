import {
  api, el, clear, campo, toastOk, toastErr, confirmar, modal, empty, estadoBadge,
} from './core.js';

export function vistaAdmin(root) {
  clear(root);
  root.append(el('div.page-head', {}, [el('div', {}, [el('h1', { text: 'Administración' }), el('p.sub', { text: 'Gestiona ediciones, altas de alumnos y empresas del programa.' })])]));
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
        td(e.estado === 'abierta' ? el('button.btn.sm.ghost', { onclick: async () => { if (await confirmar('Cerrar edición', `¿Cerrar “${e.nombre}”?`)) { await api(`/ediciones/${e.id}/cerrar`, { method: 'POST' }); toastOk('Edición cerrada'); tabEdiciones(panel); } } }, 'Cerrar') : el('span.muted', { text: '—' })),
      ]));
    }
    wrap.append(el('div.table-wrap', {}, [table]));
  } catch (err) { clear(wrap); wrap.append(empty('⚠️', 'Error', err.message)); }
}

function formEdicion(panel) {
  const nombre = el('input', { placeholder: 'Edición Primavera' });
  const anio = el('input', { type: 'number', value: new Date().getFullYear() });
  const ini = el('input', { type: 'date' });
  const fin = el('input', { type: 'date' });
  modal({
    title: 'Nueva edición',
    body: el('div.stack', {}, [campo('Nombre', nombre), el('div.grid-2', {}, [campo('Año', anio), campo('Inicio', ini)]), campo('Fin', fin)]),
    actions: [{ label: 'Cancelar', cls: 'ghost' }, { label: 'Crear', cls: 'primary', onClick: async () => {
      try { await api('/ediciones', { method: 'POST', body: { nombre: nombre.value.trim(), anio: Number(anio.value), fecha_inicio: ini.value || null, fecha_fin: fin.value || null } }); toastOk('Edición creada'); tabEdiciones(panel); return false; }
      catch (err) { toastErr(err.message); return true; }
    } }],
  });
}

/* ------------------------------- Alumnos --------------------------------- */
async function tabAlumnos(panel) {
  clear(panel);
  panel.append(el('div.card', { style: 'background:var(--surface-2);margin-bottom:18px' }, [el('small', { text: 'ℹ️ La API no expone (todavía) un listado de alumnos para admin. Desde aquí puedes dar de alta nuevos alumnos y gestionar uno concreto por su id.' })]));

  // Alta
  const nombre = el('input'); const email = el('input', { type: 'email' }); const pass = el('input', { type: 'text', value: 'Password1234' });
  const edSel = el('select'); edSel.append(el('option', { value: '', text: 'Cargando ediciones…' }));
  api('/ediciones').then((eds) => { clear(edSel); edSel.append(el('option', { value: '', text: '— Selecciona edición —' })); eds.forEach((e) => edSel.append(el('option', { value: e.id, text: `${e.nombre} · ${e.anio}` }))); }).catch(() => {});

  const alta = el('div.card.pad-lg.stack', {}, [
    el('h3', { text: 'Alta de alumno finalizado' }),
    el('div.grid-2', {}, [campo('Nombre', nombre), campo('Edición', edSel)]),
    el('div.grid-2', {}, [campo('Email', email), campo('Contraseña inicial', pass)]),
    el('div.row', {}, [el('button.btn.primary', { onclick: async () => {
      if (!edSel.value) return toastErr('Selecciona una edición');
      try {
        const r = await api('/alumnos', { method: 'POST', body: { nombre: nombre.value.trim(), email: email.value.trim(), password: pass.value, edition_id: edSel.value } });
        toastOk('Alumno creado (pendiente de verificar email)');
        modal({ title: 'Alumno creado', body: el('div.stack', {}, [el('p', { text: 'Se ha enviado la verificación por email. Id del alumno (para gestionarlo):' }), el('code', { text: r.student.id, style: 'user-select:all;background:var(--surface-2);padding:8px;border-radius:8px;display:block' })]), actions: [{ label: 'Hecho', cls: 'primary' }] });
        nombre.value = ''; email.value = '';
      } catch (err) { toastErr(err.message); }
    } }, 'Dar de alta')]),
  ]);

  // Gestión por id
  const sid = el('input', { placeholder: 'UUID del alumno' });
  const compSel = el('select'); compSel.append(el('option', { value: '', text: 'Cargando empresas socias…' }));
  api('/empresas').then((emps) => { clear(compSel); compSel.append(el('option', { value: '', text: '— Empresa socia —' })); emps.filter((e) => e.es_socia).forEach((e) => compSel.append(el('option', { value: e.id, text: e.nombre }))); }).catch(() => {});

  const gestion = el('div.card.pad-lg.stack', { style: 'margin-top:18px' }, [
    el('h3', { text: 'Gestionar alumno por id' }),
    campo('Id del alumno (Student.id)', sid),
    el('div.row.wrap', {}, [
      el('button.btn.sm', { onclick: () => accionEstado(sid.value.trim(), 'activo') }, 'Activar'),
      el('button.btn.sm', { onclick: () => accionEstado(sid.value.trim(), 'inactivo') }, 'Desactivar'),
      el('button.btn.sm.danger', { onclick: async () => { if (!sid.value.trim()) return; if (await confirmar('Borrar alumno', 'Derecho al olvido: borra al alumno y todos sus datos. ¿Continuar?', { peligro: true, ok: 'Borrar' })) { try { await api(`/alumnos/${sid.value.trim()}`, { method: 'DELETE' }); toastOk('Alumno borrado'); } catch (err) { toastErr(err.message); } } } }, 'Borrar (olvido)'),
    ]),
    el('div.row.wrap', {}, [el('div.grow', {}, [compSel]),
      el('button.btn.sm.primary', { onclick: async () => { if (!sid.value.trim() || !compSel.value) return toastErr('Indica alumno y empresa socia'); try { await api(`/alumnos/${sid.value.trim()}/empresa-actual`, { method: 'PUT', body: { company_id: compSel.value } }); toastOk('Empresa asignada'); } catch (err) { toastErr(err.message); } } }, 'Asignar empresa'),
      el('button.btn.sm.ghost', { onclick: async () => { if (!sid.value.trim()) return; try { await api(`/alumnos/${sid.value.trim()}/empresa-actual`, { method: 'DELETE' }); toastOk('Empresa retirada'); } catch (err) { toastErr(err.message); } } }, 'Quitar empresa'),
    ]),
  ]);

  async function accionEstado(id, estado) {
    if (!id) return toastErr('Indica el id del alumno');
    try { await api(`/alumnos/${id}/estado`, { method: 'PATCH', body: { estado } }); toastOk(`Alumno ${estado}`); }
    catch (err) { toastErr(err.message); }
  }

  panel.append(alta, gestion);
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
      tb.append(el('tr', {}, [td(el('strong', { text: e.nombre })), td(e.contacto || '—'), td(e.es_socia ? el('span.badge.brand', { text: 'Socia' }) : el('span.badge', { text: 'No' })), td(toggle)]));
    }
    wrap.append(el('div.table-wrap', {}, [table]));
  } catch (err) { clear(wrap); wrap.append(empty('⚠️', 'Error', err.message)); }
}

function formEmpresa(panel) {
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
  const wrap = el('div.card.stack', { style: 'margin-bottom:18px' }, [el('div.row.spread', {}, [el('h3', { text: titulo })])]);
  const list = el('div.row.wrap'); wrap.append(list, el('div.skeleton', { style: 'height:40px' }));
  const nuevo = el('input', { placeholder: `Nuevo ${titulo.toLowerCase().replace(/s$/, '')}` });
  const refrescar = async () => { try { const items = await api(`/${tipo}`); clear(list); items.forEach((i) => list.append(el('span.tag', { text: i.nombre }))); } catch { /* */ } };
  wrap.append(el('div.row', { style: 'margin-top:8px' }, [el('div.grow', {}, [nuevo]), el('button.btn.sm.primary', { onclick: async () => { if (!nuevo.value.trim()) return; try { await api(`/${tipo}`, { method: 'POST', body: { nombre: nuevo.value.trim() } }); nuevo.value = ''; toastOk('Añadido'); refrescar(); } catch (err) { toastErr(err.message); } } }, 'Añadir')]));
  wrap.querySelector('.skeleton').remove(); refrescar();
  return wrap;
}

const th = (t) => el('th', { text: t });
const td = (c) => el('td', {}, [c?.nodeType ? c : document.createTextNode(c == null ? '' : String(c))]);
