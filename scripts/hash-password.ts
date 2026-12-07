// Genera el hash Argon2id de una contraseña (mismos parámetros que el backend:
// m=19456, t=2, p=1). No toca la BD: útil para crear un usuario a mano desde el
// SQL Editor de Supabase.
//
// La contraseña NO se pasa como argumento (quedaría en el historial de la shell
// y visible en `ps`). Se lee de la variable de entorno HASH_PASSWORD o de stdin:
//
//   read -rs PW && HASH_PASSWORD="$PW" npm run hash   # prompt sin eco
//   npm run hash < fichero-con-la-contraseña          # por tubería/fichero
//   npm run hash                                       # prompt interactivo sin eco
//
import { createInterface } from 'node:readline';
import { hashPassword } from '../src/model/password.js';
import { resolverPasswordEntrada, EntradaPasswordError, enmascararEco } from '../src/hash-input.js';

/** Lee stdin hasta EOF (tubería/fichero) y devuelve su contenido, o `undefined` si no hay. */
function leerStdinCanalizado(): Promise<string | undefined> {
  return new Promise((resolve) => {
    let datos = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => (datos += chunk));
    process.stdin.on('end', () => resolve(datos === '' ? undefined : datos));
    process.stdin.on('error', () => resolve(undefined));
  });
}

/** Pide la contraseña por un prompt interactivo sin eco (TTY). */
function pedirPasswordSinEco(): Promise<string> {
  return new Promise((resolve) => {
    // `_writeToOutput` es un método de la INSTANCIA de readline (no del stream):
    // readline llama a `this._writeToOutput(frag)` para pintar el eco y refrescar
    // la línea. Lo interceptamos aquí para descartar todo el eco.
    const rl = createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    }) as ReturnType<typeof createInterface> & { _writeToOutput: (s: string) => void };
    // El prompt se escribe UNA sola vez a mano; readline recibe prompt vacío.
    process.stdout.write('Contraseña: ');
    // Descarta todo el eco de readline (ver `enmascararEco`): ni los caracteres
    // tecleados ni un refresco de línea (prompt + buffer) pueden volcarse, así
    // que no se emite ningún carácter de la contraseña. Matiz: `_writeToOutput`
    // solo intercepta la escritura de TEXTO; los refrescos de línea de readline
    // (p. ej. al pulsar retroceso) mueven el cursor y borran la línea con
    // secuencias de control (cursorTo/clearScreenDown) que van directas al
    // stream, no por este hook, de modo que el prompt escrito arriba SÍ se borra
    // visualmente. Se acepta como cosmético: no filtra la contraseña.
    rl._writeToOutput = (fragmento: string) => {
      const visible = enmascararEco(fragmento);
      if (visible !== '') process.stdout.write(visible);
    };
    rl.question('', (respuesta) => {
      process.stdout.write('\n');
      rl.close();
      resolve(respuesta);
    });
  });
}

const env = process.env.HASH_PASSWORD;
const stdin =
  env === undefined || env === ''
    ? process.stdin.isTTY
      ? await pedirPasswordSinEco()
      : await leerStdinCanalizado()
    : undefined;

let password: string;
try {
  password = resolverPasswordEntrada({ env, stdin });
} catch (e) {
  if (e instanceof EntradaPasswordError) {
    console.error(e.message);
    process.exit(1);
  }
  throw e;
}

const hash = await hashPassword(password);
console.log(hash);
