import { describe, it, expect } from 'vitest';
import { createDb } from '../../src/model/db.js';
import { crearEdicion } from '../../src/model/edition.js';
import { crearEmpresa } from '../../src/model/company.js';
import {
  crearAlumno,
  cambiarEstadoPorUserId,
  registrarConsentimiento,
  actualizarFicha,
} from '../../src/model/student.js';
import { asignarEmpresaActual, listarAlumnosEnEmpresasSocias } from '../../src/model/empleo.js';

/**
 * OBS 5 (revisión 2026-11-26): el empleo forma parte del esquema de privacidad.
 * Un alumno que marque `privacy.empleo = false` oculta dónde trabaja: NO aparece
 * en la sección "alumnos en empresas socias", aunque sea consultable y esté
 * asignado a una empresa socia. El resto de alumnos sí aparece.
 */

const raw = process.env.DATABASE_URL?.trim() ?? '';
const hasDb = raw.length > 0 && !raw.includes('<');
const PASSWORD = 'contraseña-segura-123';
const emailUnico = (p: string) => `t29-priv-${p}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`;

type Db = ReturnType<typeof createDb>;

async function borrarUsuario(sql: Db, userId: string) {
  await sql`delete from "Audit_log" where id_registro = ${userId} or id_usuario = ${userId}`;
  await sql`delete from "User" where id = ${userId}`;
}
async function borrarEmpresa(sql: Db, companyId: string) {
  await sql`delete from "Audit_log" where id_registro = ${companyId}`;
  await sql`delete from "Company" where id = ${companyId}`;
}
async function borrarEdicion(sql: Db, edId: string) {
  await sql`delete from "Audit_log" where id_registro = ${edId}`;
  await sql`delete from "Edition" where id = ${edId}`;
}

async function alumnoVisible(sql: Db, edId: string, nombre: string) {
  const al = await crearAlumno(sql, { email: emailUnico('al'), password: PASSWORD, nombre, edition_id: edId }, null);
  await cambiarEstadoPorUserId(sql, al.usuario.id, 'activo', null);
  await registrarConsentimiento(sql, al.usuario.id, null);
  return al;
}

describe('model/empleo — privacidad del empleo (OBS 5, BD)', () => {
  it.runIf(hasDb)('privacy.empleo = false oculta al alumno de la sección de empresas socias', async () => {
    const sql = createDb();
    const ed = await crearEdicion(sql, { nombre: 'EM-priv', anio: 2026 }, null);
    const { company: socia } = await crearEmpresa(
      sql,
      { nombre: 'SociaPriv', email: emailUnico('so'), password: PASSWORD, es_socia: true },
      null,
    );
    const ana = await alumnoVisible(sql, ed.id, 'Ana'); // oculta su empleo
    const beto = await alumnoVisible(sql, ed.id, 'Beto'); // empleo visible
    try {
      await asignarEmpresaActual(sql, ana.student.id, socia.id, null);
      await asignarEmpresaActual(sql, beto.student.id, socia.id, null);
      await actualizarFicha(sql, ana.usuario.id, { privacy: { empleo: false } }, null);

      const lista = await listarAlumnosEnEmpresasSocias(sql);
      expect(lista.find((a) => a.id === ana.student.id)).toBeUndefined();
      expect(lista.find((a) => a.id === beto.student.id)?.empresa).toEqual({ id: socia.id, nombre: 'SociaPriv' });
    } finally {
      await borrarUsuario(sql, ana.usuario.id);
      await borrarUsuario(sql, beto.usuario.id);
      await borrarEmpresa(sql, socia.id);
      await borrarEdicion(sql, ed.id);
      await sql.end();
    }
  });
});
