import { describe, it, expect } from 'vitest';
import { resolverPasswordEntrada, EntradaPasswordError } from '../../src/hash-input.js';

// Hallazgo MENOR 5 (revisión 2026-12-01): `npm run hash` recibía la contraseña
// como argumento de CLI (`scripts/hash-password.ts:8`), quedando en el historial
// de la shell y visible en `ps`. La resolución de la entrada se extrae a una
// función pura: acepta la contraseña por la variable de entorno HASH_PASSWORD o
// por stdin, nunca por argumento. Tests puros (sin BD, sin proceso real).

describe('resolverPasswordEntrada', () => {
  it('usa la variable de entorno HASH_PASSWORD cuando está definida', () => {
    expect(resolverPasswordEntrada({ env: 'ContraseñaSegura123' })).toBe('ContraseñaSegura123');
  });

  it('preserva la contraseña del entorno exactamente (no recorta espacios internos ni extremos)', () => {
    expect(resolverPasswordEntrada({ env: '  pass con espacios  ' })).toBe('  pass con espacios  ');
  });

  it('cae a stdin cuando la variable de entorno es cadena vacía', () => {
    expect(resolverPasswordEntrada({ env: '', stdin: 'DesdeStdin123\n' })).toBe('DesdeStdin123');
  });

  it('lee de stdin y elimina un único salto de línea final (LF)', () => {
    expect(resolverPasswordEntrada({ stdin: 'MiClaveLarga1\n' })).toBe('MiClaveLarga1');
  });

  it('elimina también el salto de línea estilo Windows (CRLF) al final', () => {
    expect(resolverPasswordEntrada({ stdin: 'MiClaveLarga1\r\n' })).toBe('MiClaveLarga1');
  });

  it('no recorta espacios internos de la contraseña leída por stdin', () => {
    expect(resolverPasswordEntrada({ stdin: 'clave con espacios\n' })).toBe('clave con espacios');
  });

  it('da prioridad a la variable de entorno sobre stdin', () => {
    expect(resolverPasswordEntrada({ env: 'DelEntorno1234', stdin: 'DeStdin1234\n' })).toBe(
      'DelEntorno1234',
    );
  });

  it('lanza EntradaPasswordError si no hay contraseña en ninguna fuente', () => {
    expect(() => resolverPasswordEntrada({})).toThrow(EntradaPasswordError);
    expect(() => resolverPasswordEntrada({ env: undefined, stdin: undefined })).toThrow(
      EntradaPasswordError,
    );
  });

  it('lanza EntradaPasswordError si stdin solo contiene un salto de línea (vacío tras limpiar)', () => {
    expect(() => resolverPasswordEntrada({ stdin: '\n' })).toThrow(EntradaPasswordError);
    expect(() => resolverPasswordEntrada({ env: '', stdin: '' })).toThrow(EntradaPasswordError);
  });
});
