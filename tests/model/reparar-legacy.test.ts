import { describe, it, expect } from 'vitest';
import { createDb } from '../../src/model/db.js';
import { crearEdicion } from '../../src/model/edition.js';
import { crearAlumno, cambiarEstadoPorUserId } from '../../src/model/student.js';
import { procesarRecordatorios } from '../../src/model/recordatorios.js';
import type { EnviadorEmail } from '../../src/controller/email.js';

const raw = process.env.DATABASE_URL?.trim() ?? '';
const hasDb = raw.length > 0 && !raw.includes('<');
const PASSWORD = 'contraseña-segura-123';
const emailUnico = (p: string) => `tleg-${p}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`;

type Db = ReturnType<typeof createDb>;

async function borrarUsuario(sql: Db, userId: string) {
  await sql`delete from "Audit_log" where id_registro = ${userId} or id_usuario = ${userId}`;
  await sql`delete from "User" where id = ${userId}`;
}
async function limpiarAudit(sql: Db, id: string) {
  await sql`delete from "Audit_log" where id_registro = ${id}`;
}

/**
 * ALTO 2 (revisión 2026-12-07): un alumno **legado** que rellenó su ficha antes de
 * que existiera `Student.filled_at` tiene `filled_at = null` pero contenido en la
 * ficha. Si su alta fue hace ≥30 días, la auto-reparación debe nacer `completado`
 * para que el primer tick NO lo inactive ni le envíe recordatorios.
 */
describe('model/recordatorios — alumno legado con ficha rellena sin filled_at (ALTO 2)', () => {
  it.runIf(hasDb)('el primer tick NO lo inactiva ni lo recuerda: se repara como completado', async () => {
    const sql = createDb();
    const ed = await crearEdicion(sql, { nombre: 'Leg', anio: 2026 }, null);
    const al = await crearAlumno(sql, { email: emailUnico('al'), password: PASSWORD, nombre: 'Barbara', edition_id: ed.id }, null);
    await cambiarEstadoPorUserId(sql, al.usuario.id, 'activo', null);
    try {
      // Alumno legado: alta hace 300 días, ficha con contenido (bio + consentimiento),
      // filled_at NULL (nunca se selló), y sin fila Reminder_state.
      await sql`
        update "Student"
        set bio = 'Desarrolladora', consent_at = now() - interval '250 days',
            created_at = now() - interval '300 days', filled_at = null
        where id = ${al.student.id}
      `;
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
      expect(rs!.filled_at).not.toBeNull(); // backfill: tiene fecha base para el anual.

      const [student] = await sql<{ estado: string }[]>`select estado from "Student" where id = ${al.student.id}`;
      expect(student!.estado).toBe('activo'); // NO inactivado por el primer tick.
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
});
