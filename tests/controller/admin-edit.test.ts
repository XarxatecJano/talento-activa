import { describe, it, expect } from 'vitest';
import { createDb } from '../../src/model/db.js';
import { crearUsuario } from '../../src/model/user.js';
import { crearSesion } from '../../src/model/session.js';
import { crearEdicion } from '../../src/model/edition.js';
import { crearEmpresa } from '../../src/model/company.js';
import { crearAlumno } from '../../src/model/student.js';
import { crearItemCatalogo, SKILL_CFG } from '../../src/model/catalog.js';
import { crearTokenVerificacion, verificarEmail } from '../../src/model/email_verification.js';
import { crearApp } from '../../src/controller/app.js';

const raw = process.env.DATABASE_URL?.trim() ?? '';
const hasDb = raw.length > 0 && !raw.includes('<');
const PASSWORD = 'contraseña-segura-123';
const uniq = (p: string) => `${p}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const emailUnico = (p: string) => `tce-${uniq(p)}@test.local`;

type Db = ReturnType<typeof createDb>;
type App = ReturnType<typeof crearApp>;

async function borrarUsuario(sql: Db, userId: string) {
  await sql`delete from "Audit_log" where id_registro = ${userId} or id_usuario = ${userId}`;
  await sql`delete from "User" where id = ${userId}`;
}
async function borrarEdicion(sql: Db, edId: string) {
  await sql`delete from "Audit_log" where id_registro = ${edId}`;
  await sql`delete from "Edition" where id = ${edId}`;
}
async function borrarEmpresa(sql: Db, companyId: string) {
  await sql`delete from "Audit_log" where id_registro = ${companyId}`;
  await sql`delete from "Company" where id = ${companyId}`;
}
async function verificado(sql: Db, rol: 'ADMIN' | 'SOCIO') {
  const u = await crearUsuario(sql, { email: emailUnico(rol.toLowerCase()), password: PASSWORD, rol });
  const vt = await crearTokenVerificacion(sql, u.id);
  await verificarEmail(sql, vt.token);
  const { token } = await crearSesion(sql, u.id);
  return { id: u.id, cookie: `sesion=${token}` };
}
function rq(app: App, path: string, method: string, cookie?: string, body?: unknown) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cookie) headers['Cookie'] = cookie;
  return app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}

describe('controller/admin-edit — edición de registros por el admin', () => {
  it.runIf(hasDb)('PATCH /api/ediciones/:id: sin sesión 401, no-admin 403, edita+audita, 404, 400', async () => {
    const sql = createDb();
    const app = crearApp(sql);
    const adm = await verificado(sql, 'ADMIN');
    const socio = await verificado(sql, 'SOCIO');
    const ed = await crearEdicion(sql, { nombre: 'E', anio: 2024 }, null);
    try {
      expect((await rq(app, `/api/ediciones/${ed.id}`, 'PATCH', undefined, { nombre: 'X' })).status).toBe(401);
      expect((await rq(app, `/api/ediciones/${ed.id}`, 'PATCH', socio.cookie, { nombre: 'X' })).status).toBe(403);

      const res = await rq(app, `/api/ediciones/${ed.id}`, 'PATCH', adm.cookie, { nombre: 'Nueva', estado: 'cerrada' });
      expect(res.status).toBe(200);
      expect((await res.json()) as { estado: string }).toMatchObject({ nombre: 'Nueva', estado: 'cerrada' });

      const audit = await sql`select 1 from "Audit_log" where tabla = 'Edition' and id_registro = ${ed.id} and operacion = 'UPDATE'`;
      expect(audit).toHaveLength(1);

      expect((await rq(app, `/api/ediciones/${ed.id}`, 'PATCH', adm.cookie, {})).status).toBe(400);
      expect((await rq(app, `/api/ediciones/${ed.id}`, 'PATCH', adm.cookie, { anio: 1500 })).status).toBe(400);
      expect((await rq(app, '/api/ediciones/00000000-0000-0000-0000-000000000000', 'PATCH', adm.cookie, { nombre: 'Z' })).status).toBe(404);
    } finally {
      await borrarEdicion(sql, ed.id);
      await borrarUsuario(sql, adm.id);
      await borrarUsuario(sql, socio.id);
      await sql.end();
    }
  });

  it.runIf(hasDb)('PATCH /api/empresas/:id: nombre/contacto además de es_socia', async () => {
    const sql = createDb();
    const app = crearApp(sql);
    const adm = await verificado(sql, 'ADMIN');
    const { usuario, company } = await crearEmpresa(sql, { nombre: 'Acme', email: emailUnico('s'), password: PASSWORD }, null);
    try {
      const res = await rq(app, `/api/empresas/${company.id}`, 'PATCH', adm.cookie, { nombre: 'Acme 2', contacto: 'rrhh@acme.test', es_socia: true });
      expect(res.status).toBe(200);
      expect((await res.json())).toMatchObject({ nombre: 'Acme 2', contacto: 'rrhh@acme.test', es_socia: true });

      // Solo es_socia sigue funcionando (compatibilidad).
      expect((await rq(app, `/api/empresas/${company.id}`, 'PATCH', adm.cookie, { es_socia: false })).status).toBe(200);
      expect((await rq(app, `/api/empresas/${company.id}`, 'PATCH', adm.cookie, {})).status).toBe(400);
    } finally {
      await borrarUsuario(sql, usuario.id);
      await borrarEmpresa(sql, company.id);
      await borrarUsuario(sql, adm.id);
      await sql.end();
    }
  });

  it.runIf(hasDb)('GET /api/alumnos: lista (admin), filtros ?q y ?edicion inválida 400; no-admin 403', async () => {
    const sql = createDb();
    const app = crearApp(sql);
    const adm = await verificado(sql, 'ADMIN');
    const socio = await verificado(sql, 'SOCIO');
    const ed = await crearEdicion(sql, { nombre: 'Lst', anio: 2024 }, null);
    const al = await crearAlumno(sql, { email: emailUnico('al'), password: PASSWORD, nombre: 'Ada Lovelace', edition_id: ed.id }, null);
    try {
      expect((await rq(app, '/api/alumnos', 'GET', socio.cookie)).status).toBe(403);

      const res = await rq(app, '/api/alumnos', 'GET', adm.cookie);
      expect(res.status).toBe(200);
      const lista = (await res.json()) as { id: string; nombre: string; email: string; nombre_edicion: string | null }[];
      const fila = lista.find((x) => x.id === al.student.id);
      expect(fila?.nombre_edicion).toBe('Lst');

      const q = (await (await rq(app, '/api/alumnos?q=Lovelace', 'GET', adm.cookie)).json()) as { id: string }[];
      expect(q.some((x) => x.id === al.student.id)).toBe(true);

      expect((await rq(app, `/api/alumnos?edicion=${ed.id}`, 'GET', adm.cookie)).status).toBe(200);
      expect((await rq(app, '/api/alumnos?edicion=no-uuid', 'GET', adm.cookie)).status).toBe(400);
    } finally {
      await sql`delete from "Audit_log" where id_registro = ${al.student.id}`;
      await borrarUsuario(sql, al.usuario.id);
      await borrarEdicion(sql, ed.id);
      await borrarUsuario(sql, adm.id);
      await borrarUsuario(sql, socio.id);
      await sql.end();
    }
  });

  it.runIf(hasDb)('GET /api/alumnos/:id: admin ve ficha completa; SOCIO ve proyección pública', async () => {
    const sql = createDb();
    const app = crearApp(sql);
    const adm = await verificado(sql, 'ADMIN');
    const socio = await verificado(sql, 'SOCIO');
    const ed = await crearEdicion(sql, { nombre: 'Vista', anio: 2024 }, null);
    const al = await crearAlumno(sql, { email: emailUnico('al'), password: PASSWORD, nombre: 'Ada', edition_id: ed.id }, null);
    const skill = await crearItemCatalogo(sql, SKILL_CFG, uniq('React'), null);
    try {
      // Admin asocia una skill al alumno y edita la ficha.
      expect((await rq(app, `/api/alumnos/${al.student.id}/skills/${skill.id}`, 'PUT', adm.cookie, { nivel: 'medio' })).status).toBe(200);
      expect((await rq(app, `/api/alumnos/${al.student.id}`, 'PATCH', adm.cookie, { bio: 'Hola' })).status).toBe(200);

      const resAdmin = await rq(app, `/api/alumnos/${al.student.id}`, 'GET', adm.cookie);
      expect(resAdmin.status).toBe(200);
      const fichaAdmin = (await resAdmin.json()) as { email: string; bio: string; skills: { id: string }[]; idiomas: unknown[] };
      expect(fichaAdmin.email).toContain('@');
      expect(fichaAdmin.bio).toBe('Hola');
      expect(fichaAdmin.skills.some((s) => s.id === skill.id)).toBe(true);

      // SOCIO: el alumno no está activo/consentido → 404 (enforcement intacto).
      const resSocio = await rq(app, `/api/alumnos/${al.student.id}`, 'GET', socio.cookie);
      expect(resSocio.status).toBe(404);

      // Admin elimina la asociación.
      expect((await rq(app, `/api/alumnos/${al.student.id}/skills/${skill.id}`, 'DELETE', adm.cookie)).status).toBe(204);
    } finally {
      await sql`delete from "Audit_log" where id_registro = ${al.student.id}`;
      await sql`delete from "Audit_log" where id_registro = ${skill.id}`;
      await sql`delete from "Skill" where id = ${skill.id}`;
      await borrarUsuario(sql, al.usuario.id);
      await borrarEdicion(sql, ed.id);
      await borrarUsuario(sql, adm.id);
      await borrarUsuario(sql, socio.id);
      await sql.end();
    }
  });

  it.runIf(hasDb)('PATCH email/password del alumno (admin): 409 dup, re-verificación; 400 longitud', async () => {
    const sql = createDb();
    const capturado: { destino?: string; token?: string } = {};
    const app = crearApp(sql, {
      enviador: {
        async enviarVerificacion(d, t) {
          capturado.destino = d;
          capturado.token = t;
        },
      },
    });
    const adm = await verificado(sql, 'ADMIN');
    const ed = await crearEdicion(sql, { nombre: 'EP', anio: 2024 }, null);
    const al = await crearAlumno(sql, { email: emailUnico('al'), password: PASSWORD, nombre: 'Ada', edition_id: ed.id }, null);
    const otro = await crearAlumno(sql, { email: emailUnico('ot'), password: PASSWORD, nombre: 'Bob', edition_id: ed.id }, null);
    try {
      const emailOtro = (await sql<{ email: string }[]>`select email from "User" where id = ${otro.usuario.id}`)[0]!.email;
      expect((await rq(app, `/api/alumnos/${al.student.id}/email`, 'PATCH', adm.cookie, { email: emailOtro })).status).toBe(409);

      const nuevo = emailUnico('nuevo');
      expect((await rq(app, `/api/alumnos/${al.student.id}/email`, 'PATCH', adm.cookie, { email: nuevo })).status).toBe(200);
      expect(capturado.destino?.toLowerCase()).toBe(nuevo.toLowerCase());
      expect(capturado.token).toBeTruthy();
      const uv = (await sql<{ email_verified: boolean }[]>`select email_verified from "User" where id = ${al.usuario.id}`)[0]!;
      expect(uv.email_verified).toBe(false);

      expect((await rq(app, `/api/alumnos/${al.student.id}/password`, 'PATCH', adm.cookie, { password: 'corta' })).status).toBe(400);
      expect((await rq(app, `/api/alumnos/${al.student.id}/password`, 'PATCH', adm.cookie, { password: 'nueva-password-larga-123' })).status).toBe(200);
      const mc = (await sql<{ must_change_password: boolean }[]>`select must_change_password from "User" where id = ${al.usuario.id}`)[0]!;
      expect(mc.must_change_password).toBe(true);

      expect((await rq(app, '/api/alumnos/00000000-0000-0000-0000-000000000000/email', 'PATCH', adm.cookie, { email: emailUnico('x') })).status).toBe(404);
      expect((await rq(app, '/api/alumnos/00000000-0000-0000-0000-000000000000/password', 'PATCH', adm.cookie, { password: PASSWORD })).status).toBe(404);
    } finally {
      await sql`delete from "Audit_log" where id_registro = ${al.student.id}`;
      await sql`delete from "Audit_log" where id_registro = ${otro.student.id}`;
      await borrarUsuario(sql, al.usuario.id);
      await borrarUsuario(sql, otro.usuario.id);
      await borrarEdicion(sql, ed.id);
      await borrarUsuario(sql, adm.id);
      await sql.end();
    }
  });

  it.runIf(hasDb)('PATCH/DELETE catálogo (admin): renombra, 409 duplicado, borra en cascada', async () => {
    const sql = createDb();
    const app = crearApp(sql);
    const adm = await verificado(sql, 'ADMIN');
    const socio = await verificado(sql, 'SOCIO');
    const a = await crearItemCatalogo(sql, SKILL_CFG, uniq('React'), null);
    const b = await crearItemCatalogo(sql, SKILL_CFG, uniq('Vue'), null);
    let aBorrada = false;
    try {
      expect((await rq(app, `/api/skills/${a.id}`, 'PATCH', socio.cookie, { nombre: 'X' })).status).toBe(403);

      const nuevo = uniq('React 19');
      const res = await rq(app, `/api/skills/${a.id}`, 'PATCH', adm.cookie, { nombre: nuevo });
      expect(res.status).toBe(200);
      expect(((await res.json()) as { nombre: string }).nombre).toBe(nuevo);

      expect((await rq(app, `/api/skills/${a.id}`, 'PATCH', adm.cookie, { nombre: b.nombre })).status).toBe(409);
      expect((await rq(app, '/api/skills/00000000-0000-0000-0000-000000000000', 'PATCH', adm.cookie, { nombre: 'Z' })).status).toBe(404);

      expect((await rq(app, `/api/skills/${a.id}`, 'DELETE', adm.cookie)).status).toBe(204);
      aBorrada = true;
      const existe = await sql`select 1 from "Skill" where id = ${a.id}`;
      expect(existe).toHaveLength(0);
      expect((await rq(app, `/api/skills/${a.id}`, 'DELETE', adm.cookie)).status).toBe(404);
    } finally {
      await sql`delete from "Audit_log" where id_registro = ${a.id}`;
      await sql`delete from "Audit_log" where id_registro = ${b.id}`;
      if (!aBorrada) await sql`delete from "Skill" where id = ${a.id}`;
      await sql`delete from "Skill" where id = ${b.id}`;
      await borrarUsuario(sql, adm.id);
      await borrarUsuario(sql, socio.id);
      await sql.end();
    }
  });
});
