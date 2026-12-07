// Núcleo compartido: cliente de la API, estado de sesión y helpers de UI.

/* ----------------------------- Cliente API ------------------------------- */
// La sesión viaja en cookie HttpOnly; `credentials: same-origin` la adjunta.
export async function api(path, { method = 'GET', body } = {}) {
  const opts = { method, credentials: 'same-origin', headers: {} };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(`/api${path}`, opts);
  let data = null;
  if (res.status !== 204) {
    data = await res.json().catch(() => null);
  }
  if (!res.ok) {
    const err = new Error((data && data.error) || `Error ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

// Sube un fichero (foto/CV/miniatura) por multipart al endpoint de subida (T21).
// El backend lee el campo `archivo`; la sesión va en la cookie HttpOnly. No se
// fija `Content-Type`: el navegador lo pone con el boundary del multipart.
export async function apiUpload(path, file) {
  const fd = new FormData();
  fd.append('archivo', file);
  const res = await fetch(`/api${path}`, { method: 'POST', credentials: 'same-origin', body: fd });
  let data = null;
  if (res.status !== 204) data = await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error((data && data.error) || `Error ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

/* --------------------------- Estado de sesión ---------------------------- */
export const store = { me: null };

export async function cargarSesion() {
  try {
    store.me = await api('/me');
  } catch {
    store.me = null;
  }
  return store.me;
}

/* ------------------------------ DOM helpers ------------------------------ */
// el('div.clase#id', { attrs }, [hijos | strings])
export function el(sel, attrs = {}, children = []) {
  const [tagPart, ...classes] = sel.split('.');
  const [tag, id] = tagPart.split('#');
  const node = document.createElement(tag || 'div');
  if (id) node.id = id;
  if (classes.length) node.className = classes.join(' ');
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = node.className ? `${node.className} ${v}` : v;
    else if (k === 'html') node.innerHTML = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2), v);
    else if (k === 'value') node.value = v;
    else if (k === 'checked') node.checked = !!v;
    else node.setAttribute(k, v);
  }
  for (const child of [].concat(children)) {
    if (child == null || child === false) continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); return node; }

export function iniciales(nombre = '?') {
  return nombre.trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() || '').join('') || '?';
}

export function avatar(nombre, fotoUrl, cls = '') {
  const a = el(`div.avatar${cls ? '.' + cls : ''}`);
  if (fotoUrl) a.append(el('img', { src: fotoUrl, alt: nombre || '' }));
  else a.textContent = iniciales(nombre);
  return a;
}

/* -------------------------------- Toasts --------------------------------- */
export function toast(msg, tipo = '') {
  const root = document.getElementById('toasts');
  const t = el(`div.toast${tipo ? '.' + tipo : ''}`, { text: msg });
  root.append(t);
  setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity .3s'; setTimeout(() => t.remove(), 300); }, 3400);
}
export const toastOk = (m) => toast(m, 'ok');
export const toastErr = (m) => toast(m, 'err');

/* -------------------------------- Modal ---------------------------------- */
// modal({ title, body: Node, actions: [{label, cls, onClick->bool?}], size }) -> cierra()
export function modal({ title, body, actions = [], size = '' }) {
  const root = document.getElementById('modal-root');
  const close = () => clear(root);
  const back = el('div.modal-back', {
    onclick: (e) => { if (e.target === back) close(); },
  });
  const foot = el('div.modal-foot');
  for (const a of actions) {
    foot.append(el(`button.btn${a.cls ? '.' + a.cls : ''}`, {
      type: 'button',
      onclick: async () => { const keep = a.onClick ? await a.onClick() : false; if (!keep) close(); },
    }, a.label));
  }
  const box = el(`div.modal${size ? '.' + size : ''}`, {}, [
    el('div.modal-head', {}, [el('h3', { text: title }), el('button.icon-btn', { onclick: close, 'aria-label': 'Cerrar' }, '✕')]),
    el('div.modal-body', {}, [body]),
    actions.length ? foot : null,
  ]);
  back.append(box);
  root.append(back);
  return close;
}

export async function confirmar(titulo, mensaje, { peligro = false, ok = 'Confirmar' } = {}) {
  return new Promise((resolve) => {
    const close = modal({
      title: titulo,
      body: el('p', { text: mensaje, class: 'muted' }),
      actions: [
        { label: 'Cancelar', cls: 'ghost', onClick: () => { resolve(false); } },
        { label: ok, cls: peligro ? 'danger' : 'primary', onClick: () => { resolve(true); } },
      ],
    });
  });
}

/* ------------------------------ Form helper ------------------------------ */
export function campo(label, input, hint) {
  return el('div.field', {}, [el('label', { text: label }), input, hint ? el('div.hint', { text: hint }) : null]);
}

export function estadoBadge(estado) {
  if (estado === 'activo') return el('span.badge.ok', { text: 'Activo' });
  if (estado === 'inactivo') return el('span.badge', { text: 'Inactivo' });
  if (estado === 'cerrada') return el('span.badge', { text: 'Cerrada' });
  if (estado === 'abierta') return el('span.badge.brand', { text: 'Abierta' });
  return el('span.badge', { text: estado || '—' });
}

export const MODALIDADES = { remoto: 'Remoto', presencial: 'Presencial', hibrido: 'Híbrido' };
export const ESTADOS_LAB = { buscando: 'Buscando empleo', trabajando: 'Trabajando' };

export function empty(ico, titulo, sub) {
  return el('div.empty', {}, [el('div.ico', { text: ico }), el('h3', { text: titulo }), sub ? el('p', { text: sub }) : null]);
}
