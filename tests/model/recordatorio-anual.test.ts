import { describe, it, expect } from 'vitest';
import { createDb } from '../../src/model/db.js';
import { crearEdicion } from '../../src/model/edition.js';
import { crearAlumno, cambiarEstadoPorUserId, actualizarFicha } from '../../src/model/student.js';
import { procesarRecordatoriosAnuales, crearReminderState } from '../../src/model/recordatorios.js';
import type { EnviadorEmail } from '../../src/controller/email.js';

const raw = process.env.DATABASE_URL?.trim() ?? '';
const hasDb = raw.length > 0 && !raw.includes('<');
const PASSWORD = 'contraseña-segura-123';
const emailUnico = (p: string) => `t38-${p}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`;

type Db = ReturnType<typeof createDb>;

function enviadorEspia() {
  const anuales: string[] = [];
  const enviador: EnviadorEmail = {
    async enviarVerificacion() {},
    async enviarRecordatorioAnual(destino) {
      anuales.push(destino);
    },
  };
  return { enviador, anuales };
}

async function borrarUsuario(sql: Db, userId: string) {
  await sql`delete from "Audit_log" where id_registro = ${userId} or id_usuario = ${userId}`;
  await sql`delete from "User" where id = ${userId}`;
}
async function limpiarAudit(sql: Db, id: string) {
  await sql`delete from "Audit_log" where id_registro = ${id}`;
}

/** Alumno activo con la ficha completada (ciclo parado). */
async function alumnoCompletado(sql: Db, edId: string, nombre: string) {
  const al = await crearAlumno(sql, { email: emailUnico('al'), password: PASSWORD, nombre, edition_id: edId }, null);
  await cambiarEstadoPorUserId(sql, al.usuario.id, 'activo', null);
  await crearReminderState(sql, al.student.id, null);
  await actualizarFicha(sql, al.usuario.id, { bio: 'Perfil' }, al.usuario.id);
  return al;
}

describe('model/recordatorio-anual — procesarRecordatoriosAnuales (BD, T38)', () => {
  it.runIf(hasDb)('envía a los ≥1 año desde filled_at, fija last_annual_at, idempotente', async () => {
    const sql = createDb();
    const ed = await crearEdicion(sql, { nombre: 'Anual', anio: 2026 }, null);
    const al = await alumnoCompletado(sql, ed.id, 'Ada');
    try {
      // Recién completada: no toca aún.
      {
        const { enviador, anuales } = enviadorEspia();
        const r = await procesarRecordatoriosAnuales(sql, new Date(), enviador);
        expect(r.anuales).toBe(0);
        expect(anuales).toHaveLength(0);
      }

      // Simula que filled_at fue hace >1 año.
      await sql`update "Reminder_state" set filled_at = now() - interval '400 days' where student_id = ${al.student.id}`;
      {
        const { enviador, anuales } = enviadorEspia();
        const r = await procesarRecordatoriosAnuales(sql, new Date(), enviador);
        expect(r.anuales).toBe(1);
        expect(anuales).toHaveLength(1);
      }
      const [rs] = await sql<{ last_annual_at: string | null }[]>`
        select last_annual_at::text as last_annual_at from "Reminder_state" where student_id = ${al.student.id}
      `;
      expect(rs!.last_annual_at).not.toBeNull();

      // Idempotente: una segunda pasada inmediata no reenvía (last_annual_at reciente).
      {
        const { enviador, anuales } = enviadorEspia();
        const r = await procesarRecordatoriosAnuales(sql, new Date(), enviador);
        expect(r.anuales).toBe(0);
        expect(anuales).toHaveLength(0);
      }
    } finally {
      await limpiarAudit(sql, al.student.id);
      await borrarUsuario(sql, al.usuario.id);
      await limpiarAudit(sql, ed.id);
      await sql`delete from "Edition" where id = ${ed.id}`;
      await sql.end();
    }
  });

  it.runIf(hasDb)('no envía a inactivos aunque filled_at sea antiguo', async () => {
    const sql = createDb();
    const ed = await crearEdicion(sql, { nombre: 'AnualInact', anio: 2026 }, null);
    const al = await alumnoCompletado(sql, ed.id, 'Grace');
    try {
      await sql`update "Reminder_state" set filled_at = now() - interval '400 days' where student_id = ${al.student.id}`;
      await cambiarEstadoPorUserId(sql, al.usuario.id, 'inactivo', null);
      const { enviador, anuales } = enviadorEspia();
      const r = await procesarRecordatoriosAnuales(sql, new Date(), enviador);
      expect(r.anuales).toBe(0);
      expect(anuales).toHaveLength(0);
    } finally {
      await limpiarAudit(sql, al.student.id);
      await borrarUsuario(sql, al.usuario.id);
      await limpiarAudit(sql, ed.id);
      await sql`delete from "Edition" where id = ${ed.id}`;
      await sql.end();
    }
  });
});
