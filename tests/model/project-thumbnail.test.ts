import { describe, it, expect } from 'vitest';
import type { Sql } from 'postgres';
import { crearProyecto, actualizarProyecto } from '../../src/model/project.js';
import { DatosInvalidosError } from '../../src/model/errors.js';

// Hallazgo ALTO 1 (BLOQUEANTE, revisión 2026-12-01): la miniatura del proyecto
// (thumbnail_url) tampoco se validaba. Debe rechazar esquemas no http(s) —en
// particular `javascript:`— *antes* de tocar la BD. Test puro: un stub de `sql`
// que lanza si se usa demuestra que la validación ocurre antes del acceso a datos.

const sqlExplota = new Proxy(
  function () {
    throw new Error('no debería tocarse la BD: la validación va antes');
  },
  { get: () => () => { throw new Error('no debería tocarse la BD'); } },
) as unknown as Sql;

describe('project thumbnail_url — validación previa a la BD', () => {
  it('crearProyecto rechaza thumbnail_url javascript: sin tocar la BD', async () => {
    await expect(
      crearProyecto(
        sqlExplota,
        'user-1',
        { titulo: 'T', url: 'https://x.test', thumbnail_url: 'javascript:alert(1)' },
        null,
      ),
    ).rejects.toBeInstanceOf(DatosInvalidosError);
  });

  it('crearProyecto rechaza thumbnail_url data: y ftp:', async () => {
    await expect(
      crearProyecto(sqlExplota, 'user-1', { titulo: 'T', url: 'https://x.test', thumbnail_url: 'data:text/html,x' }, null),
    ).rejects.toBeInstanceOf(DatosInvalidosError);
    await expect(
      crearProyecto(sqlExplota, 'user-1', { titulo: 'T', url: 'https://x.test', thumbnail_url: 'ftp://x/t.png' }, null),
    ).rejects.toBeInstanceOf(DatosInvalidosError);
  });

  it('actualizarProyecto rechaza thumbnail_url no http(s) sin tocar la BD', async () => {
    await expect(
      actualizarProyecto(sqlExplota, 'user-1', 'proj-1', { thumbnail_url: 'javascript:alert(1)' }, null),
    ).rejects.toBeInstanceOf(DatosInvalidosError);
  });
});
