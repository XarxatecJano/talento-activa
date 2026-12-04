import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { crearApp } from '../../src/controller/app.js';
import {
  CSP,
  construirCabecerasSeguridad,
  cabecerasSeguridad,
} from '../../src/controller/security-headers.js';
import { Hono } from 'hono';

// No necesita BD: solo comprobamos las cabeceras de la respuesta.
const sqlFicticio = {} as Parameters<typeof crearApp>[0];

describe('controller/security-headers — construirCabecerasSeguridad (pura)', () => {
  it('incluye las cabeceras de seguridad base (defensa en profundidad)', () => {
    const h = construirCabecerasSeguridad({ produccion: false });
    expect(h['Content-Security-Policy']).toBe(CSP);
    expect(h['X-Content-Type-Options']).toBe('nosniff');
    expect(h['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(h['X-Frame-Options']).toBe('DENY');
  });

  it('NO añade HSTS fuera de producción (solo tiene efecto sobre HTTPS)', () => {
    const h = construirCabecerasSeguridad({ produccion: false });
    expect(h['Strict-Transport-Security']).toBeUndefined();
  });

  it('añade HSTS en producción', () => {
    const h = construirCabecerasSeguridad({ produccion: true });
    expect(h['Strict-Transport-Security']).toBe('max-age=15552000; includeSubDomains');
  });

  it('la CSP restringe scripts a self y bloquea object/base/frame (mitiga XSS almacenado)', () => {
    // script-src 'self' bloquea tanto scripts externos como la navegación a
    // esquemas `javascript:` en href (ALTO 1 de la revisión 2026-12-01), como
    // defensa en profundidad además de la validación del backend.
    expect(CSP).toContain("script-src 'self'");
    expect(CSP).toContain("object-src 'none'");
    expect(CSP).toContain("base-uri 'self'");
    expect(CSP).toContain("frame-ancestors 'none'");
    // La UI usa atributos `style` inline y fuentes de Google: deben permitirse
    // para no romper la Vista.
    expect(CSP).toContain("style-src 'self' 'unsafe-inline' https://fonts.googleapis.com");
    expect(CSP).toContain('font-src');
    expect(CSP).toContain('https://fonts.gstatic.com');
  });
});

describe('controller/security-headers — middleware cabecerasSeguridad', () => {
  it('aplica las cabeceras a una respuesta JSON (c.json)', async () => {
    const app = new Hono();
    app.use('*', cabecerasSeguridad({ produccion: false }));
    app.get('/x', (c) => c.json({ ok: true }));
    const res = await app.request('/x');
    expect(res.headers.get('Content-Security-Policy')).toBe(CSP);
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('X-Frame-Options')).toBe('DENY');
  });

  it('aplica las cabeceras también a respuestas sin cuerpo (c.body 204)', async () => {
    const app = new Hono();
    app.use('*', cabecerasSeguridad({ produccion: false }));
    app.delete('/x', (c) => c.body(null, 204));
    const res = await app.request('/x', { method: 'DELETE' });
    expect(res.status).toBe(204);
    expect(res.headers.get('Content-Security-Policy')).toBe(CSP);
    expect(res.headers.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
  });
});

describe('controller/security-headers — integración en crearApp', () => {
  it('GET /api/health devuelve las cabeceras de seguridad', async () => {
    const app = crearApp(sqlFicticio);
    const res = await app.request('/api/health');
    expect(res.status).toBe(200);
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Content-Security-Policy')).toBe(CSP);
    expect(res.headers.get('X-Frame-Options')).toBe('DENY');
  });
});

describe('vercel.json — cabeceras de seguridad para los estáticos (Vercel sirve public/ sin pasar por Hono)', () => {
  it('declara las mismas cabeceras para todas las rutas', () => {
    const vercelPath = fileURLToPath(new URL('../../vercel.json', import.meta.url));
    const cfg = JSON.parse(readFileSync(vercelPath, 'utf8')) as {
      headers?: Array<{ source: string; headers: Array<{ key: string; value: string }> }>;
    };
    expect(Array.isArray(cfg.headers)).toBe(true);
    const bloque = cfg.headers!.find((h) => h.source === '/(.*)');
    expect(bloque, 'falta el bloque de cabeceras para /(.*)').toBeTruthy();
    const mapa = new Map(bloque!.headers.map((h) => [h.key, h.value]));
    expect(mapa.get('Content-Security-Policy')).toBe(CSP);
    expect(mapa.get('X-Content-Type-Options')).toBe('nosniff');
    expect(mapa.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(mapa.get('X-Frame-Options')).toBe('DENY');
  });
});
