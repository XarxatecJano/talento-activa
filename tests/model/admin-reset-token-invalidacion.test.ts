import { describe, it, expect } from 'vitest';
import { createDb } from '../../src/model/db.js';
import { crearEdicion } from '../../src/model/edition.js';
import { crearAlumno, cambiarEmailAlumno, cambiarPasswordAlumno } from '../../src/model/student.js';
import { crearSolicitudReset, restablecerPassword } from '../../src/model/password_reset.js';

// Revisión 2026-12-10 — MEDIO 1:
//  El cambio de credenciales por el admin atiende cuentas potencialmente
//  comprometidas (el buzón ANTIGUO lo controla un atacante). Igual que
//  `cambiarEmailAlumno` invalida los tokens de verificación previos (MEDIO 2 de
//  2026-12-09), debe invalidar los tokens de RESET DE CONTRASEÑA previos no
//  usados: ese token viajó al email antiguo y sigue ligado a `user_id`, no al
//  email, así que sobrevive al cambio y permite tomar la cuenta
//  (`restablecerPassword`). Lo mismo aplica a `cambiarPasswordAlumno`: ningún
//  enlace pendiente debe sobrevivir al saneo de la cuenta.

const raw = process.env.DATABASE_URL?.trim() ?? '';
const hasDb = raw.length > 0 && !raw.includes('<');
const PASSWORD = 'contraseña-inicial-123';
const uniq = (p: string) => `${p}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const emailUnico = (p: string) => `medreset-${uniq(p)}@test.local`;

type Db = ReturnType<typeof createDb>;

async function borrarUsuario(sql: Db, userId: string) {
  await sql`delete from "Audit_log" where id_registro = ${userId} or id_usuario = ${userId}`;
  await sql`delete from "User" where id = ${userId}`; // cascade: sesiones, tokens, student
}
async function borrarEdicion(sql: Db, edId: string) {
  await sql`delete from "Audit_log" where id_registro = ${edId}`;
  await sql`delete from "Edition" where id = ${edId}`;
}

describe('model — invalidación de tokens de reset al sanear credenciales (admin)', () => {
  it.runIf(hasDb)(
    'cambiarEmailAlumno invalida los tokens de reset de contraseña previos no usados',
    async () => {
      const sql = createDb();
      let userId: string | undefined;
      let edId: string | undefined;
      try {
        const ed = await crearEdicion(sql, { nombre: uniq('Ed'), anio: 2025 }, null);
        edId = ed.id;
        const emailViejo = emailUnico('mail');
        const al = await crearAlumno(
          sql,
          { email: emailViejo, password: PASSWORD, nombre: 'Bob', edition_id: ed.id },
          null,
        );
        userId = al.usuario.id;

        // Reset solicitado ANTES del cambio: el token viajó al email antiguo.
        const reset = await crearSolicitudReset(sql, emailViejo);
        expect(reset).not.toBeNull();

        const r = await cambiarEmailAlumno(sql, al.student.id, emailUnico('nuevo'), null);
        expect(r).not.toBe('sin-alumno');

        // El token de reset ya no sirve (lo controla el dueño del buzón antiguo).
        expect(await restablecerPassword(sql, reset!.token, 'nueva-password-segura-999')).toBe(
          'token-invalido',
        );
      } finally {
        if (userId) await borrarUsuario(sql, userId);
        if (edId) await borrarEdicion(sql, edId);
        await sql.end();
      }
    },
  );

  it.runIf(hasDb)(
    'cambiarPasswordAlumno invalida los tokens de reset de contraseña previos no usados',
    async () => {
      const sql = createDb();
      let userId: string | undefined;
      let edId: string | undefined;
      try {
        const ed = await crearEdicion(sql, { nombre: uniq('Ed'), anio: 2025 }, null);
        edId = ed.id;
        const email = emailUnico('pwd');
        const al = await crearAlumno(
          sql,
          { email, password: PASSWORD, nombre: 'Ada', edition_id: ed.id },
          null,
        );
        userId = al.usuario.id;

        const reset = await crearSolicitudReset(sql, email);
        expect(reset).not.toBeNull();

        const r = await cambiarPasswordAlumno(sql, al.student.id, 'nueva-password-segura-999', null);
        expect(r).toBe('ok');

        // Ningún enlace pendiente sobrevive al saneo de la cuenta.
        expect(await restablecerPassword(sql, reset!.token, 'otra-password-segura-123')).toBe(
          'token-invalido',
        );
      } finally {
        if (userId) await borrarUsuario(sql, userId);
        if (edId) await borrarEdicion(sql, edId);
        await sql.end();
      }
    },
  );
});
