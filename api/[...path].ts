// Función serverless de Vercel: expone la API Hono bajo /api/*.
// Vercel sirve los estáticos de `public/` por su cuenta; esta función solo
// atiende /api/*. Importa el backend ya COMPILADO en `dist/` (el build hace
// `tsc -p tsconfig.build.json`), para evitar problemas de resolución de imports
// NodeNext (.js) durante el bundling de la función.
import { handle } from 'hono/vercel';
import { crearApp } from '../dist/controller/app.js';
import { createDb } from '../dist/model/db.js';
import { crearEnviador } from '../dist/controller/email-resend.js';

export const config = { runtime: 'nodejs' };

// Cliente reutilizado entre invocaciones "calientes". `max: 1` porque cada
// instancia serverless es efímera y comparte el pooler de Supabase.
const sql = createDb(process.env.DATABASE_URL, { max: 1 });
const app = crearApp(sql, { enviador: crearEnviador() });

export default handle(app);
