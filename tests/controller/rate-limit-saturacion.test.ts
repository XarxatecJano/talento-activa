import { describe, it, expect } from 'vitest';
import { crearLimitadorTasa } from '../../src/controller/rate-limit.js';

/**
 * Política de saturación del limitador (MENOR 1, revisión 2026-12-10).
 *
 * El problema: cuando el mapa se satura de claves **activas** (un atacante fabrica
 * claves nuevas dentro de la ventana — `ip:email` con emails libres desde una misma
 * IP), la poda global no libera nada y, con la política histórica, (a) el mapa crece
 * sin tope y (b) la poda O(n) se dispara en cada petición con clave nueva, con n
 * subiendo: amplificación de CPU/memoria barata en los dos endpoints públicos sin
 * autenticar (`/forgot`, `/resend`).
 *
 * La corrección es **opt-in** (`politicaSaturacion: 'denegar'`), por lo que el defecto
 * conserva el comportamiento histórico y NO toca los tests bloqueados
 * `rate-limit.test.ts` ni `rate-limit-poda.test.ts` (que no pasan la opción). Con
 * `'denegar'`, tras una poda que no libera hueco, una clave NUEVA se rechaza
 * (fail-closed): el mapa queda acotado en `maxClaves` y la poda deja de crecer. Es
 * seguro e invisible para estos endpoints: el controlador ya responde el 200 genérico
 * sin enviar email, así que no rompe la anti-enumeración.
 *
 * Tests PUROS: el instante `ahora` (ms epoch) entra por parámetro.
 */
describe('controller/rate-limit — política de saturación (MENOR 1 2026-12-10)', () => {
  const HORA = 60 * 60 * 1000;

  it("por defecto ('permitir') admite claves nuevas aunque el mapa esté saturado de activas (histórico)", () => {
    const lim = crearLimitadorTasa({ max: 1, ventanaMs: HORA, maxClaves: 2 });
    expect(lim.permite('a', 0)).toBe(true);
    expect(lim.permite('b', 0)).toBe(true);
    // 2/2 activas: la clave nueva se admite igualmente y el mapa crece (comportamiento previo).
    expect(lim.permite('c', 10)).toBe(true);
    expect(lim.tamano()).toBe(3);
  });

  describe("politicaSaturacion: 'denegar'", () => {
    it('deniega una clave NUEVA cuando, tras podar, el mapa sigue saturado de activas', () => {
      const lim = crearLimitadorTasa({
        max: 1,
        ventanaMs: HORA,
        maxClaves: 2,
        politicaSaturacion: 'denegar',
      });
      expect(lim.permite('a', 0)).toBe(true);
      expect(lim.permite('b', 0)).toBe(true);
      // 2/2 activas; la poda no libera nada → la clave nueva se rechaza (fail-closed).
      expect(lim.permite('c', 10)).toBe(false);
    });

    it('no inserta la clave denegada: el mapa queda acotado en maxClaves', () => {
      const lim = crearLimitadorTasa({
        max: 1,
        ventanaMs: HORA,
        maxClaves: 2,
        politicaSaturacion: 'denegar',
      });
      expect(lim.permite('a', 0)).toBe(true);
      expect(lim.permite('b', 0)).toBe(true);
      expect(lim.tamano()).toBe(2);
      expect(lim.permite('c', 10)).toBe(false);
      expect(lim.tamano()).toBe(2); // no creció
      expect(lim.permite('d', 20)).toBe(false);
      expect(lim.tamano()).toBe(2); // sigue acotado por muchas claves nuevas que lleguen
    });

    it('una clave EXISTENTE dentro de su cupo sigue permitida aunque el mapa esté saturado', () => {
      const lim = crearLimitadorTasa({
        max: 2,
        ventanaMs: HORA,
        maxClaves: 2,
        politicaSaturacion: 'denegar',
      });
      expect(lim.permite('a', 0)).toBe(true); // a:1
      expect(lim.permite('b', 0)).toBe(true); // b:1 ; mapa 2/2
      // 'a' ya existe y le queda cupo (max 2): se permite aunque el mapa esté lleno.
      expect(lim.permite('a', 10)).toBe(true); // a:2
      // 'c' es nueva con el mapa lleno de activas → se deniega.
      expect(lim.permite('c', 20)).toBe(false);
    });

    it('si la poda SÍ libera hueco (hay inactivas), la clave nueva se admite', () => {
      const lim = crearLimitadorTasa({
        max: 1,
        ventanaMs: HORA,
        maxClaves: 2,
        politicaSaturacion: 'denegar',
      });
      expect(lim.permite('a', 0)).toBe(true);
      expect(lim.permite('b', 0)).toBe(true);
      // Pasada la ventana, a y b están inactivas: la poda las barre y 'c' entra.
      expect(lim.permite('c', HORA + 1)).toBe(true);
      expect(lim.tamano()).toBe(1); // solo 'c'
    });

    it('una clave denegada por saturación no deja rastro: entra limpia cuando se libera hueco', () => {
      const lim = crearLimitadorTasa({
        max: 1,
        ventanaMs: HORA,
        maxClaves: 2,
        politicaSaturacion: 'denegar',
      });
      expect(lim.permite('a', 0)).toBe(true);
      expect(lim.permite('b', 0)).toBe(true);
      expect(lim.permite('c', 10)).toBe(false); // denegada, no insertada
      // Al expirar a/b se libera hueco; 'c' entra como si fuera su primer intento.
      expect(lim.permite('c', HORA + 2)).toBe(true);
      expect(lim.tamano()).toBe(1); // a y b podadas, solo 'c'
    });
  });
});
