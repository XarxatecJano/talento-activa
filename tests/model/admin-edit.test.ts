import { describe, it, expect } from 'vitest';
import { createDb } from '../../src/model/db.js';
import { crearEdicion, actualizarEdicion } from '../../src/model/edition.js';
import { crearEmpresa, actualizarEmpresa } from '../../src/model/company.js';
import {
  SKILL_CFG,
  crearItemCatalogo,
  asociarAlumno,
  renombrarItemCatalogo,
  borrarItemCatalogoEnCascada,
} from '../../src/model/catalog.js';
import {
  crearAlumno,
  actualizarFichaComoAdmin,
  obtenerFichaAlumnoAdmin,
  obtenerUserIdDeStudent,
  listarAlumnosAdmin,
  cambiarEmailAlumno,
  cambiarPasswordAlumno,
} from '../../src/model/student.js';
import { DatosInvalidosError, EmailYaRegistradoError, RecursoDuplicadoError } from '../../src/model/errors.js';

const raw = process.env.DATABASE_URL?.trim() ?? '';
const hasDb = raw.length > 0 && !raw.includes('<');
const PASSWORD = 'contraseña-segura-123';
const uniq = (p: string) => `${p}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const emailUnico = (p: string) => `tedit-${uniq(p)}@test.local`;

type Db = ReturnType<typeof createDb>;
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
async function limpiarAudit(sql: Db, id: string) {
  await sql`delete from "Audit_log" where id_registro = ${id}`;
}

describe('model/admin-edit — edición de registros por el admin', () => {
  it.runIf(hasDb)('actualizarEdicion: cambia campos y reabre; audita UPDATE; 404 si no existe', async () => {
    const sql = createDb();
    const ed = await crearEdicion(sql, { nombre: 'Orig', anio: 2024 }, null);
    try {
      await actualizarEdicion(sql, ed.id, { estado: 'cerrada' }, null);
      const reabierta = await actualizarEdicion(
        sql,
        ed.id,
        { nombre: 'Renombrada', anio: 2025, estado: 'abierta', fecha_inicio: '2025-01-10' },
        null,
      );
      expect(reabierta).toMatchObject({ nombre: 'Renombrada', anio: 2025, estado: 'abierta', fecha_inicio: '2025-01-10' });

      const audit = await sql`select 1 from "Audit_log" where tabla = 'Edition' and id_registro = ${ed.id} and operacion = 'UPDATE'`;
      expect(audit.length).toBeGreaterThanOrEqual(2);

      expect(await actualizarEdicion(sql, '00000000-0000-0000-0000-000000000000', { nombre: 'X' }, null)).toBeNull();
    } finally {
      await borrarEdicion(sql, ed.id);
      await sql.end();
    }
  });

  it.runIf(hasDb)('actualizarEdicion: datos no válidos → DatosInvalidosError', async () => {
    const sql = createDb();
    const ed = await crearEdicion(sql, { nombre: 'Val', anio: 2024 }, null);
    try {
      await expect(actualizarEdicion(sql, ed.id, { nombre: '  ' }, null)).rejects.toBeInstanceOf(DatosInvalidosError);
      await expect(actualizarEdicion(sql, ed.id, { anio: 1500 }, null)).rejects.toBeInstanceOf(DatosInvalidosError);
      await expect(actualizarEdicion(sql, ed.id, { fecha_inicio: 'no-es-fecha' }, null)).rejects.toBeInstanceOf(DatosInvalidosError);
    } finally {
      await borrarEdicion(sql, ed.id);
      await sql.end();
    }
  });

  it.runIf(hasDb)('actualizarEmpresa: solo es_socia (equivale a marcarSocia) y además nombre/contacto; audita', async () => {
    const sql = createDb();
    const { usuario, company } = await crearEmpresa(
      sql,
      { nombre: 'Acme', email: emailUnico('soc'), password: PASSWORD },
      null,
    );
    try {
      const soloSocia = await actualizarEmpresa(sql, company.id, { es_socia: true }, null);
      expect(soloSocia?.es_socia).toBe(true);

      const full = await actualizarEmpresa(sql, company.id, { nombre: 'Acme 2', contacto: 'rrhh@acme.test' }, null);
      expect(full).toMatchObject({ nombre: 'Acme 2', contacto: 'rrhh@acme.test', es_socia: true });

      const audit = await sql`select 1 from "Audit_log" where tabla = 'Company' and id_registro = ${company.id} and operacion = 'UPDATE'`;
      expect(audit.length).toBeGreaterThanOrEqual(2);

      await expect(actualizarEmpresa(sql, company.id, { nombre: '  ' }, null)).rejects.toBeInstanceOf(DatosInvalidosError);
      expect(await actualizarEmpresa(sql, '00000000-0000-0000-0000-000000000000', { es_socia: true }, null)).toBeNull();
    } finally {
      await borrarUsuario(sql, usuario.id);
      await borrarEmpresa(sql, company.id);
      await sql.end();
    }
  });

  it.runIf(hasDb)('renombrarItemCatalogo: renombra + audita; 404; 409 si choca; borrado en cascada', async () => {
    const sql = createDb();
    const ed = await crearEdicion(sql, { nombre: 'Cat', anio: 2024 }, null);
    const al = await crearAlumno(sql, { email: emailUnico('al'), password: PASSWORD, nombre: 'Dev', edition_id: ed.id }, null);
    const a = await crearItemCatalogo(sql, SKILL_CFG, uniq('React'), null);
    const b = await crearItemCatalogo(sql, SKILL_CFG, uniq('Vue'), null);
    try {
      const nuevo = uniq('React 19');
      const renom = await renombrarItemCatalogo(sql, SKILL_CFG, a.id, nuevo, null);
      expect(renom?.nombre).toBe(nuevo);
      const audit = await sql`select 1 from "Audit_log" where tabla = 'Skill' and id_registro = ${a.id} and operacion = 'UPDATE'`;
      expect(audit).toHaveLength(1);

      expect(await renombrarItemCatalogo(sql, SKILL_CFG, '00000000-0000-0000-0000-000000000000', 'X', null)).toBeNull();
      await expect(renombrarItemCatalogo(sql, SKILL_CFG, a.id, b.nombre, null)).rejects.toBeInstanceOf(RecursoDuplicadoError);

      // Asociar la skill `a` al alumno y luego borrar en cascada: desaparece item + asociación.
      await asociarAlumno(sql, SKILL_CFG, al.usuario.id, a.id, 'medio', null);
      const borrado = await borrarItemCatalogoEnCascada(sql, SKILL_CFG, a.id, null);
      expect(borrado).toBe(true);
      const rel = await sql`select 1 from "Skill_student_rel" where skill_id = ${a.id}`;
      expect(rel).toHaveLength(0);
      const item = await sql`select 1 from "Skill" where id = ${a.id}`;
      expect(item).toHaveLength(0);
      const auditDel = await sql`select 1 from "Audit_log" where tabla = 'Skill' and id_registro = ${a.id} and operacion = 'DELETE'`;
      expect(auditDel).toHaveLength(1);

      expect(await borrarItemCatalogoEnCascada(sql, SKILL_CFG, '00000000-0000-0000-0000-000000000000', null)).toBe(false);
    } finally {
      await limpiarAudit(sql, a.id);
      await limpiarAudit(sql, b.id);
      await sql`delete from "Skill" where id in (${a.id}, ${b.id})`;
      await limpiarAudit(sql, al.student.id);
      await borrarUsuario(sql, al.usuario.id);
      await borrarEdicion(sql, ed.id);
      await sql.end();
    }
  });

  it.runIf(hasDb)('ficha de alumno (admin): editar, leer completa, listar y cambiar email/password', async () => {
    const sql = createDb();
    const ed = await crearEdicion(sql, { nombre: 'Fich', anio: 2024 }, null);
    const al = await crearAlumno(sql, { email: emailUnico('al'), password: PASSWORD, nombre: 'Ada', edition_id: ed.id }, null);
    const otro = await crearAlumno(sql, { email: emailUnico('ot'), password: PASSWORD, nombre: 'Bob', edition_id: ed.id }, null);
    try {
      const ficha = await actualizarFichaComoAdmin(sql, al.student.id, { bio: 'Hola', ubicacion: 'Valencia' }, null);
      expect(ficha).toMatchObject({ bio: 'Hola', ubicacion: 'Valencia' });
      expect(ficha?.filled_at).not.toBeNull(); // el admin completa la ficha → sella filled_at

      const completa = await obtenerFichaAlumnoAdmin(sql, al.student.id);
      expect(completa?.email).toContain('@');
      expect(completa?.bio).toBe('Hola');
      expect(await obtenerUserIdDeStudent(sql, al.student.id)).toBe(al.usuario.id);

      const lista = await listarAlumnosAdmin(sql, {});
      expect(lista.some((x) => x.id === al.student.id)).toBe(true);
      const filtrada = await listarAlumnosAdmin(sql, { q: 'Ada' });
      expect(filtrada.every((x) => /ada/i.test(x.nombre) || /ada/i.test(x.email))).toBe(true);

      // Email: unicidad (choca con el de `otro`) → 409; cambio válido → email_verified=false.
      const emailOtro = (await sql<{ email: string }[]>`select email from "User" where id = ${otro.usuario.id}`)[0]!.email;
      await expect(cambiarEmailAlumno(sql, al.student.id, emailOtro, null)).rejects.toBeInstanceOf(EmailYaRegistradoError);
      const nuevo = emailUnico('nuevo');
      const r = await cambiarEmailAlumno(sql, al.student.id, nuevo, null);
      expect(r).not.toBe('sin-alumno');
      const u = (await sql<{ email: string; email_verified: boolean }[]>`select email, email_verified from "User" where id = ${al.usuario.id}`)[0]!;
      expect(u.email.toLowerCase()).toBe(nuevo.toLowerCase());
      expect(u.email_verified).toBe(false);
      expect(await cambiarEmailAlumno(sql, '00000000-0000-0000-0000-000000000000', emailUnico('x'), null)).toBe('sin-alumno');

      // Password: longitud fuera de rango → error; cambio válido → must_change_password=true.
      await expect(cambiarPasswordAlumno(sql, al.student.id, 'corta', null)).rejects.toBeInstanceOf(DatosInvalidosError);
      expect(await cambiarPasswordAlumno(sql, al.student.id, 'otra-password-larga-123', null)).toBe('ok');
      const mustChange = (await sql<{ must_change_password: boolean }[]>`select must_change_password from "User" where id = ${al.usuario.id}`)[0]!;
      expect(mustChange.must_change_password).toBe(true);
      // Nunca se audita el hash ni la contraseña en claro.
      const auditPwd = await sql<{ datos_nuevos: Record<string, unknown> }[]>`
        select datos_nuevos from "Audit_log"
        where tabla = 'User' and id_registro = ${al.usuario.id} and operacion = 'UPDATE'
      `;
      for (const fila of auditPwd) {
        expect(JSON.stringify(fila.datos_nuevos)).not.toContain('argon2');
      }
      expect(await cambiarPasswordAlumno(sql, '00000000-0000-0000-0000-000000000000', PASSWORD, null)).toBe('sin-alumno');
    } finally {
      await limpiarAudit(sql, al.student.id);
      await limpiarAudit(sql, otro.student.id);
      await borrarUsuario(sql, al.usuario.id);
      await borrarUsuario(sql, otro.usuario.id);
      await borrarEdicion(sql, ed.id);
      await sql.end();
    }
  });
});
