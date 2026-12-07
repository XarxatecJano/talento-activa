import { describe, it, expect } from 'vitest';
import { createDb } from '../../src/model/db.js';
import { crearEdicion } from '../../src/model/edition.js';
import { crearAlumno, cambiarEstadoPorUserId } from '../../src/model/student.js';
import { repararReminderStatesFaltantes, procesarRecordatorios } from '../../src/model/recordatorios.js';
import type { EnviadorEmail } from '../../src/controller/email.js';

const raw = process.env.DATABASE_URL?.trim() ?? '';
const hasDb = raw.length > 0 && !raw.includes('<');
const PASSWORD = 'contraseña-segura-123';
const emailUnico = (p: string) => `trep-${p}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`;

type Db = ReturnType<typeof createDb>;

const enviadorMudo: EnviadorEmail = { async enviarVerificacion() {} };

async function borrarUsuario(sql: Db, userId: string) {
  await sql`delete from "Audit_log" where id_registro = ${userId} or id_usuario = ${userId}`;
  await sql`delete from "User" where id = ${userId}`;
}
async function limpiarAudit(sql: Db, id: string) {
  await sql`delete from "Audit_log" where id_registro = ${id}`;
}

/** Crea un alumno SIN su fila Reminder_state (no se llama a crearReminderState). */
async function alumnoSinReminder(sql: Db, edId: string, nombre: string) {
  const al = await crearAlumno(sql, { email: emailUnico('al'), password: PASSWORD, nombre, edition_id: edId }, null);
  await cambiarEstadoPorUserId(sql, al.usuario.id, 'activo', null);
  // Garantiza que no hay fila (crearAlumno ya no la crea, pero por si acaso).
  await sql`delete from "Reminder_state" where student_id = ${al.student.id}`;
  return al;
}

describe('model/recordatorios — auto-reparación de Reminder_state (ALTO)', () => {
  it.runIf(hasDb)('crea fila pendiente para un Student sin Reminder_state (invited_at = created_at); idempotente; audita', async () => {
    const sql = createDb();
    const ed = await crearEdicion(sql, { nombre: 'Rep', anio: 2026 }, null);
    const al = await alumnoSinReminder(sql, ed.id, 'Ada');
    try {
      const creadas = await repararReminderStatesFaltantes(sql, new Date());
      expect(creadas).toBeGreaterThanOrEqual(1);

      const [rs] = await sql<{ estado: string; invited_at: string; created_at: string; filled_at: string | null }[]>`
        select rs.estado, rs.invited_at::text as invited_at, rs.filled_at::text as filled_at, s.created_at::text as created_at
        from "Reminder_state" rs join "Student" s on s.id = rs.student_id
        where rs.student_id = ${al.student.id}
      `;
      expect(rs!.estado).toBe('pendiente');
      expect(rs!.filled_at).toBeNull();
      expect(rs!.invited_at).toBe(rs!.created_at);

      const audit = await sql`
        select 1 from "Audit_log"
        where tabla = 'Reminder_state' and id_registro = ${al.student.id} and operacion = 'INSERT' and id_usuario is null
      `;
      expect(audit).toHaveLength(1);

      // Idempotente: segunda pasada no duplica ni re-audita.
      await repararReminderStatesFaltantes(sql, new Date());
      const [cuenta] = await sql<{ n: number }[]>`select count(*)::int as n from "Reminder_state" where student_id = ${al.student.id}`;
      expect(cuenta!.n).toBe(1);
      const audit2 = await sql`
        select 1 from "Audit_log"
        where tabla = 'Reminder_state' and id_registro = ${al.student.id} and operacion = 'INSERT'
      `;
      expect(audit2).toHaveLength(1);
    } finally {
      await limpiarAudit(sql, al.student.id);
      await borrarUsuario(sql, al.usuario.id);
      await limpiarAudit(sql, ed.id);
      await sql`delete from "Edition" where id = ${ed.id}`;
      await sql.end();
    }
  });

  it.runIf(hasDb)('un Student con filled_at preexistente y sin fila se repara como completado (no recibe recordatorios)', async () => {
    const sql = createDb();
    const ed = await crearEdicion(sql, { nombre: 'RepC', anio: 2026 }, null);
    const al = await alumnoSinReminder(sql, ed.id, 'Grace');
    try {
      // La ficha se rellenó hace mucho (antes de que existiera el ciclo) y la
      // invitación fue hace >30 días: si se reparara como pendiente, el tick lo
      // inactivaría indebidamente. Fijamos filled_at ANTES de garantizar que no hay
      // fila, para que cualquier reparación (esta o una concurrente del tick de otro
      // test en la BD compartida) lea el filled_at ya puesto y cree 'completado'.
      await sql`update "Student" set filled_at = now() - interval '200 days', created_at = now() - interval '300 days' where id = ${al.student.id}`;
      await sql`delete from "Reminder_state" where student_id = ${al.student.id}`;

      const recordatorios: number[] = [];
      const enviador: EnviadorEmail = {
        async enviarVerificacion() {},
        async enviarRecordatorio(_d, hito) {
          recordatorios.push(hito);
        },
      };
      const r = await procesarRecordatorios(sql, new Date(), enviador);

      const [rs] = await sql<{ estado: string; filled_at: string | null }[]>`
        select estado, filled_at::text as filled_at from "Reminder_state" where student_id = ${al.student.id}
      `;
      expect(rs!.estado).toBe('completado');
      expect(rs!.filled_at).not.toBeNull();

      const [student] = await sql<{ estado: string }[]>`select estado from "Student" where id = ${al.student.id}`;
      expect(student!.estado).toBe('activo'); // NO inactivado.
      expect(recordatorios).toHaveLength(0); // NO recordado.
      expect(r.inactivados).toBe(0);
    } finally {
      await limpiarAudit(sql, al.student.id);
      await borrarUsuario(sql, al.usuario.id);
      await limpiarAudit(sql, ed.id);
      await sql`delete from "Edition" where id = ${ed.id}`;
      await sql.end();
    }
  });

  it.runIf(hasDb)('procesarRecordatorios repara antes de procesar: un alumno sin fila entra al ciclo', async () => {
    const sql = createDb();
    const ed = await crearEdicion(sql, { nombre: 'RepT', anio: 2026 }, null);
    const al = await alumnoSinReminder(sql, ed.id, 'Linus');
    try {
      await procesarRecordatorios(sql, new Date(), enviadorMudo);
      const [rs] = await sql<{ estado: string }[]>`select estado from "Reminder_state" where student_id = ${al.student.id}`;
      expect(rs!.estado).toBe('pendiente');
    } finally {
      await limpiarAudit(sql, al.student.id);
      await borrarUsuario(sql, al.usuario.id);
      await limpiarAudit(sql, ed.id);
      await sql`delete from "Edition" where id = ${ed.id}`;
      await sql.end();
    }
  });
});
