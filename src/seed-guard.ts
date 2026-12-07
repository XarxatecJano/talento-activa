// Guarda de seguridad para scripts sembradores/destructivos (p. ej. `seed-demo`):
// impedir que se ejecuten por error contra una BD de producción.
//
// Hallazgo MENOR 4 (revisión 2026-12-01): `seed-demo` solo comprobaba
// `NODE_ENV === 'production'`. Desde un entorno de desarrollo, `NODE_ENV` no es
// `production` pero `DATABASE_URL` puede apuntar a la BD real; entonces se
// sembraban usuarios verificados con una contraseña pública. Esta guarda añade una
// comprobación por host, independiente de `NODE_ENV`, que exige `--force` explícito
// para operar contra un host gestionado de Supabase.

/** Sufijos de host considerados de producción (Supabase gestionado). */
const SUFIJOS_PRODUCCION = ['.supabase.co', '.pooler.supabase.com'];

export class SeedEnProduccionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SeedEnProduccionError';
  }
}

/**
 * Extrae el host de una URL de conexión Postgres (`postgres://user:pass@host:port/db`).
 * Devuelve el host en minúsculas, o `null` si no se puede determinar.
 *
 * Usa el parser WHATWG (`new URL`), que resuelve correctamente el host aunque la
 * contraseña contenga `@`/`:` sin codificar (toma el último `@` como separador) y
 * soporta IPv6. Si la cadena no es parseable como URL, cae a una regex de respaldo.
 * El parser no normaliza a minúsculas en esquemas no especiales (`postgres:`), por
 * eso se fuerza `toLowerCase()`.
 */
export function extraerHost(databaseUrl: string | undefined | null): string | null {
  if (!databaseUrl) return null;
  try {
    const { hostname } = new URL(databaseUrl);
    if (hostname) {
      // Los hosts IPv6 llegan entre corchetes (`[::1]`); se devuelven sin ellos.
      const host = hostname.replace(/^\[(.+)\]$/, '$1');
      return host.toLowerCase();
    }
  } catch {
    // Cadena no parseable por el parser WHATWG: se usa la regex de respaldo.
  }
  const m = databaseUrl.match(/@([^:/?#]+)/);
  return m?.[1]?.toLowerCase() ?? null;
}

/** `true` si la URL apunta a un host gestionado de Supabase (producción). */
export function esHostProduccion(databaseUrl: string | undefined | null): boolean {
  const host = extraerHost(databaseUrl);
  if (!host) return false;
  return SUFIJOS_PRODUCCION.some((sufijo) => host.endsWith(sufijo));
}

/**
 * Comprueba que la `DATABASE_URL` no sea de producción antes de sembrar.
 * Si lo es y no se pasó `--force`, lanza `SeedEnProduccionError`.
 * Devuelve el host (o `'?'`) para poder loguearlo.
 */
export function guardaSeedProduccion(
  databaseUrl: string | undefined | null,
  opciones: { force?: boolean } = {},
): string {
  const host = extraerHost(databaseUrl) ?? '?';
  if (esHostProduccion(databaseUrl) && !opciones.force) {
    throw new SeedEnProduccionError(
      `DATABASE_URL apunta a un host de producción (${host}). ` +
        'Se cancela el sembrado. Si de verdad quieres sembrar aquí, repite con --force.',
    );
  }
  return host;
}
