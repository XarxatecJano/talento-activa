import { api, el, campo, modal, toastErr, toastOk, cargarSesion } from './core.js';

// Trama de triángulos tenue (lenguaje editorial "Gauss") con el acento magenta de marca.
const MESH = `<svg class="mesh" viewBox="0 0 400 400" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">
  <defs><radialGradient id="g" cx="18%" cy="12%"><stop offset="0%" stop-color="#e0004d" stop-opacity=".32"/><stop offset="100%" stop-color="#e0004d" stop-opacity="0"/></radialGradient></defs>
  <rect width="400" height="400" fill="url(#g)"/>
  ${Array.from({ length: 11 }, (_, i) => {
    const x = (i * 83) % 400, y = (i * 137) % 400, s = 26 + (i % 4) * 11;
    return `<path d="M${x} ${y + s} L${x + s / 2} ${y} L${x + s} ${y + s} Z" fill="none" stroke="#ffffff" stroke-opacity=".12" stroke-width="1"/>`;
  }).join('')}
  ${Array.from({ length: 22 }, (_, i) => {
    const x = (i * 71 + 30) % 400, y = (i * 113 + 50) % 400;
    return `<circle cx="${x}" cy="${y}" r="1.8" fill="#ffffff" opacity=".2"/>`;
  }).join('')}
</svg>`;

export function vistaLogin(onLogin) {
  const email = el('input', { type: 'email', placeholder: 'tucorreo@empresa.com', autofocus: true });
  const pass = el('input', { type: 'password', placeholder: '••••••••••••' });

  async function enviar(e) {
    e.preventDefault();
    btn.disabled = true; btn.textContent = 'Entrando…';
    try {
      await api('/auth/login', { method: 'POST', body: { email: email.value.trim(), password: pass.value } });
      await cargarSesion();
      toastOk('Sesión iniciada');
      onLogin();
    } catch (err) {
      toastErr(err.status === 401 ? 'Credenciales no válidas' : err.message);
      btn.disabled = false; btn.textContent = 'Entrar';
    }
  }

  const btn = el('button.btn.primary.block', { type: 'submit' }, 'Entrar');
  const form = el('form.stack', { onsubmit: enviar }, [
    campo('Correo electrónico', email),
    campo('Contraseña', pass),
    btn,
  ]);

  return el('div.auth-wrap', {}, [
    el('div.auth-hero', { html: MESH }, [
      el('div.content', {}, [
        el('a.brand', { href: '#', 'aria-label': 'Xarxatec Activa' }, [logo(true)]),
        el('div', { style: 'margin-top:auto' }, [
          el('span.pill', {}, 'Talento IT formado'),
          el('h1', { text: 'El talento que buscas, ya formado.' }),
          el('p', { text: 'Explora los perfiles de quienes completaron con éxito la reconversión a IT de Xarxatec Activa. Proyectos reales, skills verificadas y contacto directo.' }),
        ]),
      ]),
    ]),
    el('div.auth-form-side', {}, [
      el('div.auth-card.card.pad-lg', {}, [
        el('img.brandmark', { src: '/assets/logo-xarxatec.png', alt: 'Xarxatec Activa' }),
        el('h2', { text: 'Acceso a la plataforma' }),
        el('p.muted', { text: 'Introduce tus credenciales. El acceso es solo por invitación.' }),
        form,
        el('p.hint', { style: 'margin-top:14px' }, [el('a', { href: '#/olvido', text: '¿Olvidaste tu contraseña?' })]),
        el('p.hint', { style: 'margin-top:6px', text: '¿Primera vez? Revisa el correo de invitación para verificar tu cuenta.' }),
      ]),
    ]),
  ]);
}

function logo(inverso) {
  return el(`img.brandmark${inverso ? '.inv' : ''}`, { src: '/assets/logo-xarxatec.png', alt: 'Xarxatec Activa' });
}

/* ----------------------- Recuperación de contraseña ----------------------- */
// Paso 1: solicitar el enlace por email.
export function vistaOlvido() {
  const email = el('input', { type: 'email', placeholder: 'tucorreo@empresa.com', autofocus: true });
  const btn = el('button.btn.primary.block', { type: 'submit' }, 'Enviar enlace');
  async function enviar(e) {
    e.preventDefault();
    if (!email.value.trim()) { toastErr('Indica tu email'); return; }
    btn.disabled = true;
    try {
      await api('/auth/password/forgot', { method: 'POST', body: { email: email.value.trim() } });
      // Respuesta genérica (anti-enumeración): no revela si el email existe.
      toastOk('Si existe una cuenta con ese email, te hemos enviado un enlace');
    } catch (err) {
      toastErr(err.message || 'No se pudo enviar');
    } finally {
      btn.disabled = false;
    }
  }
  return el('div.auth-form-side', { style: 'min-height:100vh' }, [
    el('div.auth-card.card.pad-lg', {}, [
      el('img.brandmark', { src: '/assets/logo-xarxatec.png', alt: 'Xarxatec Activa' }),
      el('h2', { text: 'Recuperar contraseña' }),
      el('p.muted', { text: 'Introduce tu email y te enviaremos un enlace para crear una contraseña nueva (válido 2 horas).' }),
      el('form.stack', { onsubmit: enviar }, [campo('Tu email', email), btn]),
      el('p.hint', { style: 'margin-top:14px' }, [el('a', { href: '#/login', text: 'Volver al acceso' })]),
    ]),
  ]);
}

// Paso 2: fijar la nueva contraseña con el token del email (?reset=TOKEN).
export function vistaReset(token, onDone) {
  const nueva = el('input', { type: 'password', autofocus: true });
  const repetir = el('input', { type: 'password' });
  const btn = el('button.btn.primary.block', { type: 'submit' }, 'Guardar contraseña');
  async function enviar(e) {
    e.preventDefault();
    if (!nueva.value || nueva.value !== repetir.value) { toastErr('Las contraseñas no coinciden'); return; }
    btn.disabled = true;
    try {
      await api('/auth/password/reset', { method: 'POST', body: { token, password: nueva.value } });
      toastOk('Contraseña actualizada, ya puedes entrar');
      setTimeout(onDone, 1200);
    } catch (err) {
      toastErr(err.message || 'Enlace no válido o caducado');
      btn.disabled = false;
    }
  }
  return el('div.auth-form-side', { style: 'min-height:100vh' }, [
    el('div.auth-card.card.pad-lg', {}, [
      el('img.brandmark', { src: '/assets/logo-xarxatec.png', alt: 'Xarxatec Activa' }),
      el('h2', { text: 'Nueva contraseña' }),
      el('p.muted', { text: 'Elige una contraseña nueva para tu cuenta.' }),
      el('form.stack', { onsubmit: enviar }, [
        campo('Nueva contraseña', nueva, 'Entre 12 y 256 caracteres.'),
        campo('Repite la nueva', repetir),
        btn,
      ]),
      el('p.hint', { style: 'margin-top:14px' }, [el('a', { href: '#/login', text: 'Volver al acceso' })]),
    ]),
  ]);
}

/* -------------------------- Cambio de contraseña -------------------------- */
// Cambio VOLUNTARIO desde el panel (modal).
export function abrirCambioPassword() {
  const actual = el('input', { type: 'password' });
  const nueva = el('input', { type: 'password' });
  const repetir = el('input', { type: 'password' });
  modal({
    title: 'Cambiar contraseña',
    body: el('div.stack', {}, [
      campo('Contraseña actual', actual),
      campo('Nueva contraseña', nueva, 'Entre 12 y 256 caracteres.'),
      campo('Repite la nueva', repetir),
    ]),
    actions: [{ label: 'Guardar', cls: 'primary', onClick: async () => {
      if (!nueva.value || nueva.value !== repetir.value) { toastErr('Las contraseñas no coinciden'); return true; }
      try {
        await api('/auth/password', { method: 'POST', body: { actual: actual.value, nueva: nueva.value } });
        toastOk('Contraseña actualizada');
        return false;
      } catch (err) {
        toastErr(err.status === 401 ? 'La contraseña actual no es correcta' : (err.message || 'No se pudo cambiar'));
        return true;
      }
    } }],
  });
}

// Cambio OBLIGATORIO en el primer acceso: pantalla bloqueante (no hay shell hasta
// que se cambie; solo se puede cerrar sesión).
export function vistaCambioObligatorio(onDone, onLogout) {
  const actual = el('input', { type: 'password', autofocus: true });
  const nueva = el('input', { type: 'password' });
  const repetir = el('input', { type: 'password' });
  const btn = el('button.btn.primary.block', { type: 'submit' }, 'Guardar y continuar');
  async function enviar(e) {
    e.preventDefault();
    if (!nueva.value || nueva.value !== repetir.value) { toastErr('Las contraseñas no coinciden'); return; }
    btn.disabled = true;
    try {
      await api('/auth/password', { method: 'POST', body: { actual: actual.value, nueva: nueva.value } });
      await cargarSesion();
      toastOk('Contraseña actualizada');
      onDone();
    } catch (err) {
      toastErr(err.status === 401 ? 'La contraseña actual no es correcta' : (err.message || 'No se pudo cambiar'));
      btn.disabled = false;
    }
  }
  const form = el('form.stack', { onsubmit: enviar }, [
    campo('Contraseña actual', actual, 'La que te facilitaron al crear la cuenta.'),
    campo('Nueva contraseña', nueva, 'Entre 12 y 256 caracteres.'),
    campo('Repite la nueva', repetir),
    btn,
  ]);
  return el('div.auth-form-side', { style: 'min-height:100vh' }, [
    el('div.auth-card.card.pad-lg', {}, [
      el('img.brandmark', { src: '/assets/logo-xarxatec.png', alt: 'Xarxatec Activa' }),
      el('span.badge.warn', { text: 'Acción requerida' }),
      el('h2', { style: 'margin-top:10px', text: 'Cambia tu contraseña' }),
      el('p.muted', { text: 'Por seguridad, antes de usar la plataforma debes sustituir la contraseña inicial por una tuya.' }),
      form,
      el('p.hint', { style: 'margin-top:14px' }, [
        el('a', { href: '#', onclick: (e) => { e.preventDefault(); onLogout(); }, text: 'Cerrar sesión' }),
      ]),
    ]),
  ]);
}

// Página de verificación de email: token por querystring (?verify=TOKEN) o manual.
// Si el enlace ha caducado (plazo de 120 h) o no llegó, se puede solicitar uno nuevo.
export function vistaVerificar(token, onDone) {
  const input = el('input', { type: 'text', placeholder: 'Pega aquí el token del email', value: token || '' });
  const estado = el('div');
  // Bloque de reenvío (oculto hasta que haga falta o lo pida el usuario).
  const reenvioEmail = el('input', { type: 'email', placeholder: 'tucorreo@empresa.com' });
  const reenvioBtn = el('button.btn.block', { onclick: solicitarEnlace }, 'Enviar nuevo enlace');
  const reenvio = el('div.card', { class: 'hidden', style: 'margin-top:16px;background:var(--surface-2)' }, [
    el('label', { text: 'Solicitar un nuevo enlace' }),
    el('p.hint', { style: 'margin:0 0 10px', text: 'Te enviaremos un enlace de verificación nuevo (válido 120 horas).' }),
    campo('Tu email', reenvioEmail),
    reenvioBtn,
  ]);

  async function verificar() {
    try {
      await api('/auth/verify', { method: 'POST', body: { token: input.value.trim() } });
      estado.replaceChildren(el('div.badge.ok', { text: 'Cuenta verificada' }));
      toastOk('Email verificado, ya puedes entrar');
      setTimeout(onDone, 1200);
    } catch (err) {
      toastErr(err.message || 'Token no válido o caducado');
      reenvio.classList.remove('hidden'); // ofrece reenvío al fallar
    }
  }
  async function solicitarEnlace() {
    if (!reenvioEmail.value.trim()) { toastErr('Indica tu email'); return; }
    reenvioBtn.disabled = true;
    try {
      await api('/auth/verify/resend', { method: 'POST', body: { email: reenvioEmail.value.trim() } });
      // Respuesta genérica (anti-enumeración): el mensaje no revela si el email existe.
      toastOk('Si tu cuenta está pendiente, te hemos enviado un enlace nuevo');
    } catch (err) {
      toastErr(err.message || 'No se pudo solicitar el enlace');
    } finally {
      reenvioBtn.disabled = false;
    }
  }

  if (token) verificar();
  return el('div.auth-form-side', { style: 'min-height:100vh' }, [
    el('div.auth-card.card.pad-lg', {}, [
      el('h2', { text: 'Verificar email' }),
      el('p.muted', { text: 'Confirma tu cuenta para poder acceder.' }),
      campo('Token de verificación', input),
      el('button.btn.primary.block', { onclick: verificar }, 'Verificar'),
      el('div', { style: 'margin-top:14px' }, [estado]),
      reenvio,
      el('p.hint', { style: 'margin-top:14px' }, [
        el('a', { href: '#', onclick: (e) => { e.preventDefault(); reenvio.classList.remove('hidden'); reenvioEmail.focus(); }, text: '¿No te llegó o caducó? Solicitar nuevo enlace' }),
        el('span', { text: '  ·  ' }),
        el('a', { href: '#/login', text: 'Volver al acceso' }),
      ]),
    ]),
  ]);
}
