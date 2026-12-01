// Función serverless de Vercel (runtime Node.js): expone la API Hono bajo /api/*.
//
// Vercel sirve los estáticos de `public/` por su cuenta; esta función solo atiende
// /api/*. Importa el backend COMPILADO en `dist/` (el build hace
// `tsc -p tsconfig.build.json`) para evitar problemas de resolución NodeNext (.js).
//
// Usamos el handler Node clásico (req, res) y puenteamos a `app.fetch` (la API
// Fetch estándar de Hono) construyendo una Web Request desde la petición de Node
// y volcando la Web Response en la respuesta de Node. Es determinista y no depende
// del adaptador Edge `hono/vercel` (que no escribe la respuesta en runtime Node).
import type { IncomingMessage, ServerResponse } from 'node:http';
import { crearApp } from '../dist/controller/app.js';
import { createDb } from '../dist/model/db.js';
import { crearEnviador } from '../dist/controller/email-resend.js';

// Cliente reutilizado entre invocaciones "calientes". `max: 1` porque cada
// instancia serverless es efímera y comparte el pooler de Supabase.
const sql = createDb(process.env.DATABASE_URL, { max: 1 });
const app = crearApp(sql, { enviador: crearEnviador() });

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const host = req.headers.host ?? 'localhost';
  const proto = (req.headers['x-forwarded-proto'] as string | undefined) ?? 'https';
  const url = `${proto}://${host}${req.url ?? '/'}`;
  const method = (req.method ?? 'GET').toUpperCase();

  // Cabeceras entrantes → Headers.
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) v.forEach((x) => headers.append(k, x));
    else if (v != null) headers.set(k, v);
  }

  // Cuerpo (solo métodos con body).
  let body: Uint8Array | undefined;
  if (method !== 'GET' && method !== 'HEAD') {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const buf = Buffer.concat(chunks);
    if (buf.length > 0) body = new Uint8Array(buf);
  }

  // Cast acotado: el tipo genérico de Uint8Array (TS 5.7) no casa con BodyInit de
  // undici, pero en runtime es un BufferSource válido.
  const request = new Request(url, { method, headers, body: body as BodyInit | undefined });

  const response = await app.fetch(request);

  // Set-Cookie puede ser múltiple: se emite como array para no colapsarlo.
  const setCookies = (response.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
  response.headers.forEach((value, key) => {
    if (key.toLowerCase() !== 'set-cookie') res.setHeader(key, value);
  });
  if (setCookies.length > 0) res.setHeader('Set-Cookie', setCookies);

  res.statusCode = response.status;
  const buf = Buffer.from(await response.arrayBuffer());
  res.end(buf);
}
