// Resolución de la contraseña para el script `hash-password` sin aceptarla como
// argumento de CLI.
//
// Hallazgo MENOR 5 (revisión 2026-12-01): `npm run hash -- 'contraseña'` dejaba
// la contraseña en el historial de la shell y visible en la lista de procesos
// (`ps`). Esta función pura resuelve la entrada desde fuentes seguras —la
// variable de entorno `HASH_PASSWORD` o stdin— y nunca desde `process.argv`.

export class EntradaPasswordError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EntradaPasswordError';
  }
}

export interface FuentesPassword {
  /** Valor de la variable de entorno `HASH_PASSWORD`, si está definida. */
  env?: string | undefined;
  /** Contenido crudo leído de stdin, si se canalizó por tubería o prompt. */
  stdin?: string | undefined;
}

/**
 * Resuelve la contraseña a hashear desde fuentes que no la exponen en el
 * historial ni en `ps`. Prioridad: `HASH_PASSWORD`, luego stdin. El valor del
 * entorno se usa tal cual (exacto); de stdin se elimina un único salto de línea
 * final (el que añaden `echo`/`read`/readline). Si ninguna fuente aporta una
 * contraseña no vacía, lanza `EntradaPasswordError`.
 */
export function resolverPasswordEntrada(fuentes: FuentesPassword): string {
  const env = fuentes.env;
  if (env !== undefined && env !== '') return env;

  const stdin = fuentes.stdin;
  if (stdin !== undefined) {
    const limpio = stdin.replace(/\r?\n$/, '');
    if (limpio !== '') return limpio;
  }

  throw new EntradaPasswordError(
    'Falta la contraseña. Pásala por la variable de entorno HASH_PASSWORD ' +
      '(p. ej. `read -rs PW && HASH_PASSWORD=$PW npm run hash`) o por stdin ' +
      '(`npm run hash < fichero`); no se acepta como argumento para que no ' +
      'quede en el historial de la shell ni sea visible en `ps`.',
  );
}

/**
 * Decide qué escribir en la terminal por cada fragmento que readline quiere
 * emitir durante la lectura interactiva de la contraseña, enmascarando SIEMPRE
 * lo tecleado: devuelve la cadena vacía (no hay eco).
 *
 * El defecto que corrige (MENOR 1, revisión 2026-12-02) venía de filtrar el eco
 * por contenido (`fragmento.includes('Contraseña')`): readline no solo escribe
 * carácter a carácter, también refresca la línea entera (al pulsar retroceso o
 * mover el cursor) reescribiendo `prompt + buffer` en un único fragmento que sí
 * contenía «Contraseña» y, por tanto, volcaba la contraseña tecleada.
 *
 * Al descartar todo el eco de readline, ningún fragmento —ni el de un refresco—
 * puede revelar lo tecleado. El prompt se escribe aparte, una sola vez, antes de
 * leer. Matiz: este hook (`_writeToOutput`) solo intercepta la escritura de
 * TEXTO; los refrescos de línea de readline (al pulsar retroceso o mover el
 * cursor) mueven el cursor y borran la línea con secuencias de control
 * (cursorTo/clearScreenDown) que van directas al stream, así que el prompt sí se
 * borra visualmente. Es cosmético: no se emite ningún carácter de la contraseña;
 * la columna del cursor solo delata, de forma transitoria, la longitud del
 * buffer, algo inherente a cualquier prompt con cursor.
 */
export function enmascararEco(_fragmento: string): string {
  return '';
}
