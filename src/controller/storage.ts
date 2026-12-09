/**
 * Abstracción del almacenamiento de archivos (foto de alumno, CV, miniatura de
 * proyecto). Espeja el patrón de `EnviadorEmail`: una interfaz + un doble en
 * memoria para test/dev, y una implementación real (Supabase Storage) que se
 * selecciona por entorno en la raíz de composición `crearAlmacenamiento()`
 * (ver `storage-supabase.ts`).
 *
 * **Decisión de arquitectura:** subida por PROXY. El navegador sube los bytes al
 * backend (multipart/form-data) y el backend los reenvía a Supabase Storage con
 * la service role key; NUNCA se exponen claves de Supabase al cliente ni se usan
 * signed upload URLs. La frontera de seguridad (whitelist de content-type y
 * límite de tamaño) se aplica en el backend, en `validarArchivo`.
 */
import { DatosInvalidosError } from '../model/errors.js';

export type TipoArchivo = 'foto' | 'cv' | 'miniatura';

/** Un archivo a subir, ya resuelto desde el multipart por el controlador. */
export interface ArchivoSubir {
  nombre: string;
  contentType: string;
  datos: Uint8Array;
}

/**
 * Almacenamiento de archivos. `subir` devuelve la `url` a persistir en la ficha/
 * proyecto y el `path` interno (bucket-cualificado: `<bucket>/<objeto>`) con el
 * que luego se puede `borrar`. `borrar` es idempotente.
 */
export interface Almacenamiento {
  /**
   * Sube un archivo bajo el prefijo del dueño (`ownerId`). El objeto se guarda en
   * `<bucket>/<ownerId>/<uuid>.<ext>` para que el borrado al reemplazar solo pueda
   * alcanzar objetos del propio dueño (ver `pathBorrableSeguro`): defensa contra
   * IDOR de borrado cruzado (buckets públicos → paths no secretos).
   */
  subir(tipo: TipoArchivo, ownerId: string, archivo: ArchivoSubir): Promise<{ url: string; path: string }>;
  borrar(path: string): Promise<void>;
}

/** Bucket de Supabase Storage por tipo de archivo. */
export const BUCKETS: Record<TipoArchivo, string> = {
  foto: 'fotos',
  cv: 'cvs',
  miniatura: 'miniaturas',
};

/** Content-types admitidos por tipo (whitelist estricta). */
export const CONTENT_TYPES: Record<TipoArchivo, readonly string[]> = {
  foto: ['image/png', 'image/jpeg', 'image/webp'],
  miniatura: ['image/png', 'image/jpeg', 'image/webp'],
  cv: ['application/pdf'],
};

/** Límite de tamaño en bytes por tipo. Imágenes 5 MB; CV 10 MB. */
export const LIMITES: Record<TipoArchivo, number> = {
  foto: 5 * 1024 * 1024,
  miniatura: 5 * 1024 * 1024,
  cv: 10 * 1024 * 1024,
};

/** Extensión del objeto según el content-type (para un nombre de objeto limpio). */
const EXT_POR_CONTENT_TYPE: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
};

/**
 * Valida un archivo contra la whitelist de content-type y el límite de tamaño de
 * su tipo. Regla de dominio pura y testeable: se comprueba en la capa de
 * aplicación antes de subir.
 *
 * NOTA (mejora futura, BAJO 1): el content-type se toma del multipart y es
 * spoofeable; no se validan magic bytes. El impacto XSS queda mitigado porque el
 * objeto se sirve con el content-type de la whitelist (Supabase lo fija en la
 * subida), no con el declarado por el cliente. Validar magic bytes se deja para
 * una iteración posterior.
 *
 * @throws {DatosInvalidosError} content-type no admitido, archivo vacío o
 * demasiado grande.
 */
export function validarArchivo(tipo: TipoArchivo, contentType: string, tamanoBytes: number): void {
  if (!CONTENT_TYPES[tipo].includes(contentType)) {
    throw new DatosInvalidosError(`Tipo de archivo no admitido para ${tipo}.`);
  }
  if (!Number.isFinite(tamanoBytes) || tamanoBytes <= 0) {
    throw new DatosInvalidosError('El archivo está vacío.');
  }
  if (tamanoBytes > LIMITES[tipo]) {
    throw new DatosInvalidosError(`El archivo supera el tamaño máximo para ${tipo}.`);
  }
}

/**
 * Genera el path bucket-cualificado `<bucket>/<ownerId>/<objeto>` para una subida.
 * El objeto es único (`crypto.randomUUID()`) con la extensión derivada del
 * content-type; el prefijo del dueño permite acotar el borrado a objetos propios.
 */
export function generarPath(tipo: TipoArchivo, ownerId: string, contentType: string): string {
  const ext = EXT_POR_CONTENT_TYPE[contentType] ?? '';
  return `${BUCKETS[tipo]}/${ownerId}/${crypto.randomUUID()}${ext}`;
}

/**
 * Patrón de un nombre de objeto legítimo: un UUID (`crypto.randomUUID()`) con una
 * de las extensiones de la whitelist. Rechaza traversal (`..`) y nombres
 * arbitrarios: defensa en profundidad en `pathBorrableSeguro`.
 */
const OBJETO_VALIDO = /^[0-9a-f-]{36}\.(png|jpe?g|webp|pdf)$/;

/**
 * Decide si la URL guardada en la ficha/proyecto apunta a un objeto que el actor
 * autenticado **puede** borrar al reemplazar un archivo. Devuelve el path
 * bucket-cualificado a borrar solo si TODO se cumple; `null` en cualquier otro
 * caso (no borrar):
 *
 * - la URL corresponde a un objeto de almacenamiento (`pathDesdeUrl`),
 * - el path tiene exactamente la forma `<bucket>/<ownerId>/<objeto>`,
 * - el bucket es el del `tipo`,
 * - el segmento de dueño es **exactamente** el `actorId` autenticado, y
 * - el objeto casa `OBJETO_VALIDO` (uuid + extensión; sin traversal).
 *
 * Así un alumno solo puede provocar el borrado de objetos bajo SU propio prefijo:
 * cierra el IDOR de borrado cruzado (buckets públicos → paths conocidos). Función
 * pura y testeable.
 */
export function pathBorrableSeguro(
  url: string | null | undefined,
  actorId: string,
  tipo: TipoArchivo,
): string | null {
  const path = pathDesdeUrl(url);
  if (!path) return null;
  const partes = path.split('/');
  if (partes.length !== 3) return null;
  const [bucket, owner, objeto] = partes as [string, string, string];
  if (bucket !== BUCKETS[tipo]) return null;
  if (owner !== actorId) return null;
  if (!OBJETO_VALIDO.test(objeto)) return null;
  return path;
}

/**
 * Segmento común de las URLs públicas de Supabase Storage. El doble en memoria
 * imita esta misma forma (sobre un host sintético) para que un único parser
 * (`pathDesdeUrl`) reconstruya el `path` tanto de URLs reales como de memoria.
 */
const MARCADOR_PUBLICO = '/storage/v1/object/public/';

/** Host sintético del doble en memoria. Las URLs son https (válidas para la UI). */
const HOST_MEMORIA = 'https://storage.memoria.local';

/**
 * Reconstruye el `path` bucket-cualificado a partir de una URL guardada (la que se
 * persiste en la ficha/proyecto). Reconoce tanto las URLs públicas de Supabase
 * Storage como las del doble en memoria (misma forma). Devuelve `null` si la URL
 * no corresponde a un objeto de almacenamiento (p. ej. una URL externa antigua),
 * lo que permite un borrado del anterior **best-effort** al reemplazar un archivo.
 */
export function pathDesdeUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const i = url.indexOf(MARCADOR_PUBLICO);
  if (i < 0) return null;
  const path = url.slice(i + MARCADOR_PUBLICO.length);
  return path.length > 0 ? path : null;
}

/**
 * Borrado **best-effort** de los objetos de Storage de una lista de URLs guardadas
 * (foto, CV y miniaturas de un alumno). Deriva el path de cada URL con `pathDesdeUrl`
 * — que devuelve `null` para URLs externas/antiguas o vacías, por lo que se ignoran —
 * y borra cada objeto tragándose los errores: la limpieza no debe revertir ni abortar
 * la operación de negocio que la dispara (el derecho al olvido, ya consumado en BD).
 *
 * Cierra el ALTO 1 (revisión 2026-12-07): en buckets públicos, un objeto no borrado
 * queda accesible indefinidamente por su URL (el CV es dato personal sensible), un
 * incumplimiento del derecho al olvido. A diferencia del borrado al reemplazar
 * archivo, aquí NO se exige `pathBorrableSeguro`: el dueño ya se conoce porque las
 * URLs provienen de las propias filas del alumno que se está borrando.
 *
 * @returns el número de objetos efectivamente borrados.
 */
export async function barrerArchivos(
  almacenamiento: Almacenamiento,
  urls: ReadonlyArray<string | null | undefined>,
): Promise<number> {
  let borrados = 0;
  for (const url of urls) {
    const path = pathDesdeUrl(url);
    if (!path) continue;
    try {
      await almacenamiento.borrar(path);
      borrados++;
    } catch {
      /* best-effort: un fallo de borrado no revierte el olvido ya consumado en BD */
    }
  }
  return borrados;
}

/** Entrada almacenada por el doble en memoria. */
export interface ArchivoMemoria {
  contentType: string;
  nombre: string;
  datos: Uint8Array;
}

/**
 * Doble de almacenamiento en memoria: guarda los bytes en un `Map` y genera URLs
 * sintéticas deterministas (`memoria://<bucket>/<objeto>`). Reutilizable por los
 * tests y por el defecto seguro en dev/test cuando no hay Supabase configurado.
 */
export function crearAlmacenamientoMemoria(): Almacenamiento & { archivos: Map<string, ArchivoMemoria> } {
  const archivos = new Map<string, ArchivoMemoria>();
  return {
    archivos,
    async subir(tipo: TipoArchivo, ownerId: string, archivo: ArchivoSubir): Promise<{ url: string; path: string }> {
      const path = generarPath(tipo, ownerId, archivo.contentType);
      archivos.set(path, {
        contentType: archivo.contentType,
        nombre: archivo.nombre,
        datos: archivo.datos,
      });
      return { url: `${HOST_MEMORIA}${MARCADOR_PUBLICO}${path}`, path };
    },
    async borrar(path: string): Promise<void> {
      archivos.delete(path);
    },
  };
}
