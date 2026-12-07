import {
  api, apiUpload, el, clear, campo, avatar, toastOk, toastErr, confirmar, modal, empty, store,
  MODALIDADES, ESTADOS_LAB,
} from './core.js';

const NIVELES = { skills: ['basico', 'medio', 'avanzado'], idiomas: ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'nativo'] };

// Tipos MIME aceptados por los endpoints de subida (T21): deben casar con la
// whitelist del backend (imágenes png/jpeg/webp, CV pdf).
const ACCEPT_IMG = 'image/png,image/jpeg,image/webp';
const ACCEPT_PDF = 'application/pdf';

/**
 * Botón de subida de fichero. Al elegir uno lo sube por multipart al `path` de
 * T21 y llama a `onSubido(url)` con la URL devuelta. La subida persiste en el
 * servidor de forma inmediata (independiente del botón «Guardar»).
 */
function botonSubida(texto, accept, path, onSubido) {
  const input = el('input', { type: 'file', accept, style: 'display:none' });
  const btn = el('button.btn.ghost.sm', { type: 'button', onclick: () => input.click() }, texto);
  input.addEventListener('change', async () => {
    const file = input.files && input.files[0];
    if (!file) return;
    btn.disabled = true;
    const original = btn.textContent;
    btn.textContent = 'Subiendo…';
    try {
      const url = Object.values(await apiUpload(path, file))[0];
      onSubido(url);
      toastOk('Archivo subido');
    } catch (err) { toastErr(err.message); }
    finally { btn.disabled = false; btn.textContent = original; input.value = ''; }
  });
  return el('span.row', { style: 'gap:6px;align-items:center' }, [btn, input]);
}
// Campos ocultables de cara a las empresas (privacy[campo] === false los oculta).
const CAMPOS_PRIV = [
  ['foto_url', 'Foto'], ['bio', 'Biografía'], ['ubicacion', 'Ubicación'],
  ['disponibilidad_traslado', 'Disponibilidad de traslado'], ['modalidad', 'Modalidad'],
  ['estado_laboral', 'Situación laboral'], ['cv_url', 'CV'], ['linkedin', 'LinkedIn'],
  ['github', 'GitHub'], ['email', 'Email de contacto'], ['empleo', 'Empresa donde trabajo'],
];

let ficha = null;

export async function vistaAlumno(root, onLogout) {
  clear(root);
  try { ficha = await api('/alumnos/me'); }
  catch (err) { root.append(empty('⚠️', 'No se pudo cargar tu ficha', err.message)); return; }

  const publicable = ficha.estado === 'activo' && ficha.consent_at;
  root.append(el('div.page-head', {}, [
    el('div', {}, [el('h1', { text: 'Mi perfil' }), el('p.sub', { text: 'Gestiona tu ficha, proyectos y visibilidad ante las empresas.' })]),
    el('div.row', {}, [
      publicable ? el('span.badge.ok', { text: '● Visible para empresas' }) : el('span.badge.warn', { text: '● Oculto para empresas' }),
    ]),
  ]));

  if (!ficha.consent_at) {
    root.append(el('div.card', { style: 'background:var(--warn-tint);border-color:#f0dcae;margin-bottom:18px' }, [
      el('div.row.spread.wrap', {}, [
        el('div', {}, [el('strong', { text: 'Tu perfil aún no es público' }), el('div.muted', { text: 'Debes dar tu consentimiento explícito (RGPD) para que las empresas puedan verte.' })]),
        el('button.btn.accent', { onclick: darConsentimiento }, 'Dar consentimiento'),
      ]),
    ]));
  }

  const panel = el('div');
  const tabs = tabBar({
    'Mi ficha': () => tabFicha(panel),
    'Proyectos': () => tabProyectos(panel),
    'Skills e idiomas': () => tabCatalogos(panel),
    'Privacidad': () => tabPrivacidad(panel),
    'Mi cuenta': () => tabCuenta(panel, onLogout),
  });
  root.append(tabs, panel);
}

function tabBar(map) {
  const bar = el('div.tabs');
  const entries = Object.entries(map);
  const btns = entries.map(([label, render], i) => {
    const b = el('button', { text: label, onclick: () => { btns.forEach((x) => x.classList.remove('active')); b.classList.add('active'); render(); } });
    if (i === 0) b.classList.add('active');
    return b;
  });
  btns.forEach((b) => bar.append(b));
  entries[0][1]();
  return bar;
}

async function darConsentimiento() {
  if (!(await confirmar('Publicar mi perfil', 'Doy mi consentimiento para que las empresas puedan ver mi perfil, proyectos y datos no marcados como privados.', { ok: 'Consiento' }))) return;
  try { ficha = await api('/alumnos/me/consentimiento', { method: 'POST' }); toastOk('Consentimiento registrado'); location.reload(); }
  catch (err) { toastErr(err.message); }
}

/* -------------------------------- Ficha ---------------------------------- */
function tabFicha(panel) {
  clear(panel);
  const f = ficha;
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
    try { ficha = await api('/alumnos/me', { method: 'PATCH', body }); toastOk('Ficha guardada'); }
    catch (err) { toastErr(err.message); }
  }

  // El avatar se reemplaza en sitio al subir una foto nueva (preview inmediato).
  let avatarNode = avatar(f.nombre, f.foto_url, 'lg');
  const head = el('div.profile-head', {}, [avatarNode, el('div', {}, [el('h3', { text: f.nombre || 'Sin nombre' }), el('small', { text: 'Edita tus datos y pulsa guardar.' })])]);
  const subirFoto = botonSubida('⬆ Subir foto', ACCEPT_IMG, '/alumnos/me/foto', (url) => {
    foto.value = url; ficha.foto_url = url;
    const nuevo = avatar(f.nombre, url, 'lg');
    head.replaceChild(nuevo, avatarNode); avatarNode = nuevo;
  });
  const subirCv = botonSubida('⬆ Subir CV (PDF)', ACCEPT_PDF, '/alumnos/me/cv', (url) => { cv.value = url; ficha.cv_url = url; });

  panel.append(el('div.card.pad-lg.stack', {}, [
    head,
    campo('Nombre', nombre),
    campo('Biografía', bio, 'Un par de líneas sobre ti y tu nuevo perfil IT.'),
    el('div.grid-2', {}, [campo('Ubicación', ubicacion), campo('Foto (URL)', foto, 'Pega una URL o súbela desde tu equipo.')]),
    el('div.row', {}, [subirFoto]),
    el('div.grid-2', {}, [campo('Modalidad preferida', modalidad), campo('Situación laboral', lab)]),
    el('div.grid-2', {}, [campo('LinkedIn', linkedin), campo('GitHub', github)]),
    campo('CV (URL)', cv, 'Pega una URL o sube el PDF desde tu equipo.'),
    el('div.row', {}, [subirCv]),
    el('label.check', {}, [traslado, 'Dispuesto a trasladarme por trabajo']),
    el('div.row', {}, [el('button.btn.primary', { onclick: guardar }, 'Guardar cambios')]),
  ]));
}

/* ------------------------------ Proyectos -------------------------------- */
async function tabProyectos(panel) {
  clear(panel);
  panel.append(el('div.row.spread', { style: 'margin-bottom:14px' }, [el('h3', { text: 'Mis proyectos' }), el('button.btn.primary.sm', { onclick: () => formProyecto(panel) }, '+ Nuevo proyecto')]));
  const cont = el('div.card-grid'); panel.append(cont); cont.append(el('div.skeleton'));
  try {
    const proys = await api('/alumnos/me/proyectos');
    clear(cont);
    if (!proys.length) { cont.append(empty('💡', 'Aún no has añadido proyectos', 'Muestra lo que sabes hacer.')); return; }
    for (const p of proys) {
      cont.append(el('div.card.stack', {}, [
        p.thumbnail_url ? el('img.thumb', { src: p.thumbnail_url, alt: p.titulo, loading: 'lazy', style: 'width:100%;height:120px;object-fit:cover;border-radius:8px' }) : null,
        el('div.row.spread', {}, [el('strong', { text: p.titulo }), el('div.row', {}, [
          el('button.icon-btn', { title: 'Editar', onclick: () => formProyecto(panel, p) }, '✎'),
          el('button.icon-btn', { title: 'Borrar', onclick: async () => { if (await confirmar('Borrar proyecto', `¿Borrar “${p.titulo}”?`, { peligro: true, ok: 'Borrar' })) { await api(`/alumnos/me/proyectos/${p.id}`, { method: 'DELETE' }); tabProyectos(panel); } } }, '🗑'),
        ])]),
        p.descripcion ? el('p.muted', { text: p.descripcion }) : null,
        el('a', { href: p.url, target: '_blank', text: '🔗 ' + p.url }),
      ]));
    }
  } catch (err) { clear(cont); cont.append(empty('⚠️', 'Error', err.message)); }
}

function formProyecto(panel, p) {
  const titulo = el('input', { value: p?.titulo || '' });
  const url = el('input', { value: p?.url || '', placeholder: 'https://…' });
  const desc = el('textarea', { value: p?.descripcion || '' });

  // La miniatura se sube a un proyecto YA existente (el endpoint exige :id). En
  // un proyecto nuevo, el bloque invita a guardar primero.
  let miniBloque;
  if (p) {
    let preview = el('img', { src: p.thumbnail_url || '', alt: '', style: `width:100%;height:110px;object-fit:cover;border-radius:8px;${p.thumbnail_url ? '' : 'display:none'}` });
    const subir = botonSubida('⬆ Subir miniatura', ACCEPT_IMG, `/alumnos/me/proyectos/${p.id}/miniatura`, (u) => {
      p.thumbnail_url = u; preview.src = u; preview.style.display = '';
    });
    miniBloque = el('div.stack', {}, [el('label.lbl', { text: 'Miniatura' }), preview, el('div.row', {}, [subir])]);
  } else {
    miniBloque = el('small.muted', { text: 'Guarda el proyecto para poder subirle una miniatura.' });
  }

  modal({
    title: p ? 'Editar proyecto' : 'Nuevo proyecto',
    body: el('div.stack', {}, [campo('Título', titulo), campo('URL', url), campo('Descripción', desc), miniBloque]),
    actions: [
      { label: 'Cancelar', cls: 'ghost' },
      { label: 'Guardar', cls: 'primary', onClick: async () => {
          const body = { titulo: titulo.value.trim(), url: url.value.trim(), descripcion: desc.value || null };
          try {
            if (p) await api(`/alumnos/me/proyectos/${p.id}`, { method: 'PATCH', body });
            else await api('/alumnos/me/proyectos', { method: 'POST', body });
            toastOk('Proyecto guardado'); tabProyectos(panel); return false;
          } catch (err) { toastErr(err.message); return true; }
        } },
    ],
  });
}

/* --------------------------- Skills / idiomas ----------------------------- */
async function tabCatalogos(panel) {
  clear(panel);
  panel.append(bloqueCatalogo('skills', 'Skills'), bloqueCatalogo('idiomas', 'Idiomas'));
}

function bloqueCatalogo(tipo, titulo) {
  const wrap = el('div.card.stack', { style: 'margin-bottom:18px' }, [el('h3', { text: titulo })]);
  const chips = el('div.row.wrap'); wrap.append(chips, el('div.skeleton', { style: 'height:40px' }));
  (async () => {
    try {
      const [todos, mios] = await Promise.all([api(`/${tipo}`), api(`/alumnos/me/${tipo}`)]);
      wrap.lastChild.remove();
      const render = () => {
        clear(chips);
        if (!mios.length) chips.append(el('small.muted', { text: 'Todavía no has añadido nada.' }));
        mios.forEach((m) => chips.append(el('span.chip', {}, [m.nombre, el('span.lvl', { text: (m.nivel || '').toUpperCase() }),
          el('span', { style: 'cursor:pointer;margin-left:2px', title: 'Quitar', onclick: async () => { await api(`/alumnos/me/${tipo}/${m.id}`, { method: 'DELETE' }); mios.splice(mios.indexOf(m), 1); render(); } }, '✕')])));
      };
      render();
      const sel = el('select', {}, [el('option', { value: '', text: `Añadir ${titulo.toLowerCase()}…` }), ...todos.map((t) => el('option', { value: t.id, text: t.nombre }))]);
      const nivel = el('select', {}, NIVELES[tipo].map((n) => el('option', { value: n, text: n.toUpperCase() })));
      const add = el('button.btn.sm.primary', { onclick: async () => {
        if (!sel.value) return;
        try {
          await api(`/alumnos/me/${tipo}/${sel.value}`, { method: 'PUT', body: { nivel: nivel.value } });
          const item = todos.find((t) => t.id === sel.value);
          const ex = mios.find((m) => m.id === sel.value);
          if (ex) ex.nivel = nivel.value; else mios.push({ id: item.id, nombre: item.nombre, nivel: nivel.value });
          render(); toastOk('Añadido');
        } catch (err) { toastErr(err.message); }
      } }, 'Añadir');
      wrap.append(el('div.row.wrap', { style: 'margin-top:8px' }, [el('div.grow', {}, [sel]), nivel, add]));
    } catch (err) { wrap.append(el('small.muted', { text: err.message })); }
  })();
  return wrap;
}

/* ------------------------------ Privacidad -------------------------------- */
function tabPrivacidad(panel) {
  clear(panel);
  const priv = { ...(ficha.privacy || {}) };
  const rows = CAMPOS_PRIV.map(([campoId, label]) => {
    const visible = priv[campoId] !== false;
    const toggle = el('input', { type: 'checkbox', checked: visible });
    toggle.addEventListener('change', () => { priv[campoId] = toggle.checked ? true : false; });
    return el('div.row.spread', { style: 'padding:10px 0;border-bottom:1px solid var(--border)' }, [
      el('div', {}, [el('strong', { text: label }), el('div.muted', { style: 'font-size:.82rem', text: 'Visible para las empresas' })]),
      el('label.check', {}, [toggle, el('span.muted', { text: '' })]),
    ]);
  });
  panel.append(el('div.card.pad-lg.stack', {}, [
    el('h3', { text: 'Privacidad por campo' }),
    el('p.muted', { text: 'Desmarca lo que no quieras mostrar a las empresas. Tu identidad básica (nombre y edición) siempre es visible.' }),
    ...rows,
    el('div.row', {}, [el('button.btn.primary', { onclick: async () => {
      try { ficha = await api('/alumnos/me', { method: 'PATCH', body: { privacy: priv } }); toastOk('Privacidad actualizada'); }
      catch (err) { toastErr(err.message); }
    } }, 'Guardar privacidad')]),
  ]));
}

/* ------------------------------- Cuenta ---------------------------------- */
function tabCuenta(panel, onLogout) {
  clear(panel);
  const activo = ficha.estado === 'activo';
  panel.append(el('div.card.pad-lg.stack', {}, [
    el('h3', { text: 'Visibilidad de la cuenta' }),
    el('div.row.spread.wrap', {}, [
      el('div', {}, [el('strong', { text: activo ? 'Perfil activo' : 'Perfil inactivo' }), el('div.muted', { text: activo ? 'Las empresas pueden encontrarte (si has consentido).' : 'Estás oculto en todo el escaparate.' })]),
      el('button.btn.ghost', { onclick: async () => {
        const nuevo = activo ? 'inactivo' : 'activo';
        try { await api('/alumnos/me/estado', { method: 'PATCH', body: { estado: nuevo } }); toastOk('Estado actualizado'); location.reload(); }
        catch (err) { toastErr(err.message); }
      } }, activo ? 'Desactivar perfil' : 'Activar perfil'),
    ]),
  ]));
  panel.append(el('div.card.pad-lg.stack', { style: 'margin-top:18px;border-color:#f0c7c3' }, [
    el('h3', { text: 'Derecho al olvido', style: 'color:var(--danger)' }),
    el('p.muted', { text: 'Borra tu cuenta y todos tus datos (ficha, proyectos, skills, idiomas) de forma permanente e irreversible.' }),
    el('div.row', {}, [el('button.btn.danger', { onclick: async () => {
      if (!(await confirmar('Borrar mi cuenta', 'Esta acción es irreversible: se eliminarán todos tus datos. ¿Continuar?', { peligro: true, ok: 'Borrar definitivamente' }))) return;
      try { await api('/alumnos/me', { method: 'DELETE' }); toastOk('Cuenta eliminada'); onLogout(); }
      catch (err) { toastErr(err.message); }
    } }, 'Borrar mi cuenta')]),
  ]));
}
