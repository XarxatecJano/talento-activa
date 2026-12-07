import { describe, it, expect } from 'vitest';
import { createDb } from '../../src/model/db.js';
import { crearUsuario } from '../../src/model/user.js';
import {
  crearTokenVerificacion,
  verificarEmail,
  DURACION_VERIFICACION_HORAS,
} from '../../src/model/email_verification.js';
import { crearApp } from '../../src/controller/app.js';
import type { EnviadorEmail } from '../../src/controller/email.js';

const raw = process.env.DATABASE_URL?.trim() ?? '';
const hasDb = raw.length > 0 && !raw.includes('<');
const PASSWORD = 'contraseña-segura-123';
const emailUnico = (p: string) => `t36-${p}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`;

type Db = ReturnType<typeof createDb>;

async function borrarUsuario(sql: Db, userId: string) {
  await sql`delete from "Audit_log" where id_registro = ${userId} or id_usuario = ${userId}`;
  await sql`delete from "User" where id = ${userId}`; // cascade: tokens
}
function req(app: ReturnType<typeof crearApp>, path: string, method: string, body?: unknown) {
  return app.request(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe('verificación de email — TTL ampliado y reenvío de enlace', () => {
  it('el plazo de verificación es de 120 horas', () => {
    expect(DURACION_VERIFICACION_HORAS).toBe(120);
  });

  it.runIf(hasDb)('body inválido → 400', async () => {
    const sql = createDb();
    const app = crearApp(sql);
    try {
      expect((await req(app, '/api/auth/verify/resend', 'POST', {})).status).toBe(400);
      expect((await req(app, '/api/auth/verify/resend', 'POST', { email: 123 })).status).toBe(400);
    } finally {
      await sql.end();
    }
  });

  it.runIf(hasDb)('email inexistente → 200 genérico y NO se envía nada (anti-enumeración)', async () => {
    const sql = createDb();
    let enviados = 0;
    const enviador: EnviadorEmail = { async enviarVerificacion() { enviados++; } };
    const app = crearApp(sql, { enviador });
    try {
      const res = await req(app, '/api/auth/verify/resend', 'POST', { email: emailUnico('fantasma') });
      expect(res.status).toBe(200);
      expect(enviados).toBe(0);
    } finally {
      await sql.end();
    }
  });

  it.runIf(hasDb)('usuario sin verificar: reenvía un token NUEVO válido e invalida el anterior', async () => {
    const sql = createDb();
    const capturado: { destino?: string; token?: string } = {};
    const enviador: EnviadorEmail = {
      async enviarVerificacion(d, t) { capturado.destino = d; capturado.token = t; },
    };
    const app = crearApp(sql, { enviador });
    let userId: string | undefined;
    try {
      const email = emailUnico('pendiente');
      const u = await crearUsuario(sql, { email, password: PASSWORD, rol: 'ALUMNO' });
      userId = u.id;
      // Token "original" (como el del alta) que vamos a dejar obsoleto con el reenvío.
      const original = await crearTokenVerificacion(sql, u.id);

      const res = await req(app, '/api/auth/verify/resend', 'POST', { email });
      expect(res.status).toBe(200);
      expect(capturado.destino).toBe(email);
      expect(capturado.token).toBeTruthy();
      expect(capturado.token).not.toBe(original.token);

      // El token anterior quedó invalidado (un enlace vigente a la vez).
      expect(await verificarEmail(sql, original.token)).toBe(false);
      // El token nuevo verifica la cuenta.
      expect(await verificarEmail(sql, capturado.token!)).toBe(true);
    } finally {
      if (userId) await borrarUsuario(sql, userId);
      await sql.end();
    }
  });

  it.runIf(hasDb)('usuario YA verificado → 200 genérico y NO se reenvía', async () => {
    const sql = createDb();
    let enviados = 0;
    const enviador: EnviadorEmail = { async enviarVerificacion() { enviados++; } };
    const app = crearApp(sql, { enviador });
    let userId: string | undefined;
    try {
      const email = emailUnico('yaverif');
      const u = await crearUsuario(sql, { email, password: PASSWORD, rol: 'SOCIO' });
      userId = u.id;
      const t = await crearTokenVerificacion(sql, u.id);
      expect(await verificarEmail(sql, t.token)).toBe(true); // ya verificado

      const res = await req(app, '/api/auth/verify/resend', 'POST', { email });
      expect(res.status).toBe(200);
      expect(enviados).toBe(0);
    } finally {
      if (userId) await borrarUsuario(sql, userId);
      await sql.end();
    }
  });
});
