import { describe, it, expect } from 'vitest';
import { createDb } from '../../src/model/db.js';
import { crearEdicion } from '../../src/model/edition.js';
import { crearAlumno, cambiarEstadoPorUserId } from '../../src/model/student.js';
import {
  crearReminderState,
  avanzarHitoCondicional,
  inactivarPorCiclo,
} from '../../src/model/recordatorios.js';

const raw = process.env.DATABASE_URL?.trim() ?? '';
const hasDb = raw.length > 0 && !raw.includes('<');
const PASSWORD = 'contraseña-segura-123';
const emailUnico = (p: string) =>
  `t-carrera-${p}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`;

type Db = ReturnType<typeof createDb>;

async function borrarUsuario(sql: Db, userId: string) {
  await sql`delete from "Audit_log" where id_registro = ${userId} or id_usuario = ${userId}`;
  await sql`delete from "User" where id = ${userId}`;
}
async function limpiarAudit(sql: Db, id: string) {
  await sql`delete from "Audit_log" where id_registro = ${id}`;
}

async function nuevoAlumnoPendiente(sql: Db, edId: string, nombre: string) {
  const al = await crearAlumno(
    sql,
    { email: emailUnico('al'), password: PASSWORD, nombre, edition_id: edId },
    null,
  );
  await cambiarEstadoPorUserId(sql, al.usuario.id, 'activo', null);
  await crearReminderState(sql, al.student.id, null);
  return al;
}

/**
 * MEDIO 4 (revisión 2026-12-07): carreras del tick contra un completado
 * concurrente. Entre el SELECT del tick y el procesado de cada fila, el alumno
 * puede rellenar su ficha (`estado='completado'`, `filled_at` sellado). Los dos
 * escritos del tick deben re-verificar que la fila sigue `pendiente` para no
 * recordar ni —lo grave— inactivar (ocultar del escaparate) a quien acaba de
 * completar.
 */
describe('model/recordatorios — carreras contra completado concurrente (MEDIO 4)', () => {
  // --- Guarda del avance de hito --------------------------------------------

  it.runIf(hasDb)(
    'avanzarHitoCondicional NO avanza si la fila completó entre el SELECT y el update',
    async () => {
      const sql = createDb();
      const ed = await crearEdicion(sql, { nombre: 'CarreraHito', anio: 2026 }, null);
      const al = await nuevoAlumnoPendiente(sql, ed.id, 'Ada');
      try {
        // Simula que el alumno completó su ficha justo después del SELECT del tick.
        await sql`
          update "Reminder_state"
          set estado = 'completado', filled_at = now()
          where student_id = ${al.student.id}
        `;

        const avanzado = await avanzarHitoCondicional(sql, al.student.id, 1);
        expect(avanzado).toBe(false);

        const [rs] = await sql<{ recordatorios_enviados: number }[]>`
          select recordatorios_enviados from "Reminder_state" where student_id = ${al.student.id}
        `;
        expect(rs!.recordatorios_enviados).toBe(0);
      } finally {
        await limpiarAudit(sql, al.student.id);
        await borrarUsuario(sql, al.usuario.id);
        await limpiarAudit(sql, ed.id);
        await sql`delete from "Edition" where id = ${ed.id}`;
        await sql.end();
      }
    },
  );

  it.runIf(hasDb)(
    'avanzarHitoCondicional SÍ avanza (una sola vez) para una fila que sigue pendiente',
    async () => {
      const sql = createDb();
      const ed = await crearEdicion(sql, { nombre: 'AvanceHito', anio: 2026 }, null);
      const al = await nuevoAlumnoPendiente(sql, ed.id, 'Grace');
      try {
        const primera = await avanzarHitoCondicional(sql, al.student.id, 1);
        expect(primera).toBe(true);
        const segunda = await avanzarHitoCondicional(sql, al.student.id, 1);
        expect(segunda).toBe(false); // ya cubierto: idempotente por `recordatorios_enviados`.

        const [rs] = await sql<{ recordatorios_enviados: number }[]>`
          select recordatorios_enviados from "Reminder_state" where student_id = ${al.student.id}
        `;
        expect(rs!.recordatorios_enviados).toBe(1);
      } finally {
        await limpiarAudit(sql, al.student.id);
        await borrarUsuario(sql, al.usuario.id);
        await limpiarAudit(sql, ed.id);
        await sql`delete from "Edition" where id = ${ed.id}`;
        await sql.end();
      }
    },
  );

  // --- Guarda de la inactivación --------------------------------------------

  it.runIf(hasDb)(
    'inactivarPorCiclo NO inactiva si la fila completó entre el SELECT y la inactivación',
    async () => {
      const sql = createDb();
      const ed = await crearEdicion(sql, { nombre: 'CarreraInact', anio: 2026 }, null);
      const al = await nuevoAlumnoPendiente(sql, ed.id, 'Linus');
      try {
        // El tick lo seleccionó como pendiente ≥30 días; pero completó antes de inactivar.
        await sql`
          update "Reminder_state"
          set estado = 'completado', filled_at = now()
          where student_id = ${al.student.id}
        `;

        const inactivado = await inactivarPorCiclo(sql, al.student.id, null);
        expect(inactivado).toBe(false);

        const [student] = await sql<{ estado: string }[]>`
          select estado from "Student" where id = ${al.student.id}
        `;
        expect(student!.estado).toBe('activo'); // sigue consultable por empresas.
        const [rs] = await sql<{ estado: string }[]>`
          select estado from "Reminder_state" where student_id = ${al.student.id}
        `;
        expect(rs!.estado).toBe('completado');

        // No se auditó ninguna inactivación (el INSERT del alta queda aparte).
        const audit = await sql`
          select 1 from "Audit_log"
          where tabla = 'Student' and id_registro = ${al.student.id}
            and operacion = 'UPDATE' and datos_nuevos ->> 'estado' = 'inactivo'
        `;
        expect(audit).toHaveLength(0);
      } finally {
        await limpiarAudit(sql, al.student.id);
        await borrarUsuario(sql, al.usuario.id);
        await limpiarAudit(sql, ed.id);
        await sql`delete from "Edition" where id = ${ed.id}`;
        await sql.end();
      }
    },
  );

  it.runIf(hasDb)(
    'inactivarPorCiclo SÍ inactiva (y audita) una fila que sigue pendiente; idempotente',
    async () => {
      const sql = createDb();
      const ed = await crearEdicion(sql, { nombre: 'Inact', anio: 2026 }, null);
      const al = await nuevoAlumnoPendiente(sql, ed.id, 'Edsger');
      try {
        const inactivado = await inactivarPorCiclo(sql, al.student.id, null);
        expect(inactivado).toBe(true);

        const [student] = await sql<{ estado: string }[]>`
          select estado from "Student" where id = ${al.student.id}
        `;
        expect(student!.estado).toBe('inactivo');
        const [rs] = await sql<{ estado: string }[]>`
          select estado from "Reminder_state" where student_id = ${al.student.id}
        `;
        expect(rs!.estado).toBe('inactivo');
        const audit = await sql`
          select 1 from "Audit_log"
          where tabla = 'Student' and id_registro = ${al.student.id}
            and operacion = 'UPDATE' and datos_nuevos ->> 'estado' = 'inactivo'
        `;
        expect(audit).toHaveLength(1);

        // Segunda llamada: la fila ya no es pendiente → no re-inactiva ni re-audita.
        const segunda = await inactivarPorCiclo(sql, al.student.id, null);
        expect(segunda).toBe(false);
        const audit2 = await sql`
          select 1 from "Audit_log"
          where tabla = 'Student' and id_registro = ${al.student.id}
            and operacion = 'UPDATE' and datos_nuevos ->> 'estado' = 'inactivo'
        `;
        expect(audit2).toHaveLength(1);
      } finally {
        await limpiarAudit(sql, al.student.id);
        await borrarUsuario(sql, al.usuario.id);
        await limpiarAudit(sql, ed.id);
        await sql`delete from "Edition" where id = ${ed.id}`;
        await sql.end();
      }
    },
  );
});
