/**
 * Cabeceras de seguridad HTTP (defensa en profundidad). Resuelve la OBSERVACIÓN 7
 * de la revisión 2026-12-01: ni el servidor ni `vercel.json` emitían
 * `Content-Security-Policy`, `X-Content-Type-Options`, etc.
 *
 * La frontera de seguridad real sigue siendo el backend (CLAUDE.md); estas
 * cabeceras son una capa adicional. La CSP, en particular, mitiga el XSS
 * almacenado (ALTO 1, ya cerrado por validación de URLs): `script-src 'self'`
 * bloquea tanto scripts externos/inline como la navegación a esquemas
 * `javascript:` en `href`.
 *
 * La política se mantiene como función pura y testeable (como `cookie.ts` o
 * `seed-guard.ts`); el middleware es solo la aplicación de esas cabeceras.
 *
 * NOTA de despliegue: en Vercel los estáticos de `public/` se sirven desde la CDN
 * SIN pasar por esta app Hono, así que las mismas cabeceras se declaran también
 * en `vercel.json` (ver test `security-headers.test.ts`). El middleware cubre
 * `/api/*` y el servido estático del servidor Node local (`src/server.ts`).
 */
import type { MiddlewareHandler } from 'hono';
import { esProduccion } from './cookie.js';

/**
 * Content-Security-Policy. Ajustada a la Vista actual:
 * - `script-src 'self'`: solo scripts propios (los módulos de `public/js/`); sin
 *   inline ni externos. Bloquea `javascript:` en navegación/`href`.
 * - `style-src ... 'unsafe-inline' ...googleapis.com`: la UI usa atributos
 *   `style` inline (helper `el()`), y la hoja de fuentes es de Google Fonts.
 * - `font-src ...gstatic.com`: ficheros de fuente de Google.
 * - `img-src 'self' data: https:`: avatares/fotos externas (https) y el favicon
 *   `data:` del `index.html`.
 * - `connect-src 'self'`: `fetch` a `/api/*`.
 * - `object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'none'`,
 *   `form-action 'self'`: endurecimiento estándar.
 */
export const CSP = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "img-src 'self' data: https:",
  "font-src 'self' https://fonts.gstatic.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "script-src 'self'",
  "connect-src 'self'",
  "form-action 'self'",
].join('; ');

export interface OpcionesCabeceras {
  /**
   * Si es producción se añade HSTS. Por defecto, según el entorno
   * (`NODE_ENV === 'production'`, igual que el flag `Secure` de la cookie).
   * HSTS solo lo respetan los navegadores sobre HTTPS, por eso se limita a prod.
   */
  produccion?: boolean;
}

/**
 * Devuelve el mapa de cabeceras de seguridad a aplicar. Pura: no toca E/S ni el
 * contexto HTTP, de modo que la política es verificable de forma aislada.
 */
export function construirCabecerasSeguridad(opts: OpcionesCabeceras = {}): Record<string, string> {
  const produccion = opts.produccion ?? esProduccion();
  const headers: Record<string, string> = {
    'Content-Security-Policy': CSP,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'DENY',
  };
  if (produccion) {
    // 180 días. Solo surte efecto sobre HTTPS (ignorado sobre HTTP).
    headers['Strict-Transport-Security'] = 'max-age=15552000; includeSubDomains';
  }
  return headers;
}

/**
 * Middleware de Hono que añade las cabeceras de seguridad a TODAS las respuestas
 * (incluidas las sin cuerpo y, en el servidor Node, los estáticos). Se aplican
 * tras `next()` sobre `c.res.headers`, para que estén presentes cualquiera que
 * sea la forma en que el handler construyó la respuesta.
 */
export function cabecerasSeguridad(opts: OpcionesCabeceras = {}): MiddlewareHandler {
  const headers = Object.entries(construirCabecerasSeguridad(opts));
  return async (c, next) => {
    await next();
    for (const [k, v] of headers) c.res.headers.set(k, v);
  };
}
