/**
 * Limitador de tasa en memoria, por clave y ventana deslizante (MENOR 1, revisión
 * 2026-12-07). Frena el abuso de los endpoints públicos que envían email
 * (`/api/auth/verify/resend`, `/api/auth/password/forgot`): bombardeo del buzón de
 * un tercero, consumo de cuota del proveedor transaccional e invalidación continua
 * del enlace vigente del usuario legítimo.
 *
 * **Determinista:** el instante `ahora` (ms epoch) entra por parámetro —como en el
 * tick del ciclo de recordatorios— para poder testear sin relojes reales.
 *
 * **Alcance (decisión documentada):** es un control en **memoria por instancia**. En
 * un despliegue multi-instancia (p. ej. Vercel) cada proceso lleva su propia cuenta,
 * así que el límite efectivo global es `max × nº instancias`. Es un mínimo pragmático
 * y suficiente como primer freno; un limitador respaldado por BD puede sustituirlo
 * más adelante sin cambiar esta interfaz.
 */

/** Contrato del limitador: decide si un intento para una clave está permitido. */
export interface LimitadorTasa {
  /**
   * Registra un intento para `clave` en el instante `ahora` (ms epoch). Devuelve
   * `true` si está permitido (dentro del cupo de la ventana) o `false` si lo supera.
   * Un intento **denegado no consume cupo** (no castiga más por insistir): el bloqueo
   * expira en función de los intentos permitidos, no de los rechazados.
   */
  permite(clave: string, ahora: number): boolean;
}

/** Parámetros del limitador. */
export interface OpcionesLimitador {
  /** Máximo de intentos permitidos por clave dentro de la ventana. */
  max: number;
  /** Duración de la ventana deslizante, en milisegundos. */
  ventanaMs: number;
}

/**
 * Crea un {@link LimitadorTasa} de ventana deslizante. Guarda, por clave, las marcas
 * de tiempo de los intentos permitidos dentro de la ventana; poda las antiguas en
 * cada consulta (no crece sin límite para una clave activa).
 */
export function crearLimitadorTasa(opciones: OpcionesLimitador): LimitadorTasa {
  const { max, ventanaMs } = opciones;
  const registros = new Map<string, number[]>();
  return {
    permite(clave, ahora) {
      const desde = ahora - ventanaMs;
      const vigentes = (registros.get(clave) ?? []).filter((t) => t > desde);
      if (vigentes.length >= max) {
        registros.set(clave, vigentes); // poda; no añade el denegado (no alarga el bloqueo)
        return false;
      }
      vigentes.push(ahora);
      registros.set(clave, vigentes);
      return true;
    },
  };
}
