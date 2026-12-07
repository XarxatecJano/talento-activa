import { describe, it, expect } from 'vitest';
import { createDb } from '../../src/model/db.js';
import { crearUsuario } from '../../src/model/user.js';
import { crearSesion } from '../../src/model/session.js';
import { crearEdicion } from '../../src/model/edition.js';
import { crearTokenVerificacion, verificarEmail } from '../../src/model/email_verification.js';
import { crearApp } from '../../src/controller/app.js';
import type { EnviadorEmail } from '../../src/controller/email.js';

const raw = process.env.DATABASE_URL?.trim() ?? '';
const hasDb = raw.length > 0 && !raw.includes('<');
const PASSWORD = 'contraseña-segura-123';
const emailUnico = (p: string) => `t36c-${p}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`;

type Db = ReturnType<typeof createDb>;
async function borrarUsuario(sql: Db, userId: string) {
  await sql`delete from "Audit_log" where id_registro = ${userId} or id_usuario = ${userId}`;
  await sql`delete from "User" where id = ${userId}`;
}
async function admin(sql: Db) {
  const u = await crearUsuario(sql, { email: emailUnico('admin'), password: PASSWORD, rol: 'ADMIN' });
  const vt = await crearTokenVerificacion(sql, u.id);
  await verificarEmail(sql, vt.token);
  const { token } = await crearSesion(sql, u.id);
  return { adminId: u.id, cookie: `sesion=${token}` };
}
function post(app: ReturnType<typeof crearApp>, path: string, cookie: string, body: unknown) {
  return app.request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify(body),
  });
}

describe('controller/invitacion-alta — email de invitación al dar de alta (T36)', () => {
  it.runIf(hasDb)('al crear un alumno se envía la invitación a rellenar la ficha', async () => {
    const sql = createDb();
    const invitaciones: { destino: string; token?: string }[] = [];
    const enviador: EnviadorEmail = {
      async enviarVerificacion() {
        /* ignorado en este test */
      },
      async enviarInvitacion(destino, token) {
        invitaciones.push({ destino, token });
      },
    };
    const app = crearApp(sql, { enviador });
    const { adminId, cookie } = await admin(sql);
    const ed = await crearEdicion(sql, { nombre: 'Inv', anio: 2026 }, adminId);
    let alumnoUserId: string | undefined;
    try {
      const email = emailUnico('al');
      const res = await post(app, '/api/alumnos', cookie, { email, password: PASSWORD, nombre: 'Ada', edition_id: ed.id });
      expect(res.status).toBe(201);
      const cuerpo = (await res.json()) as { usuario: { id: string }; student: { id: string } };
      alumnoUserId = cuerpo.usuario.id;

      expect(invitaciones).toHaveLength(1);
      expect(invitaciones[0]!.destino).toBe(email);

      // El alta arranca el ciclo: existe el Reminder_state pendiente.
      const rs = await sql<{ estado: string }[]>`
        select estado from "Reminder_state" where student_id = ${cuerpo.student.id}
      `;
      expect(rs).toHaveLength(1);
      expect(rs[0]!.estado).toBe('pendiente');
    } finally {
      if (alumnoUserId) await borrarUsuario(sql, alumnoUserId);
      await sql`delete from "Audit_log" where id_registro = ${ed.id}`;
      await sql`delete from "Edition" where id = ${ed.id}`;
      await borrarUsuario(sql, adminId);
      await sql.end();
    }
  });
});
