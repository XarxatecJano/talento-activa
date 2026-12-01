// Función serverless de Vercel (runtime Node.js): expone la API Hono bajo /api/*.
//
// Routing: `vercel.json` reescribe TODO `/api/:path*` a esta función pasando la
// ruta real en el parámetro `__apipath` (el catch-all de ficheros solo capturaba
// 1 nivel con esta config). Aquí reconstruimos la URL original para que Hono la
// enrute. Si no viene `__apipath` (llamada directa), usamos el pathname tal cual.
//
// Importa el backend COMPILADO en `dist/` (el build hace `tsc -p tsconfig.build.json`)
// para evitar problemas de resolución NodeNext (.js). Usa un handler Node (req,res)
// que puentea a `app.fetch` de Hono (determinista, sin el adaptador Edge).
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
  const method = (req.method ?? 'GET').toUpperCase();

  // Reconstruye la ruta original (ver nota de routing arriba).
  const incoming = new URL(req.url ?? '/', `${proto}://${host}`);
  let pathname = incoming.pathname;
  const apiPath = incoming.searchParams.get('__apipath');
  if (apiPath !== null) {
    incoming.searchParams.delete('__apipath');
    pathname = '/api/' + apiPath.replace(/^\/+/, '');
  }
  const qs = incoming.searchParams.toString();
  const finalUrl = `${proto}://${host}${pathname}${qs ? '?' + qs : ''}`;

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
  const request = new Request(finalUrl, { method, headers, body: body as BodyInit | undefined });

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
