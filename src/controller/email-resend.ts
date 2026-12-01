import type { EnviadorEmail } from './email.js';
import { enviadorNoop } from './email.js';

/**
 * Selecciona el enviador de email según el entorno (raíz de composición):
 *
 * - Si están definidas `RESEND_API_KEY`, `RESEND_FROM` y `APP_URL`, devuelve un
 *   enviador que manda el email de verificación vía la API REST de Resend (sin
 *   dependencias extra: usa `fetch`). El enlace apunta a `APP_URL/?verify=<token>`,
 *   que la SPA consume en su pantalla de verificación.
 * - En otro caso, devuelve el no-op (las cuentas se crean, pero no se envía
 *   verificación). Ver DEPLOY.md.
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
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from,
          to: destino,
          subject: 'Verifica tu cuenta · Xarxatec Activa',
          html:
            `<div style="font-family:sans-serif;max-width:480px">
               <h2>Bienvenido/a a Xarxatec Activa</h2>
               <p>Para activar tu cuenta, verifica tu email:</p>
               <p><a href="${url}" style="background:#11a39b;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">Verificar mi cuenta</a></p>
               <p style="color:#888;font-size:13px">O copia este enlace: ${url}</p>
             </div>`,
        }),
      });
      if (!res.ok) throw new Error(`Resend respondió ${res.status}`);
    },
  };
}
