import { describe, it, expect, vi, afterEach } from 'vitest';
import { enviadorNoop } from '../../src/controller/email.js';
import { crearEnviador } from '../../src/controller/email-resend.js';

// --- enviadorNoop: tiene los métodos del ciclo y resuelven sin efectos --------

describe('controller/email — enviadorNoop del ciclo (T35)', () => {
  it('expone enviarInvitacion/enviarRecordatorio/enviarRecordatorioAnual y resuelven', async () => {
    await expect(enviadorNoop.enviarInvitacion?.('a@test.local')).resolves.toBeUndefined();
    await expect(enviadorNoop.enviarInvitacion?.('a@test.local', 'tok')).resolves.toBeUndefined();
    await expect(enviadorNoop.enviarRecordatorio?.('a@test.local', 1)).resolves.toBeUndefined();
    await expect(enviadorNoop.enviarRecordatorioAnual?.('a@test.local')).resolves.toBeUndefined();
  });
});

// --- crearEnviador (Resend): plantillas de marca de los emails del ciclo ------

const ENV_PREVIO = { ...process.env };

function configurarResend(): void {
  process.env.RESEND_API_KEY = 're_test_key';
  process.env.RESEND_FROM = 'Xarxatec Activa <no-reply@test.local>';
  process.env.APP_URL = 'https://app.test.local';
}

afterEach(() => {
  process.env = { ...ENV_PREVIO };
  vi.restoreAllMocks();
});

type EnvioCapturado = { subject: string; html: string; to: string };

function capturarFetch(): EnvioCapturado[] {
  const envios: EnvioCapturado[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: { body: string }) => {
      const b = JSON.parse(init.body) as EnvioCapturado;
      envios.push(b);
      return { ok: true, status: 200 } as Response;
    }),
  );
  return envios;
}

describe('controller/email-resend — plantillas del ciclo (T35)', () => {
  it('enviarInvitacion manda un email de marca con CTA a rellenar la ficha', async () => {
    configurarResend();
    const envios = capturarFetch();
    const enviador = crearEnviador();
    await enviador.enviarInvitacion?.('alumno@test.local');
    expect(envios).toHaveLength(1);
    expect(envios[0]!.to).toBe('alumno@test.local');
    expect(envios[0]!.subject).toMatch(/Xarxatec Activa/);
    expect(envios[0]!.html).toContain('Xarxatec');
    // Marca navy/magenta.
    expect(envios[0]!.html).toContain('#071d49');
    expect(envios[0]!.html).toContain('#e0004d');
  });

  it('enviarInvitacion con token incrusta el token en el enlace', async () => {
    configurarResend();
    const envios = capturarFetch();
    const enviador = crearEnviador();
    await enviador.enviarInvitacion?.('alumno@test.local', 'tok-123');
    expect(envios[0]!.html).toContain('tok-123');
  });

  it('enviarRecordatorio distingue el hito en el cuerpo', async () => {
    configurarResend();
    const envios = capturarFetch();
    const enviador = crearEnviador();
    await enviador.enviarRecordatorio?.('alumno@test.local', 3);
    expect(envios).toHaveLength(1);
    expect(envios[0]!.subject).toMatch(/Xarxatec Activa/);
    expect(envios[0]!.html).toContain('#071d49');
  });

  it('enviarRecordatorioAnual manda un email anual de revisión de datos', async () => {
    configurarResend();
    const envios = capturarFetch();
    const enviador = crearEnviador();
    await enviador.enviarRecordatorioAnual?.('alumno@test.local');
    expect(envios).toHaveLength(1);
    expect(envios[0]!.to).toBe('alumno@test.local');
    expect(envios[0]!.html).toContain('#e0004d');
  });

  it('sin env de Resend, los métodos del ciclo son no-op (no llaman a fetch)', async () => {
    const envios = capturarFetch();
    const enviador = crearEnviador();
    await enviador.enviarInvitacion?.('a@test.local');
    await enviador.enviarRecordatorio?.('a@test.local', 1);
    await enviador.enviarRecordatorioAnual?.('a@test.local');
    expect(envios).toHaveLength(0);
  });
});
