import type { Sql, ISql } from 'postgres';
import { insertarUsuario, normalizarEmail } from './user.js';
import type { UsuarioPublico } from './user.js';
import { hashPassword } from './password.js';
import { registrarAuditoria } from './audit.js';
import { reflejarFichaCompletada } from './recordatorios.js';
import { validarUrlOpcional } from './project.js';
import { DatosInvalidosError, EmailYaRegistradoError } from './errors.js';
import { pathBorrableSeguro, type TipoArchivo } from './storage-paths.js';

const UNIQUE_VIOLATION = '23505';
const FOREIGN_KEY_VIOLATION = '23503';

export type EstadoStudent = 'activo' | 'inactivo';

/** Proyección básica de un alumno (la ficha completa llega en T15). */
export interface Student {
  id: string;
  user_id: string;
  edition_id: string;
  nombre: string;
  estado: EstadoStudent;
}

export interface DatosNuevoAlumno {
  email: string;
  password: string;
  nombre: string;
  edition_id: string;
}

export type Modalidad = 'remoto' | 'presencial' | 'hibrido';
export type EstadoLaboral = 'buscando' | 'trabajando';

/** Ficha completa del alumno (proyección que ve su dueño). */
export interface FichaStudent {
  id: string;
  user_id: string;
  edition_id: string;
  current_company_id: string | null;
  nombre: string;
  foto_url: string | null;
  bio: string | null;
  ubicacion: string | null;
  disponibilidad_traslado: boolean;
  modalidad: Modalidad | null;
  estado_laboral: EstadoLaboral | null;
  cv_url: string | null;
  linkedin: string | null;
  github: string | null;
  consent_at: string | null;
  estado: EstadoStudent;
  privacy: Record<string, unknown>;
  filled_at: string | null;
  created_at: string;
}

/** Cambios admitidos al editar la ficha propia (todos opcionales). */
export interface CambiosFicha {
  nombre?: string;
  foto_url?: string | null;
  bio?: string | null;
  ubicacion?: string | null;
  disponibilidad_traslado?: boolean;
  modalidad?: Modalidad | null;
  estado_laboral?: EstadoLaboral | null;
  cv_url?: string | null;
  linkedin?: string | null;
  github?: string | null;
  privacy?: Record<string, unknown>;
}

/**
 * Campos de la ficha que son URLs y deben validarse como http(s) antes de
 * persistirse. Cierra el XSS almacenado señalado en la revisión 2026-12-01
 * (ALTO 1): un `javascript:`/`data:` guardado aquí se pintaría como `href`/`src`
 * en la UI de empresa y se ejecutaría en la sesión del SOCIO.
 */
export const CAMPOS_URL_FICHA = ['foto_url', 'cv_url', 'linkedin', 'github'] as const;
export type CampoUrlFicha = (typeof CAMPOS_URL_FICHA)[number];

/**
 * Valida las URLs de la ficha presentes en `cambios` (solo los campos enviados).
 * Un campo URL ausente o `null` pasa (null borra el campo); cualquier otro valor
 * debe ser una URL http(s) bien formada (ver `validarUrlOpcional`). Función pura.
 * @throws {DatosInvalidosError} si algún campo URL no es http(s).
 */
export function validarUrlsFicha(cambios: CambiosFicha): void {
  for (const campo of CAMPOS_URL_FICHA) {
    if (Object.prototype.hasOwnProperty.call(cambios, campo)) {
      validarUrlOpcional(cambios[campo]);
    }
  }
}

const PROY_FICHA = (sql: ISql) => sql`
  id, user_id, edition_id, current_company_id, nombre, foto_url, bio, ubicacion,
  disponibilidad_traslado, modalidad, estado_laboral, cv_url, linkedin, github,
  consent_at::text as consent_at, estado, privacy,
  filled_at::text as filled_at, created_at::text as created_at
`;

/** Obtiene la ficha completa de un alumno por su user_id, o `null`. */
export async function obtenerFichaPorUserId(sql: Sql, userId: string): Promise<FichaStudent | null> {
  const filas = await sql<FichaStudent[]>`
    select ${PROY_FICHA(sql)} from "Student" where user_id = ${userId}
  `;
  return filas[0] ?? null;
}

/**
 * Núcleo compartido de edición de ficha, resoluble por `user_id` (el propio
 * alumno) o por `id` de Student (el admin). Actualiza solo los campos presentes en
 * `cambios`, respeta la privacidad por campo (`privacy` jsonb) y audita el UPDATE
 * con el diff de los campos enviados. Si es la primera vez que se completa la ficha
 * (`filled_at` nulo), la sella y detiene el ciclo de recordatorios, igual tanto si
 * la rellena el alumno como el admin.
 *
 * @returns la ficha actualizada, o `null` si el alumno no existe.
 */
async function actualizarFichaInterno(
  sql: Sql,
  columna: 'user_id' | 'id',
  valor: string,
  cambios: CambiosFicha,
  idActor: string | null,
): Promise<FichaStudent | null> {
  validarUrlsFicha(cambios);
  const resultado = await sql.begin(async (tx) => {
    const previas = await tx<FichaStudent[]>`
      select ${PROY_FICHA(tx)} from "Student" where ${tx(columna)} = ${valor} for update
    `;
    const previa = previas[0];
    if (!previa) return null;

    const tiene = <K extends keyof CambiosFicha>(k: K): boolean =>
      Object.prototype.hasOwnProperty.call(cambios, k);
    const elegir = <K extends keyof FichaStudent & keyof CambiosFicha>(k: K): FichaStudent[K] =>
      (tiene(k) ? (cambios[k] as FichaStudent[K]) : previa[k]);

    const privacy = tiene('privacy') ? (cambios.privacy as Record<string, unknown>) : previa.privacy;

    await tx`
      update "Student" set
        nombre = ${elegir('nombre')},
        foto_url = ${elegir('foto_url')},
        bio = ${elegir('bio')},
        ubicacion = ${elegir('ubicacion')},
        disponibilidad_traslado = ${elegir('disponibilidad_traslado')},
        modalidad = ${elegir('modalidad')},
        estado_laboral = ${elegir('estado_laboral')},
        cv_url = ${elegir('cv_url')},
        linkedin = ${elegir('linkedin')},
        github = ${elegir('github')},
        privacy = ${tx.json(privacy as Parameters<typeof tx.json>[0])},
        -- Primera vez que se rellena la ficha: sella filled_at (parada del ciclo de
        -- recordatorios, Fase 3). coalesce => solo se sella una vez.
        filled_at = coalesce(filled_at, now())
      where id = ${previa.id}
    `;

    // Diff auditado: solo los campos enviados.
    const claves = Object.keys(cambios) as (keyof CambiosFicha)[];
    const datosAnteriores: Record<string, unknown> = {};
    const datosNuevos: Record<string, unknown> = {};
    for (const k of claves) {
      datosAnteriores[k] = (previa as unknown as Record<string, unknown>)[k];
      datosNuevos[k] = cambios[k];
    }
    await registrarAuditoria(tx, {
      idUsuario: idActor,
      tabla: 'Student',
      idRegistro: previa.id,
      operacion: 'UPDATE',
      datosAnteriores,
      datosNuevos,
    });

    // Primera vez que se rellena la ficha: refleja el completado en el ciclo de
    // recordatorios (idempotente; se audita como mutación de Reminder_state).
    if (previa.filled_at === null) {
      await reflejarFichaCompletada(tx, previa.id, idActor);
    }

    const filas = await tx<FichaStudent[]>`
      select ${PROY_FICHA(tx)} from "Student" where id = ${previa.id}
    `;
    return filas[0]!;
  });
  return (resultado as FichaStudent | null) ?? null;
}

/**
 * Actualiza la ficha propia del alumno (por `user_id`). Ver `actualizarFichaInterno`.
 * @returns la ficha actualizada, o `null` si el alumno no existe.
 */
export function actualizarFicha(
  sql: Sql,
  userId: string,
  cambios: CambiosFicha,
  idActor: string | null,
): Promise<FichaStudent | null> {
  return actualizarFichaInterno(sql, 'user_id', userId, cambios, idActor);
}

/**
 * Edita la ficha de cualquier alumno como ADMIN (por `id` de Student). Mismos
 * campos y comportamiento que la edición propia (sellado de `filled_at` y parada
 * del ciclo de recordatorios), pero el actor auditado es el admin.
 * @returns la ficha actualizada, o `null` si el alumno no existe.
 */
export function actualizarFichaComoAdmin(
  sql: Sql,
  studentId: string,
  cambios: CambiosFicha,
  idActor: string | null,
): Promise<FichaStudent | null> {
  return actualizarFichaInterno(sql, 'id', studentId, cambios, idActor);
}

/** Resuelve el `user_id` de un alumno por su `id` de Student, o `null`. */
export async function obtenerUserIdDeStudent(sql: Sql, studentId: string): Promise<string | null> {
  const filas = await sql<{ user_id: string }[]>`select user_id from "Student" where id = ${studentId}`;
  return filas[0]?.user_id ?? null;
}

/**
 * Ficha completa de un alumno para el ADMIN: la proyección interna (sin filtrado de
 * privacidad) más el email y los flags de cuenta del `User`. Lectura (no audita).
 * @returns la ficha, o `null` si el alumno no existe.
 */
export interface FichaAdmin extends FichaStudent {
  email: string;
  email_verified: boolean;
  must_change_password: boolean;
}

export async function obtenerFichaAlumnoAdmin(sql: Sql, studentId: string): Promise<FichaAdmin | null> {
  const filas = await sql<FichaAdmin[]>`
    select
      s.id, s.user_id, s.edition_id, s.current_company_id, s.nombre, s.foto_url, s.bio,
      s.ubicacion, s.disponibilidad_traslado, s.modalidad, s.estado_laboral, s.cv_url,
      s.linkedin, s.github, s.consent_at::text as consent_at, s.estado, s.privacy,
      s.filled_at::text as filled_at, s.created_at::text as created_at,
      u.email, u.email_verified, u.must_change_password
    from "Student" s join "User" u on u.id = s.user_id
    where s.id = ${studentId}
  `;
  return filas[0] ?? null;
}

/** Fila de gestión de un alumno (vista admin): identidad + estado + metadatos. */
export interface AlumnoAdmin {
  id: string;
  nombre: string;
  email: string;
  edition_id: string;
  nombre_edicion: string | null;
  estado: EstadoStudent;
  consent_at: string | null;
  filled_at: string | null;
  current_company_id: string | null;
}

/** Filtros opcionales del listado de alumnos (admin). */
export interface FiltrosAlumnoAdmin {
  /** Texto libre sobre nombre o email (case-insensitive, substring). */
  q?: string;
  /** Edición concreta (UUID). */
  edicion?: string;
}

/**
 * Lista todos los alumnos para el ADMIN (sin filtro de privacidad ni de
 * consentimiento: el admin lo ve todo), con campos de gestión. Filtros opcionales
 * por texto (`q`, sobre nombre/email) y por edición. Lectura (no audita).
 */
export async function listarAlumnosAdmin(
  sql: Sql,
  filtros: FiltrosAlumnoAdmin = {},
): Promise<AlumnoAdmin[]> {
  const q = filtros.q?.trim();
  const patron = q ? `%${q}%` : null;
  const edicion = filtros.edicion ?? null;
  return sql<AlumnoAdmin[]>`
    select s.id, s.nombre, u.email, s.edition_id, e.nombre as nombre_edicion,
           s.estado, s.consent_at::text as consent_at, s.filled_at::text as filled_at,
           s.current_company_id
    from "Student" s
    join "User" u on u.id = s.user_id
    left join "Edition" e on e.id = s.edition_id
    where ${patron ? sql`(s.nombre ilike ${patron} or u.email ilike ${patron})` : sql`true`}
      and ${edicion ? sql`s.edition_id = ${edicion}` : sql`true`}
    order by s.created_at desc
  `;
}

/**
 * ADMIN cambia el email de un alumno: valida formato y unicidad, pone
 * `email_verified=false` (hay que re-verificar), invalida los tokens de
 * verificación y de reset de contraseña previos no usados (viajaron al email
 * antiguo) y audita el cambio (email antiguo→nuevo; nunca tokens). La creación
 * del token de verificación y el envío los orquesta el controlador.
 *
 * @returns `{ userId, email }` tras el cambio, o `'sin-alumno'` si no existe.
 * @throws {DatosInvalidosError} email con formato no válido.
 * @throws {EmailYaRegistradoError} email ya en uso (anti-enumeración, 409 genérico).
 */
export async function cambiarEmailAlumno(
  sql: Sql,
  studentId: string,
  nuevoEmail: string,
  idActor: string | null,
): Promise<{ userId: string; email: string } | 'sin-alumno'> {
  const email = normalizarEmail(nuevoEmail);
  try {
    const resultado = await sql.begin(async (tx) => {
      const filas = await tx<{ user_id: string; email: string }[]>`
        select s.user_id, u.email from "Student" s join "User" u on u.id = s.user_id
        where s.id = ${studentId} for update
      `;
      const fila = filas[0];
      if (!fila) return 'sin-alumno' as const;

      await tx`update "User" set email = ${email}, email_verified = false where id = ${fila.user_id}`;
      // Invalida los tokens de verificación previos no usados (un enlace vigente a
      // la vez): el token viejo se envió al email ANTIGUO; quien controle ese buzón
      // no debe poder verificar el email nuevo. Misma regla que
      // `prepararReenvioVerificacion`. El token nuevo lo crea el controlador.
      await tx`delete from "Email_verification_token" where user_id = ${fila.user_id} and used_at is null`;
      // Invalida también los tokens de RESET de contraseña previos no usados: están
      // ligados a `user_id` (no al email), así que sobrevivirían al cambio. El token
      // viajó al email ANTIGUO; quien lo controle podría restablecer la contraseña y
      // tomar la cuenta justo tras el saneo. Mismo modelo de amenaza que arriba.
      await tx`delete from "Password_reset_token" where user_id = ${fila.user_id} and used_at is null`;
      await registrarAuditoria(tx, {
        idUsuario: idActor,
        tabla: 'User',
        idRegistro: fila.user_id,
        operacion: 'UPDATE',
        datosAnteriores: { email: fila.email },
        datosNuevos: { email, email_verified: false },
      });
      return { userId: fila.user_id, email };
    });
    return resultado as { userId: string; email: string } | 'sin-alumno';
  } catch (err) {
    if (codigo(err) === UNIQUE_VIOLATION) throw new EmailYaRegistradoError();
    throw err;
  }
}

/**
 * ADMIN fija una nueva contraseña a un alumno: valida la longitud, la hashea
 * (Argon2id) y pone `must_change_password=true` (el alumno la cambia en su primer
 * acceso). Audita el cambio SIN el hash (invariante de seguridad).
 *
 * @returns `'ok'` si se cambió; `'sin-alumno'` si el alumno no existe.
 * @throws {DatosInvalidosError} si la contraseña está fuera de rango (12–256).
 */
export async function cambiarPasswordAlumno(
  sql: Sql,
  studentId: string,
  nuevaPassword: string,
  idActor: string | null,
): Promise<'ok' | 'sin-alumno'> {
  const nuevoHash = await hashPassword(nuevaPassword); // valida longitud antes de tocar la BD
  return await sql.begin(async (tx) => {
    const filas = await tx<{ user_id: string }[]>`
      select user_id from "Student" where id = ${studentId} for update
    `;
    const fila = filas[0];
    if (!fila) return 'sin-alumno' as const;

    await tx`
      update "User" set password_hash = ${nuevoHash}, must_change_password = true where id = ${fila.user_id}
    `;
    // Cierra TODAS las sesiones del alumno: el reseteo por el admin atiende cuentas
    // comprometidas, así que no hay "sesión actual" que conservar (como en
    // `restablecerPassword`). Sin auditar (plomería de auth, decisión 2026-11-26).
    await tx`delete from "Session" where user_id = ${fila.user_id}`;
    // Cuenta posiblemente comprometida: ningún enlace de reset pendiente debe
    // sobrevivir al saneo (sigue ligado a `user_id`, no al email).
    await tx`delete from "Password_reset_token" where user_id = ${fila.user_id} and used_at is null`;
    await registrarAuditoria(tx, {
      idUsuario: idActor,
      tabla: 'User',
      idRegistro: fila.user_id,
      operacion: 'UPDATE',
      // NUNCA el hash ni la contraseña en claro.
      datosNuevos: { password_cambiada: true, must_change_password: true },
    });
    return 'ok' as const;
  });
}

/**
 * Registra el consentimiento explícito del alumno para publicar sus datos (RGPD):
 * fija `consent_at` si aún no constaba y audita el cambio. Idempotente (conserva
 * la fecha del primer consentimiento). Sin consentimiento, el alumno no es
 * consultable por empresas (ver `obtenerAlumnoPublico`).
 *
 * @returns la ficha actualizada, o `null` si el alumno no existe.
 */
export async function registrarConsentimiento(
  sql: Sql,
  userId: string,
  idActor: string | null,
): Promise<FichaStudent | null> {
  const resultado = await sql.begin(async (tx) => {
    const previas = await tx<FichaStudent[]>`
      select ${PROY_FICHA(tx)} from "Student" where user_id = ${userId} for update
    `;
    const previa = previas[0];
    if (!previa) return null;
    if (previa.consent_at !== null) return previa; // ya consintió: idempotente.

    const filas = await tx<FichaStudent[]>`
      update "Student" set consent_at = now() where user_id = ${userId}
      returning ${PROY_FICHA(tx)}
    `;
    const actualizada = filas[0]!;
    await registrarAuditoria(tx, {
      idUsuario: idActor,
      tabla: 'Student',
      idRegistro: previa.id,
      operacion: 'UPDATE',
      datosAnteriores: { consent_at: previa.consent_at },
      datosNuevos: { consent_at: actualizada.consent_at },
    });
    return actualizada;
  });
  return (resultado as FichaStudent | null) ?? null;
}

async function cambiarEstadoInterno(
  sql: Sql,
  columna: 'id' | 'user_id',
  valor: string,
  estado: EstadoStudent,
  idActor: string | null,
): Promise<Student | null> {
  const resultado = await sql.begin(async (tx) => {
    const previas = await tx<{ id: string; estado: EstadoStudent }[]>`
      select id, estado from "Student" where ${tx(columna)} = ${valor} for update
    `;
    const previa = previas[0];
    if (!previa) return null;

    const filas = await tx<Student[]>`
      update "Student" set estado = ${estado} where id = ${previa.id}
      returning id, user_id, edition_id, nombre, estado
    `;
    await registrarAuditoria(tx, {
      idUsuario: idActor,
      tabla: 'Student',
      idRegistro: previa.id,
      operacion: 'UPDATE',
      datosAnteriores: { estado: previa.estado },
      datosNuevos: { estado },
    });
    return filas[0]!;
  });
  return (resultado as Student | null) ?? null;
}

/** Cambia el estado de un alumno por su user_id (uso: el propio alumno). */
export function cambiarEstadoPorUserId(
  sql: Sql,
  userId: string,
  estado: EstadoStudent,
  idActor: string | null,
): Promise<Student | null> {
  return cambiarEstadoInterno(sql, 'user_id', userId, estado, idActor);
}

/** Cambia el estado de un alumno por su id de Student (uso: admin). */
export function cambiarEstadoAlumno(
  sql: Sql,
  studentId: string,
  estado: EstadoStudent,
  idActor: string | null,
): Promise<Student | null> {
  return cambiarEstadoInterno(sql, 'id', studentId, estado, idActor);
}

/**
 * Resultado del derecho al olvido. `borrado` indica si existía el alumno; `urls`
 * reúne las URLs de sus archivos de Storage (foto, CV, miniaturas de proyectos) que
 * el controlador debe limpiar **best-effort** tras el borrado en cascada de BD (ver
 * `barrerArchivos`): en buckets públicos, un objeto no borrado seguiría accesible por
 * su URL, un incumplimiento del derecho al olvido (ALTO 1, revisión 2026-12-07).
 */
export interface ResultadoOlvido {
  borrado: boolean;
  urls: string[];
}

/**
 * Filtra las URLs de archivos de un alumno (foto, CV, miniaturas de proyectos) para
 * el barrido del derecho al olvido, quedándose SOLO con las que apuntan a objetos de
 * Storage **propiedad del alumno** (`ownerId` == segmento de dueño del path).
 *
 * Cierra el borrado cruzado (MEDIO 1, revisión 2026-12-08): `foto_url`, `cv_url` y
 * `thumbnail_url` admiten por diseño URLs http(s) pegadas a mano (`CAMPOS_URL_FICHA`
 * solo valida el esquema; convive con la subida por proxy, T32). Sin este filtro, un
 * alumno podría pegar la URL pública del objeto de OTRO alumno (buckets públicos) y,
 * al ejercer su olvido, provocar el borrado del archivo ajeno. Reutiliza
 * `pathBorrableSeguro` — la misma defensa que el borrado al reemplazar (T21) — que
 * exige bucket del tipo, dueño exacto y nombre de objeto válido (sin traversal).
 * Función pura y testeable; no borra nada (eso lo hace `barrerArchivos`).
 */
export function urlsPropiasParaOlvido(
  ownerId: string,
  fotoUrl: string | null | undefined,
  cvUrl: string | null | undefined,
  thumbnails: ReadonlyArray<string | null | undefined>,
): string[] {
  const candidatos: Array<{ url: string | null | undefined; tipo: TipoArchivo }> = [
    { url: fotoUrl, tipo: 'foto' },
    { url: cvUrl, tipo: 'cv' },
    ...thumbnails.map((url) => ({ url, tipo: 'miniatura' as TipoArchivo })),
  ];
  const propias: string[] = [];
  for (const { url, tipo } of candidatos) {
    if (typeof url === 'string' && url.length > 0 && pathBorrableSeguro(url, ownerId, tipo) !== null) {
      propias.push(url);
    }
  }
  return propias;
}

async function borrarAlumnoInterno(
  sql: Sql,
  columna: 'id' | 'user_id',
  valor: string,
  idActor: string | null,
): Promise<ResultadoOlvido> {
  const resultado = await sql.begin(async (tx) => {
    const previas = await tx<{ id: string; user_id: string; nombre: string; edition_id: string; estado: EstadoStudent; foto_url: string | null; cv_url: string | null }[]>`
      select id, user_id, nombre, edition_id, estado, foto_url, cv_url from "Student"
      where ${tx(columna)} = ${valor} for update
    `;
    const previa = previas[0];
    if (!previa) return { borrado: false, urls: [] };

    // Reúne las URLs de archivos a limpiar del Storage ANTES de borrar (snapshot
    // atómico): foto y CV del alumno + miniaturas de sus proyectos. Se filtran a
    // objetos del PROPIO alumno (`previa.user_id`): los campos de URL admiten valores
    // pegados a mano, así que una URL ajena no debe arrastrar el objeto de otro al
    // barrido del olvido (MEDIO 1, revisión 2026-12-08).
    const minis = await tx<{ thumbnail_url: string | null }[]>`
      select thumbnail_url from "Project" where student_id = ${previa.id}
    `;
    const urls = urlsPropiasParaOlvido(
      previa.user_id,
      previa.foto_url,
      previa.cv_url,
      minis.map((m) => m.thumbnail_url),
    );

    // Audita el borrado (snapshot sin datos sensibles) antes de eliminar.
    await registrarAuditoria(tx, {
      idUsuario: idActor,
      tabla: 'Student',
      idRegistro: previa.id,
      operacion: 'DELETE',
      datosAnteriores: { nombre: previa.nombre, edition_id: previa.edition_id, estado: previa.estado },
    });

    // Borrar el usuario arrastra en cascada Student y todos sus datos
    // (proyectos, skills, idiomas, bookmarks, Reminder_state, sesiones, tokens).
    await tx`delete from "User" where id = ${previa.user_id}`;
    return { borrado: true, urls };
  });
  return resultado as ResultadoOlvido;
}

/** Derecho al olvido: borra al alumno y todos sus datos por su user_id (uso: el propio alumno). */
export function borrarAlumnoPorUserId(sql: Sql, userId: string, idActor: string | null): Promise<ResultadoOlvido> {
  return borrarAlumnoInterno(sql, 'user_id', userId, idActor);
}

/** Derecho al olvido: borra al alumno y todos sus datos por su id de Student (uso: admin). */
export function borrarAlumnoPorId(sql: Sql, studentId: string, idActor: string | null): Promise<ResultadoOlvido> {
  return borrarAlumnoInterno(sql, 'id', studentId, idActor);
}

/**
 * Forma de `Student.privacy` (jsonb): visibilidad **por campo**. Un campo es
 * visible por defecto; solo se oculta de la proyección pública si su entrada es
 * exactamente `false` (ver `campoVisible`). Se admite cualquier jsonb por
 * compatibilidad; los valores que no sean `false` no ocultan.
 *
 * Claves reconocidas: los campos de `CAMPOS_PRIVABLES`, `email` (contacto por
 * revelación) y `empleo` (OBS 5; oculta al alumno de la sección "alumnos en
 * empresas socias"). `empleo` no es una columna de la proyección pública: se
 * aplica en `listarAlumnosEnEmpresasSocias` (ver `src/model/empleo.ts`).
 */
export type Privacy = Record<string, unknown>;

/**
 * Campos de la proyección pública sujetos a privacidad por campo. La identidad
 * (`id`, `edition_id`, `nombre`) siempre es visible: una card del escaparate
 * necesita al menos identificar al alumno.
 */
export const CAMPOS_PRIVABLES = [
  'foto_url',
  'bio',
  'ubicacion',
  'disponibilidad_traslado',
  'modalidad',
  'estado_laboral',
  'cv_url',
  'linkedin',
  'github',
] as const;
export type CampoPrivable = (typeof CAMPOS_PRIVABLES)[number];

/**
 * Regla de visibilidad por campo: un campo es visible salvo que su entrada en
 * `privacy` sea exactamente el booleano `false`. Cualquier otro valor (ausente,
 * `true`, string heredado…) se considera visible.
 */
export function campoVisible(privacy: Privacy | null | undefined, campo: string): boolean {
  return !privacy || privacy[campo] !== false;
}

/** Proyección pública de un alumno para empresas (sin email ni privacy). Los
 * campos sujetos a privacidad son opcionales: se omiten si están marcados como
 * privados. */
export interface AlumnoPublico {
  id: string;
  edition_id: string;
  nombre: string;
  foto_url?: string | null;
  bio?: string | null;
  ubicacion?: string | null;
  disponibilidad_traslado?: boolean;
  modalidad?: Modalidad | null;
  estado_laboral?: EstadoLaboral | null;
  cv_url?: string | null;
  linkedin?: string | null;
  github?: string | null;
}

/** Fila completa relevante para la proyección pública (identidad + campos
 * privables + `privacy`). */
export interface FilaPublica {
  id: string;
  edition_id: string;
  nombre: string;
  foto_url: string | null;
  bio: string | null;
  ubicacion: string | null;
  disponibilidad_traslado: boolean;
  modalidad: Modalidad | null;
  estado_laboral: EstadoLaboral | null;
  cv_url: string | null;
  linkedin: string | null;
  github: string | null;
  privacy: Privacy;
}

/**
 * Construye la proyección pública de un alumno aplicando la privacidad por campo:
 * la identidad siempre va; cada campo privable se incluye solo si es visible
 * (`privacy[campo] !== false`). Función pura y reutilizable por los listados del
 * escaparate (T24/T25/T27).
 */
export function proyectarAlumnoPublico(fila: FilaPublica): AlumnoPublico {
  const pub: AlumnoPublico = {
    id: fila.id,
    edition_id: fila.edition_id,
    nombre: fila.nombre,
  };
  const destino = pub as unknown as Record<string, unknown>;
  for (const campo of CAMPOS_PRIVABLES) {
    if (campoVisible(fila.privacy, campo)) {
      destino[campo] = (fila as unknown as Record<string, unknown>)[campo];
    }
  }
  return pub;
}

/**
 * Obtiene la proyección pública de un alumno para una empresa. Enforcement: solo
 * devuelve alumnos **activos** y **con consentimiento** (`consent_at` no nulo);
 * un alumno inactivo o sin consentir no es consultable (→ `null`). Aplica además
 * el **filtrado por campo** según `Student.privacy` (ver `proyectarAlumnoPublico`).
 */
export async function obtenerAlumnoPublico(sql: Sql, studentId: string): Promise<AlumnoPublico | null> {
  const filas = await sql<FilaPublica[]>`
    select id, edition_id, nombre, foto_url, bio, ubicacion, disponibilidad_traslado,
           modalidad, estado_laboral, cv_url, linkedin, github, privacy
    from "Student" where id = ${studentId} and estado = 'activo' and consent_at is not null
  `;
  const fila = filas[0];
  return fila ? proyectarAlumnoPublico(fila) : null;
}

/**
 * Proyección pública de un alumno con el **contacto** revelado (T27). Extiende la
 * card pública con el email de contacto, que solo está presente cuando el alumno
 * no lo marcó privado (`privacy.email !== false`). "Contacto por revelación": el
 * email se expone a la empresa según el consentimiento y la privacidad del alumno.
 */
export interface AlumnoPublicoConContacto extends AlumnoPublico {
  email?: string;
}

/**
 * Construye la proyección pública con contacto: la card pública (privacidad por
 * campo aplicada, ver `proyectarAlumnoPublico`) más el email, revelado solo si el
 * campo `email` es visible en `privacy` (`!== false`). Función pura y testable.
 */
export function proyectarAlumnoConContacto(
  fila: FilaPublica,
  email: string,
): AlumnoPublicoConContacto {
  const pub = proyectarAlumnoPublico(fila) as AlumnoPublicoConContacto;
  if (campoVisible(fila.privacy, 'email')) pub.email = email;
  return pub;
}

/**
 * Ficha pública completa de un alumno para una empresa, **con el email de
 * contacto** (T27). Enforcement idéntico a `obtenerAlumnoPublico`: solo alumnos
 * **activos** y **con consentimiento** son consultables (→ `null` en otro caso).
 * El email (de la tabla `User`) se incluye solo si el alumno no lo marcó privado
 * (`privacy.email !== false`); el resto de campos respeta la privacidad por campo.
 */
export async function obtenerAlumnoPublicoConContacto(
  sql: Sql,
  studentId: string,
): Promise<AlumnoPublicoConContacto | null> {
  const filas = await sql<(FilaPublica & { email: string })[]>`
    select s.id, s.edition_id, s.nombre, s.foto_url, s.bio, s.ubicacion,
           s.disponibilidad_traslado, s.modalidad, s.estado_laboral, s.cv_url,
           s.linkedin, s.github, s.privacy, u.email
    from "Student" s join "User" u on u.id = s.user_id
    where s.id = ${studentId} and s.estado = 'activo' and s.consent_at is not null
  `;
  const fila = filas[0];
  return fila ? proyectarAlumnoConContacto(fila, fila.email) : null;
}

function codigo(err: unknown): string | undefined {
  return typeof err === 'object' && err !== null ? (err as { code?: string }).code : undefined;
}

/**
 * Alta de un alumno finalizado: crea el usuario (rol ALUMNO) y su ficha Student
 * asociada a una edición, de forma atómica (una transacción), auditando ambos
 * INSERT. El Student nace 'inactivo' (no consultable por empresas hasta activar).
 *
 * @throws {DatosInvalidosError} datos inválidos o edición inexistente.
 * @throws {EmailYaRegistradoError} email ya registrado.
 */
export async function crearAlumno(
  sql: Sql,
  datos: DatosNuevoAlumno,
  idActor: string | null,
): Promise<{ usuario: UsuarioPublico; student: Student }> {
  const nombre = datos.nombre.trim();
  if (nombre.length === 0) throw new DatosInvalidosError('El nombre del alumno es obligatorio.');

  try {
    const resultado = await sql.begin(async (tx) => {
      const usuario = await insertarUsuario(
        tx,
        { email: datos.email, password: datos.password, rol: 'ALUMNO' },
        idActor,
      );
      const filas = await tx<Student[]>`
        insert into "Student" (user_id, edition_id, nombre)
        values (${usuario.id}, ${datos.edition_id}, ${nombre})
        returning id, user_id, edition_id, nombre, estado
      `;
      const student = filas[0]!;
      await registrarAuditoria(tx, {
        idUsuario: idActor,
        tabla: 'Student',
        idRegistro: student.id,
        operacion: 'INSERT',
        datosNuevos: {
          user_id: student.user_id,
          edition_id: student.edition_id,
          nombre: student.nombre,
          estado: student.estado,
        },
      });
      return { usuario, student };
    });
    return resultado as { usuario: UsuarioPublico; student: Student };
  } catch (err) {
    if (codigo(err) === UNIQUE_VIOLATION) throw new EmailYaRegistradoError();
    if (codigo(err) === FOREIGN_KEY_VIOLATION) {
      throw new DatosInvalidosError('La edición indicada no existe.');
    }
    throw err;
  }
}
