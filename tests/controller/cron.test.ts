import { describe, it, expect, afterEach } from 'vitest';
import { createDb } from '../../src/model/db.js';
import { crearApp } from '../../src/controller/app.js';

const raw = process.env.DATABASE_URL?.trim() ?? '';
const hasDb = raw.length > 0 && !raw.includes('<');
const sqlFicticio = {} as Parameters<typeof crearApp>[0];

const SECRET = 'cron-secreto-de-prueba-123';
const ENV_PREVIO = { ...process.env };
afterEach(() => {
  process.env = { ...ENV_PREVIO };
});

function postCron(app: ReturnType<typeof crearApp>, headers: Record<string, string> = {}) {
  return app.request('/api/cron/recordatorios', { method: 'POST', headers });
}

describe('controller/cron — POST /api/cron/recordatorios (T39)', () => {
  it('sin CRON_SECRET configurado → 503 (no ejecutable)', async () => {
    delete process.env.CRON_SECRET;
    const app = crearApp(sqlFicticio);
    const res = await postCron(app, { Authorization: 'Bearer loquesea' });
    expect(res.status).toBe(503);
  });

  it('secreto ausente o incorrecto → 401', async () => {
    process.env.CRON_SECRET = SECRET;
    const app = crearApp(sqlFicticio);
    expect((await postCron(app)).status).toBe(401);
    expect((await postCron(app, { Authorization: 'Bearer otro' })).status).toBe(401);
    expect((await postCron(app, { 'X-Cron-Secret': 'otro' })).status).toBe(401);
  });

  it.runIf(hasDb)('secreto correcto (Bearer) → 200 con el resumen', async () => {
    process.env.CRON_SECRET = SECRET;
    const sql = createDb();
    const app = crearApp(sql);
    try {
      const res = await postCron(app, { Authorization: `Bearer ${SECRET}` });
      expect(res.status).toBe(200);
      const cuerpo = (await res.json()) as Record<string, number>;
      expect(cuerpo).toHaveProperty('recordados');
      expect(cuerpo).toHaveProperty('inactivados');
      expect(cuerpo).toHaveProperty('anuales');
    } finally {
      await sql.end();
    }
  });

  it.runIf(hasDb)('secreto correcto (X-Cron-Secret) → 200', async () => {
    process.env.CRON_SECRET = SECRET;
    const sql = createDb();
    const app = crearApp(sql);
    try {
      const res = await postCron(app, { 'X-Cron-Secret': SECRET });
      expect(res.status).toBe(200);
    } finally {
      await sql.end();
    }
  });
});
