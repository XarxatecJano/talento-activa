import type { Sql, ISql } from 'postgres';
import { hashPassword, verifyPassword, validarLongitudPassword } from './password.js';
import { registrarAuditoria } from './audit.js';
import { DatosInvalidosError, EmailYaRegistradoError } from './errors.js';

export type Rol = 'ADMIN' | 'SOCIO' | 'ALUMNO';

/** Roles válidos del sistema. */
export const ROLES: readonly Rol[] = ['ADMIN', 'SOCIO', 'ALUMNO'];

/** Type guard: ¿`valor` es un Rol válido? */
export function esRol(valor: unknown): valor is Rol {
  return typeof valor === 'string' && (ROLES as readonly string[]).includes(valor);
}

/** Proyección pública de un usuario: nunca incluye `password_hash`. */
export interface UsuarioPublico {
  id: string;
  email: string;
  rol: Rol;
  email_verified: boolean;
  /** true mientras el usuario deba cambiar su contraseña inicial (1er acceso). */
  must_change_password: boolean;
  created_at: Date;
}

export interface DatosNuevoUsuario {
  email: string;
  password: string;
  rol: Rol;
}

/** Código SQLSTATE de violación de restricción única en Postgres. */
const UNIQUE_VIOLATION = '23505';

/**
 * Normaliza y valida mínimamente un email: recorta espacios y exige un '@'.
 * No altera mayúsculas/minúsculas (la unicidad es case-insensitive por el índice
 * `lower(email)` de la BD).
 * @throws {DatosInvalidosError} si queda vacío o no contiene '@'.
 */
export function normalizarEmail(email: string): string {
  const limpio = email.trim();
  if (limpio.length === 0 || !limpio.includes('@')) {
    throw new DatosInvalidosError('Email no válido.');
  }
  return limpio;
}

/** ¿El usuario tiene el email verificado? */
export async function estaEmailVerificado(sql: Sql, userId: string): Promise<boolean> {
  const filas = await sql<{ email_verified: boolean }[]>`
    select email_verified from "User" where id = ${userId}
  `;
  return filas[0]?.email_verified === true;
}

/** Obtiene la proyección pública (sin hash) de un usuario por id. */
export async function obtenerUsuarioPublico(sql: Sql, id: string): Promise<UsuarioPublico | null> {
  const filas = await sql<UsuarioPublico[]>`
    select id, email, rol, email_verified, must_change_password, created_at from "User" where id = ${id}
  `;
  return filas[0] ?? null;
}

/** Credenciales internas para login: incluye el hash (nunca sale al exterior). */
export interface Credenciales {
  id: string;
  rol: Rol;
  password_hash: string;
}

/**
 * Busca las credenciales de login por email (case-insensitive, `lower(email)`).
 * No lanza ante email vacío/mal formado: devuelve `null` para no filtrar, por
 * tiempos ni por error, si una cuenta existe (anti-enumeración).
 */
export async function buscarCredencialesPorEmail(sql: Sql, email: string): Promise<Credenciales | null> {
  const limpio = email.trim();
  if (limpio.length === 0) return null;
  const filas = await sql<Credenciales[]>`
    select id, rol, password_hash from "User" where lower(email) = lower(${limpio})
  `;
  return filas[0] ?? null;
}

function esViolacionUnicidad(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === UNIQUE_VIOLATION;
}

/**
 * Alta de usuario por invitación. Hashea la contraseña, inserta el usuario
 * (`email_verified` arranca en false por defecto) y audita el INSERT en la misma
 * transacción. Devuelve la proyección pública (sin hash).
 *
 * @param idActor Usuario que realiza el alta (admin que invita); `null` si lo
 *   genera el sistema (p. ej. bootstrap).
 * @throws {DatosInvalidosError} email inválido o contraseña fuera de rango.
 * @throws {EmailYaRegistradoError} si el email ya existe (case-insensitive).
 */
/**
 * Inserta un usuario (hash + auditoría del INSERT) sobre un `sql` que puede ser
 * un handle de transacción, para componer con otras mutaciones en la misma tx
 * (p. ej. alta de alumno = User + Student). No captura la violación de unicidad:
 * lo hace quien abre la transacción.
 *
 * @throws {DatosInvalidosError} email inválido o contraseña fuera de rango.
 */
export async function insertarUsuario(
  tx: ISql,
  datos: DatosNuevoUsuario,
  idActor: string | null,
): Promise<UsuarioPublico> {
  const email = normalizarEmail(datos.email);
  const passwordHash = await hashPassword(datos.password);

  // Nace con must_change_password=true: toda cuenta se crea por invitación con una
  // contraseña inicial que fija otra persona (admin/socio), así que el titular debe
  // cambiarla en su primer acceso.
  const filas = await tx<UsuarioPublico[]>`
    insert into "User" (email, password_hash, rol, must_change_password)
    values (${email}, ${passwordHash}, ${datos.rol}, true)
    returning id, email, rol, email_verified, must_change_password, created_at
  `;
  const creado = filas[0]!;
  await registrarAuditoria(tx, {
    idUsuario: idActor,
    tabla: 'User',
    idRegistro: creado.id,
    operacion: 'INSERT',
    datosNuevos: { email: creado.email, rol: creado.rol, email_verified: creado.email_verified },
  });
  return creado;
}

export async function crearUsuario(
  sql: Sql,
  datos: DatosNuevoUsuario,
  idActor: string | null = null,
): Promise<UsuarioPublico> {
  try {
    const usuario = await sql.begin((tx) => insertarUsuario(tx, datos, idActor));
    return usuario as UsuarioPublico;
  } catch (err) {
    if (esViolacionUnicidad(err)) {
      throw new EmailYaRegistradoError();
    }
    throw err;
  }
}

export type ResultadoCambioPassword = 'ok' | 'credencial-invalida';

export interface OpcionesCambioPassword {
  /**
   * SHA-256 (hex) del token de la sesión actual a conservar. Al cambiar la
   * contraseña se cierran las demás sesiones del usuario (estándar ante cuenta
   * comprometida); si se indica, la sesión cuyo hash coincide se mantiene viva
   * para no desconectar al titular de su propio dispositivo. Si se omite, se
   * cierran TODAS las sesiones.
   */
  conservarTokenHash?: string;
}

/**
 * Cambia la contraseña del propio usuario: verifica la contraseña `actual`, valida
 * la longitud de la `nueva`, la hashea (Argon2id) y limpia `must_change_password`.
 * Audita el cambio SIN registrar jamás el hash (invariante de seguridad).
 *
 * Como efecto de seguridad, invalida las sesiones abiertas del usuario en la misma
 * transacción (ver `OpcionesCambioPassword.conservarTokenHash` para preservar la
 * sesión actual). El borrado de sesiones es plomería de autenticación y, como el
 * resto de operaciones sobre `Session`, no se audita (ver decisión 2026-11-26).
 *
 * @returns `'ok'` si se cambió; `'credencial-invalida'` si el usuario no existe o
 *          la contraseña actual no coincide (mismo resultado para no filtrar cuál).
 * @throws {DatosInvalidosError} si la nueva contraseña está fuera de rango (12–256).
 */
export async function cambiarPassword(
  sql: Sql,
  userId: string,
  actual: string,
  nueva: string,
  opciones: OpcionesCambioPassword = {},
): Promise<ResultadoCambioPassword> {
  validarLongitudPassword(nueva); // falla rápido con datos no válidos (antes de tocar la BD)
  return await sql.begin(async (tx) => {
    const filas = await tx<{ password_hash: string }[]>`
      select password_hash from "User" where id = ${userId} for update
    `;
    const fila = filas[0];
    if (!fila || !(await verifyPassword(fila.password_hash, actual))) {
      return 'credencial-invalida';
    }
    const nuevoHash = await hashPassword(nueva);
    await tx`
      update "User" set password_hash = ${nuevoHash}, must_change_password = false where id = ${userId}
    `;
    // Cierra las sesiones abiertas (otras sesiones del atacante ante una cuenta
    // comprometida). Conserva la actual si se pasó su hash.
    if (opciones.conservarTokenHash) {
      await tx`
        delete from "Session"
        where user_id = ${userId} and token_sha256 <> ${opciones.conservarTokenHash}
      `;
    } else {
      await tx`delete from "Session" where user_id = ${userId}`;
    }
    await registrarAuditoria(tx, {
      idUsuario: userId,
      tabla: 'User',
      idRegistro: userId,
      operacion: 'UPDATE',
      // NUNCA el hash ni la contraseña en claro.
      datosNuevos: { password_cambiada: true, must_change_password: false },
    });
    return 'ok';
  });
}
