import { describe, it, expect } from 'vitest';
import { createDb } from '../../src/model/db.js';
import { crearUsuario } from '../../src/model/user.js';
import { autenticar } from '../../src/controller/auth.js';
import { DURACION_RESET_HORAS } from '../../src/model/password_reset.js';
import { crearApp } from '../../src/controller/app.js';
import type { EnviadorEmail } from '../../src/controller/email.js';

const raw = process.env.DATABASE_URL?.trim() ?? '';
const hasDb = raw.length > 0 && !raw.includes('<');
const PASSWORD = 'contraseña-inicial-1';
const NUEVA = 'contraseña-reseteada-55';
const emailUnico = (p: string) => `t38-${p}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`;

type Db = ReturnType<typeof createDb>;

async function borrarUsuario(sql: Db, userId: string) {
  await sql`delete from "Audit_log" where id_registro = ${userId} or id_usuario = ${userId}`;
  await sql`delete from "User" where id = ${userId}`; // cascade: reset tokens
}
function req(app: ReturnType<typeof crearApp>, path: string, method: string, body?: unknown) {
  return app.request(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
/** Enviador que captura el token de reset. */
function enviadorCaptura(cap: { destino?: string; token?: string; veces: number }): EnviadorEmail {
  return {
    async enviarVerificacion() { /* no usado aquí */ },
    async enviarReseteo(d, t) { cap.destino = d; cap.token = t; cap.veces++; },
  };
}

describe('controller/auth — recuperación de contraseña por email', () => {
  it('el enlace de reset dura 2 horas', () => {
    expect(DURACION_RESET_HORAS).toBe(2);
  });

  it.runIf(hasDb)('forgot/reset: body inválido → 400', async () => {
    const sql = createDb();
    const app = crearApp(sql);
    try {
      expect((await req(app, '/api/auth/password/forgot', 'POST', {})).status).toBe(400);
      expect((await req(app, '/api/auth/password/reset', 'POST', { token: 'x' })).status).toBe(400);
    } finally {
      await sql.end();
    }
  });

  it.runIf(hasDb)('forgot con email inexistente → 200 genérico y NO envía nada (anti-enumeración)', async () => {
    const sql = createDb();
    const cap = { veces: 0 };
    const app = crearApp(sql, { enviador: enviadorCaptura(cap) });
    try {
      const res = await req(app, '/api/auth/password/forgot', 'POST', { email: emailUnico('fantasma') });
      expect(res.status).toBe(200);
      expect(cap.veces).toBe(0);
    } finally {
      await sql.end();
    }
  });

  it.runIf(hasDb)('flujo completo: forgot envía token, reset lo consume, nueva contraseña vale y la antigua no', async () => {
    const sql = createDb();
    const cap: { destino?: string; token?: string; veces: number } = { veces: 0 };
    const app = crearApp(sql, { enviador: enviadorCaptura(cap) });
    let userId: string | undefined;
    try {
      const email = emailUnico('reset');
      const u = await crearUsuario(sql, { email, password: PASSWORD, rol: 'ALUMNO' });
      userId = u.id;

      const f = await req(app, '/api/auth/password/forgot', 'POST', { email });
      expect(f.status).toBe(200);
      expect(cap.destino).toBe(email);
      expect(cap.token).toBeTruthy();

      // Contraseña corta con token válido → 400 (y no consume el token).
      expect((await req(app, '/api/auth/password/reset', 'POST', { token: cap.token, password: 'corta' })).status).toBe(400);

      // Reset correcto.
      const r = await req(app, '/api/auth/password/reset', 'POST', { token: cap.token, password: NUEVA });
      expect(r.status).toBe(200);
      expect(await autenticar(sql, email, NUEVA)).not.toBeNull();
      expect(await autenticar(sql, email, PASSWORD)).toBeNull();

      // Un solo uso: reutilizar el mismo token → 400.
      expect((await req(app, '/api/auth/password/reset', 'POST', { token: cap.token, password: NUEVA })).status).toBe(400);

      // Reset limpia must_change_password.
      const must = (await sql`select must_change_password from "User" where id = ${u.id}`)[0];
      expect(must?.must_change_password).toBe(false);

      // Auditado sin el hash.
      const audit = await sql<{ datos_nuevos: unknown }[]>`
        select datos_nuevos from "Audit_log"
        where tabla = 'User' and id_registro = ${u.id} and operacion = 'UPDATE'
        order by timestamp desc limit 1`;
      expect(JSON.stringify(audit[0]?.datos_nuevos)).not.toContain('$argon2');
    } finally {
      if (userId) await borrarUsuario(sql, userId);
      await sql.end();
    }
  });

  it.runIf(hasDb)('solicitar un segundo enlace invalida el anterior', async () => {
    const sql = createDb();
    const cap: { destino?: string; token?: string; veces: number } = { veces: 0 };
    const app = crearApp(sql, { enviador: enviadorCaptura(cap) });
    let userId: string | undefined;
    try {
      const email = emailUnico('doble');
      const u = await crearUsuario(sql, { email, password: PASSWORD, rol: 'SOCIO' });
      userId = u.id;

      await req(app, '/api/auth/password/forgot', 'POST', { email });
      const primero = cap.token;
      await req(app, '/api/auth/password/forgot', 'POST', { email });
      const segundo = cap.token;
      expect(segundo).not.toBe(primero);

      // El primer enlace ya no sirve; el segundo sí.
      expect((await req(app, '/api/auth/password/reset', 'POST', { token: primero, password: NUEVA })).status).toBe(400);
      expect((await req(app, '/api/auth/password/reset', 'POST', { token: segundo, password: NUEVA })).status).toBe(200);
    } finally {
      if (userId) await borrarUsuario(sql, userId);
      await sql.end();
    }
  });
});
