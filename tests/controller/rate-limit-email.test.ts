import { describe, it, expect } from 'vitest';
import { createDb } from '../../src/model/db.js';
import { crearUsuario } from '../../src/model/user.js';
import { crearApp } from '../../src/controller/app.js';
import { crearLimitadorTasa } from '../../src/controller/rate-limit.js';
import type { EnviadorEmail } from '../../src/controller/email.js';

/**
 * Integración del limitador de tasa (MENOR 1) con los endpoints públicos de email.
 * Requieren BD (`runIf(hasDb)`). NO se bloquean mientras no puedan verificarse en un
 * entorno con `DATABASE_URL`: el cupo por defecto (3/h) se reduce a 1 inyectando un
 * limitador para forzar el bloqueo de forma determinista. Comprueban que, superado el
 * cupo, el endpoint responde el MISMO 200 genérico y NO envía el segundo email.
 */
const raw = process.env.DATABASE_URL?.trim() ?? '';
const hasDb = raw.length > 0 && !raw.includes('<');
const PASSWORD = 'contraseña-segura-123';
const emailUnico = (p: string) => `rl-${p}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`;

type Db = ReturnType<typeof createDb>;

async function borrarUsuario(sql: Db, userId: string) {
  await sql`delete from "Audit_log" where id_registro = ${userId} or id_usuario = ${userId}`;
  await sql`delete from "User" where id = ${userId}`; // cascade: tokens
}
function req(app: ReturnType<typeof crearApp>, path: string, email: string) {
  return app.request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
}

describe('controller/app — limitación de tasa en endpoints de email', () => {
  it.runIf(hasDb)('forgot: superado el cupo responde 200 genérico sin enviar el 2º email', async () => {
    const sql = createDb();
    let enviados = 0;
    const enviador: EnviadorEmail = {
      async enviarVerificacion() {},
      async enviarReseteo() { enviados++; },
    };
    const limitadorEmail = crearLimitadorTasa({ max: 1, ventanaMs: 60 * 60 * 1000 });
    const app = crearApp(sql, { enviador, limitadorEmail });
    let userId: string | undefined;
    try {
      const email = emailUnico('forgot');
      const u = await crearUsuario(sql, { email, password: PASSWORD, rol: 'SOCIO' });
      userId = u.id;

      const r1 = await req(app, '/api/auth/password/forgot', email);
      const r2 = await req(app, '/api/auth/password/forgot', email); // supera el cupo (max=1)
      expect(r1.status).toBe(200);
      expect(r2.status).toBe(200); // mismo 200 genérico (anti-enumeración)
      expect(enviados).toBe(1); // el segundo NO se envía
    } finally {
      if (userId) await borrarUsuario(sql, userId);
      await sql.end();
    }
  });

  it.runIf(hasDb)('verify/resend: superado el cupo responde 200 genérico sin reenviar', async () => {
    const sql = createDb();
    let enviados = 0;
    const enviador: EnviadorEmail = {
      async enviarVerificacion() { enviados++; },
    };
    const limitadorEmail = crearLimitadorTasa({ max: 1, ventanaMs: 60 * 60 * 1000 });
    const app = crearApp(sql, { enviador, limitadorEmail });
    let userId: string | undefined;
    try {
      const email = emailUnico('resend');
      const u = await crearUsuario(sql, { email, password: PASSWORD, rol: 'SOCIO' });
      userId = u.id; // nace sin verificar → el primer resend sí envía

      const r1 = await req(app, '/api/auth/verify/resend', email);
      const r2 = await req(app, '/api/auth/verify/resend', email); // supera el cupo
      expect(r1.status).toBe(200);
      expect(r2.status).toBe(200);
      expect(enviados).toBe(1); // el segundo NO se reenvía
    } finally {
      if (userId) await borrarUsuario(sql, userId);
      await sql.end();
    }
  });

  it.runIf(hasDb)('claves por email distinto no interfieren (cada email su propio cupo)', async () => {
    const sql = createDb();
    let enviados = 0;
    const enviador: EnviadorEmail = {
      async enviarVerificacion() {},
      async enviarReseteo() { enviados++; },
    };
    const limitadorEmail = crearLimitadorTasa({ max: 1, ventanaMs: 60 * 60 * 1000 });
    const app = crearApp(sql, { enviador, limitadorEmail });
    const ids: string[] = [];
    try {
      const emailA = emailUnico('a');
      const emailB = emailUnico('b');
      ids.push((await crearUsuario(sql, { email: emailA, password: PASSWORD, rol: 'SOCIO' })).id);
      ids.push((await crearUsuario(sql, { email: emailB, password: PASSWORD, rol: 'SOCIO' })).id);

      await req(app, '/api/auth/password/forgot', emailA);
      await req(app, '/api/auth/password/forgot', emailB); // otra clave: su primer intento pasa
      expect(enviados).toBe(2);
    } finally {
      for (const id of ids) await borrarUsuario(sql, id);
      await sql.end();
    }
  });
});
