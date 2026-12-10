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
import {
  BUCKETS,
  generarPath,
  pathBorrableSeguro,
  pathDesdeUrl,
  MARCADOR_PUBLICO,
  HOST_MEMORIA,
  type TipoArchivo,
} from '../model/storage-paths.js';

// Reexporta los helpers puros de paths para no romper los imports existentes
// (tests bloqueados incluidos): su definición vive ahora en `model/storage-paths.ts`
// para respetar la dirección de dependencias MVC (el modelo no importa del
// controlador). Ver MENOR 2 de la revisión 2026-12-09.
export { BUCKETS, generarPath, pathBorrableSeguro, pathDesdeUrl };
export type { TipoArchivo };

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
