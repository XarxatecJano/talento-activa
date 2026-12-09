import { describe, it, expect } from 'vitest';
import { createDb } from '../../src/model/db.js';
import {
  tieneContenidoFicha,
  debeRepararseCompletado,
  repararReminderStatesFaltantes,
  type FilaContenidoFicha,
} from '../../src/model/recordatorios.js';
import { crearEdicion } from '../../src/model/edition.js';
import { crearAlumno } from '../../src/model/student.js';

const raw = process.env.DATABASE_URL?.trim() ?? '';
const hasDb = raw.length > 0 && !raw.includes('<');
const PASSWORD = 'contraseña-segura-123';
const emailUnico = (p: string) => `cfv-${p}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`;

type Db = ReturnType<typeof createDb>;

/** Fila base: alumno legado sin ningún contenido ni filled_at. */
const vacia = (): FilaContenidoFicha => ({
  filled_at: null,
  bio: null,
  cv_url: null,
  foto_url: null,
  consent_at: null,
  linkedin: null,
  github: null,
  ubicacion: null,
  modalidad: null,
  estado_laboral: null,
});

/**
 * BAJO 1 (revisión 2026-12-08): un campo de texto con cadena vacía (o solo espacios)
 * NO debe contar como "contenido de ficha". De lo contrario un alumno legado cuya UI
 * guardó `bio = ''` nacería `completado` y quedaría fuera del ciclo de recordatorios
 * con la ficha realmente vacía. El criterio aplica tanto a la función pura
 * `tieneContenidoFicha` como al predicado SQL de `repararReminderStatesFaltantes`
 * (misma fuente de verdad: `CAMPOS_CONTENIDO_FICHA`).
 */
describe('model/recordatorios — cadena vacía no cuenta como contenido (BAJO 1)', () => {
  it('un campo de texto en cadena vacía no es contenido', () => {
    expect(tieneContenidoFicha({ ...vacia(), bio: '' })).toBe(false);
  });

  it('un campo de texto con solo espacios no es contenido', () => {
    expect(tieneContenidoFicha({ ...vacia(), ubicacion: '   ' })).toBe(false);
  });

  it('un campo de texto con contenido real (aunque con espacios alrededor) sí es contenido', () => {
    expect(tieneContenidoFicha({ ...vacia(), bio: '  Soy dev  ' })).toBe(true);
  });

  it('consent_at (no es texto) sigue contando como contenido', () => {
    expect(tieneContenidoFicha({ ...vacia(), consent_at: new Date() })).toBe(true);
  });

  it('debeRepararseCompletado: false si el único "contenido" es una cadena vacía y no hay filled_at', () => {
    expect(debeRepararseCompletado({ ...vacia(), bio: '' })).toBe(false);
  });

  it.runIf(hasDb)('la auto-reparación trata bio="" como ficha vacía: nace pendiente, no completado', async () => {
    const sql = createDb();
    const ed = await crearEdicion(sql, { nombre: 'Vac', anio: 2026 }, null);
    const al = await crearAlumno(
      sql,
      { email: emailUnico('al'), password: PASSWORD, nombre: 'Clara', edition_id: ed.id },
      null,
    );
    try {
      // Alumno legado cuya UI guardó bio='' (cadena vacía) y sin filled_at ni fila
      // Reminder_state. La ficha está realmente vacía.
      await sql`update "Student" set bio = '', filled_at = null where id = ${al.student.id}`;
      await sql`delete from "Reminder_state" where student_id = ${al.student.id}`;

      await repararReminderStatesFaltantes(sql, new Date());

      const [rs] = await sql<{ estado: string; filled_at: string | null }[]>`
        select estado, filled_at::text as filled_at from "Reminder_state" where student_id = ${al.student.id}
      `;
      expect(rs!.estado).toBe('pendiente'); // bio='' no debe nacer completado.
      expect(rs!.filled_at).toBeNull();
    } finally {
      await limpiarAudit(sql, al.student.id);
      await borrarUsuario(sql, al.usuario.id);
      await limpiarAudit(sql, ed.id);
      await sql`delete from "Edition" where id = ${ed.id}`;
      await sql.end();
    }
  });
});

async function borrarUsuario(sql: Db, userId: string) {
  await sql`delete from "Audit_log" where id_registro = ${userId} or id_usuario = ${userId}`;
  await sql`delete from "User" where id = ${userId}`;
}
async function limpiarAudit(sql: Db, id: string) {
  await sql`delete from "Audit_log" where id_registro = ${id}`;
}
