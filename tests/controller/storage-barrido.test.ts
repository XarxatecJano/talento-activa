import { describe, it, expect } from 'vitest';
import {
  crearAlmacenamientoMemoria,
  barrerArchivos,
  type Almacenamiento,
} from '../../src/controller/storage.js';

/**
 * ALTO 1 (revisión 2026-12-07): el derecho al olvido debe borrar también los
 * archivos del Storage (foto, CV, miniaturas), no solo las filas de BD. En buckets
 * públicos, un objeto no borrado queda accesible para siempre por su URL (RGPD).
 * `barrerArchivos` deriva el path de cada URL guardada y borra best-effort.
 */
describe('controller/storage — barrido de archivos (derecho al olvido, ALTO 1)', () => {
  it('borra los objetos de Storage correspondientes a las URLs guardadas', async () => {
    const alm = crearAlmacenamientoMemoria();
    const foto = await alm.subir('foto', 'owner-1', { nombre: 'f.png', contentType: 'image/png', datos: new Uint8Array([1]) });
    const cv = await alm.subir('cv', 'owner-1', { nombre: 'cv.pdf', contentType: 'application/pdf', datos: new Uint8Array([2]) });
    const mini = await alm.subir('miniatura', 'owner-1', { nombre: 'm.jpg', contentType: 'image/jpeg', datos: new Uint8Array([3]) });
    expect(alm.archivos.size).toBe(3);

    const borrados = await barrerArchivos(alm, [foto.url, cv.url, mini.url]);

    expect(borrados).toBe(3);
    expect(alm.archivos.size).toBe(0);
  });

  it('ignora URLs externas y valores nulos/vacíos (no son objetos de Storage)', async () => {
    const alm = crearAlmacenamientoMemoria();
    const cv = await alm.subir('cv', 'owner-1', { nombre: 'cv.pdf', contentType: 'application/pdf', datos: new Uint8Array([9]) });

    const borrados = await barrerArchivos(alm, [
      null,
      undefined,
      '',
      'https://externo.example/perfil/foto.png', // URL antigua externa: sin path.
      cv.url,
    ]);

    expect(borrados).toBe(1); // solo el CV de Storage.
    expect(alm.archivos.size).toBe(0);
  });

  it('es best-effort: un fallo de borrado no aborta el barrido de los demás', async () => {
    const alm = crearAlmacenamientoMemoria();
    const foto = await alm.subir('foto', 'owner-1', { nombre: 'f.png', contentType: 'image/png', datos: new Uint8Array([1]) });
    const cv = await alm.subir('cv', 'owner-1', { nombre: 'cv.pdf', contentType: 'application/pdf', datos: new Uint8Array([2]) });

    // Almacenamiento que revienta al borrar el primer objeto (p. ej. error de red).
    let primera = true;
    const inestable: Almacenamiento = {
      subir: alm.subir,
      async borrar(path) {
        if (primera) {
          primera = false;
          throw new Error('fallo de red');
        }
        await alm.borrar(path);
      },
    };

    const borrados = await barrerArchivos(inestable, [foto.url, cv.url]);

    expect(borrados).toBe(1); // el segundo se borró pese al fallo del primero.
  });
});
