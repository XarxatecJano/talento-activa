import type { Sql, ISql } from 'postgres';
import { registrarAuditoria } from './audit.js';
import type { EnviadorEmail } from '../controller/email.js';

/**
 * Ciclo de vida de la ficha del alumno sobre `Reminder_state` (Fase 3).
 *
 * El actor es **el Sistema** (job programado): al dar de alta un alumno finalizado
 * se arranca el ciclo (`crearReminderState`); cuando rellena su ficha por primera
 * vez se detiene (`reflejarFichaCompletada`); y mientras siga pendiente, un tick
 * periódico (`procesarRecordatorios`) le recuerda a los 14/21/25 días y lo marca
 * **inactivo** a los 30 si no la rellena. Un segundo paso (`procesarRecordatoriosAnuales`)
 * envía un recordatorio anual a los alumnos activos con la ficha completada.
 *
 * **Determinismo:** las funciones del tick reciben `ahora` por parámetro (nunca
 * `Date.now()` dentro) para poder testear cada hito con fechas simuladas.
 * **Idempotencia:** se guían por `recordatorios_enviados`, `estado` y `last_annual_at`,
 * de modo que ejecutar el tick N veces el mismo día no duplica correos.
 */

/** Hitos del ciclo (días desde `invited_at`) y umbral de inactivación. */
export const DIAS_HITO_1 = 14;
export const DIAS_HITO_2 = 21;
export const DIAS_HITO_3 = 25;
export const DIAS_INACTIVAR = 30;

const DIA_MS = 24 * 60 * 60 * 1000;

/** Código SQLSTATE de violación de clave foránea (Postgres). */
const FOREIGN_KEY_VIOLATION = '23503';

/**
 * Arranca el ciclo de recordatorios de un alumno recién dado de alta: crea su fila
 * `Reminder_state` (`invited_at = now()`, `estado = 'pendiente'`,
 * `recordatorios_enviados = 0`) y audita el INSERT. Idempotente: si ya existía la
 * fila (p. ej. re-alta), no la duplica (`on conflict do nothing`) ni re-audita.
 *
 * Pensada para ejecutarse dentro de la misma transacción que el alta del alumno.
 */
export async function crearReminderState(
  sql: ISql,
  studentId: string,
  idActor: string | null,
): Promise<void> {
  const filas = await sql<{ student_id: string }[]>`
    insert into "Reminder_state" (student_id, invited_at, estado, recordatorios_enviados)
    values (${studentId}, now(), 'pendiente', 0)
    on conflict (student_id) do nothing
    returning student_id
  `;
  if (filas.length === 0) return; // ya existía: nada que auditar.
  await registrarAuditoria(sql, {
    idUsuario: idActor,
    tabla: 'Reminder_state',
    idRegistro: studentId,
    operacion: 'INSERT',
    datosNuevos: { estado: 'pendiente', recordatorios_enviados: 0 },
  });
}

/**
 * Detiene el ciclo al rellenar la ficha por primera vez: marca `Reminder_state`
 * como `filled_at = now()`, `estado = 'completado'` y audita el cambio. Idempotente:
 * solo actúa sobre filas que aún no estaban completadas; si no hay fila o ya estaba
 * completada, no hace nada. Pensada para ejecutarse dentro de la transacción de
 * `actualizarFicha`.
 */
export async function reflejarFichaCompletada(
  sql: ISql,
  studentId: string,
  idActor: string | null,
): Promise<void> {
  const filas = await sql<{ student_id: string }[]>`
    update "Reminder_state"
    set filled_at = now(), estado = 'completado'
    where student_id = ${studentId} and estado <> 'completado'
    returning student_id
  `;
  if (filas.length === 0) return; // sin fila o ya completada: no-op.
  await registrarAuditoria(sql, {
    idUsuario: idActor,
    tabla: 'Reminder_state',
    idRegistro: studentId,
    operacion: 'UPDATE',
    datosNuevos: { estado: 'completado' },
  });
}

/**
 * Campos de la ficha del alumno cuyo contenido no nulo indica que **ya la rellenó**,
 * aunque `Student.filled_at` sea `null` por tratarse de un alumno legado anterior a
 * la Fase 3 (cuando `filled_at` todavía no se sellaba). Fuente de verdad única de la
 * regla "ficha con contenido" (ALTO 2): la mira tanto `tieneContenidoFicha` como el
 * SQL de `repararReminderStatesFaltantes` (que debe cubrir exactamente estos campos).
 */
export const CAMPOS_CONTENIDO_FICHA = [
  'bio',
  'cv_url',
  'foto_url',
  'consent_at',
  'linkedin',
  'github',
  'ubicacion',
  'modalidad',
  'estado_laboral',
] as const;
export type CampoContenidoFicha = (typeof CAMPOS_CONTENIDO_FICHA)[number];

/**
 * Campos de texto (columnas `text` de `Student`) de `CAMPOS_CONTENIDO_FICHA`: en ellos
 * una cadena vacía o de solo espacios NO cuenta como contenido (BAJO 1, revisión
 * 2026-12-08). El único campo no-texto es `consent_at` (`timestamptz`): su sola
 * presencia (no nulo) ya es contenido. Fuente de verdad única compartida por la función
 * pura `tieneContenidoFicha` y el predicado SQL de `repararReminderStatesFaltantes`.
 */
export const CAMPOS_TEXTO_FICHA: ReadonlySet<CampoContenidoFicha> = new Set([
  'bio',
  'cv_url',
  'foto_url',
  'linkedin',
  'github',
  'ubicacion',
  'modalidad',
  'estado_laboral',
]);

/** Campos relevantes de un `Student` para decidir si su ficha está rellena. */
export type FilaContenidoFicha = { filled_at: unknown } & Record<CampoContenidoFicha, unknown>;

/**
 * ¿La ficha del alumno tiene **contenido**? Verdadero si cualquiera de
 * `CAMPOS_CONTENIDO_FICHA` es no nulo; para los campos de texto, además, la cadena vacía
 * o de solo espacios **no** cuenta (BAJO 1: una UI que guardó `bio = ''` no debe dar por
 * rellena una ficha realmente vacía). No mira `filled_at` (es una señal aparte, ver
 * `debeRepararseCompletado`). Función pura y testeable.
 */
export function tieneContenidoFicha(fila: FilaContenidoFicha): boolean {
  return CAMPOS_CONTENIDO_FICHA.some((campo) => {
    const valor = fila[campo];
    if (valor == null) return false;
    if (typeof valor === 'string') return valor.trim().length > 0;
    return true;
  });
}

/**
 * ¿Debe la auto-reparación crear la fila ya como `completado`? Sí cuando el alumno
 * tiene `filled_at` **o** contenido en la ficha (alumno legado que la rellenó antes
 * de que `filled_at` existiera). Sin esto, el primer tick enviaría recordatorios de
 * "completa tu ficha" y, si el alta fue hace ≥30 días, lo inactivaría indebidamente
 * (hallazgo ALTO 2, revisión 2026-12-07). Función pura y testeable.
 */
export function debeRepararseCompletado(fila: FilaContenidoFicha): boolean {
  return fila.filled_at != null || tieneContenidoFicha(fila);
}

/**
 * Auto-reparación: crea la fila `Reminder_state` que falte para cualquier `Student`
 * (p. ej. alumnos dados de alta antes de la Fase 3, o un alta cuyo `crearReminderState`
 * falló fuera de la transacción). Sin esto, un alumno sin fila quedaría fuera del
 * ciclo **para siempre**. Se ejecuta al inicio del tick.
 *
 * Reglas de la fila creada:
 *  - `invited_at = Student.created_at` (arranca el reloj desde el alta).
 *  - Si el `Student` ya tenía `filled_at`, **o** su ficha ya tiene contenido
 *    (`CAMPOS_CONTENIDO_FICHA`; alumno legado que la rellenó antes de que `filled_at`
 *    existiera), nace ya `completado` con `filled_at = coalesce(filled_at, consent_at,
 *    created_at)` → no recibe recordatorios ni se inactiva (backfill del ALTO 2).
 *  - En otro caso (ficha realmente vacía), nace `pendiente` con `recordatorios_enviados = 0`.
 *
 * El predicado de "ficha con contenido" del SQL se construye desde
 * `CAMPOS_CONTENIDO_FICHA` (misma fuente de verdad que `tieneContenidoFicha`), de modo
 * que ambos no puedan divergir.
 *
 * Idempotente (`on conflict (student_id) do nothing`: solo crea las ausentes).
 * Audita cada INSERT como operación de **sistema** (`id_usuario = null`).
 *
 * @returns el número de filas creadas.
 */
export async function repararReminderStatesFaltantes(sql: Sql, _ahora: Date): Promise<number> {
  // Predicado "ficha con contenido" derivado de CAMPOS_CONTENIDO_FICHA: evita que el
  // SQL y `tieneContenidoFicha` diverjan. Se concatena con OR a `s.filled_at is not null`.
  // En los campos de texto (CAMPOS_TEXTO_FICHA) una cadena vacía o de solo blancos no
  // cuenta (`nullif(btrim(.., E' \t\n\r\f\v'), '')`), como la función pura (`trim()`):
  // `btrim` sin segundo argumento solo elimina el espacio ASCII, así que un `bio = '\t'`
  // (u otro blanco no-espacio) contaba como contenido en SQL pero no en JS (BAJO 1,
  // revisión 2026-12-09). Se iguala el set de blancos ASCII; los blancos Unicode raros
  // (NBSP, etc.) quedan como asimetría residual aceptada (la fuente de verdad sigue
  // siendo `tieneContenidoFicha`). `consent_at` (timestamptz) no admite btrim: su sola
  // presencia basta.
  const completo = CAMPOS_CONTENIDO_FICHA.reduce(
    (acc, campo) =>
      CAMPOS_TEXTO_FICHA.has(campo)
        ? sql`${acc} or nullif(btrim(s.${sql(campo)}, E' \t\n\r\f\v'), '') is not null`
        : sql`${acc} or s.${sql(campo)} is not null`,
    sql`s.filled_at is not null`,
  );
  // Reintenta ante una violación de FK (código 23503): puede ocurrir si un `Student`
  // seleccionado se borra (derecho al olvido) entre el snapshot del SELECT y el
  // INSERT. En el reintento, ese alumno ya no está en `Student` y queda excluido, así
  // que el tick no cae por una carrera de borrado concurrente.
  for (let intento = 0; ; intento++) {
    try {
      const filas = await sql<{ student_id: string; estado: string }[]>`
        insert into "Reminder_state" (student_id, invited_at, filled_at, estado, recordatorios_enviados, last_annual_at)
        select
          s.id,
          s.created_at,
          -- Backfill del sello: para una ficha ya rellena sin filled_at (alumno legado)
          -- usa consent_at o, en su defecto, created_at, para que el recordatorio anual
          -- tenga una fecha base; una ficha vacía queda con filled_at null.
          case when (${completo}) then coalesce(s.filled_at, s.consent_at, s.created_at) else null end,
          case when (${completo}) then 'completado' else 'pendiente' end,
          0, null
        from "Student" s
        where not exists (select 1 from "Reminder_state" rs where rs.student_id = s.id)
        on conflict (student_id) do nothing
        returning student_id, estado
      `;
      for (const fila of filas) {
        await registrarAuditoria(sql, {
          idUsuario: null,
          tabla: 'Reminder_state',
          idRegistro: fila.student_id,
          operacion: 'INSERT',
          datosNuevos: { estado: fila.estado, origen: 'auto-reparacion' },
        });
      }
      return filas.length;
    } catch (err) {
      const code = typeof err === 'object' && err !== null ? (err as { code?: string }).code : undefined;
      if (code === FOREIGN_KEY_VIOLATION && intento < 2) continue;
      throw err;
    }
  }
}

/** Resumen de una pasada del tick de recordatorios. */
export interface ResumenRecordatorios {
  /** Alumnos a los que se envió un recordatorio de hito (14/21/25). */
  recordados: number;
  /** Alumnos marcados inactivos por no rellenar en el plazo (≥30 días). */
  inactivados: number;
}

/** Resumen de una pasada del recordatorio anual. */
export interface ResumenAnual {
  /** Alumnos a los que se envió el recordatorio anual. */
  anuales: number;
}

/** Fila de trabajo del tick: estado del ciclo + email del alumno. */
interface FilaTick {
  student_id: string;
  email: string;
  dias: number;
  recordatorios_enviados: number;
}

/**
 * Motor de recordatorios (tick). Para cada alumno con `Reminder_state.estado =
 * 'pendiente'` y `filled_at IS NULL`, según los días transcurridos desde
 * `invited_at` hasta `ahora`:
 *
 *  - ≥14 y <21 y aún sin hito 1 → recordatorio (hito 1), `recordatorios_enviados = 1`.
 *  - ≥21 y <25 y aún sin hito 2 → recordatorio (hito 2), `= 2`.
 *  - ≥25 y <30 y aún sin hito 3 → recordatorio (hito 3), `= 3`.
 *  - ≥30 → marca el alumno **inactivo** (`Student.estado = 'inactivo'`) y
 *    `Reminder_state.estado = 'inactivo'`. Audita la inactivación.
 *
 * **Determinista:** `ahora` entra por parámetro. **Idempotente:** se guía por
 * `recordatorios_enviados` y el estado, así que ejecutarlo varias veces el mismo
 * día no reenvía el mismo hito ni re-inactiva. El envío de email NO se audita
 * (no es dato de negocio ni secreto); la inactivación sí.
 */
export async function procesarRecordatorios(
  sql: Sql,
  ahora: Date,
  enviador: EnviadorEmail,
): Promise<ResumenRecordatorios> {
  // Auto-reparación antes de procesar: ningún alumno queda fuera del ciclo.
  await repararReminderStatesFaltantes(sql, ahora);

  const filas = await sql<FilaTick[]>`
    select
      rs.student_id,
      u.email,
      floor(extract(epoch from (${ahora} - rs.invited_at)) / 86400)::int as dias,
      rs.recordatorios_enviados
    from "Reminder_state" rs
    join "Student" s on s.id = rs.student_id
    join "User" u on u.id = s.user_id
    where rs.estado = 'pendiente' and rs.filled_at is null and rs.invited_at is not null
  `;

  let recordados = 0;
  let inactivados = 0;

  for (const fila of filas) {
    if (fila.dias >= DIAS_INACTIVAR) {
      if (await inactivarPorCiclo(sql, fila.student_id, null)) inactivados++;
      continue;
    }

    const hito = hitoPendiente(fila.dias, fila.recordatorios_enviados);
    if (hito === null) continue;

    // Avance ATÓMICO y CONDICIONAL (primero el update, luego el envío best-effort).
    if (!(await avanzarHitoCondicional(sql, fila.student_id, hito))) continue;
    try {
      await enviador.enviarRecordatorio?.(fila.email, hito);
    } catch {
      /* el fallo de envío no revierte el avance del ciclo (correo perdido, no duplicado) */
    }
    recordados++;
  }

  return { recordados, inactivados };
}

/**
 * Calcula el hito a enviar según los días transcurridos y los recordatorios ya
 * enviados, o `null` si no toca ninguno (idempotencia: nunca repite un hito ya
 * cubierto). Función pura y testable. No cubre el caso ≥30 (inactivación, aparte).
 */
export function hitoPendiente(dias: number, recordatoriosEnviados: number): number | null {
  if (dias >= DIAS_HITO_3 && dias < DIAS_INACTIVAR && recordatoriosEnviados < 3) return 3;
  if (dias >= DIAS_HITO_2 && dias < DIAS_HITO_3 && recordatoriosEnviados < 2) return 2;
  if (dias >= DIAS_HITO_1 && dias < DIAS_HITO_2 && recordatoriosEnviados < 1) return 1;
  return null;
}

/**
 * Avanza el ciclo al `hito` indicado de forma ATÓMICA y CONDICIONAL: solo progresa
 * si la fila sigue siendo candidata a recibir un recordatorio. Devuelve `true` si
 * avanzó (hay que enviar el email) y `false` en caso contrario.
 *
 * El `where` protege contra dos clases de carrera entre el SELECT del tick y este
 * update: (a) `recordatorios_enviados < hito` cierra el doble envío si otra
 * ejecución concurrente ya cubrió el hito; (b) `estado = 'pendiente' and filled_at
 * is null` evita recordar a quien **completó su ficha** justo después del SELECT
 * (MEDIO 4): el UPDATE no afecta filas y no se reenvía.
 */
export async function avanzarHitoCondicional(
  sql: Sql,
  studentId: string,
  hito: number,
): Promise<boolean> {
  const avanzadas = await sql<{ student_id: string }[]>`
    update "Reminder_state" set recordatorios_enviados = ${hito}
    where student_id = ${studentId}
      and recordatorios_enviados < ${hito}
      and estado = 'pendiente'
      and filled_at is null
    returning student_id
  `;
  return avanzadas.length > 0;
}

/**
 * Marca un alumno como inactivo por vencimiento del ciclo (sin rellenar a los ≥30
 * días): `Student.estado = 'inactivo'` y `Reminder_state.estado = 'inactivo'`, en
 * una transacción, auditando el cambio de estado del alumno. Self-contained (no
 * depende de `student.ts`) para evitar dependencias circulares.
 *
 * Re-verifica dentro de la transacción (`for update`) que el ciclo sigue
 * `pendiente`: si el alumno **completó su ficha** entre el SELECT del tick y aquí
 * (MEDIO 4), aborta sin inactivar — así no se oculta del escaparate a quien acaba
 * de completar. Devuelve `true` si inactivó, `false` si abortó (completado, ya
 * inactivo o inexistente).
 */
export async function inactivarPorCiclo(
  sql: Sql,
  studentId: string,
  idActor: string | null,
): Promise<boolean> {
  return await sql.begin(async (tx) => {
    // Bloquea y re-verifica el estado del ciclo: solo se inactiva lo que sigue
    // pendiente (no un completado concurrente ni una fila ya inactivada).
    const ciclos = await tx<{ estado: string }[]>`
      select estado from "Reminder_state" where student_id = ${studentId} for update
    `;
    const ciclo = ciclos[0];
    if (!ciclo || ciclo.estado !== 'pendiente') return false;

    const previas = await tx<{ estado: string }[]>`
      select estado from "Student" where id = ${studentId} for update
    `;
    const previa = previas[0];
    if (!previa) return false;

    if (previa.estado !== 'inactivo') {
      await tx`update "Student" set estado = 'inactivo' where id = ${studentId}`;
      await registrarAuditoria(tx, {
        idUsuario: idActor,
        tabla: 'Student',
        idRegistro: studentId,
        operacion: 'UPDATE',
        datosAnteriores: { estado: previa.estado },
        datosNuevos: { estado: 'inactivo' },
      });
    }
    await tx`update "Reminder_state" set estado = 'inactivo' where student_id = ${studentId}`;
    return true;
  });
}

/** Validez del recordatorio anual (días desde el último contacto). */
export const DIAS_ANUAL = 365;

/** Fila de trabajo del recordatorio anual. */
interface FilaAnual {
  student_id: string;
  email: string;
  dias_desde_ultimo: number;
}

/**
 * Recordatorio anual de revisión de datos. A los alumnos **activos** y con la
 * ficha **completada**, si ha pasado ≥1 año desde `max(filled_at, last_annual_at)`,
 * envía `enviarRecordatorioAnual` y fija `last_annual_at = now()`.
 *
 * **Determinista** (`ahora` por parámetro) e **idempotente** (`last_annual_at`
 * evita reenviar antes de un año). El envío no se audita; la marca `last_annual_at`
 * no es dato sensible, pero no se audita por ser plomería del ciclo (coherente con
 * el resto de recordatorios: solo se audita la inactivación).
 */
export async function procesarRecordatoriosAnuales(
  sql: Sql,
  ahora: Date,
  enviador: EnviadorEmail,
): Promise<ResumenAnual> {
  const filas = await sql<FilaAnual[]>`
    select
      rs.student_id,
      u.email,
      floor(extract(epoch from (${ahora} - coalesce(rs.last_annual_at, rs.filled_at))) / 86400)::int as dias_desde_ultimo
    from "Reminder_state" rs
    join "Student" s on s.id = rs.student_id
    join "User" u on u.id = s.user_id
    where rs.estado = 'completado' and s.estado = 'activo' and rs.filled_at is not null
      and (${ahora} - coalesce(rs.last_annual_at, rs.filled_at)) >= make_interval(days => ${DIAS_ANUAL})
  `;

  let anuales = 0;
  for (const fila of filas) {
    // Marca ATÓMICA y CONDICIONAL: solo si `last_annual_at` sigue vacío o es de hace
    // ≥1 año. Si otra ejecución concurrente ya lo marcó entre el SELECT y aquí, el
    // update no afecta filas y NO se reenvía (cierra el doble envío). Marca primero,
    // envía después (best-effort): un fallo de envío es un correo perdido, no duplicado.
    const marcadas = await sql<{ student_id: string }[]>`
      update "Reminder_state" set last_annual_at = ${ahora}
      where student_id = ${fila.student_id}
        and (last_annual_at is null or last_annual_at <= ${ahora} - make_interval(days => ${DIAS_ANUAL}))
      returning student_id
    `;
    if (marcadas.length === 0) continue; // otra ejecución ya envió el anual.
    try {
      await enviador.enviarRecordatorioAnual?.(fila.email);
    } catch {
      /* el fallo de envío no revierte la marca; el próximo tick no reenviará igualmente */
    }
    anuales++;
  }

  return { anuales };
}
