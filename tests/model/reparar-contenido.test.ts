import { describe, it, expect } from 'vitest';
import {
  CAMPOS_CONTENIDO_FICHA,
  tieneContenidoFicha,
  debeRepararseCompletado,
  type FilaContenidoFicha,
} from '../../src/model/recordatorios.js';

/** Fila base: alumno legado sin ningún contenido ni filled_at. */
const vacia = (): FilaContenidoFicha => ({
  filled_at: null,
  bio: null,
  cv_url: null,
  foto_url: null,
  consent_at: null,
  linkedin: null,
  github: null,
  ubicacion: null,
  modalidad: null,
  estado_laboral: null,
});

describe('model/recordatorios — detección de ficha con contenido (ALTO 2, backfill filled_at)', () => {
  it('una ficha completamente vacía no tiene contenido', () => {
    expect(tieneContenidoFicha(vacia())).toBe(false);
  });

  it('cada campo de contenido, por sí solo, marca la ficha como rellena', () => {
    for (const campo of CAMPOS_CONTENIDO_FICHA) {
      const fila = { ...vacia(), [campo]: 'valor' } as FilaContenidoFicha;
      expect(tieneContenidoFicha(fila), `campo ${campo}`).toBe(true);
    }
  });

  it('filled_at por sí solo NO cuenta como "contenido" (es señal aparte)', () => {
    // `tieneContenidoFicha` mira solo campos de la ficha; el filled_at lo valora
    // `debeRepararseCompletado`. Así separamos ambas señales con claridad.
    expect(tieneContenidoFicha({ ...vacia(), filled_at: new Date() })).toBe(false);
  });

  it('debeRepararseCompletado: true si hay filled_at, aunque no haya contenido', () => {
    expect(debeRepararseCompletado({ ...vacia(), filled_at: new Date() })).toBe(true);
  });

  it('debeRepararseCompletado: true para un alumno legado con contenido pero sin filled_at', () => {
    // El caso del hallazgo ALTO 2: rellenó la ficha antes de que existiera
    // `filled_at`; sin este backfill el tick lo inactivaría indebidamente.
    expect(debeRepararseCompletado({ ...vacia(), bio: 'Soy dev', consent_at: new Date() })).toBe(true);
  });

  it('debeRepararseCompletado: false para un alumno sin filled_at y sin contenido (ficha realmente vacía)', () => {
    expect(debeRepararseCompletado(vacia())).toBe(false);
  });
});
