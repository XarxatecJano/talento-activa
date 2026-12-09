import { describe, it, expect } from 'vitest';
import { createDb } from '../../src/model/db.js';
import { crearEmpresa, invitarSocio } from '../../src/model/company.js';
import { crearUsuario } from '../../src/model/user.js';

const raw = process.env.DATABASE_URL?.trim() ?? '';
const hasDb = raw.length > 0 && !raw.includes('<');

const PASSWORD = 'contraseña-segura-123';
const emailUnico = (p: string) => `menor2-${p}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`;

type Db = ReturnType<typeof createDb>;

async function borrarUsuario(sql: Db, userId: string) {
  await sql`delete from "Audit_log" where id_registro = ${userId} or id_usuario = ${userId}`;
  await sql`delete from "User" where id = ${userId}`;
}
async function borrarEmpresa(sql: Db, companyId: string) {
  await sql`delete from "Audit_log" where id_registro = ${companyId}`;
  await sql`delete from "Company" where id = ${companyId}`; // cascade: usuarios SOCIO
}

interface FilaAudit {
  operacion: string;
  id_usuario: string | null;
  datos_nuevos: Record<string, unknown> | null;
}

describe('model/company — auditoría de la vinculación User→company_id (MENOR 2)', () => {
  it.runIf(hasDb)(
    'invitarSocio audita el UPDATE de company_id del nuevo socio (con el actor y el company_id)',
    async () => {
      const sql = createDb();
      // Admin ficticio como actor del alta de empresa.
      const admin = await crearUsuario(sql, { email: emailUnico('admin'), password: PASSWORD, rol: 'ADMIN' });
      const { usuario: socio, company } = await crearEmpresa(
        sql,
        { nombre: 'Equipo S.L.', email: emailUnico('socio1'), password: PASSWORD, es_socia: true },
        admin.id,
      );
      let nuevoId: string | undefined;
      try {
        const nuevo = await invitarSocio(
          sql,
          { companyId: company.id, email: emailUnico('socio2'), password: PASSWORD },
          socio.id,
        );
        nuevoId = nuevo.id;

        const filas = await sql<FilaAudit[]>`
          select operacion, id_usuario, datos_nuevos
          from "Audit_log"
          where tabla = 'User' and id_registro = ${nuevo.id} and operacion = 'UPDATE'
        `;
        expect(filas).toHaveLength(1);
        expect(filas[0]!.id_usuario).toBe(socio.id);
        expect(filas[0]!.datos_nuevos).toMatchObject({ company_id: company.id });
      } finally {
        if (nuevoId) await borrarUsuario(sql, nuevoId);
        await borrarEmpresa(sql, company.id);
        await borrarUsuario(sql, socio.id);
        await borrarUsuario(sql, admin.id);
      }
    },
  );

  it.runIf(hasDb)(
    'crearEmpresa audita el UPDATE de company_id del primer socio',
    async () => {
      const sql = createDb();
      const admin = await crearUsuario(sql, { email: emailUnico('admin2'), password: PASSWORD, rol: 'ADMIN' });
      let companyId: string | undefined;
      let socioId: string | undefined;
      try {
        const { usuario: socio, company } = await crearEmpresa(
          sql,
          { nombre: 'Primera S.L.', email: emailUnico('primero'), password: PASSWORD },
          admin.id,
        );
        companyId = company.id;
        socioId = socio.id;

        const filas = await sql<FilaAudit[]>`
          select operacion, id_usuario, datos_nuevos
          from "Audit_log"
          where tabla = 'User' and id_registro = ${socio.id} and operacion = 'UPDATE'
        `;
        expect(filas).toHaveLength(1);
        expect(filas[0]!.id_usuario).toBe(admin.id);
        expect(filas[0]!.datos_nuevos).toMatchObject({ company_id: company.id });
      } finally {
        if (companyId) await borrarEmpresa(sql, companyId);
        if (socioId) await borrarUsuario(sql, socioId);
        await borrarUsuario(sql, admin.id);
      }
    },
  );
});
