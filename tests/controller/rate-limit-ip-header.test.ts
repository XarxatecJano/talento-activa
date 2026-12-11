import { describe, it, expect } from 'vitest';
import { ipParaLimite } from '../../src/controller/rate-limit.js';

/**
 * Cabecera de IP de confianza configurable (BAJO 1, revisión 2026-12-10).
 *
 * `ipParaLimite` admite ahora una estrategia opcional para elegir de qué cabecera
 * deriva la clave de IP, según cómo esté montado el proxy del despliegue:
 *
 *  - `'x-real-ip'` (por defecto, comportamiento histórico): prefiere `x-real-ip`
 *    (valor único que fija el proxy/plataforma) y, si falta, el ÚLTIMO salto de
 *    `x-forwarded-for`. Es lo correcto en Vercel, que fija/sobrescribe esa cabecera.
 *  - `'xff-last'`: ignora `x-real-ip` por completo y usa SIEMPRE el último salto de
 *    `x-forwarded-for`. Para despliegues donde el proxy NO fija ni elimina
 *    `x-real-ip` (y por tanto el cliente podría enviarla a voluntad): así no se
 *    confía en una cabecera que el borde no controla.
 *
 * El valor por defecto es idéntico al comportamiento previo, de modo que no cambia
 * nada donde no se configure. Tests PUROS (sin BD ni relojes).
 */
describe('controller/rate-limit — cabecera de IP configurable (BAJO 1 2026-12-10)', () => {
  describe("estrategia por defecto ('x-real-ip', comportamiento histórico)", () => {
    it('sin opciones prefiere x-real-ip', () => {
      expect(
        ipParaLimite({ xForwardedFor: '1.2.3.4, 5.6.7.8', xRealIp: '9.9.9.9' }),
      ).toBe('9.9.9.9');
    });

    it("estrategia 'x-real-ip' explícita se comporta igual que el defecto", () => {
      expect(
        ipParaLimite(
          { xForwardedFor: 'spoof, 203.0.113.7', xRealIp: '9.9.9.9' },
          { estrategiaIp: 'x-real-ip' },
        ),
      ).toBe('9.9.9.9');
    });

    it("estrategia 'x-real-ip' sin x-real-ip cae al último salto de x-forwarded-for", () => {
      expect(
        ipParaLimite({ xForwardedFor: 'spoof, 203.0.113.7' }, { estrategiaIp: 'x-real-ip' }),
      ).toBe('203.0.113.7');
    });
  });

  describe("estrategia 'xff-last' (proxy que no controla x-real-ip)", () => {
    it('ignora x-real-ip aunque esté presente y usa el último salto de x-forwarded-for', () => {
      expect(
        ipParaLimite(
          { xForwardedFor: 'spoof-1, 203.0.113.7', xRealIp: '6.6.6.6' },
          { estrategiaIp: 'xff-last' },
        ),
      ).toBe('203.0.113.7');
    });

    it('sin x-forwarded-for NO cae a x-real-ip: devuelve el centinela sin-ip', () => {
      expect(
        ipParaLimite({ xForwardedFor: '', xRealIp: '6.6.6.6' }, { estrategiaIp: 'xff-last' }),
      ).toBe('sin-ip');
    });

    it('recorta espacios y descarta saltos vacíos al tomar el último', () => {
      expect(
        ipParaLimite({ xForwardedFor: '1.1.1.1,  203.0.113.7 , ' }, { estrategiaIp: 'xff-last' }),
      ).toBe('203.0.113.7');
    });
  });

  it('una estrategia desconocida cae al defecto seguro (x-real-ip)', () => {
    expect(
      // @ts-expect-error — valor fuera del tipo: el runtime debe tratarlo como el defecto.
      ipParaLimite({ xForwardedFor: 'spoof, 1.1.1.1', xRealIp: '9.9.9.9' }, { estrategiaIp: 'otra' }),
    ).toBe('9.9.9.9');
  });
});
