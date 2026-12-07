/**
 * Implementación real de `Almacenamiento` sobre Supabase Storage, vía su API REST
 * (`fetch`, sin SDK nuevo; espeja `email-resend.ts`). Subida por PROXY: el backend
 * recibe los bytes del navegador y los reenvía a Supabase con la service role key,
 * que nunca llega al cliente.
 *
 * Buckets esperados en Supabase (ver `.env.example`): `fotos`, `cvs`, `miniaturas`.
 * Las URLs devueltas son URLs públicas del objeto; crea los buckets como públicos
 * (o ajusta a signed URLs en el futuro si han de ser privados).
 */
import type { Almacenamiento, ArchivoSubir, TipoArchivo } from './storage.js';
import { generarPath, crearAlmacenamientoMemoria } from './storage.js';

/** Separa un path bucket-cualificado `<bucket>/<objeto>` en sus dos partes. */
function separarPath(path: string): { bucket: string; objeto: string } {
  const i = path.indexOf('/');
  return i < 0 ? { bucket: path, objeto: '' } : { bucket: path.slice(0, i), objeto: path.slice(i + 1) };
}

function crearSupabase(baseUrl: string, serviceKey: string): Almacenamiento {
  const base = baseUrl.replace(/\/$/, '');
  return {
    async subir(tipo: TipoArchivo, ownerId: string, archivo: ArchivoSubir): Promise<{ url: string; path: string }> {
      const path = generarPath(tipo, ownerId, archivo.contentType);
      const { bucket, objeto } = separarPath(path);
      const res = await fetch(`${base}/storage/v1/object/${bucket}/${objeto}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${serviceKey}`,
          'Content-Type': archivo.contentType,
          'x-upsert': 'true',
          'cache-control': 'max-age=3600',
        },
        // Un `Uint8Array` (ArrayBufferView) es un cuerpo binario válido para fetch.
        body: Buffer.from(archivo.datos),
      });
      if (!res.ok) throw new Error(`Supabase Storage respondió ${res.status} al subir`);
      return { url: `${base}/storage/v1/object/public/${bucket}/${objeto}`, path };
    },
    async borrar(path: string): Promise<void> {
      const { bucket, objeto } = separarPath(path);
      if (!objeto) return; // path sin objeto: nada que borrar.
      // Idempotente: un 404 (ya no existe) no es un error para el llamante.
      const res = await fetch(`${base}/storage/v1/object/${bucket}/${objeto}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${serviceKey}` },
      });
      if (!res.ok && res.status !== 404) {
        throw new Error(`Supabase Storage respondió ${res.status} al borrar`);
      }
    },
  };
}

/**
 * Selecciona el almacenamiento según el entorno (raíz de composición):
 *
 * - Si están `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY`, devuelve la impl real
 *   sobre Supabase Storage (API REST con `fetch`).
 * - En otro caso, devuelve el doble en memoria (defecto seguro en dev/test). Los
 *   buckets por tipo son `fotos`/`cvs`/`miniaturas` (ver `BUCKETS`).
 */
export function crearAlmacenamiento(): Almacenamiento {
  const url = process.env.SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey) return crearAlmacenamientoMemoria();
  return crearSupabase(url, serviceKey);
}
