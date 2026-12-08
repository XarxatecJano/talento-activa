import type { Sql } from 'postgres';
import { generarToken, hashToken } from './session.js';
import { hashPassword, validarLongitudPassword } from './password.js';
import { registrarAuditoria } from './audit.js';

/** Validez del enlace de recuperación de contraseña (horas). Corto por seguridad. */
export const DURACION_RESET_HORAS = 2;
const HORA_MS = 60 * 60 * 1000;

export interface TokenReset {
  /** Token opaco en claro (viaja en el enlace del email; nunca se persiste así). */
  token: string;
  expiresAt: Date;
}

/**
 * Prepara una solicitud de recuperación para `email`: si existe un usuario con ese
 * email, invalida sus tokens de reset previos no usados (un enlace vigente a la vez)
 * y crea uno nuevo. Devuelve el token en claro (para el email) o `null` si el email
 * no corresponde a ninguna cuenta.
 *
 * El controlador responde SIEMPRE genérico (anti-enumeración): este `null` nunca
 * debe filtrarse al cliente como "no existe".
 */
export async function crearSolicitudReset(
  sql: Sql,
  email: string,
): Promise<{ userId: string; token: string } | null> {
  const limpio = email.trim();
  if (limpio.length === 0) return null;
  return await sql.begin(async (tx) => {
    const filas = await tx<{ id: string }[]>`
      select id from "User" where lower(email) = lower(${limpio}) for update
    `;
    const user = filas[0];
    if (!user) return null;
    await tx`delete from "Password_reset_token" where user_id = ${user.id} and used_at is null`;
    const token = generarToken();
    const expiresAt = new Date(Date.now() + DURACION_RESET_HORAS * HORA_MS);
    await tx`
      insert into "Password_reset_token" (user_id, token_sha256, expires_at)
      values (${user.id}, ${hashToken(token)}, ${expiresAt})
    `;
    return { userId: user.id, token };
  });
}

export type ResultadoReset = 'ok' | 'token-invalido';

/**
 * Restablece la contraseña a partir de un token de reset. Si el token es válido
 * (existe, no usado, no caducado), valida la longitud de la nueva contraseña, la
 * hashea (Argon2id), la guarda, limpia `must_change_password`, marca el token como
 * usado y audita el cambio SIN el hash. De un solo uso, todo en una transacción.
 *
 * @returns `'ok'` si se restableció; `'token-invalido'` si el token no sirve.
 * @throws {DatosInvalidosError} si la nueva contraseña está fuera de rango (12–256).
 */
export async function restablecerPassword(
  sql: Sql,
  token: string,
  nueva: string,
): Promise<ResultadoReset> {
  validarLongitudPassword(nueva); // falla rápido con datos no válidos (antes de tocar la BD)
  const tokenSha = hashToken(token);
  const nuevoHash = await hashPassword(nueva);
  return await sql.begin(async (tx) => {
    const filas = await tx<{ id: string; user_id: string }[]>`
      select id, user_id from "Password_reset_token"
      where token_sha256 = ${tokenSha} and used_at is null and expires_at > now()
      for update
    `;
    const fila = filas[0];
    if (!fila) return 'token-invalido';

    await tx`update "Password_reset_token" set used_at = now() where id = ${fila.id}`;
    await tx`
      update "User" set password_hash = ${nuevoHash}, must_change_password = false where id = ${fila.user_id}
    `;
    // Cuenta posiblemente comprometida: cierra TODAS las sesiones abiertas del
    // usuario (el flujo de reset no tiene "sesión actual" que preservar). El
    // borrado de sesiones es plomería de auth y no se audita (decisión 2026-11-26).
    await tx`delete from "Session" where user_id = ${fila.user_id}`;
    await registrarAuditoria(tx, {
      idUsuario: fila.user_id,
      tabla: 'User',
      idRegistro: fila.user_id,
      operacion: 'UPDATE',
      // NUNCA el hash ni la contraseña en claro.
      datosNuevos: { password_restablecida: true, must_change_password: false },
    });
    return 'ok';
  });
}
