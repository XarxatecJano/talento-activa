import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  BUCKETS,
  generarPath,
  pathDesdeUrl,
  pathBorrableSeguro,
  type TipoArchivo,
} from '../../src/model/storage-paths.js';

/**
 * MENOR 2 (revisión 2026-12-09): el modelo importaba del controlador
 * (`src/model/student.ts` → `../controller/storage.js`), invirtiendo la dirección
 * de dependencias de la arquitectura (modelo ← controlador, no al revés). Los
 * helpers puros de paths/URLs viven ahora en un módulo compartido sin dependencias
 * (`src/model/storage-paths.ts`); `controller/storage.ts` los reexporta para no
 * romper los imports existentes ni los tests bloqueados.
 */
describe('model/storage-paths — helpers puros de paths de Storage', () => {
  it('BUCKETS mapea cada tipo a su bucket', () => {
    expect(BUCKETS).toEqual({ foto: 'fotos', cv: 'cvs', miniatura: 'miniaturas' });
  });

  it('generarPath produce `<bucket>/<ownerId>/<uuid>.<ext>` y pathDesdeUrl lo recupera', () => {
    const ownerId = '11111111-1111-4111-8111-111111111111';
    const path = generarPath('cv', ownerId, 'application/pdf');
    expect(path).toMatch(
      /^cvs\/11111111-1111-4111-8111-111111111111\/[0-9a-f-]{36}\.pdf$/,
    );
    // Una URL pública de storage reconstruye el mismo path.
    const url = `https://x.supabase.co/storage/v1/object/public/${path}`;
    expect(pathDesdeUrl(url)).toBe(path);
    // Una URL externa no corresponde a un objeto de storage.
    expect(pathDesdeUrl('https://ejemplo.com/cv.pdf')).toBeNull();
  });

  it('pathBorrableSeguro solo autoriza objetos del propio dueño y tipo', () => {
    const owner = '22222222-2222-4222-8222-222222222222';
    const objeto = '33333333-3333-4333-8333-333333333333.pdf';
    const propio = `https://x/storage/v1/object/public/cvs/${owner}/${objeto}`;
    expect(pathBorrableSeguro(propio, owner, 'cv' satisfies TipoArchivo)).toBe(
      `cvs/${owner}/${objeto}`,
    );
    // Dueño distinto → no borrable (cierra IDOR de borrado cruzado).
    expect(pathBorrableSeguro(propio, 'otro-owner', 'cv')).toBeNull();
    // Bucket que no corresponde al tipo → no borrable.
    expect(pathBorrableSeguro(propio, owner, 'foto')).toBeNull();
    // Traversal / objeto no válido → no borrable.
    const traversal = `https://x/storage/v1/object/public/cvs/${owner}/../../secreto.pdf`;
    expect(pathBorrableSeguro(traversal, owner, 'cv')).toBeNull();
  });

  it('controller/storage.ts reexporta los helpers (los imports existentes siguen válidos)', async () => {
    const mod = await import('../../src/controller/storage.js');
    expect(mod.BUCKETS).toBe(BUCKETS);
    expect(mod.generarPath).toBe(generarPath);
    expect(mod.pathDesdeUrl).toBe(pathDesdeUrl);
    expect(mod.pathBorrableSeguro).toBe(pathBorrableSeguro);
  });

  it('el modelo no importa del controlador (dirección de dependencias MVC)', () => {
    const studentSrc = readFileSync(
      fileURLToPath(new URL('../../src/model/student.ts', import.meta.url)),
      'utf8',
    );
    expect(studentSrc).not.toMatch(/from ['"]\.\.\/controller\//);
    expect(studentSrc).toMatch(/from ['"]\.\/storage-paths\.js['"]/);
  });
});
