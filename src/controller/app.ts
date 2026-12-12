import { Hono } from 'hono';
import type { Context } from 'hono';
import type { Sql } from 'postgres';
import { autenticar } from './auth.js';
import { crearSesion, eliminarSesionPorToken, hashToken } from '../model/session.js';
import { obtenerUsuarioPublico, crearUsuario, cambiarPassword, esRol, estaEmailVerificado } from '../model/user.js';
import { crearTokenVerificacion, verificarEmail, prepararReenvioVerificacion } from '../model/email_verification.js';
import { crearSolicitudReset, restablecerPassword } from '../model/password_reset.js';
import { crearEdicion, listarEdiciones, obtenerEdicion, cerrarEdicion, actualizarEdicion } from '../model/edition.js';
import type { CambiosEdicion } from '../model/edition.js';
import {
  crearAlumno,
  obtenerFichaPorUserId,
  actualizarFicha,
  actualizarFichaComoAdmin,
  cambiarEstadoPorUserId,
  cambiarEstadoAlumno,
  obtenerAlumnoPublico,
  obtenerAlumnoPublicoConContacto,
  obtenerFichaAlumnoAdmin,
  obtenerUserIdDeStudent,
  listarAlumnosAdmin,
  cambiarEmailAlumno,
  cambiarPasswordAlumno,
  borrarAlumnoPorUserId,
  borrarAlumnoPorId,
  registrarConsentimiento,
} from '../model/student.js';
import type { CambiosFicha, EstadoStudent } from '../model/student.js';
import { crearEmpresa, listarEmpresas, obtenerEmpresa, actualizarEmpresa, invitarSocio, listarSociosDeEmpresa } from '../model/company.js';
import type { CambiosEmpresa } from '../model/company.js';
import {
  listarEscaparate,
  obtenerEdicionEscaparate,
  listarProyectosEscaparate,
  listarAlumnosEscaparate,
} from '../model/escaparate.js';
import type { FiltrosAlumno } from '../model/escaparate.js';
import {
  obtenerEmpresaDeUsuario,
  guardarBookmark,
  quitarBookmark,
  listarBookmarks,
} from '../model/bookmark.js';
import {
  asignarEmpresaActual,
  quitarEmpresaActual,
  listarAlumnosEnEmpresasSocias,
} from '../model/empleo.js';
import {
  crearProyecto,
  listarProyectosPorUserId,
  actualizarProyecto,
  borrarProyecto,
} from '../model/project.js';
import type { CambiosProyecto } from '../model/project.js';
import {
  SKILL_CFG,
  LANGUAGE_CFG,
  crearItemCatalogo,
  listarCatalogo,
  asociarAlumno,
  desasociarAlumno,
  listarAsociacionesAlumno,
  renombrarItemCatalogo,
  borrarItemCatalogoEnCascada,
  type CatalogoConfig,
} from '../model/catalog.js';
import { DatosInvalidosError, EmailYaRegistradoError, RecursoDuplicadoError } from '../model/errors.js';
import { construirCookieSesion, construirCookieBorrado, leerTokenCookie } from './cookie.js';
import { requiereAuth, requiereRol, requiereEmailVerificado, type AppEnv } from './middleware.js';
import { cabecerasSeguridad } from './security-headers.js';
import { esUuid, uuidParam } from './validacion.js';

/**
 * Valida el body de edición de ficha y devuelve los cambios admitidos, o `null`
 * si algún campo presente es inválido o no hay ningún campo editable.
 */
function parsearCambiosFicha(body: unknown): CambiosFicha | null {
  if (typeof body !== 'object' || body === null) return null;
  const b = body as Record<string, unknown>;
  const cambios: CambiosFicha = {};
  const esStrONull = (v: unknown) => v === null || typeof v === 'string';

  if ('nombre' in b) {
    if (typeof b.nombre !== 'string' || b.nombre.trim() === '') return null;
    cambios.nombre = b.nombre;
  }
  for (const k of ['foto_url', 'bio', 'ubicacion', 'cv_url', 'linkedin', 'github'] as const) {
    if (k in b) {
      if (!esStrONull(b[k])) return null;
      cambios[k] = b[k] as string | null;
    }
  }
  if ('disponibilidad_traslado' in b) {
    if (typeof b.disponibilidad_traslado !== 'boolean') return null;
    cambios.disponibilidad_traslado = b.disponibilidad_traslado;
  }
  if ('modalidad' in b) {
    if (b.modalidad !== null && !['remoto', 'presencial', 'hibrido'].includes(b.modalidad as string)) return null;
    cambios.modalidad = b.modalidad as CambiosFicha['modalidad'];
  }
  if ('estado_laboral' in b) {
    if (b.estado_laboral !== null && !['buscando', 'trabajando'].includes(b.estado_laboral as string)) return null;
    cambios.estado_laboral = b.estado_laboral as CambiosFicha['estado_laboral'];
  }
  if ('privacy' in b) {
    if (typeof b.privacy !== 'object' || b.privacy === null || Array.isArray(b.privacy)) return null;
    cambios.privacy = b.privacy as Record<string, unknown>;
  }

  return Object.keys(cambios).length > 0 ? cambios : null;
}

/**
 * Valida el body de edición de una edición y devuelve los cambios admitidos, o
 * `null` si algún campo presente tiene el tipo incorrecto o no hay ninguno. Las
 * reglas de dominio (año razonable, fechas ISO, estado del enum) las valida el
 * modelo `actualizarEdicion` y se traducen a 400.
 */
function parsearCambiosEdicion(body: unknown): CambiosEdicion | null {
  if (typeof body !== 'object' || body === null) return null;
  const b = body as Record<string, unknown>;
  const cambios: CambiosEdicion = {};
  if ('nombre' in b) {
    if (typeof b.nombre !== 'string') return null;
    cambios.nombre = b.nombre;
  }
  if ('anio' in b) {
    if (typeof b.anio !== 'number') return null;
    cambios.anio = b.anio;
  }
  for (const k of ['fecha_inicio', 'fecha_fin'] as const) {
    if (k in b) {
      if (b[k] !== null && typeof b[k] !== 'string') return null;
      cambios[k] = b[k] as string | null;
    }
  }
  if ('estado' in b) {
    if (b.estado !== 'abierta' && b.estado !== 'cerrada') return null;
    cambios.estado = b.estado;
  }
  return Object.keys(cambios).length > 0 ? cambios : null;
}

/**
 * Valida el body de edición de empresa y devuelve los cambios admitidos, o `null`
 * si algún campo presente es inválido o no hay ninguno. Enviar solo `es_socia`
 * mantiene el comportamiento histórico de marcado de socia.
 */
function parsearCambiosEmpresa(body: unknown): CambiosEmpresa | null {
  if (typeof body !== 'object' || body === null) return null;
  const b = body as Record<string, unknown>;
  const cambios: CambiosEmpresa = {};
  if ('nombre' in b) {
    if (typeof b.nombre !== 'string' || b.nombre.trim() === '') return null;
    cambios.nombre = b.nombre;
  }
  if ('contacto' in b) {
    if (b.contacto !== null && typeof b.contacto !== 'string') return null;
    cambios.contacto = b.contacto as string | null;
  }
  if ('es_socia' in b) {
    if (typeof b.es_socia !== 'boolean') return null;
    cambios.es_socia = b.es_socia;
  }
  return Object.keys(cambios).length > 0 ? cambios : null;
}

/**
 * Valida los parámetros de búsqueda del escaparate de alumnos (T26) y devuelve
 * los filtros admitidos, o `null` si algún parámetro presente tiene un valor no
 * válido. Todos los filtros son opcionales y combinables; sin parámetros devuelve
 * `{}` (listar todos los visibles). `skill` y `edicion` deben ser UUID (comparan
 * contra columnas `uuid`): un valor no-UUID se rechaza como dato no válido en
 * vez de provocar un 500 al llegar a la consulta (revisión 2026-11-26, MEDIO 1).
 */
export function parsearFiltrosAlumno(q: Record<string, string>): FiltrosAlumno | null {
  const filtros: FiltrosAlumno = {};

  const noVacio = (v: string | undefined): v is string => typeof v === 'string' && v.trim() !== '';
  if (noVacio(q.skill)) {
    if (!esUuid(q.skill)) return null;
    filtros.skill = q.skill;
  } else if ('skill' in q) return null;
  if (noVacio(q.edicion)) {
    if (!esUuid(q.edicion)) return null;
    filtros.edicion = q.edicion;
  } else if ('edicion' in q) return null;

  if ('modalidad' in q) {
    if (!['remoto', 'presencial', 'hibrido'].includes(q.modalidad)) return null;
    filtros.modalidad = q.modalidad as FiltrosAlumno['modalidad'];
  }
  if ('estado_laboral' in q) {
    if (!['buscando', 'trabajando'].includes(q.estado_laboral)) return null;
    filtros.estado_laboral = q.estado_laboral as FiltrosAlumno['estado_laboral'];
  }
  if ('disponibilidad' in q) {
    if (q.disponibilidad !== 'true' && q.disponibilidad !== 'false') return null;
    filtros.disponibilidad = q.disponibilidad === 'true';
  }

  return filtros;
}

/** Valida el body de edición de proyecto; `null` si inválido o sin campos. */
function parsearCambiosProyecto(body: unknown): CambiosProyecto | null {
  if (typeof body !== 'object' || body === null) return null;
  const b = body as Record<string, unknown>;
  const cambios: CambiosProyecto = {};
  if ('titulo' in b) {
    if (typeof b.titulo !== 'string') return null;
    cambios.titulo = b.titulo;
  }
  if ('url' in b) {
    if (typeof b.url !== 'string') return null;
    cambios.url = b.url;
  }
  for (const k of ['descripcion', 'thumbnail_url'] as const) {
    if (k in b) {
      if (b[k] !== null && typeof b[k] !== 'string') return null;
      cambios[k] = b[k] as string | null;
    }
  }
  return Object.keys(cambios).length > 0 ? cambios : null;
}
import { bodyLimit } from 'hono/body-limit';
import { timingSafeEqual } from 'node:crypto';
import { crearReminderState, procesarRecordatorios, procesarRecordatoriosAnuales } from '../model/recordatorios.js';
import { enviadorNoop, type EnviadorEmail } from './email.js';
import {
  crearLimitadorTasa,
  ipParaLimite,
  parsearEstrategiaIp,
  type LimitadorTasa,
  type EstrategiaIp,
} from './rate-limit.js';
import {
  validarArchivo,
  validarContenidoArchivo,
  pathBorrableSeguro,
  barrerArchivos,
  crearAlmacenamientoMemoria,
  type Almacenamiento,
  type ArchivoSubir,
  type TipoArchivo,
} from './storage.js';

/**
 * Tope de cuerpo para las subidas (multipart): el mayor límite por tipo (CV,
 * 10 MB) más margen para el boundary multipart (~1 MB). Corta la petición ANTES
 * de bufferizar el cuerpo (DoS de memoria); `validarArchivo` aplica después el
 * límite exacto por tipo. 413 si se supera.
 */
const LIMITE_CUERPO_SUBIDA = 11 * 1024 * 1024;
const limiteSubida = bodyLimit({
  maxSize: LIMITE_CUERPO_SUBIDA,
  onError: (c) => c.json({ error: 'Archivo demasiado grande' }, 413),
});

export interface OpcionesApp {
  /** Enviador de email transaccional. Por defecto, un no-op. */
  enviador?: EnviadorEmail;
  /** Almacenamiento de archivos (foto/CV/miniatura). Por defecto, en memoria. */
  almacenamiento?: Almacenamiento;
  /**
   * Limitador de tasa para los endpoints públicos que envían email (MENOR 1). Por
   * defecto, en memoria con un cupo generoso por `ip:email`. Inyectable en test para
   * forzar el límite de forma determinista.
   */
  limitadorEmail?: LimitadorTasa;
}

/**
 * Lee el campo `archivo` de un cuerpo multipart y lo normaliza a `ArchivoSubir`.
 * Devuelve `null` si no hay un fichero válido (el controlador responde 400).
 */
async function leerArchivoSubido(c: {
  req: { parseBody: () => Promise<Record<string, unknown>> };
}): Promise<ArchivoSubir | null> {
  const body = await c.req.parseBody().catch(() => null);
  const f = body?.['archivo'];
  if (!(f instanceof File)) return null;
  const datos = new Uint8Array(await f.arrayBuffer());
  return { nombre: f.name, contentType: f.type, datos };
}

/**
 * Compara dos secretos en tiempo constante (evita oráculos de temporización al
 * validar `CRON_SECRET`). Longitudes distintas → false sin filtrar la diferencia.
 */
function comparacionSegura(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

/**
 * Construye la app Hono con las rutas de la API. Recibe el cliente `sql` por
 * inyección para poder testear con una BD real sin depender de un singleton.
 */
export function crearApp(sql: Sql, opciones: OpcionesApp = {}): Hono<AppEnv> {
  const enviador = opciones.enviador ?? enviadorNoop;
  const almacenamiento = opciones.almacenamiento ?? crearAlmacenamientoMemoria();
  // Limitador de tasa de los endpoints públicos de email (MENOR 1, revisión
  // 2026-12-07). Cupo por `ip:email` y ventana de 1 h. El cupo deja holgura sobre el
  // uso legítimo (p. ej. pedir un segundo enlace), pero corta el bombardeo en bucle.
  // `politicaSaturacion: 'denegar'` (MENOR 1, revisión 2026-12-10): si un atacante
  // fabrica claves `ip:email` hasta saturar el mapa de claves activas, la clave nueva
  // se rechaza (fail-closed) en vez de crecer sin tope. Es invisible: estos endpoints
  // ya responden el 200 genérico sin enviar email, así que no rompe la anti-enumeración.
  const limitadorEmail =
    opciones.limitadorEmail ??
    crearLimitadorTasa({ max: 3, ventanaMs: 60 * 60 * 1000, politicaSaturacion: 'denegar' });
  /**
   * Clave de limitación por `ip:email` (email normalizado como en BD: `lower(trim)`).
   * La IP se deriva de cabeceras de confianza vía `ipParaLimite` (MENOR 1, revisión
   * 2026-12-09): `x-real-ip` o el ÚLTIMO salto de `x-forwarded-for`, nunca el primero
   * (espoofeable por el cliente). Sin cabecera → `sin-ip` (tests o invocación directa).
   * No revela nada al cliente: solo es la clave interna.
   */
  // Estrategia de IP de confianza configurable por entorno (BAJO 1, revisión
  // 2026-12-10): en Vercel el borde fija `x-real-ip`, así que el defecto la prefiere.
  // Donde el proxy NO la controle, `RATE_LIMIT_IP_HEADER=xff-last` ignora `x-real-ip`
  // y usa solo el último salto de `x-forwarded-for`. Un valor mal escrito **falla alto**
  // en el arranque en vez de degradar en silencio a `x-real-ip` (BAJO 1, revisión
  // 2026-12-11): ver `parsearEstrategiaIp`.
  const estrategiaIp: EstrategiaIp = parsearEstrategiaIp(process.env.RATE_LIMIT_IP_HEADER);
  const claveEmail = (c: Context<AppEnv>, email: string): string => {
    const ip = ipParaLimite(
      {
        xForwardedFor: c.req.header('x-forwarded-for'),
        xRealIp: c.req.header('x-real-ip'),
      },
      { estrategiaIp },
    );
    return `${ip}:${email.trim().toLowerCase()}`;
  };
  const app = new Hono<AppEnv>();

  // Cabeceras de seguridad (defensa en profundidad) en TODAS las respuestas.
  // Resuelve la OBSERVACIÓN 7 (revisión 2026-12-01). En Vercel, los estáticos de
  // `public/` se sirven desde la CDN sin pasar por aquí: ver `vercel.json`.
  app.use('*', cabecerasSeguridad());

  // GET /api/health — señal de vida (sin autenticación).
  app.get('/api/health', (c) => c.json({ status: 'ok' }));

  // /api/cron/recordatorios — disparador del ciclo de recordatorios (Fase 3).
  // NO lleva sesión de usuario: lo protege el secreto `CRON_SECRET`. Si el secreto
  // no está configurado → 503 (no ejecutable); si falta o no coincide → 401. Ejecuta
  // el tick + el recordatorio anual con `ahora = new Date()` (raíz de composición) y
  // responde el resumen. La lógica vive en el modelo. Se registra en GET y POST:
  // Vercel Cron invoca con GET añadiendo `Authorization: Bearer $CRON_SECRET`
  // automáticamente; POST queda para invocación manual / otros schedulers.
  const manejarCron = async (c: Context<AppEnv>) => {
    const secreto = process.env.CRON_SECRET?.trim();
    if (!secreto) return c.json({ error: 'Cron no configurado' }, 503);

    const bearer = c.req.header('Authorization')?.replace(/^Bearer\s+/i, '');
    const presentado = bearer ?? c.req.header('X-Cron-Secret');
    if (!presentado || !comparacionSegura(presentado, secreto)) {
      return c.json({ error: 'No autorizado' }, 401);
    }

    const ahora = new Date();
    const tick = await procesarRecordatorios(sql, ahora, enviador);
    const anual = await procesarRecordatoriosAnuales(sql, ahora, enviador);
    return c.json({ ...tick, anuales: anual.anuales }, 200);
  };
  app.on(['GET', 'POST'], '/api/cron/recordatorios', manejarCron);

  // POST /api/auth/login — crea una sesión nueva (invalidando la previa de la
  // cookie) si las credenciales son válidas. Anti-enumeración en `autenticar`.
  app.post('/api/auth/login', async (c) => {
    const body = (await c.req.json().catch(() => null)) as
      | { email?: unknown; password?: unknown }
      | null;

    if (!body || typeof body.email !== 'string' || typeof body.password !== 'string') {
      return c.json({ error: 'Datos no válidos' }, 400);
    }

    const identidad = await autenticar(sql, body.email, body.password);
    if (!identidad) {
      return c.json({ error: 'Credenciales no válidas' }, 401);
    }

    // Invalida la sesión previa que viniera en la cookie.
    const tokenPrevio = leerTokenCookie(c.req.header('Cookie'));
    if (tokenPrevio) await eliminarSesionPorToken(sql, tokenPrevio);

    // Crea la sesión nueva y repone la cookie. El token viaja SOLO en la cookie.
    const { token, expiresAt } = await crearSesion(sql, identidad.id);
    c.header('Set-Cookie', construirCookieSesion(token, expiresAt));

    return c.json({ id: identidad.id, rol: identidad.rol }, 200);
  });

  // POST /api/auth/register — alta por invitación, restringida a ADMIN. No hay
  // registro público. La cuenta nace con email_verified=false.
  app.post('/api/auth/register', requiereAuth(sql), requiereRol('ADMIN'), async (c) => {
    const actor = c.get('actor');
    const body = (await c.req.json().catch(() => null)) as
      | { email?: unknown; password?: unknown; rol?: unknown }
      | null;

    if (!body || typeof body.email !== 'string' || typeof body.password !== 'string' || !esRol(body.rol)) {
      return c.json({ error: 'Datos no válidos' }, 400);
    }

    try {
      const usuario = await crearUsuario(
        sql,
        { email: body.email, password: body.password, rol: body.rol },
        actor.id,
      );
      // Envía la verificación (best-effort: la cuenta ya existe aunque el email
      // falle; en el futuro habrá reenvío). La cuenta nace sin verificar.
      try {
        const { token } = await crearTokenVerificacion(sql, usuario.id);
        await enviador.enviarVerificacion(usuario.email, token);
      } catch {
        /* el fallo de envío no invalida el alta */
      }
      return c.json(usuario, 201);
    } catch (err) {
      if (err instanceof EmailYaRegistradoError) return c.json({ error: err.message }, 409);
      if (err instanceof DatosInvalidosError) return c.json({ error: err.message }, 400);
      throw err;
    }
  });

  // POST /api/auth/verify — consume el token de verificación de email. Público
  // (el usuario llega desde el enlace del email). De un solo uso.
  app.post('/api/auth/verify', async (c) => {
    const body = (await c.req.json().catch(() => null)) as { token?: unknown } | null;
    if (!body || typeof body.token !== 'string') {
      return c.json({ error: 'Datos no válidos' }, 400);
    }
    const ok = await verificarEmail(sql, body.token);
    if (!ok) return c.json({ error: 'Token no válido o caducado' }, 400);
    return c.json({ ok: true }, 200);
  });

  // POST /api/auth/verify/resend — solicita un nuevo enlace de verificación.
  // Público (el usuario puede haber perdido o dejado caducar el anterior). Responde
  // SIEMPRE genérico (anti-enumeración): no revela si el email existe ni si ya está
  // verificado. Si procede, invalida el token anterior y envía uno nuevo.
  app.post('/api/auth/verify/resend', async (c) => {
    const body = (await c.req.json().catch(() => null)) as { email?: unknown } | null;
    if (!body || typeof body.email !== 'string') {
      return c.json({ error: 'Datos no válidos' }, 400);
    }
    // Limitación de tasa (MENOR 1): si se supera el cupo por `ip:email`, responde el
    // MISMO 200 genérico sin tocar BD ni enviar. Así no se filtra el estado por un
    // oráculo de temporización (anti-enumeración) y, al no invalidar nada, el enlace
    // vigente del usuario legítimo sobrevive a un bombardeo.
    if (!limitadorEmail.permite(claveEmail(c, body.email), Date.now())) {
      return c.json({ ok: true }, 200);
    }
    const pendiente = await prepararReenvioVerificacion(sql, body.email);
    if (pendiente) {
      try {
        await enviador.enviarVerificacion(body.email, pendiente.token);
      } catch {
        /* el fallo de envío no cambia la respuesta genérica */
      }
    }
    return c.json({ ok: true }, 200);
  });

  // POST /api/auth/password/forgot — solicita recuperación de contraseña. Público.
  // Responde SIEMPRE genérico (anti-enumeración): no revela si el email existe. Si
  // la cuenta existe, invalida enlaces previos y envía uno nuevo (válido 2 h).
  app.post('/api/auth/password/forgot', async (c) => {
    const body = (await c.req.json().catch(() => null)) as { email?: unknown } | null;
    if (!body || typeof body.email !== 'string') {
      return c.json({ error: 'Datos no válidos' }, 400);
    }
    // Limitación de tasa (MENOR 1): mismo criterio que en verify/resend. 200 genérico
    // sin enviar cuando se supera el cupo; no invalida el enlace de reset vigente.
    if (!limitadorEmail.permite(claveEmail(c, body.email), Date.now())) {
      return c.json({ ok: true }, 200);
    }
    const solicitud = await crearSolicitudReset(sql, body.email);
    if (solicitud) {
      try {
        await enviador.enviarReseteo?.(body.email, solicitud.token);
      } catch {
        /* el fallo de envío no cambia la respuesta genérica */
      }
    }
    return c.json({ ok: true }, 200);
  });

  // POST /api/auth/password/reset — consume el token y fija la nueva contraseña.
  // Público (el usuario llega desde el enlace del email). De un solo uso.
  app.post('/api/auth/password/reset', async (c) => {
    const body = (await c.req.json().catch(() => null)) as { token?: unknown; password?: unknown } | null;
    if (!body || typeof body.token !== 'string' || typeof body.password !== 'string') {
      return c.json({ error: 'Datos no válidos' }, 400);
    }
    try {
      const r = await restablecerPassword(sql, body.token, body.password);
      if (r === 'token-invalido') return c.json({ error: 'Enlace no válido o caducado' }, 400);
      return c.json({ ok: true }, 200);
    } catch (err) {
      if (err instanceof DatosInvalidosError) return c.json({ error: err.message }, 400);
      throw err;
    }
  });

  // POST /api/auth/logout — borra la sesión y limpia la cookie. Idempotente.
  app.post('/api/auth/logout', async (c) => {
    const token = leerTokenCookie(c.req.header('Cookie'));
    if (token) await eliminarSesionPorToken(sql, token);
    c.header('Set-Cookie', construirCookieBorrado());
    return c.body(null, 204);
  });

  // GET /api/me — usuario actual (proyección pública sin hash). El middleware
  // resuelve la sesión (401 si no hay) y repone la cookie si hubo renovación.
  app.get('/api/me', requiereAuth(sql), async (c) => {
    const actor = c.get('actor');
    const usuario = await obtenerUsuarioPublico(sql, actor.id);
    if (!usuario) return c.json({ error: 'No autenticado' }, 401);
    return c.json(usuario, 200);
  });

  // POST /api/auth/password — el propio usuario cambia su contraseña. Pide la
  // actual + la nueva. No exige email verificado: es la vía para desbloquear el
  // cambio OBLIGATORIO del primer acceso. Limpia `must_change_password`.
  app.post('/api/auth/password', requiereAuth(sql), async (c) => {
    const actor = c.get('actor');
    const body = (await c.req.json().catch(() => null)) as { actual?: unknown; nueva?: unknown } | null;
    if (!body || typeof body.actual !== 'string' || typeof body.nueva !== 'string') {
      return c.json({ error: 'Datos no válidos' }, 400);
    }
    try {
      // Conserva la sesión actual (el titular no se desconecta de su dispositivo)
      // y cierra las demás como medida de seguridad.
      const tokenActual = leerTokenCookie(c.req.header('Cookie'));
      const r = await cambiarPassword(sql, actor.id, body.actual, body.nueva, {
        conservarTokenHash: tokenActual ? hashToken(tokenActual) : undefined,
      });
      if (r === 'credencial-invalida') return c.json({ error: 'La contraseña actual no es correcta' }, 401);
      return c.json({ ok: true }, 200);
    } catch (err) {
      if (err instanceof DatosInvalidosError) return c.json({ error: err.message }, 400);
      throw err;
    }
  });

  // --- Ediciones (administración, solo ADMIN) ---------------------------------

  app.post('/api/ediciones', requiereAuth(sql), requiereRol('ADMIN'), async (c) => {
    const actor = c.get('actor');
    const body = (await c.req.json().catch(() => null)) as
      | { nombre?: unknown; anio?: unknown; fecha_inicio?: unknown; fecha_fin?: unknown }
      | null;
    if (!body || typeof body.nombre !== 'string' || typeof body.anio !== 'number') {
      return c.json({ error: 'Datos no válidos' }, 400);
    }
    try {
      const ed = await crearEdicion(
        sql,
        {
          nombre: body.nombre,
          anio: body.anio,
          fecha_inicio: typeof body.fecha_inicio === 'string' ? body.fecha_inicio : null,
          fecha_fin: typeof body.fecha_fin === 'string' ? body.fecha_fin : null,
        },
        actor.id,
      );
      return c.json(ed, 201);
    } catch (err) {
      if (err instanceof DatosInvalidosError) return c.json({ error: err.message }, 400);
      throw err;
    }
  });

  app.get('/api/ediciones', requiereAuth(sql), requiereRol('ADMIN'), async (c) => {
    return c.json(await listarEdiciones(sql));
  });

  app.get('/api/ediciones/:id', requiereAuth(sql), requiereRol('ADMIN'), uuidParam(), async (c) => {
    const ed = await obtenerEdicion(sql, c.req.param('id'));
    if (!ed) return c.json({ error: 'No encontrada' }, 404);
    return c.json(ed);
  });

  app.post('/api/ediciones/:id/cerrar', requiereAuth(sql), requiereRol('ADMIN'), uuidParam(), async (c) => {
    const actor = c.get('actor');
    const ed = await cerrarEdicion(sql, c.req.param('id'), actor.id);
    if (!ed) return c.json({ error: 'No encontrada' }, 404);
    return c.json(ed);
  });

  // Admin edita una edición: nombre/año/fechas y reabrir/cerrar (estado).
  app.patch('/api/ediciones/:id', requiereAuth(sql), requiereRol('ADMIN'), uuidParam(), async (c) => {
    const actor = c.get('actor');
    const cambios = parsearCambiosEdicion(await c.req.json().catch(() => null));
    if (!cambios) return c.json({ error: 'Datos no válidos' }, 400);
    try {
      const ed = await actualizarEdicion(sql, c.req.param('id'), cambios, actor.id);
      if (!ed) return c.json({ error: 'No encontrada' }, 404);
      return c.json(ed);
    } catch (err) {
      if (err instanceof DatosInvalidosError) return c.json({ error: err.message }, 400);
      throw err;
    }
  });

  // --- Alumnos (alta por admin; alumno finalizado) ----------------------------

  app.post('/api/alumnos', requiereAuth(sql), requiereRol('ADMIN'), async (c) => {
    const actor = c.get('actor');
    const body = (await c.req.json().catch(() => null)) as
      | { email?: unknown; password?: unknown; nombre?: unknown; edition_id?: unknown }
      | null;
    if (
      !body ||
      typeof body.email !== 'string' ||
      typeof body.password !== 'string' ||
      typeof body.nombre !== 'string' ||
      !esUuid(body.edition_id)
    ) {
      return c.json({ error: 'Datos no válidos' }, 400);
    }
    try {
      const { usuario, student } = await crearAlumno(
        sql,
        { email: body.email, password: body.password, nombre: body.nombre, edition_id: body.edition_id },
        actor.id,
      );
      // Arranca el ciclo de recordatorios de la ficha (Fase 3): invited_at = now().
      // Idempotente (on conflict do nothing); audita el INSERT de Reminder_state.
      await crearReminderState(sql, student.id, actor.id);
      // Envía la verificación y la invitación a rellenar la ficha al alumno
      // (best-effort). La invitación lleva el token de verificación para que un
      // solo clic verifique y lleve a la ficha (ver `enviarInvitacion`).
      try {
        const { token } = await crearTokenVerificacion(sql, usuario.id);
        await enviador.enviarVerificacion(usuario.email, token);
        await enviador.enviarInvitacion?.(usuario.email, token);
      } catch {
        /* el fallo de envío no invalida el alta */
      }
      return c.json({ student, usuario }, 201);
    } catch (err) {
      if (err instanceof EmailYaRegistradoError) return c.json({ error: err.message }, 409);
      if (err instanceof DatosInvalidosError) return c.json({ error: err.message }, 400);
      throw err;
    }
  });

  // Admin lista todos los alumnos (gestión): sin filtro de privacidad ni de
  // consentimiento. Filtros opcionales por texto (`?q=`) y por edición (`?edicion=`).
  // No colisiona con `/api/alumnos/me` ni `/api/alumnos/:id` (distinta profundidad).
  app.get('/api/alumnos', requiereAuth(sql), requiereRol('ADMIN'), async (c) => {
    const q = c.req.query('q')?.trim() || undefined;
    const edicion = c.req.query('edicion') || undefined;
    if (edicion !== undefined && !esUuid(edicion)) {
      return c.json({ error: 'Datos no válidos' }, 400);
    }
    return c.json(await listarAlumnosAdmin(sql, { q, edicion }));
  });

  // --- Ficha propia del alumno ------------------------------------------------

  app.get(
    '/api/alumnos/me',
    requiereAuth(sql),
    requiereRol('ALUMNO'),
    requiereEmailVerificado(sql),
    async (c) => {
      const actor = c.get('actor');
      const ficha = await obtenerFichaPorUserId(sql, actor.id);
      if (!ficha) return c.json({ error: 'Ficha no encontrada' }, 404);
      return c.json(ficha);
    },
  );

  app.patch(
    '/api/alumnos/me',
    requiereAuth(sql),
    requiereRol('ALUMNO'),
    requiereEmailVerificado(sql),
    async (c) => {
      const actor = c.get('actor');
      const cambios = parsearCambiosFicha(await c.req.json().catch(() => null));
      if (!cambios) return c.json({ error: 'Datos no válidos' }, 400);
      try {
        const ficha = await actualizarFicha(sql, actor.id, cambios, actor.id);
        if (!ficha) return c.json({ error: 'Ficha no encontrada' }, 404);
        return c.json(ficha);
      } catch (err) {
        if (err instanceof DatosInvalidosError) return c.json({ error: err.message }, 400);
        throw err;
      }
    },
  );

  // Subida por proxy de archivos de la ficha (foto, CV): el backend recibe los
  // bytes (multipart) y los reenvía al almacenamiento, persistiendo la URL en la
  // ficha vía `actualizarFicha` (que audita). Al reemplazar, borra el anterior
  // del almacenamiento best-effort (deriva el path de la URL guardada).
  const registrarSubidaFicha = (
    ruta: string,
    tipo: Extract<TipoArchivo, 'foto' | 'cv'>,
    campo: 'foto_url' | 'cv_url',
  ) => {
    app.post(
      ruta,
      requiereAuth(sql),
      requiereRol('ALUMNO'),
      requiereEmailVerificado(sql),
      limiteSubida,
      async (c) => {
        const actor = c.get('actor');
        const archivo = await leerArchivoSubido(c);
        if (!archivo) return c.json({ error: 'Datos no válidos' }, 400);
        try {
          validarArchivo(tipo, archivo.contentType, archivo.datos.length);
          validarContenidoArchivo(archivo.contentType, archivo.datos);
        } catch (err) {
          if (err instanceof DatosInvalidosError) return c.json({ error: err.message }, 400);
          throw err;
        }
        // La ficha debe existir antes de subir (evita archivos huérfanos).
        const previa = await obtenerFichaPorUserId(sql, actor.id);
        if (!previa) return c.json({ error: 'Ficha no encontrada' }, 404);

        const { url, path } = await almacenamiento.subir(tipo, actor.id, archivo);
        const ficha = await actualizarFicha(sql, actor.id, { [campo]: url }, actor.id);
        if (!ficha) {
          // Carrera: la ficha desapareció tras subir. Borra el objeto huérfano
          // recién subido (seguro: está bajo el prefijo del actor).
          await almacenamiento.borrar(path).catch(() => {});
          return c.json({ error: 'Ficha no encontrada' }, 404);
        }

        // Borrado best-effort del anterior, SOLO si es un objeto propio del actor
        // (cierra el IDOR de borrado cruzado): ver `pathBorrableSeguro`.
        const pathPrevio = pathBorrableSeguro(previa[campo], actor.id, tipo);
        if (pathPrevio) {
          try {
            await almacenamiento.borrar(pathPrevio);
          } catch {
            /* borrado best-effort: un fallo no invalida la subida nueva */
          }
        }
        return c.json({ [campo]: ficha[campo] });
      },
    );
  };

  registrarSubidaFicha('/api/alumnos/me/foto', 'foto', 'foto_url');
  registrarSubidaFicha('/api/alumnos/me/cv', 'cv', 'cv_url');

  // Consentimiento explícito del alumno para publicar sus datos (RGPD).
  app.post(
    '/api/alumnos/me/consentimiento',
    requiereAuth(sql),
    requiereRol('ALUMNO'),
    requiereEmailVerificado(sql),
    async (c) => {
      const actor = c.get('actor');
      const ficha = await registrarConsentimiento(sql, actor.id, actor.id);
      if (!ficha) return c.json({ error: 'Ficha no encontrada' }, 404);
      return c.json(ficha);
    },
  );

  // Alumno cambia su propio estado.
  app.patch(
    '/api/alumnos/me/estado',
    requiereAuth(sql),
    requiereRol('ALUMNO'),
    requiereEmailVerificado(sql),
    async (c) => {
      const actor = c.get('actor');
      const body = (await c.req.json().catch(() => null)) as { estado?: unknown } | null;
      if (!body || (body.estado !== 'activo' && body.estado !== 'inactivo')) {
        return c.json({ error: 'Datos no válidos' }, 400);
      }
      const student = await cambiarEstadoPorUserId(sql, actor.id, body.estado as EstadoStudent, actor.id);
      if (!student) return c.json({ error: 'Ficha no encontrada' }, 404);
      return c.json(student);
    },
  );

  // Admin cambia el estado de cualquier alumno.
  app.patch('/api/alumnos/:id/estado', requiereAuth(sql), requiereRol('ADMIN'), uuidParam(), async (c) => {
    const actor = c.get('actor');
    const body = (await c.req.json().catch(() => null)) as { estado?: unknown } | null;
    if (!body || (body.estado !== 'activo' && body.estado !== 'inactivo')) {
      return c.json({ error: 'Datos no válidos' }, 400);
    }
    const student = await cambiarEstadoAlumno(sql, c.req.param('id'), body.estado as EstadoStudent, actor.id);
    if (!student) return c.json({ error: 'No encontrado' }, 404);
    return c.json(student);
  });

  // Admin edita la ficha de cualquier alumno (mismos campos que la ficha propia).
  // Registrada DESPUÉS de las rutas `/api/alumnos/me/*` para que "me" no la capture.
  app.patch('/api/alumnos/:id', requiereAuth(sql), requiereRol('ADMIN'), uuidParam(), async (c) => {
    const actor = c.get('actor');
    const cambios = parsearCambiosFicha(await c.req.json().catch(() => null));
    if (!cambios) return c.json({ error: 'Datos no válidos' }, 400);
    try {
      const ficha = await actualizarFichaComoAdmin(sql, c.req.param('id'), cambios, actor.id);
      if (!ficha) return c.json({ error: 'No encontrado' }, 404);
      return c.json(ficha);
    } catch (err) {
      if (err instanceof DatosInvalidosError) return c.json({ error: err.message }, 400);
      throw err;
    }
  });

  // Admin cambia el email de un alumno: unicidad (409 genérico anti-enumeración),
  // marca el email como NO verificado y dispara un nuevo enlace de verificación
  // (best-effort). Nunca audita ni expone el token.
  app.patch('/api/alumnos/:id/email', requiereAuth(sql), requiereRol('ADMIN'), uuidParam(), async (c) => {
    const actor = c.get('actor');
    const body = (await c.req.json().catch(() => null)) as { email?: unknown } | null;
    if (!body || typeof body.email !== 'string') return c.json({ error: 'Datos no válidos' }, 400);
    try {
      const r = await cambiarEmailAlumno(sql, c.req.param('id'), body.email, actor.id);
      if (r === 'sin-alumno') return c.json({ error: 'No encontrado' }, 404);
      // El cambio de email ya está hecho; el reenvío de verificación es best-effort
      // pero NO silencioso: si falla (creación de token o envío), se registra en logs
      // y se informa con `verificacion_enviada:false` para que el admin lo sepa y use
      // el reenvío de verificación. No invalida el cambio de email.
      let verificacionEnviada = false;
      try {
        const { token } = await crearTokenVerificacion(sql, r.userId);
        await enviador.enviarVerificacion(r.email, token);
        verificacionEnviada = true;
      } catch (e) {
        console.error('[admin/alumno/email] no se pudo enviar la verificación tras cambiar el email:', e);
      }
      return c.json({ ok: true, verificacion_enviada: verificacionEnviada });
    } catch (err) {
      if (err instanceof EmailYaRegistradoError) return c.json({ error: err.message }, 409);
      if (err instanceof DatosInvalidosError) return c.json({ error: err.message }, 400);
      throw err;
    }
  });

  // Admin fija una nueva contraseña a un alumno (must_change_password=true). Nunca
  // audita ni expone el hash.
  app.patch('/api/alumnos/:id/password', requiereAuth(sql), requiereRol('ADMIN'), uuidParam(), async (c) => {
    const actor = c.get('actor');
    const body = (await c.req.json().catch(() => null)) as { password?: unknown } | null;
    if (!body || typeof body.password !== 'string') return c.json({ error: 'Datos no válidos' }, 400);
    try {
      const r = await cambiarPasswordAlumno(sql, c.req.param('id'), body.password, actor.id);
      if (r === 'sin-alumno') return c.json({ error: 'No encontrado' }, 404);
      return c.json({ ok: true });
    } catch (err) {
      if (err instanceof DatosInvalidosError) return c.json({ error: err.message }, 400);
      throw err;
    }
  });

  // --- Proyectos del alumno (propios) -----------------------------------------

  app.post(
    '/api/alumnos/me/proyectos',
    requiereAuth(sql),
    requiereRol('ALUMNO'),
    requiereEmailVerificado(sql),
    async (c) => {
      const actor = c.get('actor');
      const body = (await c.req.json().catch(() => null)) as
        | { titulo?: unknown; url?: unknown; descripcion?: unknown; thumbnail_url?: unknown }
        | null;
      if (!body || typeof body.titulo !== 'string' || typeof body.url !== 'string') {
        return c.json({ error: 'Datos no válidos' }, 400);
      }
      try {
        const proyecto = await crearProyecto(
          sql,
          actor.id,
          {
            titulo: body.titulo,
            url: body.url,
            descripcion: typeof body.descripcion === 'string' ? body.descripcion : null,
            thumbnail_url: typeof body.thumbnail_url === 'string' ? body.thumbnail_url : null,
          },
          actor.id,
        );
        if (!proyecto) return c.json({ error: 'Ficha no encontrada' }, 404);
        return c.json(proyecto, 201);
      } catch (err) {
        if (err instanceof DatosInvalidosError) return c.json({ error: err.message }, 400);
        throw err;
      }
    },
  );

  app.get(
    '/api/alumnos/me/proyectos',
    requiereAuth(sql),
    requiereRol('ALUMNO'),
    requiereEmailVerificado(sql),
    async (c) => {
      const actor = c.get('actor');
      return c.json(await listarProyectosPorUserId(sql, actor.id));
    },
  );

  app.patch(
    '/api/alumnos/me/proyectos/:id',
    requiereAuth(sql),
    requiereRol('ALUMNO'),
    requiereEmailVerificado(sql),
    uuidParam(),
    async (c) => {
      const actor = c.get('actor');
      const cambios: CambiosProyecto | null = parsearCambiosProyecto(await c.req.json().catch(() => null));
      if (!cambios) return c.json({ error: 'Datos no válidos' }, 400);
      try {
        const proyecto = await actualizarProyecto(sql, actor.id, c.req.param('id'), cambios, actor.id);
        if (!proyecto) return c.json({ error: 'No encontrado' }, 404);
        return c.json(proyecto);
      } catch (err) {
        if (err instanceof DatosInvalidosError) return c.json({ error: err.message }, 400);
        throw err;
      }
    },
  );

  app.delete(
    '/api/alumnos/me/proyectos/:id',
    requiereAuth(sql),
    requiereRol('ALUMNO'),
    requiereEmailVerificado(sql),
    uuidParam(),
    async (c) => {
      const actor = c.get('actor');
      const borrado = await borrarProyecto(sql, actor.id, c.req.param('id'), actor.id);
      if (!borrado) return c.json({ error: 'No encontrado' }, 404);
      return c.body(null, 204);
    },
  );

  // Subida por proxy de la miniatura de un proyecto propio. 404 si el proyecto no
  // es del alumno (o no existe). Persiste `thumbnail_url` vía `actualizarProyecto`
  // (que audita) y borra la miniatura anterior best-effort.
  app.post(
    '/api/alumnos/me/proyectos/:id/miniatura',
    requiereAuth(sql),
    requiereRol('ALUMNO'),
    requiereEmailVerificado(sql),
    uuidParam(),
    limiteSubida,
    async (c) => {
      const actor = c.get('actor');
      const projectId = c.req.param('id');
      const archivo = await leerArchivoSubido(c);
      if (!archivo) return c.json({ error: 'Datos no válidos' }, 400);
      try {
        validarArchivo('miniatura', archivo.contentType, archivo.datos.length);
        validarContenidoArchivo(archivo.contentType, archivo.datos);
      } catch (err) {
        if (err instanceof DatosInvalidosError) return c.json({ error: err.message }, 400);
        throw err;
      }
      // El proyecto debe ser del alumno antes de subir (evita archivos huérfanos).
      const previas = await sql<{ thumbnail_url: string | null }[]>`
        select p.thumbnail_url from "Project" p
        where p.id = ${projectId} and p.student_id = (select id from "Student" where user_id = ${actor.id})
      `;
      const previa = previas[0];
      if (!previa) return c.json({ error: 'No encontrado' }, 404);

      const { url, path } = await almacenamiento.subir('miniatura', actor.id, archivo);
      const proyecto = await actualizarProyecto(sql, actor.id, projectId, { thumbnail_url: url }, actor.id);
      if (!proyecto) {
        // Carrera: el proyecto desapareció tras subir. Borra el objeto huérfano.
        await almacenamiento.borrar(path).catch(() => {});
        return c.json({ error: 'No encontrado' }, 404);
      }

      // Borrado best-effort del anterior, SOLO si es un objeto propio del actor.
      const pathPrevio = pathBorrableSeguro(previa.thumbnail_url, actor.id, 'miniatura');
      if (pathPrevio) {
        try {
          await almacenamiento.borrar(pathPrevio);
        } catch {
          /* borrado best-effort */
        }
      }
      return c.json({ thumbnail_url: proyecto.thumbnail_url });
    },
  );

  // Derecho al olvido: el alumno borra su cuenta y todos sus datos (cascada).
  app.delete(
    '/api/alumnos/me',
    requiereAuth(sql),
    requiereRol('ALUMNO'),
    requiereEmailVerificado(sql),
    async (c) => {
      const actor = c.get('actor');
      const { borrado, urls } = await borrarAlumnoPorUserId(sql, actor.id, actor.id);
      if (!borrado) return c.json({ error: 'Ficha no encontrada' }, 404);
      // Limpieza best-effort del Storage (foto/CV/miniaturas): sin esto, los objetos
      // en buckets públicos seguirían accesibles por su URL (RGPD, ALTO 1).
      await barrerArchivos(almacenamiento, urls);
      return c.body(null, 204);
    },
  );

  // Admin ejerce el borrado de un alumno (derecho al olvido).
  app.delete('/api/alumnos/:id', requiereAuth(sql), requiereRol('ADMIN'), uuidParam(), async (c) => {
    const actor = c.get('actor');
    const { borrado, urls } = await borrarAlumnoPorId(sql, c.req.param('id'), actor.id);
    if (!borrado) return c.json({ error: 'No encontrado' }, 404);
    await barrerArchivos(almacenamiento, urls);
    return c.body(null, 204);
  });

  // Admin asigna la empresa socia en la que trabaja un alumno (T29). La empresa
  // debe existir y ser socia (`es_socia`); si no → 400. Alumno inexistente → 404.
  app.put('/api/alumnos/:id/empresa-actual', requiereAuth(sql), requiereRol('ADMIN'), uuidParam(), async (c) => {
    const actor = c.get('actor');
    const body = (await c.req.json().catch(() => null)) as { company_id?: unknown } | null;
    // `company_id` compara contra una columna `uuid`: exigirlo con formato UUID
    // evita un 22P02/500 (revisión 2026-11-26, MEDIO 1).
    if (!body || !esUuid(body.company_id)) {
      return c.json({ error: 'Datos no válidos' }, 400);
    }
    const r = await asignarEmpresaActual(sql, c.req.param('id'), body.company_id, actor.id);
    if (r === 'sin-alumno') return c.json({ error: 'No encontrado' }, 404);
    if (r === 'sin-empresa') return c.json({ error: 'Empresa socia no válida' }, 400);
    return c.body(null, 204);
  });

  // Admin quita la empresa actual de un alumno (T29). Idempotente. 404 si el
  // alumno no existe.
  app.delete('/api/alumnos/:id/empresa-actual', requiereAuth(sql), requiereRol('ADMIN'), uuidParam(), async (c) => {
    const actor = c.get('actor');
    const ok = await quitarEmpresaActual(sql, c.req.param('id'), actor.id);
    if (!ok) return c.json({ error: 'No encontrado' }, 404);
    return c.body(null, 204);
  });

  // GET /api/alumnos/:id — un único handler que ramifica por rol (no se pueden
  // registrar dos handlers para el mismo path+método sin que el primer `requiereRol`
  // cortocircuite). ADMIN: ficha COMPLETA sin filtrado de privacidad (email, skills,
  // idiomas). SOCIO (verificado): proyección pública con enforcement de visibilidad
  // (solo activos + consentidos). Otros roles: 403.
  app.get('/api/alumnos/:id', requiereAuth(sql), uuidParam(), async (c) => {
    const actor = c.get('actor');
    const id = c.req.param('id');

    if (actor.rol === 'ADMIN') {
      const ficha = await obtenerFichaAlumnoAdmin(sql, id);
      if (!ficha) return c.json({ error: 'No encontrado' }, 404);
      const skills = await listarAsociacionesAlumno(sql, SKILL_CFG, ficha.user_id);
      const idiomas = await listarAsociacionesAlumno(sql, LANGUAGE_CFG, ficha.user_id);
      return c.json({ ...ficha, skills, idiomas });
    }

    if (actor.rol === 'SOCIO') {
      if (!(await estaEmailVerificado(sql, actor.id))) {
        return c.json({ error: 'Email no verificado' }, 403);
      }
      const alumno = await obtenerAlumnoPublico(sql, id);
      if (!alumno) return c.json({ error: 'No encontrado' }, 404);
      return c.json(alumno);
    }

    return c.json({ error: 'No autorizado' }, 403);
  });

  // --- Escaparate (lectura; solo SOCIO verificado) ----------------------------
  // Cards de alumnos consultables (activos + consentidos) agrupadas por edición,
  // con la privacidad por campo aplicada. No público: tras auth + rol SOCIO +
  // email verificado.

  app.get(
    '/api/escaparate/ediciones',
    requiereAuth(sql),
    requiereRol('SOCIO'),
    requiereEmailVerificado(sql),
    async (c) => c.json(await listarEscaparate(sql)),
  );

  app.get(
    '/api/escaparate/ediciones/:id',
    requiereAuth(sql),
    requiereRol('SOCIO'),
    requiereEmailVerificado(sql),
    uuidParam(),
    async (c) => {
      const ed = await obtenerEdicionEscaparate(sql, c.req.param('id'));
      if (!ed) return c.json({ error: 'No encontrada' }, 404);
      return c.json(ed);
    },
  );

  app.get(
    '/api/escaparate/proyectos',
    requiereAuth(sql),
    requiereRol('SOCIO'),
    requiereEmailVerificado(sql),
    async (c) => c.json(await listarProyectosEscaparate(sql)),
  );

  // Sección "alumnos que trabajan en empresas socias" (T29): solo alumnos
  // consultables (activos + consentidos) cuya empresa actual es socia, con la
  // privacidad por campo aplicada.
  app.get(
    '/api/escaparate/empresas-socias',
    requiereAuth(sql),
    requiereRol('SOCIO'),
    requiereEmailVerificado(sql),
    async (c) => c.json(await listarAlumnosEnEmpresasSocias(sql)),
  );

  // Búsqueda y filtrado estructurado de alumnos (T26): filtros combinables
  // (skill, edicion, modalidad, disponibilidad, estado_laboral), solo sobre
  // visibles (activos + consentidos) y con la privacidad por campo aplicada.
  app.get(
    '/api/escaparate/alumnos',
    requiereAuth(sql),
    requiereRol('SOCIO'),
    requiereEmailVerificado(sql),
    async (c) => {
      const filtros = parsearFiltrosAlumno(c.req.query());
      if (!filtros) return c.json({ error: 'Datos no válidos' }, 400);
      return c.json(await listarAlumnosEscaparate(sql, filtros));
    },
  );

  // Ficha completa de un alumno para la empresa (T27): proyección pública con la
  // privacidad por campo aplicada e, incluyendo el email de contacto cuando el
  // alumno consintió y no lo marcó privado ("contacto por revelación"). Un alumno
  // no consultable (inactivo o sin consentir) o inexistente → 404.
  app.get(
    '/api/escaparate/alumnos/:id',
    requiereAuth(sql),
    requiereRol('SOCIO'),
    requiereEmailVerificado(sql),
    uuidParam(),
    async (c) => {
      const alumno = await obtenerAlumnoPublicoConContacto(sql, c.req.param('id'));
      if (!alumno) return c.json({ error: 'No encontrado' }, 404);
      return c.json(alumno);
    },
  );

  // --- Bookmarks de empresa (T28; solo SOCIO verificado) ----------------------
  // Perfiles de interés de la empresa sobre `Company_student_rel`. Solo alumnos
  // visibles (activos + consentidos); aislamiento por empresa (se resuelve la
  // empresa del SOCIO vía `User.company_id`).

  app.get(
    '/api/escaparate/bookmarks',
    requiereAuth(sql),
    requiereRol('SOCIO'),
    requiereEmailVerificado(sql),
    async (c) => {
      const companyId = await obtenerEmpresaDeUsuario(sql, c.get('actor').id);
      if (!companyId) return c.json({ error: 'Empresa no asociada' }, 409);
      return c.json(await listarBookmarks(sql, companyId));
    },
  );

  app.put(
    '/api/escaparate/bookmarks/:id',
    requiereAuth(sql),
    requiereRol('SOCIO'),
    requiereEmailVerificado(sql),
    uuidParam(),
    async (c) => {
      const actor = c.get('actor');
      const companyId = await obtenerEmpresaDeUsuario(sql, actor.id);
      if (!companyId) return c.json({ error: 'Empresa no asociada' }, 409);
      const r = await guardarBookmark(sql, companyId, c.req.param('id'), actor.id);
      if (r === 'sin-alumno') return c.json({ error: 'No encontrado' }, 404);
      return c.body(null, 204);
    },
  );

  app.delete(
    '/api/escaparate/bookmarks/:id',
    requiereAuth(sql),
    requiereRol('SOCIO'),
    requiereEmailVerificado(sql),
    uuidParam(),
    async (c) => {
      const actor = c.get('actor');
      const companyId = await obtenerEmpresaDeUsuario(sql, actor.id);
      if (!companyId) return c.json({ error: 'Empresa no asociada' }, 409);
      await quitarBookmark(sql, companyId, c.req.param('id'), actor.id);
      return c.body(null, 204);
    },
  );

  // --- Empresas (alta por invitación; marcado de socia) -----------------------

  app.post('/api/empresas', requiereAuth(sql), requiereRol('ADMIN'), async (c) => {
    const actor = c.get('actor');
    const body = (await c.req.json().catch(() => null)) as
      | { nombre?: unknown; email?: unknown; password?: unknown; contacto?: unknown; es_socia?: unknown }
      | null;
    if (
      !body ||
      typeof body.nombre !== 'string' ||
      typeof body.email !== 'string' ||
      typeof body.password !== 'string'
    ) {
      return c.json({ error: 'Datos no válidos' }, 400);
    }
    try {
      const { usuario, company } = await crearEmpresa(
        sql,
        {
          nombre: body.nombre,
          email: body.email,
          password: body.password,
          contacto: typeof body.contacto === 'string' ? body.contacto : null,
          es_socia: typeof body.es_socia === 'boolean' ? body.es_socia : false,
        },
        actor.id,
      );
      try {
        const { token } = await crearTokenVerificacion(sql, usuario.id);
        await enviador.enviarVerificacion(usuario.email, token);
      } catch {
        /* el fallo de envío no invalida el alta */
      }
      return c.json({ company, usuario }, 201);
    } catch (err) {
      if (err instanceof EmailYaRegistradoError) return c.json({ error: err.message }, 409);
      if (err instanceof DatosInvalidosError) return c.json({ error: err.message }, 400);
      throw err;
    }
  });

  // --- Equipo de la empresa (un SOCIO amplía el equipo de SU empresa) ---------
  // Un SOCIO verificado puede listar e invitar usuarios SOCIO adicionales a su
  // propia empresa. La empresa se deriva SIEMPRE de la sesión, nunca del cliente,
  // de modo que un socio no puede tocar el equipo de otra empresa. El invitado
  // nace sin verificar y recibe su email de verificación (igual que el alta
  // conjunta de empresa que hace el admin).
  app.get(
    '/api/empresas/mi/usuarios',
    requiereAuth(sql),
    requiereRol('SOCIO'),
    requiereEmailVerificado(sql),
    async (c) => {
      const companyId = await obtenerEmpresaDeUsuario(sql, c.get('actor').id);
      if (!companyId) return c.json({ error: 'Empresa no asociada' }, 409);
      return c.json(await listarSociosDeEmpresa(sql, companyId));
    },
  );

  app.post(
    '/api/empresas/mi/usuarios',
    requiereAuth(sql),
    requiereRol('SOCIO'),
    requiereEmailVerificado(sql),
    async (c) => {
      const actor = c.get('actor');
      const companyId = await obtenerEmpresaDeUsuario(sql, actor.id);
      if (!companyId) return c.json({ error: 'Empresa no asociada' }, 409);
      const body = (await c.req.json().catch(() => null)) as { email?: unknown; password?: unknown } | null;
      if (!body || typeof body.email !== 'string' || typeof body.password !== 'string') {
        return c.json({ error: 'Datos no válidos' }, 400);
      }
      try {
        const usuario = await invitarSocio(sql, { companyId, email: body.email, password: body.password }, actor.id);
        try {
          const { token } = await crearTokenVerificacion(sql, usuario.id);
          await enviador.enviarVerificacion(usuario.email, token);
        } catch {
          /* el fallo de envío no invalida el alta */
        }
        return c.json({ usuario }, 201);
      } catch (err) {
        if (err instanceof EmailYaRegistradoError) return c.json({ error: err.message }, 409);
        if (err instanceof DatosInvalidosError) return c.json({ error: err.message }, 400);
        throw err;
      }
    },
  );

  app.get('/api/empresas', requiereAuth(sql), requiereRol('ADMIN'), async (c) => {
    return c.json(await listarEmpresas(sql));
  });

  app.get('/api/empresas/:id', requiereAuth(sql), requiereRol('ADMIN'), uuidParam(), async (c) => {
    const empresa = await obtenerEmpresa(sql, c.req.param('id'));
    if (!empresa) return c.json({ error: 'No encontrada' }, 404);
    return c.json(empresa);
  });

  app.patch('/api/empresas/:id', requiereAuth(sql), requiereRol('ADMIN'), uuidParam(), async (c) => {
    const actor = c.get('actor');
    const cambios = parsearCambiosEmpresa(await c.req.json().catch(() => null));
    if (!cambios) return c.json({ error: 'Datos no válidos' }, 400);
    try {
      const empresa = await actualizarEmpresa(sql, c.req.param('id'), cambios, actor.id);
      if (!empresa) return c.json({ error: 'No encontrada' }, 404);
      return c.json(empresa);
    } catch (err) {
      if (err instanceof DatosInvalidosError) return c.json({ error: err.message }, 400);
      throw err;
    }
  });

  // --- Catálogos (skills, idiomas) + asociación N:M con nivel ------------------

  const registrarCatalogo = (basePath: string, cfg: CatalogoConfig) => {
    // Catálogo: crear (ADMIN) y listar (cualquier autenticado).
    app.post(`/api/${basePath}`, requiereAuth(sql), requiereRol('ADMIN'), async (c) => {
      const actor = c.get('actor');
      const body = (await c.req.json().catch(() => null)) as { nombre?: unknown } | null;
      if (!body || typeof body.nombre !== 'string') return c.json({ error: 'Datos no válidos' }, 400);
      try {
        const item = await crearItemCatalogo(sql, cfg, body.nombre, actor.id);
        return c.json(item, 201);
      } catch (err) {
        if (err instanceof RecursoDuplicadoError) return c.json({ error: err.message }, 409);
        if (err instanceof DatosInvalidosError) return c.json({ error: err.message }, 400);
        throw err;
      }
    });

    app.get(`/api/${basePath}`, requiereAuth(sql), async (c) => c.json(await listarCatalogo(sql, cfg)));

    // Asociación del alumno con su nivel.
    app.get(
      `/api/alumnos/me/${basePath}`,
      requiereAuth(sql),
      requiereRol('ALUMNO'),
      requiereEmailVerificado(sql),
      async (c) => c.json(await listarAsociacionesAlumno(sql, cfg, c.get('actor').id)),
    );

    app.put(
      `/api/alumnos/me/${basePath}/:id`,
      requiereAuth(sql),
      requiereRol('ALUMNO'),
      requiereEmailVerificado(sql),
      uuidParam(),
      async (c) => {
        const actor = c.get('actor');
        const body = (await c.req.json().catch(() => null)) as { nivel?: unknown } | null;
        if (!body || typeof body.nivel !== 'string') return c.json({ error: 'Datos no válidos' }, 400);
        try {
          const r = await asociarAlumno(sql, cfg, actor.id, c.req.param('id'), body.nivel, actor.id);
          if (r !== 'ok') return c.json({ error: 'No encontrado' }, 404);
          return c.json({ ok: true });
        } catch (err) {
          if (err instanceof DatosInvalidosError) return c.json({ error: err.message }, 400);
          throw err;
        }
      },
    );

    app.delete(
      `/api/alumnos/me/${basePath}/:id`,
      requiereAuth(sql),
      requiereRol('ALUMNO'),
      requiereEmailVerificado(sql),
      uuidParam(),
      async (c) => {
        const ok = await desasociarAlumno(sql, cfg, c.get('actor').id, c.req.param('id'), c.get('actor').id);
        if (!ok) return c.json({ error: 'No encontrado' }, 404);
        return c.body(null, 204);
      },
    );

    // Catálogo: renombrar (ADMIN). 409 si el nuevo nombre ya existe (unique).
    app.patch(`/api/${basePath}/:id`, requiereAuth(sql), requiereRol('ADMIN'), uuidParam(), async (c) => {
      const actor = c.get('actor');
      const body = (await c.req.json().catch(() => null)) as { nombre?: unknown } | null;
      if (!body || typeof body.nombre !== 'string') return c.json({ error: 'Datos no válidos' }, 400);
      try {
        const item = await renombrarItemCatalogo(sql, cfg, c.req.param('id'), body.nombre, actor.id);
        if (!item) return c.json({ error: 'No encontrado' }, 404);
        return c.json(item);
      } catch (err) {
        if (err instanceof RecursoDuplicadoError) return c.json({ error: err.message }, 409);
        if (err instanceof DatosInvalidosError) return c.json({ error: err.message }, 400);
        throw err;
      }
    });

    // Catálogo: borrar en cascada (ADMIN) — borra el item y sus asociaciones.
    app.delete(`/api/${basePath}/:id`, requiereAuth(sql), requiereRol('ADMIN'), uuidParam(), async (c) => {
      const actor = c.get('actor');
      const ok = await borrarItemCatalogoEnCascada(sql, cfg, c.req.param('id'), actor.id);
      if (!ok) return c.json({ error: 'No encontrado' }, 404);
      return c.body(null, 204);
    });

    // Admin edita las asociaciones de un alumno (por student_id): fija/actualiza el
    // nivel. Reutiliza `asociarAlumno` resolviendo el user del alumno.
    app.put(
      `/api/alumnos/:id/${basePath}/:catalogId`,
      requiereAuth(sql),
      requiereRol('ADMIN'),
      uuidParam('id'),
      uuidParam('catalogId'),
      async (c) => {
        const actor = c.get('actor');
        const body = (await c.req.json().catch(() => null)) as { nivel?: unknown } | null;
        if (!body || typeof body.nivel !== 'string') return c.json({ error: 'Datos no válidos' }, 400);
        const userId = await obtenerUserIdDeStudent(sql, c.req.param('id'));
        if (!userId) return c.json({ error: 'No encontrado' }, 404);
        try {
          const r = await asociarAlumno(sql, cfg, userId, c.req.param('catalogId'), body.nivel, actor.id);
          if (r !== 'ok') return c.json({ error: 'No encontrado' }, 404);
          return c.json({ ok: true });
        } catch (err) {
          if (err instanceof DatosInvalidosError) return c.json({ error: err.message }, 400);
          throw err;
        }
      },
    );

    app.delete(
      `/api/alumnos/:id/${basePath}/:catalogId`,
      requiereAuth(sql),
      requiereRol('ADMIN'),
      uuidParam('id'),
      uuidParam('catalogId'),
      async (c) => {
        const actor = c.get('actor');
        const userId = await obtenerUserIdDeStudent(sql, c.req.param('id'));
        if (!userId) return c.json({ error: 'No encontrado' }, 404);
        const ok = await desasociarAlumno(sql, cfg, userId, c.req.param('catalogId'), actor.id);
        if (!ok) return c.json({ error: 'No encontrado' }, 404);
        return c.body(null, 204);
      },
    );
  };

  registrarCatalogo('skills', SKILL_CFG);
  registrarCatalogo('idiomas', LANGUAGE_CFG);

  return app;
}
