import { describe, it, expect } from 'vitest';
import { createDb } from '../../src/model/db.js';
import { crearEdicion } from '../../src/model/edition.js';
import { crearAlumno, cambiarEstadoPorUserId } from '../../src/model/student.js';
import {
  repararReminderStatesFaltantes,
  tieneContenidoFicha,
} from '../../src/model/recordatorios.js';

// BAJO 1 (revisión 2026-12-09): la función pura `tieneContenidoFicha` usa
// `String.prototype.trim()`, que elimina TODO blanco Unicode (`\t`, `\n`, ...),
// mientras que el predicado SQL de `repararReminderStatesFaltantes` usaba
// `btrim(col)` sin segundo argumento, que solo elimina espacios ASCII. Así, un
// `bio = '\t'` contaba como VACÍO en JS pero como CONTENIDO en SQL: la
// auto-reparación creaba la fila como `completado` cuando debería ser
// `pendiente`. Este test fija la paridad JS↔SQL para blancos no-espacio.

const raw = process.env.DATABASE_URL?.trim() ?? '';
const hasDb = raw.length > 0 && !raw.includes('<');
const PASSWORD = 'contraseña-segura-123';
const emailUnico = (p: string) =>
  `trepb-${p}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`;

type Db = ReturnType<typeof createDb>;

async function borrarUsuario(sql: Db, userId: string) {
  await sql`delete from "Audit_log" where id_registro = ${userId} or id_usuario = ${userId}`;
  await sql`delete from "User" where id = ${userId}`;
}
async function limpiarAudit(sql: Db, id: string) {
  await sql`delete from "Audit_log" where id_registro = ${id}`;
}

describe('model/recordatorios — paridad trim/btrim en blancos no-espacio (BAJO 1)', () => {
  // Guarda de regresión pura: la función pura ya trata un tabulador como vacío.
  it('tieneContenidoFicha trata un campo de solo tabulador como ficha vacía', () => {
    const vacio = {
      filled_at: null,
      bio: '\t',
      cv_url: null,
      foto_url: null,
      consent_at: null,
      linkedin: null,
      github: null,
      ubicacion: null,
      modalidad: null,
      estado_laboral: null,
    };
    expect(tieneContenidoFicha(vacio)).toBe(false);
  });

  it.runIf(hasDb)(
    'repara como PENDIENTE un alumno cuyo único "contenido" es un tabulador (btrim no-espacio)',
    async () => {
      const sql = createDb();
      const ed = await crearEdicion(sql, { nombre: 'RepBlanco', anio: 2026 }, null);
      const al = await crearAlumno(
        sql,
        { email: emailUnico('al'), password: PASSWORD, nombre: 'Tab', edition_id: ed.id },
        null,
      );
      await cambiarEstadoPorUserId(sql, al.usuario.id, 'activo', null);
      try {
        // Ficha realmente VACÍA salvo un tabulador en bio (blanco no-ASCII-espacio):
        // en JS `'\t'.trim()` es '' (vacío); el SQL debe coincidir. Anulamos el
        // resto de campos de contenido y filled_at para aislar el predicado.
        await sql`
          update "Student"
          set bio = E'\t', cv_url = null, foto_url = null, consent_at = null,
              linkedin = null, github = null, ubicacion = null, modalidad = null,
              estado_laboral = null, filled_at = null
          where id = ${al.student.id}
        `;
        await sql`delete from "Reminder_state" where student_id = ${al.student.id}`;

        const creadas = await repararReminderStatesFaltantes(sql, new Date());
        expect(creadas).toBeGreaterThanOrEqual(1);

        const [rs] = await sql<{ estado: string; filled_at: string | null }[]>`
          select estado, filled_at::text as filled_at
          from "Reminder_state" where student_id = ${al.student.id}
        `;
        // Paridad con tieneContenidoFicha: el tabulador no es contenido → pendiente.
        expect(rs!.estado).toBe('pendiente');
        expect(rs!.filled_at).toBeNull();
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
