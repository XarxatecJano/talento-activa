import { describe, it, expect } from 'vitest';
import { urlsPropiasParaOlvido } from '../../src/model/student.js';
import { crearAlmacenamientoMemoria, BUCKETS } from '../../src/controller/storage.js';

/**
 * MEDIO 1 (revisión 2026-12-08): el barrido del derecho al olvido deriva los paths a
 * borrar de URLs que el propio alumno puede fijar a mano (`foto_url`, `cv_url`,
 * `thumbnail_url` admiten URLs http(s) pegadas: `CAMPOS_URL_FICHA` solo valida el
 * esquema). En buckets públicos, un alumno podría pegar la URL del objeto de OTRO
 * alumno y, al ejercer su olvido, provocar el borrado del archivo ajeno (IDOR de
 * borrado cruzado, la misma clase que T21 cerró con `pathBorrableSeguro`).
 *
 * `urlsPropiasParaOlvido` filtra el snapshot de URLs para quedarse SOLO con las que
 * apuntan a objetos del propio alumno (segmento de dueño del path == su `user_id`).
 */
const OWNER = '11111111-1111-4111-8111-111111111111';
const OTRO = '22222222-2222-4222-8222-222222222222';
const urlPublica = (path: string) => `https://x.supabase.co/storage/v1/object/public/${path}`;

describe('model/student — urlsPropiasParaOlvido (cierre del borrado cruzado, MEDIO 1)', () => {
  it('conserva las URLs de objetos del propio alumno (foto, CV, miniaturas)', async () => {
    const alm = crearAlmacenamientoMemoria();
    const foto = await alm.subir('foto', OWNER, { nombre: 'f.png', contentType: 'image/png', datos: new Uint8Array([1]) });
    const cv = await alm.subir('cv', OWNER, { nombre: 'cv.pdf', contentType: 'application/pdf', datos: new Uint8Array([2]) });
    const mini1 = await alm.subir('miniatura', OWNER, { nombre: 'm1.jpg', contentType: 'image/jpeg', datos: new Uint8Array([3]) });
    const mini2 = await alm.subir('miniatura', OWNER, { nombre: 'm2.jpg', contentType: 'image/jpeg', datos: new Uint8Array([4]) });

    const propias = urlsPropiasParaOlvido(OWNER, foto.url, cv.url, [mini1.url, mini2.url]);

    expect(propias).toEqual([foto.url, cv.url, mini1.url, mini2.url]);
  });

  it('descarta la URL pegada a mano que apunta al objeto de OTRO alumno (borrado cruzado)', async () => {
    const alm = crearAlmacenamientoMemoria();
    // El objeto es del OTRO alumno; su URL pública circula (buckets públicos).
    const cvAjeno = await alm.subir('cv', OTRO, { nombre: 'ajeno.pdf', contentType: 'application/pdf', datos: new Uint8Array([9]) });
    const fotoPropia = await alm.subir('foto', OWNER, { nombre: 'yo.png', contentType: 'image/png', datos: new Uint8Array([1]) });

    // El alumno OWNER pegó en su `cv_url` la URL del CV del OTRO.
    const propias = urlsPropiasParaOlvido(OWNER, fotoPropia.url, cvAjeno.url, []);

    expect(propias).toEqual([fotoPropia.url]); // solo lo suyo; el ajeno no se barrería.
    expect(propias).not.toContain(cvAjeno.url);
  });

  it('descarta la miniatura pegada que apunta al objeto de otro alumno', async () => {
    const alm = crearAlmacenamientoMemoria();
    const miniAjena = await alm.subir('miniatura', OTRO, { nombre: 'ajena.jpg', contentType: 'image/jpeg', datos: new Uint8Array([7]) });
    const miniPropia = await alm.subir('miniatura', OWNER, { nombre: 'mia.jpg', contentType: 'image/jpeg', datos: new Uint8Array([8]) });

    const propias = urlsPropiasParaOlvido(OWNER, null, null, [miniPropia.url, miniAjena.url]);

    expect(propias).toEqual([miniPropia.url]);
  });

  it('ignora URLs externas, nulas y vacías (no son objetos de Storage propios)', () => {
    const propias = urlsPropiasParaOlvido(OWNER, 'https://externo.example/foto.png', null, ['', undefined as unknown as string]);
    expect(propias).toEqual([]);
  });

  it('descarta traversal y bucket que no corresponde al tipo del campo', () => {
    // bucket de cv en el campo foto; traversal; todos del propio owner pero mal formados.
    const traversal = urlPublica(`${BUCKETS.foto}/${OWNER}/../otro.png`);
    const bucketCruzado = urlPublica(`${BUCKETS.cv}/${OWNER}/00000000-0000-4000-8000-000000000000.pdf`);
    const propias = urlsPropiasParaOlvido(OWNER, bucketCruzado, traversal, []);
    expect(propias).toEqual([]);
  });
});
