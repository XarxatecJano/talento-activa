import { describe, it, expect } from 'vitest';
import { createDb } from '../../src/model/db.js';
import { crearUsuario } from '../../src/model/user.js';
import { crearSesion } from '../../src/model/session.js';
import { crearSolicitudReset } from '../../src/model/password_reset.js';
import { crearApp } from '../../src/controller/app.js';

// MEDIO 3 (revisión 2026-12-07), extremo a extremo por los endpoints:
// - POST /api/auth/password conserva la sesión actual (cookie) y cierra las otras.
// - POST /api/auth/password/reset cierra todas las sesiones.

const raw = process.env.DATABASE_URL?.trim() ?? '';
const hasDb = raw.length > 0 && !raw.includes('<');
const PASSWORD = 'contraseña-inicial-1';
const NUEVA = 'contraseña-nueva-5432';
const emailUnico = (p: string) =>
  `med3c-${p}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`;

type Db = ReturnType<typeof createDb>;

async function borrarUsuario(sql: Db, userId: string) {
  await sql`delete from "Audit_log" where id_registro = ${userId} or id_usuario = ${userId}`;
  await sql`delete from "User" where id = ${userId}`;
}
function req(
  app: ReturnType<typeof crearApp>,
  path: string,
  method: string,
  cookie?: string,
  body?: unknown,
) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cookie) headers['Cookie'] = cookie;
  return app.request(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe('controller — invalidación de sesiones al cambiar/restablecer', () => {
  it.runIf(hasDb)(
    'POST /api/auth/password mantiene la sesión actual e invalida las demás',
    async () => {
      const sql = createDb();
      const app = crearApp(sql);
      let userId: string | undefined;
      try {
        const u = await crearUsuario(sql, {
          email: emailUnico('ok'),
          password: PASSWORD,
          rol: 'ALUMNO',
        });
        userId = u.id;

        const actual = await crearSesion(sql, u.id); // dispositivo que hace el cambio
        const otra = await crearSesion(sql, u.id); // otro dispositivo (a cerrar)

        const res = await req(app, '/api/auth/password', 'POST', `sesion=${actual.token}`, {
          actual: PASSWORD,
          nueva: NUEVA,
        });
        expect(res.status).toBe(200);

        // La sesión actual sigue sirviendo /api/me (200); la otra ya no (401).
        expect((await req(app, '/api/me', 'GET', `sesion=${actual.token}`)).status).toBe(200);
        expect((await req(app, '/api/me', 'GET', `sesion=${otra.token}`)).status).toBe(401);
      } finally {
        if (userId) await borrarUsuario(sql, userId);
        await sql.end();
      }
    },
  );

  it.runIf(hasDb)(
    'POST /api/auth/password/reset invalida todas las sesiones',
    async () => {
      const sql = createDb();
      const app = crearApp(sql);
      let userId: string | undefined;
      try {
        const u = await crearUsuario(sql, {
          email: emailUnico('reset'),
          password: PASSWORD,
          rol: 'ALUMNO',
        });
        userId = u.id;
        const s1 = await crearSesion(sql, u.id);
        const s2 = await crearSesion(sql, u.id);

        const sol = await crearSolicitudReset(sql, u.email);
        expect(sol).not.toBeNull();
        const res = await req(app, '/api/auth/password/reset', 'POST', undefined, {
          token: sol!.token,
          password: NUEVA,
        });
        expect(res.status).toBe(200);

        expect((await req(app, '/api/me', 'GET', `sesion=${s1.token}`)).status).toBe(401);
        expect((await req(app, '/api/me', 'GET', `sesion=${s2.token}`)).status).toBe(401);
      } finally {
        if (userId) await borrarUsuario(sql, userId);
        await sql.end();
      }
    },
  );
});
