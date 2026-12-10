import { describe, it, expect } from 'vitest';
import { validarContenidoArchivo } from '../../src/controller/storage.js';
import { DatosInvalidosError } from '../../src/model/errors.js';

/**
 * BAJO 1 (revisión 2026-12-07): el content-type del multipart lo declara el cliente y
 * es espoofeable; `validarArchivo` solo comprueba la whitelist de content-type y el
 * tamaño, no el contenido real. `validarContenidoArchivo` añade defensa en profundidad:
 * valida los **magic bytes** (firma del contenido) contra el content-type declarado, de
 * modo que un fichero cuyo contenido no coincide con el tipo que dice ser se rechaza
 * ANTES de reenviarlo al almacenamiento.
 *
 * La firma se comprueba por **prefijo** (los primeros bytes identificativos), suficiente
 * para frustrar el espoofeo (subir HTML/SVG/EXE renombrado) sin reimplementar un parser
 * de cada formato. Función pura y testeable, sin BD.
 */

// Prefijos de contenido real válidos para cada tipo de la whitelist.
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
// WEBP: contenedor RIFF -> "RIFF" ....(tamaño).... "WEBP"
const WEBP = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, // "RIFF"
  0x1a, 0x00, 0x00, 0x00, // tamaño (irrelevante para la firma)
  0x57, 0x45, 0x42, 0x50, // "WEBP"
  0x56, 0x50, 0x38, 0x20, // "VP8 "
]);
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]); // "%PDF-1.7"

// Contenido malicioso/ajeno declarado con otro content-type.
const HTML = new Uint8Array([0x3c, 0x21, 0x44, 0x4f, 0x43, 0x54, 0x59, 0x50, 0x45]); // "<!DOCTYPE"
const SVG = new Uint8Array([0x3c, 0x73, 0x76, 0x67, 0x20]); // "<svg "

describe('controller/storage — validarContenidoArchivo (magic bytes, BAJO 1)', () => {
  it('acepta contenido cuyo prefijo coincide con el content-type declarado', () => {
    expect(() => validarContenidoArchivo('image/png', PNG)).not.toThrow();
    expect(() => validarContenidoArchivo('image/jpeg', JPEG)).not.toThrow();
    expect(() => validarContenidoArchivo('image/webp', WEBP)).not.toThrow();
    expect(() => validarContenidoArchivo('application/pdf', PDF)).not.toThrow();
  });

  it('rechaza HTML declarado como imagen (espoofeo de content-type)', () => {
    expect(() => validarContenidoArchivo('image/png', HTML)).toThrow(DatosInvalidosError);
    expect(() => validarContenidoArchivo('image/jpeg', HTML)).toThrow(DatosInvalidosError);
    expect(() => validarContenidoArchivo('image/webp', HTML)).toThrow(DatosInvalidosError);
  });

  it('rechaza SVG declarado como imagen de mapa de bits (vector con scripts)', () => {
    expect(() => validarContenidoArchivo('image/png', SVG)).toThrow(DatosInvalidosError);
  });

  it('rechaza un PDF declarado como PNG y viceversa (tipo cruzado)', () => {
    expect(() => validarContenidoArchivo('image/png', PDF)).toThrow(DatosInvalidosError);
    expect(() => validarContenidoArchivo('application/pdf', PNG)).toThrow(DatosInvalidosError);
  });

  it('rechaza un WEBP con cabecera RIFF pero sin el marcador WEBP (ej. WAV/AVI)', () => {
    const riffWav = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, // "RIFF"
      0x24, 0x00, 0x00, 0x00,
      0x57, 0x41, 0x56, 0x45, // "WAVE" (no "WEBP")
    ]);
    expect(() => validarContenidoArchivo('image/webp', riffWav)).toThrow(DatosInvalidosError);
  });

  it('rechaza un fichero demasiado corto para contener la firma', () => {
    expect(() => validarContenidoArchivo('image/png', new Uint8Array([0x89, 0x50]))).toThrow(DatosInvalidosError);
    expect(() => validarContenidoArchivo('image/webp', new Uint8Array([0x52, 0x49, 0x46, 0x46]))).toThrow(
      DatosInvalidosError,
    );
    expect(() => validarContenidoArchivo('application/pdf', new Uint8Array([]))).toThrow(DatosInvalidosError);
  });

  it('rechaza un content-type sin firma conocida (defensa en profundidad)', () => {
    expect(() => validarContenidoArchivo('text/html', HTML)).toThrow(DatosInvalidosError);
    expect(() => validarContenidoArchivo('image/svg+xml', SVG)).toThrow(DatosInvalidosError);
    expect(() => validarContenidoArchivo('image/gif', new Uint8Array([0x47, 0x49, 0x46, 0x38]))).toThrow(
      DatosInvalidosError,
    );
  });

  // Guardia de regresión: los fixtures de los tests BLOQUEADOS de subida por endpoint
  // (`storage-upload.test.ts`) deben seguir pasando la validación de contenido. Si esta
  // guarda se rompe, la firma se ha endurecido de más y rompería tests bloqueados.
  it('acepta los fixtures de los tests bloqueados de subida (prefijo correcto)', () => {
    const pngFixture = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]); // "\x89PNG...."
    const pdfFixture = new Uint8Array([37, 80, 68, 70, 9, 8, 7]); // "%PDF..."
    expect(() => validarContenidoArchivo('image/png', pngFixture)).not.toThrow();
    expect(() => validarContenidoArchivo('application/pdf', pdfFixture)).not.toThrow();
  });
});
