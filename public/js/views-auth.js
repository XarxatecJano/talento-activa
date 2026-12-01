import { api, el, campo, toastErr, toastOk, cargarSesion } from './core.js';

const MESH = `<svg class="mesh" viewBox="0 0 400 400" preserveAspectRatio="xMidYMid slice" xmlns="http://www.w3.org/2000/svg">
  <defs><radialGradient id="g" cx="20%" cy="15%"><stop offset="0%" stop-color="#11a39b" stop-opacity=".5"/><stop offset="100%" stop-color="#11a39b" stop-opacity="0"/></radialGradient></defs>
  <rect width="400" height="400" fill="url(#g)"/>
  ${Array.from({ length: 26 }, () => {
    const x = Math.round(Math.random() * 400), y = Math.round(Math.random() * 400);
    return `<circle cx="${x}" cy="${y}" r="2.2" fill="#2bd9cd" opacity=".55"/>`;
  }).join('')}
  ${Array.from({ length: 18 }, () => {
    const x1 = Math.round(Math.random() * 400), y1 = Math.round(Math.random() * 400);
    const x2 = x1 + Math.round((Math.random() - .5) * 120), y2 = y1 + Math.round((Math.random() - .5) * 120);
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#2bd9cd" stroke-width="1" opacity=".18"/>`;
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
        el('a.brand', { href: '#', style: 'font-size:1.2rem' }, [logo(), el('span', {}, [el('b', { text: 'Xarxatec' }), el('span', { text: 'Activa' })])]),
        el('div', { style: 'margin-top:auto' }, [
          el('span.pill', {}, '🎓 Talento IT que completó la formación'),
          el('h1', { text: 'El talento que buscas, ya formado.' }),
          el('p', { text: 'Explora los perfiles de quienes completaron con éxito la reconversión a IT de Xarxatec Activa. Proyectos reales, skills verificadas y contacto directo.' }),
        ]),
      ]),
    ]),
    el('div.auth-form-side', {}, [
      el('div.auth-card.card.pad-lg', {}, [
        el('h2', { text: 'Acceso a la plataforma' }),
        el('p.muted', { text: 'Introduce tus credenciales. El acceso es solo por invitación.' }),
        form,
        el('p.hint', { style: 'margin-top:16px', text: '¿Primera vez? Revisa el correo de invitación para verificar tu cuenta.' }),
      ]),
    ]),
  ]);
}

function logo() {
  return el('span.logo', { html: '<svg viewBox="0 0 24 24" fill="none"><circle cx="5" cy="6" r="2.4" fill="white"/><circle cx="19" cy="7" r="2.4" fill="white"/><circle cx="12" cy="18" r="2.4" fill="white"/><path d="M6.8 7 10.5 16M17.4 8.4 13 16M7 6.6h10" stroke="white" stroke-width="1.4"/></svg>' });
}

// Página de verificación de email: token por querystring (?verify=TOKEN) o manual.
export function vistaVerificar(token, onDone) {
  const input = el('input', { type: 'text', placeholder: 'Pega aquí el token del email', value: token || '' });
  const estado = el('div');
  async function verificar() {
    try {
      await api('/auth/verify', { method: 'POST', body: { token: input.value.trim() } });
      estado.replaceChildren(el('div.badge.ok', { text: 'Cuenta verificada' }));
      toastOk('Email verificado, ya puedes entrar');
      setTimeout(onDone, 1200);
    } catch (err) {
      toastErr(err.message || 'Token no válido');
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
      el('p.hint', { style: 'margin-top:14px' }, [el('a', { href: '#/login', text: '← Volver al acceso' })]),
    ]),
  ]);
}
