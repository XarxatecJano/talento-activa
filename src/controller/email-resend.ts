import type { EnviadorEmail } from './email.js';
import { enviadorNoop } from './email.js';

// Identidad de marca Xarxatec Activa (del logotipo oficial).
const NAVY = '#071d49';
const MAGENTA = '#e0004d';

/**
 * Plantilla HTML común de los emails transaccionales, con la identidad de marca.
 * Email-safe: estilos en línea, sin dependencias externas.
 */
function plantilla(opts: { titulo: string; intro: string; cta: string; url: string; pie: string }): string {
  return `<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;color:#16222f">
  <div style="background:${NAVY};border-radius:12px 12px 0 0;padding:22px 28px">
    <span style="color:#fff;font-size:20px;font-weight:800;letter-spacing:-.5px">Xarxatec <span style="color:${MAGENTA}">Activa</span></span>
  </div>
  <div style="border:1px solid #e2e8f0;border-top:none;border-radius:0 0 12px 12px;padding:28px">
    <h2 style="margin:0 0 12px;color:${NAVY};font-size:20px">${opts.titulo}</h2>
    <p style="margin:0 0 20px;line-height:1.5">${opts.intro}</p>
    <p style="margin:0 0 20px">
      <a href="${opts.url}" style="display:inline-block;background:${MAGENTA};color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:700">${opts.cta}</a>
    </p>
    <p style="margin:0;color:#8795a4;font-size:13px">${opts.pie}</p>
    <p style="margin:12px 0 0;color:#8795a4;font-size:12px;word-break:break-all">${opts.url}</p>
  </div>
</div>`;
}

async function enviarResend(
  apiKey: string,
  from: string,
  destino: string,
  subject: string,
  html: string,
): Promise<void> {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to: destino, subject, html }),
  });
  if (!res.ok) throw new Error(`Resend respondió ${res.status}`);
}

/**
 * Selecciona el enviador de email según el entorno (raíz de composición):
 *
 * - Si están definidas `RESEND_API_KEY`, `RESEND_FROM` y `APP_URL`, devuelve un
 *   enviador que manda vía la API REST de Resend (sin dependencias extra: `fetch`).
 *   Los enlaces apuntan a `APP_URL/?verify=<token>` y `APP_URL/?reset=<token>`,
 *   que la SPA consume en sus pantallas de verificación y restablecimiento.
 * - En otro caso, devuelve el no-op (las cuentas se crean, pero no se envía nada).
 *   Ver DEPLOY.md.
 */
export function crearEnviador(): EnviadorEmail {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.RESEND_FROM?.trim();
  const appUrl = process.env.APP_URL?.trim();
  if (!apiKey || !from || !appUrl) return enviadorNoop;

  const base = appUrl.replace(/\/$/, '');
  return {
    async enviarVerificacion(destino: string, token: string): Promise<void> {
      const url = `${base}/?verify=${encodeURIComponent(token)}`;
      await enviarResend(apiKey, from, destino, 'Verifica tu cuenta · Xarxatec Activa', plantilla({
        titulo: 'Bienvenido/a a Xarxatec Activa',
        intro: 'Para activar tu cuenta, verifica tu email. Este enlace es válido durante 120 horas.',
        cta: 'Verificar mi cuenta',
        url,
        pie: 'Si no esperabas este correo, puedes ignorarlo. O copia este enlace:',
      }));
    },
    async enviarReseteo(destino: string, token: string): Promise<void> {
      const url = `${base}/?reset=${encodeURIComponent(token)}`;
      await enviarResend(apiKey, from, destino, 'Restablece tu contraseña · Xarxatec Activa', plantilla({
        titulo: 'Restablecer tu contraseña',
        intro: 'Has solicitado cambiar tu contraseña. Pulsa el botón para elegir una nueva. Este enlace es válido durante 2 horas.',
        cta: 'Crear nueva contraseña',
        url,
        pie: 'Si no has sido tú, ignora este correo: tu contraseña no cambiará. O copia este enlace:',
      }));
    },
    async enviarInvitacion(destino: string, token?: string): Promise<void> {
      // Si llega el token de verificación, el enlace verifica y lleva a la ficha
      // de una vez; si no, apunta al acceso de la app.
      const url = token ? `${base}/?verify=${encodeURIComponent(token)}` : `${base}/`;
      await enviarResend(apiKey, from, destino, '¡Enhorabuena! Completa tu perfil · Xarxatec Activa', plantilla({
        titulo: 'Enhorabuena por finalizar la formación',
        intro: 'Ya formas parte de Xarxatec Activa. Completa tu ficha para que las empresas puedan descubrir tu perfil, tus proyectos y contactarte.',
        cta: 'Rellenar mi ficha',
        url,
        pie: 'Accede cuando quieras desde:',
      }));
    },
    async enviarRecordatorio(destino: string, hito: number): Promise<void> {
      const url = `${base}/`;
      const intro =
        hito >= 3
          ? 'Tu ficha de Xarxatec Activa sigue sin completarse. Es el último aviso: si no la rellenas en los próximos días, tu perfil pasará a inactivo y dejará de mostrarse a las empresas.'
          : 'Tu ficha de Xarxatec Activa aún está incompleta. Dedícale unos minutos para que las empresas puedan encontrarte: añade tu bio, tus skills y tus proyectos.';
      await enviarResend(apiKey, from, destino, 'Recordatorio: completa tu perfil · Xarxatec Activa', plantilla({
        titulo: 'Te falta completar tu ficha',
        intro,
        cta: 'Completar mi ficha',
        url,
        pie: 'Accede desde:',
      }));
    },
    async enviarRecordatorioAnual(destino: string): Promise<void> {
      const url = `${base}/`;
      await enviarResend(apiKey, from, destino, 'Revisa tus datos · Xarxatec Activa', plantilla({
        titulo: 'Mantén tu perfil al día',
        intro: 'Ha pasado un año. Revisa que tus datos, tu disponibilidad y tus proyectos sigan actualizados para que las empresas vean tu mejor versión.',
        cta: 'Revisar mi perfil',
        url,
        pie: 'Accede desde:',
      }));
    },
  };
}
