import { api, el, clear, avatar, store, cargarSesion, toastOk } from './core.js';
import { vistaLogin, vistaVerificar } from './views-auth.js';
import { vistaAdmin } from './views-admin.js';
import { vistaAlumno } from './views-alumno.js';
import {
  vistaEscaparate, vistaBuscar, vistaBookmarks, vistaEmpresasSocias, abrirAlumno,
} from './views-empresa.js';

const appRoot = document.getElementById('app');

const NAV = {
  ADMIN: [['#/admin', 'Administración']],
  ALUMNO: [['#/perfil', 'Mi perfil']],
  SOCIO: [['#/escaparate', 'Escaparate'], ['#/buscar', 'Buscar'], ['#/guardados', 'Guardados'], ['#/socias', 'Empresas socias']],
};
const HOME = { ADMIN: '#/admin', ALUMNO: '#/perfil', SOCIO: '#/escaparate' };

function logo() {
  return el('span.logo', { html: '<svg viewBox="0 0 24 24" fill="none"><circle cx="5" cy="6" r="2.4" fill="white"/><circle cx="19" cy="7" r="2.4" fill="white"/><circle cx="12" cy="18" r="2.4" fill="white"/><path d="M6.8 7 10.5 16M17.4 8.4 13 16M7 6.6h10" stroke="white" stroke-width="1.4"/></svg>' });
}

function shell(contenido, ruta) {
  clear(appRoot);
  const me = store.me;
  const nav = el('nav.nav');
  (NAV[me.rol] || []).forEach(([href, label]) => {
    const a = el('a', { href, text: label });
    if (ruta === href) a.classList.add('active');
    nav.append(a);
  });
  const roleLabel = { ADMIN: 'Administrador', ALUMNO: 'Alumno', SOCIO: 'Empresa' }[me.rol] || me.rol;

  appRoot.append(
    el('header.topbar', {}, [
      el('a.brand', { href: HOME[me.rol] }, [logo(), el('span', {}, [el('b', { text: 'Xarxatec' }), el('span', { text: 'Activa' })])]),
      nav,
      el('div.right', {}, [
        el('div.who', {}, [el('div', { style: 'text-align:right' }, [el('div', { style: 'font-weight:600;font-size:.88rem', text: me.email }), el('div.role', { text: roleLabel })]), avatar(me.email)]),
        el('button.btn.sm.ghost', { style: 'color:#fff;border-color:rgba(255,255,255,.25)', onclick: logout }, 'Salir'),
      ]),
    ]),
    el('main.container', {}, [contenido]),
  );
}

async function logout() {
  try { await api('/auth/logout', { method: 'POST' }); } catch { /* idempotente */ }
  store.me = null;
  toastOk('Sesión cerrada');
  location.hash = '#/login';
  render();
}

function volverHome() { location.hash = HOME[store.me?.rol] || '#/login'; }

async function render() {
  const hash = location.hash || '';
  const params = new URLSearchParams(location.search);
  const verifyToken = params.get('verify');

  // Rutas públicas
  if (!store.me) {
    if (hash.startsWith('#/verificar') || verifyToken) {
      clear(appRoot); appRoot.append(vistaVerificar(verifyToken, () => { history.replaceState({}, '', location.pathname); location.hash = '#/login'; render(); }));
      return;
    }
    clear(appRoot); appRoot.append(vistaLogin(() => { location.hash = HOME[store.me.rol]; render(); }));
    return;
  }

  const me = store.me;
  const ruta = hash || HOME[me.rol];
  const page = el('div');

  // Enruta por rol
  if (me.rol === 'ADMIN') { shell(page, '#/admin'); vistaAdmin(page); return; }
  if (me.rol === 'ALUMNO') { shell(page, '#/perfil'); vistaAlumno(page, logout); return; }
  if (me.rol === 'SOCIO') {
    const onOpen = (id) => abrirAlumno(id);
    const map = {
      '#/escaparate': () => vistaEscaparate(page, { onOpen }),
      '#/buscar': () => vistaBuscar(page, { onOpen }),
      '#/guardados': () => vistaBookmarks(page, { onOpen }),
      '#/socias': () => vistaEmpresasSocias(page, { onOpen }),
    };
    const activa = map[ruta] ? ruta : '#/escaparate';
    shell(page, activa);
    map[activa]();
    return;
  }
}

window.addEventListener('hashchange', render);

(async function init() {
  await cargarSesion();
  if (store.me && (!location.hash || location.hash === '#/login')) location.hash = HOME[store.me.rol];
  render();
})();
