import { describe, it, expect } from 'vitest';
import { parsearEstrategiaIp } from '../../src/controller/rate-limit.js';

/**
 * Parseo de la variable de entorno `RATE_LIMIT_IP_HEADER` (BAJO 1, revisión
 * 2026-12-11).
 *
 * El problema previo: en `crearApp` la selección era
 * `RATE_LIMIT_IP_HEADER?.trim() === 'xff-last' ? 'xff-last' : 'x-real-ip'`, de modo
 * que cualquier errata o variante (`XFF-LAST`, `xff_last`, `xfflast`) caía **en
 * silencio** a la estrategia por defecto (confiar en `x-real-ip`). Quien define esa
 * variable lo hace precisamente porque su proxy **no** controla `x-real-ip`: una
 * errata silenciosa reactiva la vulnerabilidad que la variable existe para cerrar y
 * nada lo delata. En configuración de seguridad un valor no reconocido debe **fallar
 * alto**, no degradar en silencio.
 *
 * `parsearEstrategiaIp` normaliza (trim + lowercase) y:
 *  - sin definir / vacío → `'x-real-ip'` (defecto histórico).
 *  - `'xff-last'` / `'x-real-ip'` (en cualquier caja o con espacios) → esa estrategia.
 *  - cualquier otro valor → lanza error de configuración (fail-closed en el arranque).
 *
 * Tests PUROS (sin BD ni relojes).
 */
describe('controller/rate-limit — parsearEstrategiaIp (BAJO 1 2026-12-11)', () => {
  describe('defecto (sin configurar)', () => {
    it('undefined → x-real-ip', () => {
      expect(parsearEstrategiaIp(undefined)).toBe('x-real-ip');
    });

    it('null → x-real-ip', () => {
      expect(parsearEstrategiaIp(null)).toBe('x-real-ip');
    });

    it('cadena vacía o solo espacios → x-real-ip', () => {
      expect(parsearEstrategiaIp('')).toBe('x-real-ip');
      expect(parsearEstrategiaIp('   ')).toBe('x-real-ip');
    });
  });

  describe('valores válidos (normalizados)', () => {
    it("'xff-last' → xff-last", () => {
      expect(parsearEstrategiaIp('xff-last')).toBe('xff-last');
    });

    it("'x-real-ip' → x-real-ip", () => {
      expect(parsearEstrategiaIp('x-real-ip')).toBe('x-real-ip');
    });

    it('tolera mayúsculas y espacios alrededor', () => {
      expect(parsearEstrategiaIp('XFF-LAST')).toBe('xff-last');
      expect(parsearEstrategiaIp('  xff-last  ')).toBe('xff-last');
      expect(parsearEstrategiaIp('X-Real-IP')).toBe('x-real-ip');
    });
  });

  describe('valor no reconocido → falla alto (no degrada en silencio)', () => {
    it.each(['xff_last', 'xfflast', 'otra', 'x_real_ip', 'xforwardedfor'])(
      'lanza error de configuración para %j',
      (valor) => {
        expect(() => parsearEstrategiaIp(valor)).toThrow(/RATE_LIMIT_IP_HEADER/);
      },
    );

    it('el mensaje de error nombra los valores admitidos', () => {
      expect(() => parsearEstrategiaIp('xff_last')).toThrow(/x-real-ip.*xff-last|xff-last.*x-real-ip/);
    });
  });
});
