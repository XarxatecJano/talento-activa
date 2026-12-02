import { describe, it, expect } from 'vitest';
import { validarUrlOpcional } from '../../src/model/project.js';
import { validarUrlsFicha, CAMPOS_URL_FICHA } from '../../src/model/student.js';
import { DatosInvalidosError } from '../../src/model/errors.js';

// Hallazgo ALTO 1 (BLOQUEANTE, revisión 2026-12-01): XSS almacenado por URLs de la
// ficha sin validar. Los campos URL de la ficha (foto_url, cv_url, linkedin, github)
// y thumbnail_url del proyecto deben rechazar esquemas que no sean http(s) —en
// particular `javascript:`— antes de persistirse. Tests puros (sin BD).

describe('validarUrlOpcional (project)', () => {
  it('acepta null y undefined (campo opcional / borrado)', () => {
    expect(() => validarUrlOpcional(null)).not.toThrow();
    expect(() => validarUrlOpcional(undefined)).not.toThrow();
  });

  it('acepta URLs http y https', () => {
    expect(() => validarUrlOpcional('https://img.test/foto.png')).not.toThrow();
    expect(() => validarUrlOpcional('http://img.test/foto.png')).not.toThrow();
  });

  it('rechaza el esquema javascript: (vector XSS)', () => {
    expect(() => validarUrlOpcional("javascript:fetch('/api/x',{method:'DELETE'})")).toThrow(
      DatosInvalidosError,
    );
  });

  it('rechaza otros esquemas no http(s) y cadenas no-URL', () => {
    expect(() => validarUrlOpcional('data:text/html,<script>1</script>')).toThrow(DatosInvalidosError);
    expect(() => validarUrlOpcional('ftp://x.test/a')).toThrow(DatosInvalidosError);
    expect(() => validarUrlOpcional('no-es-url')).toThrow(DatosInvalidosError);
    expect(() => validarUrlOpcional('')).toThrow(DatosInvalidosError);
  });
});

describe('validarUrlsFicha (student)', () => {
  it('cubre exactamente los campos URL de la ficha', () => {
    expect([...CAMPOS_URL_FICHA].sort()).toEqual(['cv_url', 'foto_url', 'github', 'linkedin']);
  });

  it('no lanza si los campos URL están ausentes', () => {
    expect(() => validarUrlsFicha({})).not.toThrow();
    expect(() => validarUrlsFicha({ bio: 'texto', nombre: 'Ada' })).not.toThrow();
  });

  it('acepta null (borrar el campo) en cualquier campo URL', () => {
    expect(() =>
      validarUrlsFicha({ foto_url: null, cv_url: null, linkedin: null, github: null }),
    ).not.toThrow();
  });

  it('acepta URLs http(s) válidas', () => {
    expect(() =>
      validarUrlsFicha({
        foto_url: 'https://cdn.test/f.jpg',
        cv_url: 'https://cdn.test/cv.pdf',
        linkedin: 'https://linkedin.com/in/ada',
        github: 'https://github.com/ada',
      }),
    ).not.toThrow();
  });

  it('rechaza javascript: en cada campo URL de la ficha', () => {
    for (const campo of CAMPOS_URL_FICHA) {
      expect(() => validarUrlsFicha({ [campo]: 'javascript:alert(1)' })).toThrow(DatosInvalidosError);
    }
  });

  it('no valida campos que no son URL (bio con texto libre pasa)', () => {
    expect(() => validarUrlsFicha({ bio: 'javascript: es mi lenguaje favorito' })).not.toThrow();
  });
});
