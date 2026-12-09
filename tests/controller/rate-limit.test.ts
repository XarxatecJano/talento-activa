import { describe, it, expect } from 'vitest';
import { crearLimitadorTasa } from '../../src/controller/rate-limit.js';

/**
 * Tests PUROS del limitador de tasa (MENOR 1, revisión 2026-12-07). No tocan BD ni
 * relojes reales: el instante `ahora` (ms epoch) entra por parámetro, como el resto
 * del ciclo determinista del proyecto. Cubren el cupo por ventana, la independencia
 * por clave, el deslizamiento de la ventana y que un intento denegado no castigue más.
 */
describe('controller/rate-limit — crearLimitadorTasa (puro)', () => {
  const HORA = 60 * 60 * 1000;

  it('permite hasta `max` intentos dentro de la ventana y deniega el siguiente', () => {
    const lim = crearLimitadorTasa({ max: 3, ventanaMs: HORA });
    const t = 1_000_000;
    expect(lim.permite('k', t)).toBe(true);
    expect(lim.permite('k', t + 1)).toBe(true);
    expect(lim.permite('k', t + 2)).toBe(true);
    expect(lim.permite('k', t + 3)).toBe(false); // 4º supera el cupo
  });

  it('claves distintas no interfieren entre sí (cada una con su propio cupo)', () => {
    const lim = crearLimitadorTasa({ max: 1, ventanaMs: HORA });
    const t = 500;
    expect(lim.permite('ip-a:ana@x', t)).toBe(true);
    expect(lim.permite('ip-b:beto@x', t)).toBe(true); // otra clave: su primer intento pasa
    expect(lim.permite('ip-a:ana@x', t + 1)).toBe(false); // la primera clave ya gastó su cupo
  });

  it('la ventana desliza: pasado `ventanaMs` se libera cupo', () => {
    const lim = crearLimitadorTasa({ max: 2, ventanaMs: HORA });
    const t = 0;
    expect(lim.permite('k', t)).toBe(true);
    expect(lim.permite('k', t + 10)).toBe(true);
    expect(lim.permite('k', t + 20)).toBe(false); // cupo agotado dentro de la hora
    // Más de una hora después del primer intento → aquel ya no cuenta, se libera 1 hueco.
    expect(lim.permite('k', t + HORA + 1)).toBe(true);
  });

  it('un intento denegado no consume cupo extra ni alarga el bloqueo', () => {
    const lim = crearLimitadorTasa({ max: 1, ventanaMs: HORA });
    const t = 0;
    expect(lim.permite('k', t)).toBe(true); // consume el único hueco
    expect(lim.permite('k', t + 100)).toBe(false); // denegado
    expect(lim.permite('k', t + 200)).toBe(false); // sigue denegado (no se añadió el denegado)
    // El bloqueo expira una hora después del ÚNICO intento permitido (t), no de los denegados.
    expect(lim.permite('k', t + HORA + 1)).toBe(true);
  });

  it('max = 1: solo el primer intento de la ventana pasa', () => {
    const lim = crearLimitadorTasa({ max: 1, ventanaMs: HORA });
    expect(lim.permite('k', 10)).toBe(true);
    expect(lim.permite('k', 11)).toBe(false);
  });
});
