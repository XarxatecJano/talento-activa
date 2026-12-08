import { describe, it, expect } from 'vitest';
import { createDb } from '../../src/model/db.js';
import { crearEdicion } from '../../src/model/edition.js';
import { crearAlumno } from '../../src/model/student.js';
import { crearSesion } from '../../src/model/session.js';
import { crearTokenVerificacion, verificarEmail } from '../../src/model/email_verification.js';
import { crearApp } from '../../src/controller/app.js';
import { crearAlmacenamientoMemoria } from '../../src/controller/storage.js';

const raw = process.env.DATABASE_URL?.trim() ?? '';
const hasDb = raw.length > 0 && !raw.includes('<');
const PASSWORD = 'contraseña-segura-123';
const emailUnico = (p: string) => `tolvs-${p}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`;

type Db = ReturnType<typeof createDb>;

async function limpiarAudit(sql: Db, ...ids: string[]) {
  for (const id of ids) await sql`delete from "Audit_log" where id_registro = ${id}`;
}
async function borrarEdicion(sql: Db, edId: string) {
  await sql`delete from "Audit_log" where id_registro = ${edId}`;
  await sql`delete from "Edition" where id = ${edId}`;
}

/**
 * ALTO 1 (revisión 2026-12-07): el derecho al olvido debe borrar también los
 * archivos del Storage del alumno (foto, CV, miniaturas de proyectos), no solo las
 * filas de BD; si no, en buckets públicos los objetos quedan accesibles por su URL.
 */
describe('controller/olvido — barrido de Storage al ejercer el derecho al olvido (ALTO 1)', () => {
  it.runIf(hasDb)('al borrarse el alumno, sus archivos de Storage desaparecen (archivos.size === 0)', async () => {
    const sql = createDb();
    const alm = crearAlmacenamientoMemoria();
    const app = crearApp(sql, { almacenamiento: alm });

    const ed = await crearEdicion(sql, { nombre: 'OlvStore', anio: 2026 }, null);
    const { usuario, student } = await crearAlumno(
      sql,
      { email: emailUnico('al'), password: PASSWORD, nombre: 'Olvidada', edition_id: ed.id },
      null,
    );
    const vt = await crearTokenVerificacion(sql, usuario.id);
    await verificarEmail(sql, vt.token);
    const { token } = await crearSesion(sql, usuario.id);

    try {
      // Sube foto + CV del alumno y una miniatura de proyecto al Storage, y guarda
      // sus URLs en la ficha / el proyecto (como hacen los endpoints de subida).
      const foto = await alm.subir('foto', usuario.id, { nombre: 'f.png', contentType: 'image/png', datos: new Uint8Array([1]) });
      const cv = await alm.subir('cv', usuario.id, { nombre: 'cv.pdf', contentType: 'application/pdf', datos: new Uint8Array([2]) });
      const mini = await alm.subir('miniatura', usuario.id, { nombre: 'm.jpg', contentType: 'image/jpeg', datos: new Uint8Array([3]) });
      await sql`update "Student" set foto_url = ${foto.url}, cv_url = ${cv.url} where id = ${student.id}`;
      await sql`insert into "Project" (student_id, titulo, url, thumbnail_url) values (${student.id}, 'Proyecto', 'https://ejemplo.test/p', ${mini.url})`;
      expect(alm.archivos.size).toBe(3);

      const res = await app.request('/api/alumnos/me', { method: 'DELETE', headers: { Cookie: `sesion=${token}` } });
      expect(res.status).toBe(204);

      // RGPD: ni filas ni objetos de Storage sobreviven.
      expect(await sql`select 1 from "User" where id = ${usuario.id}`).toHaveLength(0);
      expect(alm.archivos.size).toBe(0);
    } finally {
      await limpiarAudit(sql, usuario.id, student.id, ed.id);
      await sql`delete from "User" where id = ${usuario.id}`;
      await borrarEdicion(sql, ed.id);
      await sql.end();
    }
  });
});
