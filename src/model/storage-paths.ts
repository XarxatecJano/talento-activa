/**
 * Helpers **puros** de paths/URLs de Storage, sin dependencias de otras capas.
 *
 * Viven en el modelo (y no en `controller/storage.ts`) para respetar la dirección
 * de dependencias de la arquitectura MVC: el modelo no puede importar del
 * controlador. El modelo (`student.ts`) necesita `pathBorrableSeguro`/`TipoArchivo`
 * para acotar el borrado de objetos al propio dueño; el controlador
 * (`controller/storage.ts`) reexporta estos símbolos para que los imports
 * existentes (y los tests bloqueados) sigan siendo válidos.
 *
 * Cierra el MENOR 2 de la revisión 2026-12-09 (inversión de capas introducida al
 * resolver el ALTO 1 de 2026-12-07).
 */

export type TipoArchivo = 'foto' | 'cv' | 'miniatura';

/** Bucket de Supabase Storage por tipo de archivo. */
export const BUCKETS: Record<TipoArchivo, string> = {
  foto: 'fotos',
  cv: 'cvs',
  miniatura: 'miniaturas',
};

/** Extensión del objeto según el content-type (para un nombre de objeto limpio). */
const EXT_POR_CONTENT_TYPE: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
};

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
export const MARCADOR_PUBLICO = '/storage/v1/object/public/';

/** Host sintético del doble en memoria. Las URLs son https (válidas para la UI). */
export const HOST_MEMORIA = 'https://storage.memoria.local';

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
