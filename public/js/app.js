import { api, el, clear, avatar, store, cargarSesion, toastOk } from './core.js';
import { vistaLogin, vistaVerificar, vistaOlvido, vistaReset, vistaCambioObligatorio, abrirCambioPassword } from './views-auth.js';
import { vistaAdmin } from './views-admin.js';
import { vistaAlumno } from './views-alumno.js';
import {
  vistaEscaparate, vistaBuscar, vistaBookmarks, vistaEmpresasSocias, vistaEquipo, abrirAlumno,
} from './views-empresa.js';

const appRoot = document.getElementById('app');

const NAV = {
  ADMIN: [['#/admin', 'Administración']],
  ALUMNO: [['#/perfil', 'Mi perfil']],
  SOCIO: [['#/escaparate', 'Escaparate'], ['#/buscar', 'Buscar'], ['#/guardados', 'Guardados'], ['#/socias', 'Empresas socias'], ['#/equipo', 'Equipo']],
};
const HOME = { ADMIN: '#/admin', ALUMNO: '#/perfil', SOCIO: '#/escaparate' };

function logo() {
  return el('img.brandmark.inv', { src: '/assets/logo-xarxatec.png', alt: 'Xarxatec Activa' });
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
      el('a.brand', { href: HOME[me.rol], 'aria-label': 'Xarxatec Activa' }, [logo()]),
      nav,
      el('div.right', {}, [
        el('div.who', {}, [el('div', { style: 'text-align:right' }, [el('div', { style: 'font-weight:600;font-size:.88rem', text: me.email }), el('div.role', { text: roleLabel })]), avatar(me.email)]),
        el('button.btn.sm.ghost', { style: 'color:#fff;border-color:rgba(255,255,255,.25)', onclick: abrirCambioPassword, title: 'Cambiar contraseña' }, 'Contraseña'),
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
  const resetToken = params.get('reset');

  // Rutas públicas
  if (!store.me) {
    const alLogin = () => { history.replaceState({}, '', location.pathname); location.hash = '#/login'; render(); };
    if (hash.startsWith('#/verificar') || verifyToken) {
      clear(appRoot); appRoot.append(vistaVerificar(verifyToken, alLogin));
      return;
    }
    if (hash.startsWith('#/reset') || resetToken) {
      clear(appRoot); appRoot.append(vistaReset(resetToken, alLogin));
      return;
    }
    if (hash.startsWith('#/olvido')) {
      clear(appRoot); appRoot.append(vistaOlvido());
      return;
    }
    clear(appRoot); appRoot.append(vistaLogin(() => { location.hash = HOME[store.me.rol]; render(); }));
    return;
  }

  const me = store.me;

  // Cambio de contraseña OBLIGATORIO en el primer acceso: bloquea toda la app
  // (ningún shell ni ruta) hasta que el usuario establezca su contraseña.
  if (me.must_change_password) {
    clear(appRoot);
    appRoot.append(vistaCambioObligatorio(() => { location.hash = HOME[store.me.rol]; render(); }, logout));
    return;
  }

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
      '#/equipo': () => vistaEquipo(page),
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
