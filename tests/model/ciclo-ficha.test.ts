import { describe, it, expect } from 'vitest';
import { createDb } from '../../src/model/db.js';
import { crearEdicion } from '../../src/model/edition.js';
import { crearAlumno, actualizarFicha, obtenerFichaPorUserId } from '../../src/model/student.js';
import { crearReminderState } from '../../src/model/recordatorios.js';

const raw = process.env.DATABASE_URL?.trim() ?? '';
const hasDb = raw.length > 0 && !raw.includes('<');
const PASSWORD = 'contraseña-segura-123';
const emailUnico = (p: string) => `t36-${p}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`;

type Db = ReturnType<typeof createDb>;

async function borrarUsuario(sql: Db, userId: string) {
  await sql`delete from "Audit_log" where id_registro = ${userId} or id_usuario = ${userId}`;
  await sql`delete from "User" where id = ${userId}`;
}
async function borrarEdicion(sql: Db, edId: string) {
  await sql`delete from "Audit_log" where id_registro = ${edId}`;
  await sql`delete from "Edition" where id = ${edId}`;
}
async function limpiarAuditRegistro(sql: Db, id: string) {
  await sql`delete from "Audit_log" where id_registro = ${id}`;
}

describe('model/ciclo-ficha — arranque y parada del ciclo (T36)', () => {
  it.runIf(hasDb)('crearReminderState arranca el ciclo: Reminder_state pendiente + audita INSERT; idempotente', async () => {
    const sql = createDb();
    const ed = await crearEdicion(sql, { nombre: 'C36', anio: 2026 }, null);
    const al = await crearAlumno(
      sql,
      { email: emailUnico('a'), password: PASSWORD, nombre: 'Ada', edition_id: ed.id },
      null,
    );
    try {
      await crearReminderState(sql, al.student.id, null);
      // Idempotente: una segunda llamada no duplica ni re-audita.
      await crearReminderState(sql, al.student.id, null);

      const rs = await sql<{ estado: string; recordatorios_enviados: number; invited_at: string | null; filled_at: string | null }[]>`
        select estado, recordatorios_enviados, invited_at::text as invited_at, filled_at::text as filled_at
        from "Reminder_state" where student_id = ${al.student.id}
      `;
      expect(rs).toHaveLength(1);
      expect(rs[0]!.estado).toBe('pendiente');
      expect(rs[0]!.recordatorios_enviados).toBe(0);
      expect(rs[0]!.invited_at).not.toBeNull();
      expect(rs[0]!.filled_at).toBeNull();

      const audit = await sql`
        select 1 from "Audit_log" where tabla = 'Reminder_state' and id_registro = ${al.student.id} and operacion = 'INSERT'
      `;
      expect(audit).toHaveLength(1);
    } finally {
      await limpiarAuditRegistro(sql, al.student.id);
      await borrarUsuario(sql, al.usuario.id);
      await borrarEdicion(sql, ed.id);
      await sql.end();
    }
  });

  it.runIf(hasDb)('rellenar la ficha por primera vez: filled_at + Reminder_state completado, idempotente', async () => {
    const sql = createDb();
    const ed = await crearEdicion(sql, { nombre: 'C36b', anio: 2026 }, null);
    const al = await crearAlumno(
      sql,
      { email: emailUnico('b'), password: PASSWORD, nombre: 'Grace', edition_id: ed.id },
      null,
    );
    try {
      await crearReminderState(sql, al.student.id, null);
      const antes = await obtenerFichaPorUserId(sql, al.usuario.id);
      expect(antes?.filled_at).toBeNull();

      await actualizarFicha(sql, al.usuario.id, { bio: 'Hola' }, al.usuario.id);
      const despues = await obtenerFichaPorUserId(sql, al.usuario.id);
      expect(despues?.filled_at).not.toBeNull();

      const rs1 = await sql<{ estado: string; filled_at: string | null }[]>`
        select estado, filled_at::text as filled_at from "Reminder_state" where student_id = ${al.student.id}
      `;
      expect(rs1[0]!.estado).toBe('completado');
      expect(rs1[0]!.filled_at).not.toBeNull();
      const filledPrimero = despues!.filled_at;

      const auditComplecion = await sql`
        select 1 from "Audit_log" where tabla = 'Reminder_state' and id_registro = ${al.student.id} and operacion = 'UPDATE'
      `;
      expect(auditComplecion).toHaveLength(1);

      // Segunda edición: idempotente. filled_at no cambia, no re-escribe completado.
      await actualizarFicha(sql, al.usuario.id, { bio: 'Hola otra vez' }, al.usuario.id);
      const despues2 = await obtenerFichaPorUserId(sql, al.usuario.id);
      expect(despues2!.filled_at).toBe(filledPrimero);

      const auditComplecion2 = await sql`
        select 1 from "Audit_log" where tabla = 'Reminder_state' and id_registro = ${al.student.id} and operacion = 'UPDATE'
      `;
      expect(auditComplecion2).toHaveLength(1);
    } finally {
      await limpiarAuditRegistro(sql, al.student.id);
      await borrarUsuario(sql, al.usuario.id);
      await borrarEdicion(sql, ed.id);
      await sql.end();
    }
  });
});
