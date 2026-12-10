import { describe, it, expect } from 'vitest';
import { createDb } from '../../src/model/db.js';
import { crearEdicion } from '../../src/model/edition.js';
import { crearAlumno, cambiarEmailAlumno, cambiarPasswordAlumno } from '../../src/model/student.js';
import { crearSesion, resolverSesion } from '../../src/model/session.js';
import { crearTokenVerificacion, verificarEmail } from '../../src/model/email_verification.js';

// Revisión 2026-12-09:
//  - MEDIO 1: el reseteo de contraseña por el admin (`cambiarPasswordAlumno`) debe
//    cerrar TODAS las sesiones del alumno (cuenta comprometida), igual que
//    `restablecerPassword`. Sin "sesión actual" que conservar en este flujo.
//  - MEDIO 2: el cambio de email por el admin (`cambiarEmailAlumno`) debe invalidar
//    los tokens de verificación previos no usados (un enlace vigente a la vez): el
//    token viejo se envió al email ANTIGUO y no debe seguir sirviendo para verificar.

const raw = process.env.DATABASE_URL?.trim() ?? '';
const hasDb = raw.length > 0 && !raw.includes('<');
const PASSWORD = 'contraseña-inicial-123';
const uniq = (p: string) => `${p}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const emailUnico = (p: string) => `medcred-${uniq(p)}@test.local`;

type Db = ReturnType<typeof createDb>;

async function borrarUsuario(sql: Db, userId: string) {
  await sql`delete from "Audit_log" where id_registro = ${userId} or id_usuario = ${userId}`;
  await sql`delete from "User" where id = ${userId}`; // cascade: sesiones, tokens, student
}
async function borrarEdicion(sql: Db, edId: string) {
  await sql`delete from "Audit_log" where id_registro = ${edId}`;
  await sql`delete from "Edition" where id = ${edId}`;
}
async function contarSesiones(sql: Db, userId: string): Promise<number> {
  const filas = await sql<{ n: number }[]>`
    select count(*)::int as n from "Session" where user_id = ${userId}
  `;
  return filas[0]?.n ?? 0;
}

describe('model — invalidación de credenciales del alumno por el admin', () => {
  it.runIf(hasDb)(
    'cambiarPasswordAlumno cierra TODAS las sesiones del alumno',
    async () => {
      const sql = createDb();
      let userId: string | undefined;
      let edId: string | undefined;
      try {
        const ed = await crearEdicion(sql, { nombre: uniq('Ed'), anio: 2025 }, null);
        edId = ed.id;
        const al = await crearAlumno(
          sql,
          { email: emailUnico('pwd'), password: PASSWORD, nombre: 'Ada', edition_id: ed.id },
          null,
        );
        userId = al.usuario.id;

        const a = await crearSesion(sql, al.usuario.id);
        const b = await crearSesion(sql, al.usuario.id);
        expect(await contarSesiones(sql, al.usuario.id)).toBe(2);

        const r = await cambiarPasswordAlumno(sql, al.student.id, 'nueva-password-segura-999', null);
        expect(r).toBe('ok');

        // Cuenta comprometida: se cierran TODAS (no hay sesión actual que conservar).
        expect(await resolverSesion(sql, a.token)).toBeNull();
        expect(await resolverSesion(sql, b.token)).toBeNull();
        expect(await contarSesiones(sql, al.usuario.id)).toBe(0);
      } finally {
        if (userId) await borrarUsuario(sql, userId);
        if (edId) await borrarEdicion(sql, edId);
        await sql.end();
      }
    },
  );

  it.runIf(hasDb)(
    'cambiarEmailAlumno invalida los tokens de verificación previos no usados',
    async () => {
      const sql = createDb();
      let userId: string | undefined;
      let edId: string | undefined;
      try {
        const ed = await crearEdicion(sql, { nombre: uniq('Ed'), anio: 2025 }, null);
        edId = ed.id;
        const al = await crearAlumno(
          sql,
          { email: emailUnico('mail'), password: PASSWORD, nombre: 'Bob', edition_id: ed.id },
          null,
        );
        userId = al.usuario.id;

        // Token vigente enviado al email ANTIGUO.
        const viejo = await crearTokenVerificacion(sql, al.usuario.id);

        const r = await cambiarEmailAlumno(sql, al.student.id, emailUnico('nuevo'), null);
        expect(r).not.toBe('sin-alumno');

        // El token viejo ya no sirve para verificar (lo controla el dueño del buzón antiguo).
        expect(await verificarEmail(sql, viejo.token)).toBe(false);

        // Un token nuevo (al email nuevo) sí verifica.
        const nuevo = await crearTokenVerificacion(sql, al.usuario.id);
        expect(await verificarEmail(sql, nuevo.token)).toBe(true);
      } finally {
        if (userId) await borrarUsuario(sql, userId);
        if (edId) await borrarEdicion(sql, edId);
        await sql.end();
      }
    },
  );
});
