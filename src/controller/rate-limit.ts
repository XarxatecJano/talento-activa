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
  /**
   * Número de claves con marcas en memoria. Diagnóstico/observabilidad de la poda
   * global (MENOR 1, revisión 2026-12-09): permite comprobar que el mapa no crece
   * sin límite en un proceso de larga vida.
   */
  tamano(): number;
  /**
   * Nº acumulado de claves **nuevas** rechazadas por saturación (política `'denegar'`:
   * el mapa seguía lleno de claves activas tras podar). Observabilidad del estado
   * degradado (BAJO 2, revisión 2026-12-11): distingue "denegado por cupo" de
   * "denegado por saturación" y permite detectar un ataque sostenido que, en los
   * endpoints de email, deja a usuarios legítimos nuevos sin su correo. Siempre 0 con
   * la política por defecto (`'permitir'`).
   */
  denegadasPorSaturacion(): number;
}

/** Parámetros del limitador. */
export interface OpcionesLimitador {
  /** Máximo de intentos permitidos por clave dentro de la ventana. */
  max: number;
  /** Duración de la ventana deslizante, en milisegundos. */
  ventanaMs: number;
  /**
   * Tope de claves en memoria a partir del cual, antes de crear una clave nueva, se
   * barren las inactivas (sin marcas vigentes). Evita el crecimiento ilimitado del
   * mapa en un proceso de larga vida (MENOR 1, revisión 2026-12-09). Por defecto 10.000.
   */
  maxClaves?: number;
  /**
   * Qué hacer cuando, tras podar, el mapa sigue en `maxClaves` porque todas las claves
   * están **activas** (MENOR 1, revisión 2026-12-10):
   *
   *  - `'permitir'` (por defecto): inserta la clave nueva igualmente (comportamiento
   *    histórico; el mapa puede crecer bajo un flujo de claves activas fabricadas).
   *  - `'denegar'`: rechaza la clave nueva (**fail-closed**) sin insertarla, de modo
   *    que el mapa queda acotado en `maxClaves` y la poda O(n) deja de crecer. Pensado
   *    para endpoints públicos que ya responden de forma genérica sin enviar email
   *    (`/forgot`, `/resend`): denegar la cuenta de una clave nueva no revela nada ni
   *    rompe la anti-enumeración, y acota memoria/CPU frente a un atacante que fabrica
   *    claves `ip:email` a voluntad. Una clave **existente** dentro de su cupo nunca se
   *    deniega por este motivo (solo afecta a la creación de claves nuevas).
   */
  politicaSaturacion?: 'permitir' | 'denegar';
  /**
   * Intervalo mínimo (ms) entre avisos por `console.warn` cuando se deniega por
   * saturación, para no amplificar el log bajo un ataque sostenido (BAJO 2, revisión
   * 2026-12-11). Por defecto 60.000 (1 min). Solo aplica con `politicaSaturacion:
   * 'denegar'`; el contador `denegadasPorSaturacion()` cuenta todas, avise o no.
   */
  intervaloAvisoSaturacionMs?: number;
}

/**
 * Estrategia de confianza para derivar la IP (BAJO 1, revisión 2026-12-10):
 *
 *  - `'x-real-ip'` (por defecto): prefiere `x-real-ip` (valor único que fija el proxy
 *    propio / la plataforma) y, si falta, el último salto de `x-forwarded-for`.
 *  - `'xff-last'`: ignora `x-real-ip` y usa siempre el último salto de
 *    `x-forwarded-for`. Para despliegues donde el borde NO controla `x-real-ip`.
 */
export type EstrategiaIp = 'x-real-ip' | 'xff-last';

/** Opciones de {@link ipParaLimite}. */
export interface OpcionesIpLimite {
  /** Cabecera de confianza. Por defecto `'x-real-ip'` (comportamiento histórico). */
  estrategiaIp?: EstrategiaIp;
}

/**
 * Parsea el valor de la variable de entorno `RATE_LIMIT_IP_HEADER` en una
 * {@link EstrategiaIp}, **fallando alto** ante un valor no reconocido (BAJO 1,
 * revisión 2026-12-11).
 *
 * Quien configura esta variable lo hace porque su proxy **no** controla `x-real-ip`.
 * Si una errata (`XFF-LAST`, `xff_last`, `xfflast`…) degradara en silencio a la
 * estrategia por defecto (confiar en `x-real-ip`), se reactivaría exactamente la
 * vulnerabilidad que la variable existe para cerrar, sin que nada lo delate: el
 * servicio arrancaría y funcionaría. En configuración de seguridad, un valor no
 * reconocido debe lanzar un error de arranque, no degradar en silencio.
 *
 *  - sin definir (`undefined`/`null`) o vacío → `'x-real-ip'` (defecto histórico).
 *  - `'xff-last'` / `'x-real-ip'` (normalizados con trim + lowercase) → esa estrategia.
 *  - cualquier otro valor → lanza `Error` de configuración.
 */
export function parsearEstrategiaIp(valor: string | undefined | null): EstrategiaIp {
  if (valor == null) return 'x-real-ip';
  const norm = valor.trim().toLowerCase();
  if (norm === '') return 'x-real-ip';
  if (norm === 'xff-last') return 'xff-last';
  if (norm === 'x-real-ip') return 'x-real-ip';
  throw new Error(
    `RATE_LIMIT_IP_HEADER no válido: ${JSON.stringify(valor)}. ` +
      `Valores admitidos: 'x-real-ip' | 'xff-last'.`,
  );
}

/**
 * Deriva la IP usada como clave de limitación a partir de cabeceras **de confianza**
 * (MENOR 1, revisión 2026-12-09; estrategia configurable en BAJO 1, revisión 2026-12-10).
 *
 * El primer salto de `x-forwarded-for` lo controla el cliente (detrás de un proxy que
 * **añade** en vez de sobrescribir, rotar valores falsos regeneraría la clave y
 * anularía el límite). Por eso nunca se usa el primero: se toma el **último** salto no
 * vacío de `x-forwarded-for` (el que añade el proxy más cercano). Con la estrategia por
 * defecto, además, se prefiere `x-real-ip` (valor único que pone el proxy propio / la
 * plataforma) cuando existe. Sin nada utilizable, el centinela `sin-ip` (tests o
 * invocación directa).
 *
 * **Supuesto de despliegue (estrategia por defecto):** el servicio corre detrás de un
 * proxy de confianza que sobrescribe `x-forwarded-for` o le añade la IP real del cliente
 * al final (y/o fija `x-real-ip`). Donde el borde **no** fije ni elimine `x-real-ip` (y
 * el cliente podría enviarla a voluntad), usar la estrategia `'xff-last'` para no confiar
 * en una cabecera que el proxy no controla. En despliegues con cabecera específica (p.
 * ej. `x-vercel-forwarded-for`) basta con mapearla a `xRealIp` en el controlador.
 */
export function ipParaLimite(
  headers: {
    xForwardedFor?: string | null;
    xRealIp?: string | null;
  },
  opciones?: OpcionesIpLimite,
): string {
  const confiarXRealIp = opciones?.estrategiaIp !== 'xff-last'; // defecto seguro: cualquier valor != 'xff-last'
  const real = headers.xRealIp?.trim();
  if (confiarXRealIp && real) return real;
  const saltos = (headers.xForwardedFor ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return saltos.at(-1) ?? 'sin-ip';
}

/**
 * Crea un {@link LimitadorTasa} de ventana deslizante. Guarda, por clave, las marcas
 * de tiempo de los intentos permitidos dentro de la ventana; poda las antiguas en
 * cada consulta (no crece sin límite para una clave activa).
 */
export function crearLimitadorTasa(opciones: OpcionesLimitador): LimitadorTasa {
  const { max, ventanaMs } = opciones;
  const maxClaves = opciones.maxClaves ?? 10_000;
  const politicaSaturacion = opciones.politicaSaturacion ?? 'permitir';
  const intervaloAvisoSaturacionMs = opciones.intervaloAvisoSaturacionMs ?? 60_000;
  const registros = new Map<string, number[]>();
  // Observabilidad de la saturación (BAJO 2, revisión 2026-12-11): contador acumulado
  // y marca del último aviso logueado, para throttlear `console.warn` por `ahora`.
  let denegadasSaturacion = 0;
  let ultimoAvisoSaturacion = -Infinity;

  /**
   * Poda global barata (MENOR 1, revisión 2026-12-09): recorre el mapa y elimina las
   * claves sin marcas vigentes en la ventana (las demás quedan ya recortadas). Se
   * invoca solo al rozar `maxClaves`, así que su coste O(n) queda amortizado.
   */
  const podarInactivas = (ahora: number) => {
    const desde = ahora - ventanaMs;
    for (const [clave, marcas] of registros) {
      const vigentes = marcas.filter((t) => t > desde);
      if (vigentes.length === 0) registros.delete(clave);
      else registros.set(clave, vigentes);
    }
  };

  return {
    permite(clave, ahora) {
      const desde = ahora - ventanaMs;
      const vigentes = (registros.get(clave) ?? []).filter((t) => t > desde);
      if (vigentes.length >= max) {
        registros.set(clave, vigentes); // poda; no añade el denegado (no alarga el bloqueo)
        return false;
      }
      // Antes de crear una clave NUEVA, si el mapa roza el tope barre las inactivas
      // para no acumular entradas para siempre en un proceso de larga vida.
      if (!registros.has(clave) && registros.size >= maxClaves) {
        podarInactivas(ahora);
        // Si tras podar el mapa sigue lleno (todas las claves activas) y la política es
        // fail-closed, se rechaza la clave nueva sin insertarla: acota el mapa en
        // `maxClaves` y evita que la poda O(n) crezca petición a petición (MENOR 1,
        // revisión 2026-12-10). No afecta a claves ya existentes (gestionadas arriba).
        if (politicaSaturacion === 'denegar' && registros.size >= maxClaves) {
          denegadasSaturacion += 1;
          // Deja rastro en el log, pero con throttle para no amplificarlo bajo un
          // ataque sostenido (BAJO 2, revisión 2026-12-11). No incluye la clave
          // (contiene email/IP): solo el tamaño del mapa y el acumulado.
          if (ahora - ultimoAvisoSaturacion >= intervaloAvisoSaturacionMs) {
            ultimoAvisoSaturacion = ahora;
            console.warn(
              `[rate-limit] denegación por saturación: mapa en ${registros.size}/${maxClaves} claves activas; ` +
                `acumulado ${denegadasSaturacion}. Posible abuso de claves nuevas.`,
            );
          }
          return false;
        }
      }
      vigentes.push(ahora);
      registros.set(clave, vigentes);
      return true;
    },
    tamano() {
      return registros.size;
    },
    denegadasPorSaturacion() {
      return denegadasSaturacion;
    },
  };
}
