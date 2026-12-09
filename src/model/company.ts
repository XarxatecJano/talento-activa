import type { Sql, ISql } from 'postgres';
import { insertarUsuario } from './user.js';
import type { UsuarioPublico } from './user.js';
import { registrarAuditoria } from './audit.js';
import { DatosInvalidosError, EmailYaRegistradoError } from './errors.js';

const UNIQUE_VIOLATION = '23505';

export interface Company {
  id: string;
  nombre: string;
  es_socia: boolean;
  contacto: string | null;
}

export interface DatosNuevaEmpresa {
  nombre: string;
  /** Credenciales del usuario SOCIO que se invita para la empresa. */
  email: string;
  password: string;
  contacto?: string | null;
  es_socia?: boolean;
}

const PROYECCION = (sql: ISql) => sql`id, nombre, es_socia, contacto`;

function esUnicidad(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === UNIQUE_VIOLATION;
}

/**
 * Alta de empresa por invitación: crea la Company, invita un usuario SOCIO y lo
 * vincula fijando `User.company_id` (1:N), de forma atómica, auditando el INSERT
 * de Company y el UPDATE de vinculación del socio. Envía la verificación aparte
 * (controlador).
 *
 * @throws {DatosInvalidosError} nombre vacío o datos de usuario inválidos.
 * @throws {EmailYaRegistradoError} email ya registrado.
 */
export async function crearEmpresa(
  sql: Sql,
  datos: DatosNuevaEmpresa,
  idActor: string | null,
): Promise<{ usuario: UsuarioPublico; company: Company }> {
  const nombre = datos.nombre.trim();
  if (nombre.length === 0) throw new DatosInvalidosError('El nombre de la empresa es obligatorio.');

  try {
    const resultado = await sql.begin(async (tx) => {
      const usuario = await insertarUsuario(
        tx,
        { email: datos.email, password: datos.password, rol: 'SOCIO' },
        idActor,
      );
      const filas = await tx<Company[]>`
        insert into "Company" (nombre, es_socia, contacto, created_by)
        values (${nombre}, ${datos.es_socia ?? false}, ${datos.contacto ?? null}, ${idActor})
        returning ${PROYECCION(tx)}
      `;
      const company = filas[0]!;
      await tx`update "User" set company_id = ${company.id} where id = ${usuario.id}`;
      await registrarAuditoria(tx, {
        idUsuario: idActor,
        tabla: 'Company',
        idRegistro: company.id,
        operacion: 'INSERT',
        datosNuevos: { nombre: company.nombre, es_socia: company.es_socia, contacto: company.contacto },
      });
      // La vinculación del socio a la empresa (User.company_id) es una mutación de
      // negocio y se audita como tal (invariante: cada mutación deja rastro).
      await registrarAuditoria(tx, {
        idUsuario: idActor,
        tabla: 'User',
        idRegistro: usuario.id,
        operacion: 'UPDATE',
        datosNuevos: { company_id: company.id },
      });
      return { usuario, company };
    });
    return resultado as { usuario: UsuarioPublico; company: Company };
  } catch (err) {
    if (esUnicidad(err)) throw new EmailYaRegistradoError();
    throw err;
  }
}

/** Lista todas las empresas (vista admin). */
export async function listarEmpresas(sql: Sql): Promise<Company[]> {
  return sql<Company[]>`select ${PROYECCION(sql)} from "Company" order by nombre`;
}

/** Usuario SOCIO vinculado a una empresa (vista de gestión de equipo). */
export interface SocioDeEmpresa {
  id: string;
  email: string;
  email_verified: boolean;
  created_at: string;
}

/**
 * Invita un usuario SOCIO adicional a una empresa **ya existente**, fijando su
 * `company_id` (1:N). Pensado para que un socio amplíe el equipo de su propia
 * empresa; la autorización de "su propia empresa" se resuelve en el controlador,
 * que deriva `companyId` de la sesión (nunca del cliente). Atómico; el INSERT del
 * usuario queda auditado por `insertarUsuario` y la vinculación (UPDATE de
 * `company_id`) se audita aquí.
 *
 * @throws {DatosInvalidosError} email inválido o contraseña fuera de rango.
 * @throws {EmailYaRegistradoError} email ya registrado.
 */
export async function invitarSocio(
  sql: Sql,
  datos: { companyId: string; email: string; password: string },
  idActor: string | null,
): Promise<UsuarioPublico> {
  try {
    const usuario = await sql.begin(async (tx) => {
      const u = await insertarUsuario(
        tx,
        { email: datos.email, password: datos.password, rol: 'SOCIO' },
        idActor,
      );
      await tx`update "User" set company_id = ${datos.companyId} where id = ${u.id}`;
      // Auditar la vinculación a la empresa (invariante: cada mutación de negocio
      // deja rastro en Audit_log).
      await registrarAuditoria(tx, {
        idUsuario: idActor,
        tabla: 'User',
        idRegistro: u.id,
        operacion: 'UPDATE',
        datosNuevos: { company_id: datos.companyId },
      });
      return u;
    });
    return usuario as UsuarioPublico;
  } catch (err) {
    if (esUnicidad(err)) throw new EmailYaRegistradoError();
    throw err;
  }
}

/** Lista los usuarios SOCIO vinculados a una empresa (gestión de equipo). */
export async function listarSociosDeEmpresa(sql: Sql, companyId: string): Promise<SocioDeEmpresa[]> {
  return sql<SocioDeEmpresa[]>`
    select id, email, email_verified, created_at
    from "User"
    where company_id = ${companyId} and rol = 'SOCIO'
    order by created_at
  `;
}

/** Obtiene una empresa por id, o `null`. */
export async function obtenerEmpresa(sql: Sql, id: string): Promise<Company | null> {
  const filas = await sql<Company[]>`select ${PROYECCION(sql)} from "Company" where id = ${id}`;
  return filas[0] ?? null;
}

/** Cambios admitidos al editar una empresa (todos opcionales). */
export interface CambiosEmpresa {
  nombre?: string;
  contacto?: string | null;
  es_socia?: boolean;
}

/**
 * Edita una empresa (solo los campos presentes en `cambios`): nombre, contacto y
 * marca de socia. Audita el UPDATE con el diff de los campos enviados. Enviar solo
 * `es_socia` equivale a `marcarSocia`.
 *
 * @returns la empresa actualizada, o `null` si no existe.
 * @throws {DatosInvalidosError} si `nombre` se envía vacío.
 */
export async function actualizarEmpresa(
  sql: Sql,
  id: string,
  cambios: CambiosEmpresa,
  idActor: string | null,
): Promise<Company | null> {
  if (cambios.nombre !== undefined && (typeof cambios.nombre !== 'string' || cambios.nombre.trim().length === 0)) {
    throw new DatosInvalidosError('El nombre de la empresa es obligatorio.');
  }
  const resultado = await sql.begin(async (tx) => {
    const previas = await tx<Company[]>`select ${PROYECCION(tx)} from "Company" where id = ${id} for update`;
    const previa = previas[0];
    if (!previa) return null;

    const tiene = <K extends keyof CambiosEmpresa>(k: K): boolean =>
      Object.prototype.hasOwnProperty.call(cambios, k);
    const nombre = tiene('nombre') ? (cambios.nombre as string).trim() : previa.nombre;
    const contacto = tiene('contacto') ? (cambios.contacto ?? null) : previa.contacto;
    const esSocia = tiene('es_socia') ? (cambios.es_socia as boolean) : previa.es_socia;

    const filas = await tx<Company[]>`
      update "Company" set nombre = ${nombre}, contacto = ${contacto}, es_socia = ${esSocia}
      where id = ${id} returning ${PROYECCION(tx)}
    `;
    const actualizada = filas[0]!;

    const claves = Object.keys(cambios) as (keyof CambiosEmpresa)[];
    const datosAnteriores: Record<string, unknown> = {};
    const datosNuevos: Record<string, unknown> = {};
    for (const k of claves) {
      datosAnteriores[k] = (previa as unknown as Record<string, unknown>)[k];
      datosNuevos[k] = (actualizada as unknown as Record<string, unknown>)[k];
    }
    await registrarAuditoria(tx, {
      idUsuario: idActor,
      tabla: 'Company',
      idRegistro: id,
      operacion: 'UPDATE',
      datosAnteriores,
      datosNuevos,
    });
    return actualizada;
  });
  return (resultado as Company | null) ?? null;
}

/**
 * Marca/desmarca una empresa como socia y audita el UPDATE.
 * @returns la empresa actualizada, o `null` si no existe.
 */
export async function marcarSocia(
  sql: Sql,
  id: string,
  esSocia: boolean,
  idActor: string | null,
): Promise<Company | null> {
  const resultado = await sql.begin(async (tx) => {
    const previas = await tx<Company[]>`select ${PROYECCION(tx)} from "Company" where id = ${id} for update`;
    const previa = previas[0];
    if (!previa) return null;

    const filas = await tx<Company[]>`
      update "Company" set es_socia = ${esSocia} where id = ${id} returning ${PROYECCION(tx)}
    `;
    const actualizada = filas[0]!;
    await registrarAuditoria(tx, {
      idUsuario: idActor,
      tabla: 'Company',
      idRegistro: id,
      operacion: 'UPDATE',
      datosAnteriores: { es_socia: previa.es_socia },
      datosNuevos: { es_socia: esSocia },
    });
    return actualizada;
  });
  return (resultado as Company | null) ?? null;
}
