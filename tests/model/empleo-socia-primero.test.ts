import { describe, it, expect } from 'vitest';
import { createDb } from '../../src/model/db.js';
import { crearEdicion } from '../../src/model/edition.js';
import { crearEmpresa, marcarSocia } from '../../src/model/company.js';
import {
  crearAlumno,
  cambiarEstadoPorUserId,
  registrarConsentimiento,
} from '../../src/model/student.js';
import { asignarEmpresaActual } from '../../src/model/empleo.js';

/**
 * OBS 3 (revisión 2026-11-27): `asignarEmpresaActual` valida PRIMERO que la empresa
 * exista y sea socia, y DESPUÉS aplica el atajo no-op de reasignar la misma empresa.
 * Caso límite: una empresa era socia cuando se asignó, luego dejó de serlo; reasignar
 * la misma empresa ya NO debe confirmarse como 'ok' (quedaría una asignación a una
 * empresa no socia), sino rechazarse con 'sin-empresa'.
 */

const raw = process.env.DATABASE_URL?.trim() ?? '';
const hasDb = raw.length > 0 && !raw.includes('<');
const PASSWORD = 'contraseña-segura-123';
const emailUnico = (p: string) => `t29-socia1-${p}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`;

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

describe('model/empleo — valida socia antes del no-op (OBS 3, BD)', () => {
  it.runIf(hasDb)('reasignar la misma empresa que dejó de ser socia → sin-empresa (no ok)', async () => {
    const sql = createDb();
    const ed = await crearEdicion(sql, { nombre: 'EM-socia1', anio: 2026 }, null);
    const { company: empresa } = await crearEmpresa(
      sql,
      { nombre: 'ExSocia', email: emailUnico('so'), password: PASSWORD, es_socia: true },
      null,
    );
    const ana = await alumnoVisible(sql, ed.id, 'Ana');
    try {
      // Asignación válida mientras es socia.
      expect(await asignarEmpresaActual(sql, ana.student.id, empresa.id, null)).toBe('ok');
      // La empresa deja de ser socia.
      await marcarSocia(sql, empresa.id, false, null);
      // Reasignar la MISMA empresa ya no vale: se valida socia primero.
      expect(await asignarEmpresaActual(sql, ana.student.id, empresa.id, null)).toBe('sin-empresa');
    } finally {
      await borrarUsuario(sql, ana.usuario.id);
      await borrarEmpresa(sql, empresa.id);
      await borrarEdicion(sql, ed.id);
      await sql.end();
    }
  });
});
