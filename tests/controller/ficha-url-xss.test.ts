import { describe, it, expect } from 'vitest';
import { createDb } from '../../src/model/db.js';
import { crearSesion } from '../../src/model/session.js';
import { crearEdicion } from '../../src/model/edition.js';
import { crearAlumno, obtenerFichaPorUserId } from '../../src/model/student.js';
import { crearTokenVerificacion, verificarEmail } from '../../src/model/email_verification.js';
import { crearApp } from '../../src/controller/app.js';

// Hallazgo ALTO 1 (BLOQUEANTE, revisión 2026-12-01): XSS almacenado por URLs de la
// ficha sin validar. Contrato HTTP: PATCH /api/alumnos/me con una URL `javascript:`
// (o cualquier esquema no http(s)) en foto_url/cv_url/linkedin/github → 400, sin
// persistir. Igual para thumbnail_url de proyecto. Requiere BD (gated).

const raw = process.env.DATABASE_URL?.trim() ?? '';
const hasDb = raw.length > 0 && !raw.includes('<');
const PASSWORD = 'contraseña-segura-123';
const emailUnico = (p: string) => `xss-${p}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`;

async function borrarUsuario(sql: ReturnType<typeof createDb>, userId: string) {
  await sql`delete from "Audit_log" where id_registro = ${userId} or id_usuario = ${userId}`;
  await sql`delete from "User" where id = ${userId}`;
}
async function borrarEdicion(sql: ReturnType<typeof createDb>, edId: string) {
  await sql`delete from "Audit_log" where id_registro = ${edId}`;
  await sql`delete from "Edition" where id = ${edId}`;
}

async function alumnoListo(sql: ReturnType<typeof createDb>) {
  const ed = await crearEdicion(sql, { nombre: 'XssEd', anio: 2026 }, null);
  const { usuario, student } = await crearAlumno(
    sql,
    { email: emailUnico('al'), password: PASSWORD, nombre: 'Grace Hopper', edition_id: ed.id },
    null,
  );
  const { token } = await crearTokenVerificacion(sql, usuario.id);
  await verificarEmail(sql, token);
  const { token: cookieTok } = await crearSesion(sql, usuario.id);
  return { edId: ed.id, userId: usuario.id, studentId: student.id, cookie: `sesion=${cookieTok}` };
}

function patchFicha(app: ReturnType<typeof crearApp>, cookie: string, body: unknown) {
  return app.request('/api/alumnos/me', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify(body),
  });
}

describe('controller/ficha-url-xss — PATCH /api/alumnos/me rechaza URLs no http(s)', () => {
  it.runIf(hasDb)('javascript: en linkedin → 400 y no persiste', async () => {
    const sql = createDb();
    const app = crearApp(sql);
    const { edId, userId, cookie } = await alumnoListo(sql);
    try {
      const res = await patchFicha(app, cookie, {
        linkedin: "javascript:fetch('/api/alumnos/me',{method:'DELETE'})",
      });
      expect(res.status).toBe(400);
      const ficha = await obtenerFichaPorUserId(sql, userId);
      expect(ficha?.linkedin).toBeNull();
    } finally {
      await borrarUsuario(sql, userId);
      await borrarEdicion(sql, edId);
      await sql.end();
    }
  });

  it.runIf(hasDb)('data:/ftp:/no-url en foto_url, cv_url y github → 400', async () => {
    const sql = createDb();
    const app = crearApp(sql);
    const { edId, userId, cookie } = await alumnoListo(sql);
    try {
      expect((await patchFicha(app, cookie, { foto_url: 'data:text/html,<script>1</script>' })).status).toBe(400);
      expect((await patchFicha(app, cookie, { cv_url: 'ftp://x.test/cv.pdf' })).status).toBe(400);
      expect((await patchFicha(app, cookie, { github: 'no-es-url' })).status).toBe(400);
    } finally {
      await borrarUsuario(sql, userId);
      await borrarEdicion(sql, edId);
      await sql.end();
    }
  });

  it.runIf(hasDb)('URLs http(s) válidas y null (borrar) siguen aceptándose', async () => {
    const sql = createDb();
    const app = crearApp(sql);
    const { edId, userId, cookie } = await alumnoListo(sql);
    try {
      const ok = await patchFicha(app, cookie, {
        foto_url: 'https://cdn.test/f.jpg',
        linkedin: 'https://linkedin.com/in/grace',
        github: 'https://github.com/grace',
      });
      expect(ok.status).toBe(200);
      const vaciar = await patchFicha(app, cookie, { linkedin: null });
      expect(vaciar.status).toBe(200);
      const ficha = await obtenerFichaPorUserId(sql, userId);
      expect(ficha?.foto_url).toBe('https://cdn.test/f.jpg');
      expect(ficha?.linkedin).toBeNull();
    } finally {
      await borrarUsuario(sql, userId);
      await borrarEdicion(sql, edId);
      await sql.end();
    }
  });
});
