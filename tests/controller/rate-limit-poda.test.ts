import { describe, it, expect } from 'vitest';
import { crearLimitadorTasa, ipParaLimite } from '../../src/controller/rate-limit.js';

/**
 * Robustez del limitador de tasa (MENOR 1, revisión 2026-12-09):
 *
 * (a) `ipParaLimite` deriva la clave de IP de una cabecera **de confianza** (puesta
 *     por el proxy propio), no del primer salto de `x-forwarded-for` que el cliente
 *     puede fabricar. Preferimos `x-real-ip`; si no, el **último** salto de
 *     `x-forwarded-for` (el que añade el proxy más cercano), nunca el primero.
 *
 * (b) `crearLimitadorTasa` **poda globalmente** las claves inactivas (sin marcas
 *     vigentes en la ventana) cuando el mapa roza un tope, de modo que un proceso de
 *     larga vida no acumula entradas para siempre. `tamano()` expone el nº de claves
 *     en memoria para poder observar la poda.
 *
 * Tests PUROS (sin BD ni relojes reales): el instante `ahora` entra por parámetro.
 */
describe('controller/rate-limit — robustez (MENOR 1 2026-12-09)', () => {
  const HORA = 60 * 60 * 1000;

  describe('ipParaLimite — clave de IP no espoofeable', () => {
    it('prefiere x-real-ip cuando está presente', () => {
      expect(
        ipParaLimite({ xForwardedFor: '1.2.3.4, 5.6.7.8', xRealIp: '9.9.9.9' }),
      ).toBe('9.9.9.9');
    });

    it('sin x-real-ip usa el ÚLTIMO salto de x-forwarded-for (el añadido por el proxy)', () => {
      // El cliente puede fabricar el primer valor; el proxy propio añade el real al final.
      expect(ipParaLimite({ xForwardedFor: 'spoof-1, spoof-2, 203.0.113.7' })).toBe('203.0.113.7');
    });

    it('un único salto en x-forwarded-for se usa tal cual', () => {
      expect(ipParaLimite({ xForwardedFor: '203.0.113.7' })).toBe('203.0.113.7');
    });

    it('recorta espacios y descarta saltos vacíos al tomar el último', () => {
      expect(ipParaLimite({ xForwardedFor: '1.1.1.1,  203.0.113.7 , ' })).toBe('203.0.113.7');
    });

    it('sin cabeceras devuelve el centinela `sin-ip`', () => {
      expect(ipParaLimite({})).toBe('sin-ip');
      expect(ipParaLimite({ xForwardedFor: '   ', xRealIp: '' })).toBe('sin-ip');
    });
  });

  describe('poda global de claves inactivas', () => {
    it('elimina las claves sin marcas vigentes cuando el mapa supera el tope', () => {
      const lim = crearLimitadorTasa({ max: 5, ventanaMs: HORA, maxClaves: 3 });
      // Tres claves distintas en t=0 (todas con una marca). Llega al tope.
      expect(lim.permite('a', 0)).toBe(true);
      expect(lim.permite('b', 0)).toBe(true);
      expect(lim.permite('c', 0)).toBe(true);
      expect(lim.tamano()).toBe(3);

      // Mucho después de la ventana (a/b/c ya no están vigentes): una clave nueva
      // dispara la poda global y barre las tres inactivas antes de insertarse.
      expect(lim.permite('d', HORA + 1)).toBe(true);
      expect(lim.tamano()).toBe(1); // solo queda 'd'
    });

    it('la poda no afecta a las claves activas (siguen contando para su cupo)', () => {
      const lim = crearLimitadorTasa({ max: 1, ventanaMs: HORA, maxClaves: 2 });
      expect(lim.permite('viva', 0)).toBe(true); // marca vigente
      expect(lim.permite('vieja', 0)).toBe(true);
      // Nueva clave dentro de la ventana: 'vieja' y 'viva' siguen vigentes, no se barren.
      expect(lim.permite('nueva', 10)).toBe(true);
      // 'viva' conserva su marca → su cupo (1) sigue agotado dentro de la ventana.
      expect(lim.permite('viva', 20)).toBe(false);
    });

    it('tamano() refleja el número de claves rastreadas', () => {
      const lim = crearLimitadorTasa({ max: 3, ventanaMs: HORA });
      expect(lim.tamano()).toBe(0);
      lim.permite('x', 0);
      lim.permite('x', 1);
      expect(lim.tamano()).toBe(1); // misma clave, una sola entrada
      lim.permite('y', 2);
      expect(lim.tamano()).toBe(2);
    });
  });
});
