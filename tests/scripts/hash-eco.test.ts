import { describe, it, expect } from 'vitest';
import { enmascararEco } from '../../src/hash-input.js';

// Hallazgo MENOR 1 (revisión 2026-12-02): el prompt «sin eco» de
// `scripts/hash-password.ts` silenciaba el eco con un filtro por contenido
// (`if (fragmento.includes('Contraseña')) write(fragmento)`). Al refrescar la
// línea completa (p. ej. tras un retroceso), readline reescribe `prompt + buffer`
// en un único fragmento que contiene «Contraseña» y, por tanto, se pintaba la
// contraseña tecleada en la terminal.
//
// La corrección extrae la decisión de eco a una función pura `enmascararEco`,
// que descarta TODO el eco de readline (el prompt se escribe aparte, una sola
// vez). Así ningún fragmento —ni el de un refresco con prompt+buffer— puede
// volcar lo tecleado. Tests puros (sin proceso real ni TTY).

describe('enmascararEco', () => {
  it('descarta el eco de un carácter tecleado', () => {
    expect(enmascararEco('a')).toBe('');
  });

  it('no vuelca el buffer cuando readline refresca la línea (prompt + contraseña)', () => {
    // Escenario exacto del hallazgo: un retroceso provoca un refresco de línea
    // con el fragmento completo «Contraseña: <buffer>».
    const refresco = 'Contraseña: supersecreta1XY';
    expect(enmascararEco(refresco)).toBe('');
    expect(enmascararEco(refresco)).not.toContain('supersecreta');
  });

  it('tampoco deja pasar el prompt ni secuencias de control de readline', () => {
    expect(enmascararEco('Contraseña: ')).toBe('');
    expect(enmascararEco('\x1b[2K')).toBe('');
    expect(enmascararEco('\r')).toBe('');
  });

  it('nunca devuelve ningún fragmento de lo tecleado, sea cual sea la entrada', () => {
    for (const fragmento of ['', 'x', 'ñÁ9', '  ', 'Contraseña: hola\nmundo']) {
      expect(enmascararEco(fragmento)).toBe('');
    }
  });
});
