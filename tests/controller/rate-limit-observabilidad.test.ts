import { describe, it, expect, vi, afterEach } from 'vitest';
import { crearLimitadorTasa } from '../../src/controller/rate-limit.js';

/**
 * Observabilidad de la denegación por saturación (BAJO 2, revisión 2026-12-11).
 *
 * Con `politicaSaturacion: 'denegar'` un atacante que mantiene el mapa lleno de claves
 * activas consigue que ninguna clave NUEVA entre (y, en `/forgot`/`/resend`, que ningún
 * usuario legítimo nuevo reciba email). Es el trade-off elegido conscientemente, pero
 * ocurría **en silencio total**: ni log ni métrica para distinguir "denegado por cupo"
 * de "denegado por saturación", ni para detectar el ataque. El estado degradado podía
 * durar horas sin que nadie lo supiera.
 *
 * La corrección expone el estado de dos formas, sin romper el contrato de `permite` ni
 * tocar tests bloqueados:
 *  - un contador `denegadasPorSaturacion()` en la interfaz (métrica consultable).
 *  - un `console.warn` **con su propio throttle** (como mínimo 1 aviso por
 *    `intervaloAvisoSaturacionMs`, defecto 60 s) para no amplificar el log bajo un
 *    ataque sostenido mientras deja rastro.
 *
 * Tests PUROS: el instante `ahora` (ms epoch) entra por parámetro.
 */
describe('controller/rate-limit — observabilidad de saturación (BAJO 2 2026-12-11)', () => {
  const HORA = 60 * 60 * 1000;

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('contador denegadasPorSaturacion()', () => {
    it('empieza en 0', () => {
      const lim = crearLimitadorTasa({ max: 1, ventanaMs: HORA });
      expect(lim.denegadasPorSaturacion()).toBe(0);
    });

    it("con 'denegar' incrementa una vez por cada clave nueva denegada por saturación", () => {
      const lim = crearLimitadorTasa({
        max: 1,
        ventanaMs: HORA,
        maxClaves: 2,
        politicaSaturacion: 'denegar',
      });
      expect(lim.permite('a', 0)).toBe(true);
      expect(lim.permite('b', 0)).toBe(true);
      expect(lim.permite('c', 10)).toBe(false); // saturación
      expect(lim.denegadasPorSaturacion()).toBe(1);
      expect(lim.permite('d', 20)).toBe(false); // saturación
      expect(lim.denegadasPorSaturacion()).toBe(2);
    });

    it("por defecto ('permitir') NUNCA cuenta saturación aunque el mapa crezca", () => {
      const lim = crearLimitadorTasa({ max: 1, ventanaMs: HORA, maxClaves: 2 });
      expect(lim.permite('a', 0)).toBe(true);
      expect(lim.permite('b', 0)).toBe(true);
      expect(lim.permite('c', 10)).toBe(true); // se admite (histórico), no es saturación
      expect(lim.denegadasPorSaturacion()).toBe(0);
    });

    it('una denegación por CUPO (clave existente sobre su max) no cuenta como saturación', () => {
      const lim = crearLimitadorTasa({
        max: 1,
        ventanaMs: HORA,
        maxClaves: 10,
        politicaSaturacion: 'denegar',
      });
      expect(lim.permite('a', 0)).toBe(true);
      expect(lim.permite('a', 1)).toBe(false); // cupo, no saturación (hay hueco de sobra)
      expect(lim.denegadasPorSaturacion()).toBe(0);
    });

    it('si la poda libera hueco, la clave nueva entra y el contador no cambia', () => {
      const lim = crearLimitadorTasa({
        max: 1,
        ventanaMs: HORA,
        maxClaves: 2,
        politicaSaturacion: 'denegar',
      });
      expect(lim.permite('a', 0)).toBe(true);
      expect(lim.permite('b', 0)).toBe(true);
      expect(lim.permite('c', HORA + 1)).toBe(true); // a/b inactivas → podadas → entra
      expect(lim.denegadasPorSaturacion()).toBe(0);
    });
  });

  describe('aviso en log (console.warn) con throttle', () => {
    it("con 'denegar' avisa en la primera denegación por saturación", () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const lim = crearLimitadorTasa({
        max: 1,
        ventanaMs: HORA,
        maxClaves: 2,
        politicaSaturacion: 'denegar',
      });
      lim.permite('a', 0);
      lim.permite('b', 0);
      expect(warn).not.toHaveBeenCalled();
      lim.permite('c', 10); // saturación → avisa
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]?.[0])).toMatch(/satura/i);
    });

    it('no amplifica el log: denegaciones seguidas dentro del intervalo no vuelven a avisar', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const lim = crearLimitadorTasa({
        max: 1,
        ventanaMs: HORA,
        maxClaves: 2,
        politicaSaturacion: 'denegar',
        intervaloAvisoSaturacionMs: 60_000,
      });
      lim.permite('a', 0);
      lim.permite('b', 0);
      lim.permite('c', 10); // avisa (1)
      lim.permite('d', 20); // dentro del intervalo → NO avisa
      lim.permite('e', 30); // dentro del intervalo → NO avisa
      expect(warn).toHaveBeenCalledTimes(1);
    });

    it('vuelve a avisar una vez pasado el intervalo', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const lim = crearLimitadorTasa({
        max: 1,
        ventanaMs: HORA,
        maxClaves: 2,
        politicaSaturacion: 'denegar',
        intervaloAvisoSaturacionMs: 60_000,
      });
      lim.permite('a', 0);
      lim.permite('b', 0);
      lim.permite('c', 10); // avisa (1)
      lim.permite('d', 10 + 60_000); // pasado el intervalo → avisa (2)
      expect(warn).toHaveBeenCalledTimes(2);
    });

    it("por defecto ('permitir') nunca avisa", () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const lim = crearLimitadorTasa({ max: 1, ventanaMs: HORA, maxClaves: 2 });
      lim.permite('a', 0);
      lim.permite('b', 0);
      lim.permite('c', 10);
      expect(warn).not.toHaveBeenCalled();
    });
  });
});
