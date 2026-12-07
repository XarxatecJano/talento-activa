/**
 * Abstracción del envío de email transaccional (verificación, recordatorios...).
 * La implementación real (p. ej. Resend) se inyectará en producción; los tests
 * inyectan un doble que captura los envíos.
 */
export interface EnviadorEmail {
  /** Envía el email de verificación con el token de un solo uso. */
  enviarVerificacion(destino: string, token: string): Promise<void>;
  /**
   * Envía el email de recuperación de contraseña con el token de un solo uso.
   * Opcional para no romper dobles de test existentes: el controlador lo invoca
   * con `enviador.enviarReseteo?.(...)`.
   */
  enviarReseteo?(destino: string, token: string): Promise<void>;
  /**
   * Email de invitación a rellenar la ficha, al dar de alta un alumno finalizado
   * (distinto de la verificación). Si se pasa `token` (el de verificación), el
   * enlace lleva directo a verificar + rellenar. Opcional (ver `enviarReseteo`).
   */
  enviarInvitacion?(destino: string, token?: string): Promise<void>;
  /**
   * Recordatorio del ciclo de vida de la ficha para un alumno que aún no la ha
   * rellenado. `hito` identifica el aviso (1, 2, 3…). Opcional.
   */
  enviarRecordatorio?(destino: string, hito: number): Promise<void>;
  /**
   * Recordatorio anual de revisión de datos para un alumno activo y con la ficha
   * completada. Opcional.
   */
  enviarRecordatorioAnual?(destino: string): Promise<void>;
}

/** Enviador por defecto: no hace nada. Útil en dev/test sin proveedor configurado. */
export const enviadorNoop: EnviadorEmail = {
  async enviarVerificacion(): Promise<void> {
    /* no-op */
  },
  async enviarReseteo(): Promise<void> {
    /* no-op */
  },
  async enviarInvitacion(): Promise<void> {
    /* no-op */
  },
  async enviarRecordatorio(): Promise<void> {
    /* no-op */
  },
  async enviarRecordatorioAnual(): Promise<void> {
    /* no-op */
  },
};
