import { describe, it, expect } from 'vitest';
import { createDb } from '../../src/model/db.js';
import { crearUsuario } from '../../src/model/user.js';
import { crearSesion } from '../../src/model/session.js';
import { crearEmpresa } from '../../src/model/company.js';
import { crearTokenVerificacion, verificarEmail } from '../../src/model/email_verification.js';
import { crearApp } from '../../src/controller/app.js';
import type { EnviadorEmail } from '../../src/controller/email.js';

const raw = process.env.DATABASE_URL?.trim() ?? '';
const hasDb = raw.length > 0 && !raw.includes('<');
const PASSWORD = 'contraseña-segura-123';
const emailUnico = (p: string) => `t35-${p}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`;

type Db = ReturnType<typeof createDb>;

async function borrarUsuario(sql: Db, userId: string) {
  await sql`delete from "Audit_log" where id_registro = ${userId} or id_usuario = ${userId}`;
  await sql`delete from "User" where id = ${userId}`; // cascade: tokens, sesiones
}
async function borrarEmpresa(sql: Db, companyId: string) {
  await sql`delete from "Audit_log" where id_registro = ${companyId}`;
  await sql`delete from "Company" where id = ${companyId}`; // cascade: usuarios SOCIO (User.company_id)
}
function req(app: ReturnType<typeof crearApp>, path: string, method: string, cookie?: string, body?: unknown) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cookie) headers['Cookie'] = cookie;
  return app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}
/** SOCIO verificado con empresa vinculada (su sesión). */
async function socioVerificado(sql: Db) {
  const { usuario, company } = await crearEmpresa(
    sql,
    { nombre: 'Acme S.L.', email: emailUnico('socio'), password: PASSWORD, es_socia: true },
    null,
  );
  const vt = await crearTokenVerificacion(sql, usuario.id);
  await verificarEmail(sql, vt.token);
  const { token } = await crearSesion(sql, usuario.id);
  return { socioId: usuario.id, email: usuario.email, companyId: company.id, cookie: `sesion=${token}` };
}

describe('controller/empresas — equipo: un SOCIO invita socios a SU empresa', () => {
  it.runIf(hasDb)('sin sesión → 401; ALUMNO → 403; SOCIO sin verificar → 403', async () => {
    const sql = createDb();
    const app = crearApp(sql);
    const usuarios: string[] = [];
    let companyId: string | undefined;
    try {
      expect((await req(app, '/api/empresas/mi/usuarios', 'POST', undefined, {})).status).toBe(401);

      const al = await crearUsuario(sql, { email: emailUnico('al'), password: PASSWORD, rol: 'ALUMNO' });
      usuarios.push(al.id);
      const alS = await crearSesion(sql, al.id);
      expect(
        (await req(app, '/api/empresas/mi/usuarios', 'POST', `sesion=${alS.token}`, { email: emailUnico('x'), password: PASSWORD })).status,
      ).toBe(403);

      // SOCIO recién creado por el admin: nace sin verificar → no puede invitar.
      const { usuario, company } = await crearEmpresa(sql, { nombre: 'SinVerif', email: emailUnico('socio'), password: PASSWORD }, null);
      usuarios.push(usuario.id);
      companyId = company.id;
      const s = await crearSesion(sql, usuario.id);
      expect(
        (await req(app, '/api/empresas/mi/usuarios', 'POST', `sesion=${s.token}`, { email: emailUnico('x'), password: PASSWORD })).status,
      ).toBe(403);
    } finally {
      for (const id of usuarios) await borrarUsuario(sql, id);
      if (companyId) await borrarEmpresa(sql, companyId);
      await sql.end();
    }
  });

  it.runIf(hasDb)('SOCIO verificado invita otro SOCIO a su empresa: 201, vinculado, sin verificar, con verificación enviada; sale en el listado', async () => {
    const sql = createDb();
    const capturado: { destino?: string; token?: string } = {};
    const enviador: EnviadorEmail = {
      async enviarVerificacion(d, t) {
        capturado.destino = d;
        capturado.token = t;
      },
    };
    const app = crearApp(sql, { enviador });
    let socioId: string | undefined, companyId: string | undefined, nuevoId: string | undefined;
    try {
      const s = await socioVerificado(sql);
      socioId = s.socioId;
      companyId = s.companyId;

      const email = emailUnico('nuevo');
      const res = await req(app, '/api/empresas/mi/usuarios', 'POST', s.cookie, { email, password: PASSWORD });
      expect(res.status).toBe(201);
      const cuerpo = (await res.json()) as { usuario: { id: string; rol: string; email_verified: boolean } };
      nuevoId = cuerpo.usuario.id;

      expect(cuerpo.usuario.rol).toBe('SOCIO');
      expect(cuerpo.usuario.email_verified).toBe(false);
      expect(capturado.destino).toBe(email);
      expect(capturado.token).toBeTruthy();

      // Vinculado a la MISMA empresa que el invitador (1:N).
      const rel = await sql`select 1 from "User" where id = ${nuevoId} and company_id = ${companyId}`;
      expect(rel).toHaveLength(1);

      // El INSERT del nuevo usuario queda auditado por el invitador.
      const audit = await sql`select 1 from "Audit_log" where tabla = 'User' and id_registro = ${nuevoId} and operacion = 'INSERT' and id_usuario = ${socioId}`;
      expect(audit).toHaveLength(1);

      // Listado del equipo: incluye invitador y nuevo.
      const lista = (await (await req(app, '/api/empresas/mi/usuarios', 'GET', s.cookie)).json()) as { id: string; email: string; email_verified: boolean }[];
      const ids = lista.map((u) => u.id);
      expect(ids).toContain(socioId);
      expect(ids).toContain(nuevoId);
    } finally {
      if (nuevoId) await borrarUsuario(sql, nuevoId);
      if (socioId) await borrarUsuario(sql, socioId);
      if (companyId) await borrarEmpresa(sql, companyId);
      await sql.end();
    }
  });

  it.runIf(hasDb)('invitar un socio ya existente → 409; body inválido → 400', async () => {
    const sql = createDb();
    const app = crearApp(sql);
    let socioId: string | undefined, companyId: string | undefined;
    try {
      const s = await socioVerificado(sql);
      socioId = s.socioId;
      companyId = s.companyId;

      // Su propio email ya está registrado → 409 (sin crear usuario nuevo).
      expect((await req(app, '/api/empresas/mi/usuarios', 'POST', s.cookie, { email: s.email, password: PASSWORD })).status).toBe(409);
      // Faltan campos → 400.
      expect((await req(app, '/api/empresas/mi/usuarios', 'POST', s.cookie, { email: emailUnico('z') })).status).toBe(400);
      expect((await req(app, '/api/empresas/mi/usuarios', 'POST', s.cookie, {})).status).toBe(400);
    } finally {
      if (socioId) await borrarUsuario(sql, socioId);
      if (companyId) await borrarEmpresa(sql, companyId);
      await sql.end();
    }
  });
});
