import { describe, it, expect } from 'vitest';
import { createDb } from '../../src/model/db.js';
import { crearEdicion } from '../../src/model/edition.js';
import { crearAlumno, cambiarEstadoPorUserId } from '../../src/model/student.js';
import {
  procesarRecordatorios,
  crearReminderState,
  hitoPendiente,
  DIAS_HITO_1,
  DIAS_HITO_2,
  DIAS_HITO_3,
  DIAS_INACTIVAR,
} from '../../src/model/recordatorios.js';
import type { EnviadorEmail } from '../../src/controller/email.js';

const raw = process.env.DATABASE_URL?.trim() ?? '';
const hasDb = raw.length > 0 && !raw.includes('<');
const PASSWORD = 'contraseña-segura-123';
const emailUnico = (p: string) => `t37-${p}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`;

type Db = ReturnType<typeof createDb>;

function enviadorEspia() {
  const recordatorios: { destino: string; hito: number }[] = [];
  const enviador: EnviadorEmail = {
    async enviarVerificacion() {},
    async enviarRecordatorio(destino, hito) {
      recordatorios.push({ destino, hito });
    },
  };
  return { enviador, recordatorios };
}

async function borrarUsuario(sql: Db, userId: string) {
  await sql`delete from "Audit_log" where id_registro = ${userId} or id_usuario = ${userId}`;
  await sql`delete from "User" where id = ${userId}`;
}
async function limpiarAudit(sql: Db, id: string) {
  await sql`delete from "Audit_log" where id_registro = ${id}`;
}

/** Desplaza `invited_at` para simular que pasaron `dias` desde la invitación. */
async function simularDias(sql: Db, studentId: string, dias: number) {
  await sql`
    update "Reminder_state"
    set invited_at = now() - make_interval(days => ${dias}) - interval '1 hour'
    where student_id = ${studentId}
  `;
}

// --- hitoPendiente (puro) -----------------------------------------------------

describe('model/recordatorios — hitoPendiente (puro)', () => {
  it('antes de 14 días no toca ningún hito', () => {
    expect(hitoPendiente(0, 0)).toBeNull();
    expect(hitoPendiente(13, 0)).toBeNull();
  });
  it('14–20 → hito 1 solo si no se envió', () => {
    expect(hitoPendiente(14, 0)).toBe(1);
    expect(hitoPendiente(20, 0)).toBe(1);
    expect(hitoPendiente(14, 1)).toBeNull();
  });
  it('21–24 → hito 2 solo si <2', () => {
    expect(hitoPendiente(21, 1)).toBe(2);
    expect(hitoPendiente(24, 1)).toBe(2);
    expect(hitoPendiente(21, 2)).toBeNull();
  });
  it('25–29 → hito 3 solo si <3', () => {
    expect(hitoPendiente(25, 2)).toBe(3);
    expect(hitoPendiente(29, 2)).toBe(3);
    expect(hitoPendiente(25, 3)).toBeNull();
  });
  it('≥30 no devuelve hito (es inactivación, aparte)', () => {
    expect(hitoPendiente(30, 0)).toBeNull();
    expect(hitoPendiente(45, 2)).toBeNull();
  });
  it('umbrales exportados coherentes', () => {
    expect([DIAS_HITO_1, DIAS_HITO_2, DIAS_HITO_3, DIAS_INACTIVAR]).toEqual([14, 21, 25, 30]);
  });
});

// --- tick con BD --------------------------------------------------------------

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

describe('model/recordatorios — tick (BD, fechas simuladas)', () => {
  it.runIf(hasDb)('envía cada hito una sola vez y es idempotente el mismo día', async () => {
    const sql = createDb();
    const ed = await crearEdicion(sql, { nombre: 'Tick', anio: 2026 }, null);
    const al = await nuevoAlumnoPendiente(sql, ed.id, 'Ada');
    try {
      // Día 14 → hito 1.
      await simularDias(sql, al.student.id, 14);
      {
        const { enviador, recordatorios } = enviadorEspia();
        const r = await procesarRecordatorios(sql, new Date(), enviador);
        expect(r.recordados).toBe(1);
        expect(recordatorios).toEqual([{ destino: expect.any(String), hito: 1 }]);
      }
      // Reejecutar el mismo día → no reenvía.
      {
        const { enviador, recordatorios } = enviadorEspia();
        const r = await procesarRecordatorios(sql, new Date(), enviador);
        expect(r.recordados).toBe(0);
        expect(recordatorios).toHaveLength(0);
      }
      {
        const [rs] = await sql<{ recordatorios_enviados: number }[]>`
          select recordatorios_enviados from "Reminder_state" where student_id = ${al.student.id}
        `;
        expect(rs!.recordatorios_enviados).toBe(1);
      }

      // Día 21 → hito 2.
      await simularDias(sql, al.student.id, 21);
      {
        const { enviador, recordatorios } = enviadorEspia();
        await procesarRecordatorios(sql, new Date(), enviador);
        expect(recordatorios).toEqual([{ destino: expect.any(String), hito: 2 }]);
      }

      // Día 25 → hito 3.
      await simularDias(sql, al.student.id, 25);
      {
        const { enviador, recordatorios } = enviadorEspia();
        await procesarRecordatorios(sql, new Date(), enviador);
        expect(recordatorios).toEqual([{ destino: expect.any(String), hito: 3 }]);
      }
      {
        const [rs] = await sql<{ recordatorios_enviados: number }[]>`
          select recordatorios_enviados from "Reminder_state" where student_id = ${al.student.id}
        `;
        expect(rs!.recordatorios_enviados).toBe(3);
      }
    } finally {
      await limpiarAudit(sql, al.student.id);
      await borrarUsuario(sql, al.usuario.id);
      await limpiarAudit(sql, ed.id);
      await sql`delete from "Edition" where id = ${ed.id}`;
      await sql.end();
    }
  });

  it.runIf(hasDb)('dos pasadas el mismo día: el doble de enviador se invoca una sola vez por hito (no doble envío)', async () => {
    const sql = createDb();
    const ed = await crearEdicion(sql, { nombre: 'TickConc', anio: 2026 }, null);
    const al = await nuevoAlumnoPendiente(sql, ed.id, 'Hopper');
    try {
      await simularDias(sql, al.student.id, 14);
      // Mismo doble acumulando invocaciones a través de dos pasadas seguidas.
      const { enviador, recordatorios } = enviadorEspia();
      await procesarRecordatorios(sql, new Date(), enviador);
      await procesarRecordatorios(sql, new Date(), enviador);
      expect(recordatorios).toHaveLength(1);
      expect(recordatorios[0]).toEqual({ destino: expect.any(String), hito: 1 });
    } finally {
      await limpiarAudit(sql, al.student.id);
      await borrarUsuario(sql, al.usuario.id);
      await limpiarAudit(sql, ed.id);
      await sql`delete from "Edition" where id = ${ed.id}`;
      await sql.end();
    }
  });

  it.runIf(hasDb)('a los ≥30 días marca inactivo (Student + Reminder_state), audita, idempotente', async () => {
    const sql = createDb();
    const ed = await crearEdicion(sql, { nombre: 'Tick30', anio: 2026 }, null);
    const al = await nuevoAlumnoPendiente(sql, ed.id, 'Grace');
    try {
      await simularDias(sql, al.student.id, 30);
      const { enviador } = enviadorEspia();
      const r = await procesarRecordatorios(sql, new Date(), enviador);
      expect(r.inactivados).toBe(1);

      const [student] = await sql<{ estado: string }[]>`select estado from "Student" where id = ${al.student.id}`;
      expect(student!.estado).toBe('inactivo');
      const [rs] = await sql<{ estado: string }[]>`select estado from "Reminder_state" where student_id = ${al.student.id}`;
      expect(rs!.estado).toBe('inactivo');

      const audit = await sql`
        select 1 from "Audit_log"
        where tabla = 'Student' and id_registro = ${al.student.id} and operacion = 'UPDATE'
          and datos_nuevos ->> 'estado' = 'inactivo'
      `;
      expect(audit).toHaveLength(1);

      // Idempotente: una segunda pasada no re-inactiva (la fila ya no es pendiente).
      const { enviador: env2 } = enviadorEspia();
      const r2 = await procesarRecordatorios(sql, new Date(), env2);
      expect(r2.inactivados).toBe(0);
      const audit2 = await sql`
        select 1 from "Audit_log"
        where tabla = 'Student' and id_registro = ${al.student.id} and operacion = 'UPDATE'
          and datos_nuevos ->> 'estado' = 'inactivo'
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

  it.runIf(hasDb)('un alumno con la ficha rellenada (filled_at) no recibe recordatorios', async () => {
    const sql = createDb();
    const ed = await crearEdicion(sql, { nombre: 'TickFilled', anio: 2026 }, null);
    const al = await nuevoAlumnoPendiente(sql, ed.id, 'Linus');
    try {
      await simularDias(sql, al.student.id, 25);
      await sql`update "Reminder_state" set filled_at = now(), estado = 'completado' where student_id = ${al.student.id}`;
      const { enviador, recordatorios } = enviadorEspia();
      const r = await procesarRecordatorios(sql, new Date(), enviador);
      expect(r).toEqual({ recordados: 0, inactivados: 0 });
      expect(recordatorios).toHaveLength(0);
    } finally {
      await limpiarAudit(sql, al.student.id);
      await borrarUsuario(sql, al.usuario.id);
      await limpiarAudit(sql, ed.id);
      await sql`delete from "Edition" where id = ${ed.id}`;
      await sql.end();
    }
  });
});
