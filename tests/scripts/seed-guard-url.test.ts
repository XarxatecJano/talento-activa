import { describe, it, expect } from 'vitest';
import { extraerHost, esHostProduccion } from '../../src/seed-guard.js';

// OBSERVACIÓN 1 (revisión 2026-12-02): la extracción del host de `seed-guard`
// usaba la regex `/@([^:/?#]+)/` sobre el PRIMER `@`. Con credenciales que
// contienen `@`/`:` sin percent-encoding, o con hosts IPv6, la captura era
// errónea (host equivocado en logs y en la comprobación de producción). Se
// sustituye por el parser WHATWG (`new URL`) con la regex como respaldo.
//
// Estos tests cubren justamente los bordes que la regex parseaba mal. Las
// garantías ya validadas (URLs estándar, mayúsculas→minúsculas, sufijos de
// producción, anti-spoofing) siguen cubiertas por el test bloqueado
// `seed-guard.test.ts` y no se repiten aquí.

describe('extraerHost — credenciales con caracteres especiales (OBS 1)', () => {
  it('ignora un `@` en la contraseña y extrae el host real (no lo contamina)', () => {
    // userinfo = `user:p@ss`, host = `db.supabase.co`. La regex antigua
    // devolvía `ss@db.supabase.co` (fragmento de la contraseña + host).
    expect(extraerHost('postgres://user:p@ss@db.supabase.co:5432/x')).toBe('db.supabase.co');
  });

  it('extrae el host correcto con `@` y `:` en la contraseña (ejemplo del informe)', () => {
    expect(extraerHost('postgres://u:p@:x@db.ref.supabase.co:5432/db')).toBe('db.ref.supabase.co');
  });

  it('acepta el esquema `postgresql://` además de `postgres://`', () => {
    expect(extraerHost('postgresql://u:p@db.abc.supabase.co:5432/postgres')).toBe(
      'db.abc.supabase.co',
    );
  });
});

describe('extraerHost — hosts IPv6 (OBS 1)', () => {
  it('extrae un host IPv6 sin los corchetes (la regex antigua devolvía `[`)', () => {
    expect(extraerHost('postgres://u:p@[::1]:5432/db')).toBe('::1');
    expect(extraerHost('postgres://u:p@[2001:db8::1]:5432/db')).toBe('2001:db8::1');
  });
});

describe('esHostProduccion — robustez con los bordes de OBS 1', () => {
  it('detecta producción aunque la contraseña contenga `@`', () => {
    expect(esHostProduccion('postgres://user:p@ss@db.ref.supabase.co:5432/db')).toBe(true);
  });

  it('no marca como producción un host IPv6 local', () => {
    expect(esHostProduccion('postgres://u:p@[::1]:5432/db')).toBe(false);
  });
});
