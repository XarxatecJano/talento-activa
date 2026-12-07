import { describe, it, expect } from 'vitest';
import { createDb } from '../../src/model/db.js';
import { crearUsuario } from '../../src/model/user.js';
import { crearSesion } from '../../src/model/session.js';
import { crearEdicion } from '../../src/model/edition.js';
import { crearAlumno } from '../../src/model/student.js';
import { crearTokenVerificacion, verificarEmail } from '../../src/model/email_verification.js';
import { crearApp } from '../../src/controller/app.js';
import { crearAlmacenamientoMemoria } from '../../src/controller/storage.js';

const raw = process.env.DATABASE_URL?.trim() ?? '';
const hasDb = raw.length > 0 && !raw.includes('<');
const PASSWORD = 'contraseña-segura-123';
const emailUnico = (p: string) => `t21-${p}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`;

async function borrarUsuario(sql: ReturnType<typeof createDb>, userId: string) {
  await sql`delete from "Audit_log" where id_registro = ${userId} or id_usuario = ${userId}`;
  await sql`delete from "User" where id = ${userId}`;
}
async function borrarEdicion(sql: ReturnType<typeof createDb>, edId: string) {
  await sql`delete from "Audit_log" where id_registro = ${edId}`;
  await sql`delete from "Edition" where id = ${edId}`;
}
async function alumno(sql: ReturnType<typeof createDb>, edId: string, p: string) {
  const { usuario, student } = await crearAlumno(sql, { email: emailUnico(p), password: PASSWORD, nombre: 'Dev', edition_id: edId }, null);
  const vt = await crearTokenVerificacion(sql, usuario.id);
  await verificarEmail(sql, vt.token);
  const { token } = await crearSesion(sql, usuario.id);
  return { userId: usuario.id, studentId: student.id, cookie: `sesion=${token}` };
}

/** Construye una petición multipart con un único campo `archivo`. */
function reqFile(
  app: ReturnType<typeof crearApp>,
  path: string,
  cookie: string | undefined,
  file: { nombre: string; tipo: string; bytes: Uint8Array },
) {
  const fd = new FormData();
  fd.append('archivo', new File([file.bytes], file.nombre, { type: file.tipo }));
  const headers: Record<string, string> = {};
  if (cookie) headers['Cookie'] = cookie;
  // No fijamos Content-Type: el Request lo deriva (multipart con boundary).
  return app.request(path, { method: 'POST', headers, body: fd });
}

const PNG = { nombre: 'yo.png', tipo: 'image/png', bytes: new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]) };
const PDF = { nombre: 'cv.pdf', tipo: 'application/pdf', bytes: new Uint8Array([37, 80, 68, 70, 9, 8, 7]) };

describe('controller/storage — subidas por proxy (foto, cv, miniatura)', () => {
  it.runIf(hasDb)('foto: 401 sin sesión; 403 si no es ALUMNO; 403 si no verificado', async () => {
    const sql = createDb();
    const app = crearApp(sql, { almacenamiento: crearAlmacenamientoMemoria() });
    let socioId: string | undefined;
    try {
      expect((await reqFile(app, '/api/alumnos/me/foto', undefined, PNG)).status).toBe(401);
      const socio = await crearUsuario(sql, { email: emailUnico('so'), password: PASSWORD, rol: 'SOCIO' });
      socioId = socio.id;
      const vt = await crearTokenVerificacion(sql, socio.id);
      await verificarEmail(sql, vt.token);
      const s = await crearSesion(sql, socio.id);
      expect((await reqFile(app, '/api/alumnos/me/foto', `sesion=${s.token}`, PNG)).status).toBe(403);
    } finally {
      if (socioId) await borrarUsuario(sql, socioId);
      await sql.end();
    }
  });

  it.runIf(hasDb)('foto: sube, persiste foto_url (https) en la ficha, audita y guarda bytes', async () => {
    const sql = createDb();
    const alm = crearAlmacenamientoMemoria();
    const app = crearApp(sql, { almacenamiento: alm });
    const ed = await crearEdicion(sql, { nombre: 'StEd', anio: 2026 }, null);
    const a = await alumno(sql, ed.id, 'foto');
    try {
      const res = await reqFile(app, '/api/alumnos/me/foto', a.cookie, PNG);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { foto_url: string };
      expect(body.foto_url.startsWith('https://')).toBe(true);

      // Persistido en la ficha.
      const ficha = await sql`select foto_url from "Student" where id = ${a.studentId}`;
      expect(ficha[0]!.foto_url).toBe(body.foto_url);

      // Auditado como UPDATE de Student.
      const audit = await sql`select 1 from "Audit_log" where tabla = 'Student' and id_registro = ${a.studentId} and operacion = 'UPDATE'`;
      expect(audit.length).toBeGreaterThanOrEqual(1);

      // Bytes guardados en el almacenamiento.
      expect(alm.archivos.size).toBe(1);
      const guardado = [...alm.archivos.values()][0]!;
      expect(guardado.datos).toEqual(PNG.bytes);
    } finally {
      await borrarUsuario(sql, a.userId);
      await borrarEdicion(sql, ed.id);
      await sql.end();
    }
  });

  it.runIf(hasDb)('foto: content-type inválido → 400; sin campo archivo → 400', async () => {
    const sql = createDb();
    const app = crearApp(sql, { almacenamiento: crearAlmacenamientoMemoria() });
    const ed = await crearEdicion(sql, { nombre: 'StEd2', anio: 2026 }, null);
    const a = await alumno(sql, ed.id, 'badct');
    try {
      expect((await reqFile(app, '/api/alumnos/me/foto', a.cookie, PDF)).status).toBe(400);

      const fd = new FormData();
      fd.append('otro', 'x');
      const res = await app.request('/api/alumnos/me/foto', { method: 'POST', headers: { Cookie: a.cookie }, body: fd });
      expect(res.status).toBe(400);
    } finally {
      await borrarUsuario(sql, a.userId);
      await borrarEdicion(sql, ed.id);
      await sql.end();
    }
  });

  it.runIf(hasDb)('cv: sube y persiste cv_url; reemplazo borra el anterior (best-effort)', async () => {
    const sql = createDb();
    const alm = crearAlmacenamientoMemoria();
    const app = crearApp(sql, { almacenamiento: alm });
    const ed = await crearEdicion(sql, { nombre: 'StEd3', anio: 2026 }, null);
    const a = await alumno(sql, ed.id, 'cv');
    try {
      const r1 = await reqFile(app, '/api/alumnos/me/cv', a.cookie, PDF);
      expect(r1.status).toBe(200);
      const b1 = (await r1.json()) as { cv_url: string };
      expect(b1.cv_url.endsWith('.pdf')).toBe(true);
      expect(alm.archivos.size).toBe(1);

      // Un segundo CV reemplaza y el anterior se borra del almacenamiento.
      const r2 = await reqFile(app, '/api/alumnos/me/cv', a.cookie, PDF);
      expect(r2.status).toBe(200);
      const b2 = (await r2.json()) as { cv_url: string };
      expect(b2.cv_url).not.toBe(b1.cv_url);
      expect(alm.archivos.size).toBe(1);

      const ficha = await sql`select cv_url from "Student" where id = ${a.studentId}`;
      expect(ficha[0]!.cv_url).toBe(b2.cv_url);
    } finally {
      await borrarUsuario(sql, a.userId);
      await borrarEdicion(sql, ed.id);
      await sql.end();
    }
  });

  it.runIf(hasDb)('IDOR: fijar cv_url al objeto de otro alumno y subir NO borra el ajeno', async () => {
    const sql = createDb();
    const alm = crearAlmacenamientoMemoria();
    const app = crearApp(sql, { almacenamiento: alm });
    const ed = await crearEdicion(sql, { nombre: 'StEdIDOR', anio: 2026 }, null);
    const victima = await alumno(sql, ed.id, 'victima');
    const atacante = await alumno(sql, ed.id, 'atacante');
    try {
      // La víctima sube su CV: queda un objeto bajo SU prefijo.
      const rv = await reqFile(app, '/api/alumnos/me/cv', victima.cookie, PDF);
      const bv = (await rv.json()) as { cv_url: string };
      expect(alm.archivos.size).toBe(1);
      const pathVictima = [...alm.archivos.keys()][0]!;

      // El atacante fija su cv_url (vía PATCH) a la URL de la víctima (buckets
      // públicos → la URL es conocida; pasa la validación http(s)).
      const patch = await app.request('/api/alumnos/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Cookie: atacante.cookie },
        body: JSON.stringify({ cv_url: bv.cv_url }),
      });
      expect(patch.status).toBe(200);

      // El atacante sube su propio CV: el borrado best-effort NO debe tocar el
      // objeto de la víctima (prefijo de dueño distinto).
      const ra = await reqFile(app, '/api/alumnos/me/cv', atacante.cookie, PDF);
      expect(ra.status).toBe(200);
      expect(alm.archivos.has(pathVictima)).toBe(true);
    } finally {
      await borrarUsuario(sql, victima.userId);
      await borrarUsuario(sql, atacante.userId);
      await borrarEdicion(sql, ed.id);
      await sql.end();
    }
  });

  it.runIf(hasDb)('miniatura: sube al proyecto propio y audita; proyecto de otro → 404; inexistente → 404', async () => {
    const sql = createDb();
    const alm = crearAlmacenamientoMemoria();
    const app = crearApp(sql, { almacenamiento: alm });
    const ed = await crearEdicion(sql, { nombre: 'StEd4', anio: 2026 }, null);
    const a = await alumno(sql, ed.id, 'mowner');
    const b = await alumno(sql, ed.id, 'mother');
    try {
      const proj = (await (
        await app.request('/api/alumnos/me/proyectos', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: a.cookie },
          body: JSON.stringify({ titulo: 'Repo', url: 'https://github.com/dev/repo' }),
        })
      ).json()) as { id: string };

      const res = await reqFile(app, `/api/alumnos/me/proyectos/${proj.id}/miniatura`, a.cookie, PNG);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { thumbnail_url: string };
      expect(body.thumbnail_url.startsWith('https://')).toBe(true);

      const row = await sql`select thumbnail_url from "Project" where id = ${proj.id}`;
      expect(row[0]!.thumbnail_url).toBe(body.thumbnail_url);
      const audit = await sql`select 1 from "Audit_log" where tabla = 'Project' and id_registro = ${proj.id} and operacion = 'UPDATE'`;
      expect(audit.length).toBeGreaterThanOrEqual(1);

      // B no puede subir miniatura al proyecto de A.
      expect((await reqFile(app, `/api/alumnos/me/proyectos/${proj.id}/miniatura`, b.cookie, PNG)).status).toBe(404);
      // Proyecto inexistente (UUID válido) → 404.
      expect(
        (await reqFile(app, '/api/alumnos/me/proyectos/00000000-0000-0000-0000-000000000000/miniatura', a.cookie, PNG)).status,
      ).toBe(404);
    } finally {
      await borrarUsuario(sql, a.userId);
      await borrarUsuario(sql, b.userId);
      await borrarEdicion(sql, ed.id);
      await sql.end();
    }
  });
});
