import { describe, it, expect } from 'vitest';
import { createDb } from '../../src/model/db.js';
import { crearUsuario } from '../../src/model/user.js';
import { cambiarPassword } from '../../src/model/user.js';
import { crearSolicitudReset, restablecerPassword } from '../../src/model/password_reset.js';
import { crearSesion, resolverSesion, hashToken } from '../../src/model/session.js';

// MEDIO 3 (revisión 2026-12-07): cambiar o restablecer la contraseña debe cerrar
// las sesiones abiertas del usuario (estándar ante cuenta comprometida). El cambio
// autenticado conserva la sesión actual; el reset por token las cierra todas.

const raw = process.env.DATABASE_URL?.trim() ?? '';
const hasDb = raw.length > 0 && !raw.includes('<');
const PASSWORD = 'contraseña-inicial-1';
const NUEVA = 'contraseña-nueva-9999';
const emailUnico = (p: string) =>
  `med3-${p}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`;

type Db = ReturnType<typeof createDb>;

async function borrarUsuario(sql: Db, userId: string) {
  await sql`delete from "Audit_log" where id_registro = ${userId} or id_usuario = ${userId}`;
  await sql`delete from "User" where id = ${userId}`; // cascade: sesiones y tokens
}

async function contarSesiones(sql: Db, userId: string): Promise<number> {
  const filas = await sql<{ n: number }[]>`
    select count(*)::int as n from "Session" where user_id = ${userId}
  `;
  return filas[0]?.n ?? 0;
}

describe('model — invalidación de sesiones al cambiar/restablecer la contraseña', () => {
  it.runIf(hasDb)(
    'cambiarPassword conserva la sesión actual y cierra las demás',
    async () => {
      const sql = createDb();
      let userId: string | undefined;
      try {
        const u = await crearUsuario(sql, {
          email: emailUnico('cambio'),
          password: PASSWORD,
          rol: 'ALUMNO',
        });
        userId = u.id;

        // Tres sesiones abiertas (p. ej. tres dispositivos); la "actual" es A.
        const a = await crearSesion(sql, u.id);
        const b = await crearSesion(sql, u.id);
        const c = await crearSesion(sql, u.id);
        expect(await contarSesiones(sql, u.id)).toBe(3);

        const r = await cambiarPassword(sql, u.id, PASSWORD, NUEVA, {
          conservarTokenHash: hashToken(a.token),
        });
        expect(r).toBe('ok');

        // La sesión actual (A) sigue viva; B y C quedaron invalidadas.
        expect(await resolverSesion(sql, a.token)).not.toBeNull();
        expect(await resolverSesion(sql, b.token)).toBeNull();
        expect(await resolverSesion(sql, c.token)).toBeNull();
        expect(await contarSesiones(sql, u.id)).toBe(1);
      } finally {
        if (userId) await borrarUsuario(sql, userId);
        await sql.end();
      }
    },
  );

  it.runIf(hasDb)(
    'cambiarPassword sin conservarTokenHash cierra todas las sesiones',
    async () => {
      const sql = createDb();
      let userId: string | undefined;
      try {
        const u = await crearUsuario(sql, {
          email: emailUnico('cambio-todas'),
          password: PASSWORD,
          rol: 'SOCIO',
        });
        userId = u.id;
        await crearSesion(sql, u.id);
        await crearSesion(sql, u.id);
        expect(await contarSesiones(sql, u.id)).toBe(2);

        const r = await cambiarPassword(sql, u.id, PASSWORD, NUEVA);
        expect(r).toBe('ok');
        expect(await contarSesiones(sql, u.id)).toBe(0);
      } finally {
        if (userId) await borrarUsuario(sql, userId);
        await sql.end();
      }
    },
  );

  it.runIf(hasDb)(
    'cambiarPassword con credencial inválida NO cierra sesiones',
    async () => {
      const sql = createDb();
      let userId: string | undefined;
      try {
        const u = await crearUsuario(sql, {
          email: emailUnico('cambio-malo'),
          password: PASSWORD,
          rol: 'ALUMNO',
        });
        userId = u.id;
        await crearSesion(sql, u.id);
        expect(await contarSesiones(sql, u.id)).toBe(1);

        const r = await cambiarPassword(sql, u.id, 'no-es-la-actual-1', NUEVA);
        expect(r).toBe('credencial-invalida');
        // La sesión sigue abierta: no se cambió nada.
        expect(await contarSesiones(sql, u.id)).toBe(1);
      } finally {
        if (userId) await borrarUsuario(sql, userId);
        await sql.end();
      }
    },
  );

  it.runIf(hasDb)(
    'restablecerPassword (token) cierra todas las sesiones del usuario',
    async () => {
      const sql = createDb();
      let userId: string | undefined;
      try {
        const u = await crearUsuario(sql, {
          email: emailUnico('reset'),
          password: PASSWORD,
          rol: 'ALUMNO',
        });
        userId = u.id;
        await crearSesion(sql, u.id);
        await crearSesion(sql, u.id);
        expect(await contarSesiones(sql, u.id)).toBe(2);

        const sol = await crearSolicitudReset(sql, u.email);
        expect(sol).not.toBeNull();
        const r = await restablecerPassword(sql, sol!.token, NUEVA);
        expect(r).toBe('ok');

        // Cuenta comprometida: se cierran TODAS las sesiones.
        expect(await contarSesiones(sql, u.id)).toBe(0);
      } finally {
        if (userId) await borrarUsuario(sql, userId);
        await sql.end();
      }
    },
  );

  it.runIf(hasDb)(
    'restablecerPassword con token inválido NO cierra sesiones',
    async () => {
      const sql = createDb();
      let userId: string | undefined;
      try {
        const u = await crearUsuario(sql, {
          email: emailUnico('reset-malo'),
          password: PASSWORD,
          rol: 'ALUMNO',
        });
        userId = u.id;
        await crearSesion(sql, u.id);
        expect(await contarSesiones(sql, u.id)).toBe(1);

        const r = await restablecerPassword(sql, 'token-que-no-existe', NUEVA);
        expect(r).toBe('token-invalido');
        expect(await contarSesiones(sql, u.id)).toBe(1);
      } finally {
        if (userId) await borrarUsuario(sql, userId);
        await sql.end();
      }
    },
  );
});
