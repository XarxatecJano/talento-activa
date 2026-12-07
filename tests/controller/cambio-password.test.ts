import { describe, it, expect } from 'vitest';
import { createDb } from '../../src/model/db.js';
import { crearUsuario } from '../../src/model/user.js';
import { crearSesion } from '../../src/model/session.js';
import { autenticar } from '../../src/controller/auth.js';
import { crearApp } from '../../src/controller/app.js';

const raw = process.env.DATABASE_URL?.trim() ?? '';
const hasDb = raw.length > 0 && !raw.includes('<');
const PASSWORD = 'contraseña-inicial-1';
const NUEVA = 'contraseña-nueva-9876';
const emailUnico = (p: string) => `t37-${p}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`;

type Db = ReturnType<typeof createDb>;

async function borrarUsuario(sql: Db, userId: string) {
  await sql`delete from "Audit_log" where id_registro = ${userId} or id_usuario = ${userId}`;
  await sql`delete from "User" where id = ${userId}`;
}
function req(app: ReturnType<typeof crearApp>, path: string, method: string, cookie?: string, body?: unknown) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cookie) headers['Cookie'] = cookie;
  return app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

describe('controller/auth — cambio de contraseña + obligatorio el 1er acceso', () => {
  it.runIf(hasDb)('toda cuenta nueva nace con must_change_password=true y /api/me lo expone', async () => {
    const sql = createDb();
    const app = crearApp(sql);
    let userId: string | undefined;
    try {
      const u = await crearUsuario(sql, { email: emailUnico('nuevo'), password: PASSWORD, rol: 'ALUMNO' });
      userId = u.id;
      expect(u.must_change_password).toBe(true);
      const { token } = await crearSesion(sql, u.id);
      const me = (await (await req(app, '/api/me', 'GET', `sesion=${token}`)).json()) as { must_change_password: boolean };
      expect(me.must_change_password).toBe(true);
    } finally {
      if (userId) await borrarUsuario(sql, userId);
      await sql.end();
    }
  });

  it.runIf(hasDb)('sin sesión → 401; body inválido → 400; contraseña corta → 400', async () => {
    const sql = createDb();
    const app = crearApp(sql);
    let userId: string | undefined;
    try {
      expect((await req(app, '/api/auth/password', 'POST', undefined, { actual: PASSWORD, nueva: NUEVA })).status).toBe(401);

      const u = await crearUsuario(sql, { email: emailUnico('val'), password: PASSWORD, rol: 'SOCIO' });
      userId = u.id;
      const { token } = await crearSesion(sql, u.id);
      const cookie = `sesion=${token}`;

      expect((await req(app, '/api/auth/password', 'POST', cookie, { actual: PASSWORD })).status).toBe(400);
      expect((await req(app, '/api/auth/password', 'POST', cookie, { actual: PASSWORD, nueva: 'corta' })).status).toBe(400);
    } finally {
      if (userId) await borrarUsuario(sql, userId);
      await sql.end();
    }
  });

  it.runIf(hasDb)('contraseña actual incorrecta → 401 (no cambia nada)', async () => {
    const sql = createDb();
    const app = crearApp(sql);
    let userId: string | undefined;
    try {
      const email = emailUnico('wrong');
      const u = await crearUsuario(sql, { email, password: PASSWORD, rol: 'ALUMNO' });
      userId = u.id;
      const { token } = await crearSesion(sql, u.id);
      const res = await req(app, '/api/auth/password', 'POST', `sesion=${token}`, { actual: 'no-es-la-actual-1', nueva: NUEVA });
      expect(res.status).toBe(401);
      // La contraseña sigue siendo la original.
      expect(await autenticar(sql, email, PASSWORD)).not.toBeNull();
    } finally {
      if (userId) await borrarUsuario(sql, userId);
      await sql.end();
    }
  });

  it.runIf(hasDb)('cambio correcto: 200, nueva contraseña vale, antigua no, must_change_password pasa a false, auditado SIN hash', async () => {
    const sql = createDb();
    const app = crearApp(sql);
    let userId: string | undefined;
    try {
      const email = emailUnico('ok');
      const u = await crearUsuario(sql, { email, password: PASSWORD, rol: 'ALUMNO' });
      userId = u.id;
      const { token } = await crearSesion(sql, u.id);

      const res = await req(app, '/api/auth/password', 'POST', `sesion=${token}`, { actual: PASSWORD, nueva: NUEVA });
      expect(res.status).toBe(200);

      // La nueva funciona, la antigua ya no.
      expect(await autenticar(sql, email, NUEVA)).not.toBeNull();
      expect(await autenticar(sql, email, PASSWORD)).toBeNull();

      // Ya no exige cambio.
      const must = (await sql`select must_change_password from "User" where id = ${u.id}`)[0];
      expect(must?.must_change_password).toBe(false);

      // Auditado como UPDATE, y NUNCA con el hash/contraseña en claro.
      const audit = await sql<{ datos_nuevos: unknown }[]>`
        select datos_nuevos from "Audit_log"
        where tabla = 'User' and id_registro = ${u.id} and operacion = 'UPDATE'
        order by timestamp desc limit 1`;
      expect(audit).toHaveLength(1);
      const serial = JSON.stringify(audit[0]!.datos_nuevos);
      expect(serial).not.toContain('$argon2');
      expect(serial).not.toContain(NUEVA);
    } finally {
      if (userId) await borrarUsuario(sql, userId);
      await sql.end();
    }
  });
});
