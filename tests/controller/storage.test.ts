import { describe, it, expect } from 'vitest';
import {
  validarArchivo,
  crearAlmacenamientoMemoria,
  pathDesdeUrl,
  pathBorrableSeguro,
  BUCKETS,
  LIMITES,
  type TipoArchivo,
} from '../../src/controller/storage.js';
import { DatosInvalidosError } from '../../src/model/errors.js';

const bytes = (n: number): Uint8Array => new Uint8Array(n);
const OWNER = '11111111-1111-4111-8111-111111111111';
const OTRO = '22222222-2222-4222-8222-222222222222';

describe('controller/storage — validarArchivo (regla de dominio pura)', () => {
  it('acepta content-types de imagen para foto y miniatura', () => {
    for (const tipo of ['foto', 'miniatura'] as TipoArchivo[]) {
      for (const ct of ['image/png', 'image/jpeg', 'image/webp']) {
        expect(() => validarArchivo(tipo, ct, 1024)).not.toThrow();
      }
    }
  });

  it('acepta application/pdf para cv', () => {
    expect(() => validarArchivo('cv', 'application/pdf', 1024)).not.toThrow();
  });

  it('rechaza content-type fuera de la whitelist de cada tipo', () => {
    expect(() => validarArchivo('foto', 'application/pdf', 1024)).toThrow(DatosInvalidosError);
    expect(() => validarArchivo('miniatura', 'text/html', 1024)).toThrow(DatosInvalidosError);
    expect(() => validarArchivo('cv', 'image/png', 1024)).toThrow(DatosInvalidosError);
    expect(() => validarArchivo('foto', 'image/svg+xml', 1024)).toThrow(DatosInvalidosError);
  });

  it('rechaza archivo vacío (0 bytes)', () => {
    expect(() => validarArchivo('foto', 'image/png', 0)).toThrow(DatosInvalidosError);
  });

  it('rechaza tamaño por encima del límite de cada tipo', () => {
    expect(() => validarArchivo('foto', 'image/png', LIMITES.foto + 1)).toThrow(DatosInvalidosError);
    expect(() => validarArchivo('miniatura', 'image/png', LIMITES.miniatura + 1)).toThrow(DatosInvalidosError);
    expect(() => validarArchivo('cv', 'application/pdf', LIMITES.cv + 1)).toThrow(DatosInvalidosError);
  });

  it('acepta justo en el límite', () => {
    expect(() => validarArchivo('foto', 'image/png', LIMITES.foto)).not.toThrow();
    expect(() => validarArchivo('cv', 'application/pdf', LIMITES.cv)).not.toThrow();
  });
});

describe('controller/storage — doble en memoria', () => {
  it('subir guarda los bytes bajo el prefijo del dueño y devuelve url/path coherentes', async () => {
    const alm = crearAlmacenamientoMemoria();
    const datos = new Uint8Array([1, 2, 3, 4]);
    const { url, path } = await alm.subir('foto', OWNER, { nombre: 'yo.png', contentType: 'image/png', datos });

    // El path es `<bucket>/<ownerId>/<uuid>.<ext>`; la URL es https (válida para la
    // UI) y determinista a partir del path. `pathDesdeUrl` la revierte exactamente.
    expect(path.startsWith(`${BUCKETS.foto}/${OWNER}/`)).toBe(true);
    expect(url.startsWith('https://')).toBe(true);
    expect(pathDesdeUrl(url)).toBe(path);

    const guardado = alm.archivos.get(path);
    expect(guardado).toBeDefined();
    expect(guardado!.datos).toEqual(datos);
    expect(guardado!.contentType).toBe('image/png');
  });

  it('pathDesdeUrl revierte URLs públicas de Supabase y devuelve null si no aplica', () => {
    expect(pathDesdeUrl('https://x.supabase.co/storage/v1/object/public/cvs/abc.pdf')).toBe('cvs/abc.pdf');
    expect(pathDesdeUrl('https://ejemplo.com/otra/cosa.png')).toBeNull();
    expect(pathDesdeUrl(null)).toBeNull();
    expect(pathDesdeUrl(undefined)).toBeNull();
  });

  it('genera paths únicos para subidas distintas', async () => {
    const alm = crearAlmacenamientoMemoria();
    const a = await alm.subir('cv', OWNER, { nombre: 'cv.pdf', contentType: 'application/pdf', datos: bytes(10) });
    const b = await alm.subir('cv', OWNER, { nombre: 'cv.pdf', contentType: 'application/pdf', datos: bytes(10) });
    expect(a.path).not.toBe(b.path);
    expect(alm.archivos.size).toBe(2);
  });

  it('borrar elimina el archivo y es idempotente', async () => {
    const alm = crearAlmacenamientoMemoria();
    const { path } = await alm.subir('miniatura', OWNER, { nombre: 't.webp', contentType: 'image/webp', datos: bytes(8) });
    expect(alm.archivos.has(path)).toBe(true);

    await alm.borrar(path);
    expect(alm.archivos.has(path)).toBe(false);

    // Idempotente: borrar algo inexistente no lanza.
    await expect(alm.borrar(path)).resolves.toBeUndefined();
    await expect(alm.borrar('fotos/no-existe.png')).resolves.toBeUndefined();
  });
});

describe('controller/storage — pathBorrableSeguro (defensa contra IDOR de borrado)', () => {
  const urlPublica = (path: string) => `https://x.supabase.co/storage/v1/object/public/${path}`;

  it('devuelve el path de un objeto propio válido (mismo dueño, bucket del tipo, nombre uuid)', async () => {
    // Un path generado para OWNER es borrable por OWNER.
    const alm = crearAlmacenamientoMemoria();
    const { url, path } = await alm.subir('cv', OWNER, { nombre: 'cv.pdf', contentType: 'application/pdf', datos: bytes(4) });
    expect(pathBorrableSeguro(url, OWNER, 'cv')).toBe(path);
  });

  it('NO borra un objeto bajo el prefijo de otro dueño (IDOR)', () => {
    const ajeno = `${BUCKETS.cv}/${OTRO}/33333333-3333-4333-8333-333333333333.pdf`;
    expect(pathBorrableSeguro(urlPublica(ajeno), OWNER, 'cv')).toBeNull();
  });

  it('NO borra si el bucket no corresponde al tipo', () => {
    const otroBucket = `${BUCKETS.foto}/${OWNER}/44444444-4444-4444-8444-444444444444.png`;
    expect(pathBorrableSeguro(urlPublica(otroBucket), OWNER, 'cv')).toBeNull();
  });

  it('NO borra ante traversal ni nombres de objeto no uuid', () => {
    expect(pathBorrableSeguro(urlPublica(`${BUCKETS.cv}/${OWNER}/../otro.pdf`), OWNER, 'cv')).toBeNull();
    expect(pathBorrableSeguro(urlPublica(`${BUCKETS.cv}/${OWNER}/malicioso.pdf`), OWNER, 'cv')).toBeNull();
    expect(pathBorrableSeguro(urlPublica(`${BUCKETS.cv}/${OWNER}/sub/dir/x.pdf`), OWNER, 'cv')).toBeNull();
  });

  it('NO borra una URL externa que no sea de almacenamiento', () => {
    expect(pathBorrableSeguro('https://malicioso.com/robo.pdf', OWNER, 'cv')).toBeNull();
    expect(pathBorrableSeguro(null, OWNER, 'cv')).toBeNull();
  });
});
