// Genera el hash Argon2id de una contraseña (mismos parámetros que el backend:
// m=19456, t=2, p=1). No toca la BD: útil para crear un usuario a mano desde el
// SQL Editor de Supabase.
//
// Uso:  npm run hash -- 'TuContraseña'
import { hashPassword } from '../src/model/password.js';

const password = process.argv[2];
if (!password) {
  console.error("Uso: npm run hash -- 'TuContraseña'  (mínimo 12 caracteres)");
  process.exit(1);
}

const hash = await hashPassword(password);
console.log(hash);
