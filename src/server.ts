import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { cargarEnv } from './env.js';
import { createDb } from './model/db.js';
import { crearApp } from './controller/app.js';
import { crearEnviador } from './controller/email-resend.js';
import { crearAlmacenamiento } from './controller/storage-supabase.js';

// Carga el entorno: prod → .env; dev → .env + .env.local (prioridad).
cargarEnv();

const sql = createDb();
const app = crearApp(sql, { enviador: crearEnviador(), almacenamiento: crearAlmacenamiento() });

// Frontend (capa Vista): sirve los estáticos de `public/`. Se registra DESPUÉS
// de las rutas `/api/*`, de modo que la API tiene prioridad; el resto de rutas
// resuelve a ficheros estáticos y `/` a la SPA. La app usa enrutado por hash,
// así que el servidor solo sirve `index.html` en la raíz.
app.get('/', serveStatic({ path: './public/index.html' }));
app.get('/*', serveStatic({ root: './public' }));

const port = Number(process.env.PORT ?? 3000);

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`API escuchando en http://localhost:${info.port}`);
});
