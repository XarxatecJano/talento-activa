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
import { resolverPasswordEntrada, EntradaPasswordError } from '../src/hash-input.js';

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
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const salida = process.stdout as NodeJS.WriteStream & { _writeToOutput?: (s: string) => void };
    // Silencia el eco de lo que se teclea (solo deja ver el prompt).
    salida._writeToOutput = (fragmento: string) => {
      if (fragmento.includes('Contraseña')) process.stdout.write(fragmento);
    };
    rl.question('Contraseña: ', (respuesta) => {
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
