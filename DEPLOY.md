# Despliegue (Vercel + Supabase)

Arquitectura del despliegue:

- **Frontend** (`public/`): estáticos servidos por Vercel. SPA con enrutado por
  hash, así que el servidor solo sirve `index.html` en la raíz.
- **API** (`api/[...path].ts`): función serverless de Vercel que expone la app
  Hono bajo `/api/*`. Importa el backend compilado en `dist/` (el build hace
  `tsc -p tsconfig.build.json`).
- **BD**: Supabase Postgres (producción). La auth es propia (no Supabase Auth);
  el backend conecta por el **Transaction pooler** con `service_role`/conexión
  directa que omite RLS. La frontera de seguridad es el backend.

---

## 1. Qué necesito de Supabase y cómo sacarlo

Solo hace falta **una** cosa como secreto: la cadena de conexión del **Transaction
pooler**. Pasos:

1. Entra en [supabase.com](https://supabase.com) → **New project**.
   - Elige región cercana a la de Vercel (p. ej. `eu-central-1` / Frankfurt).
   - Apunta la **Database password** que definas (la necesitarás en la cadena).
2. Cuando el proyecto esté listo, pulsa **Connect** (botón arriba) →
   pestaña **ORMs** o **Connection string** → selecciona **Transaction pooler**
   (puerto **6543**, modo *transaction*, PgBouncer). Copia la URI. Tiene esta forma:

   ```
   postgresql://postgres.<project-ref>:[YOUR-PASSWORD]@aws-0-<region>.pooler.supabase.com:6543/postgres
   ```

   - Sustituye `[YOUR-PASSWORD]` por la contraseña de la BD.
   - **Importante**: si la contraseña lleva caracteres especiales (`#`, `@`, `/`,
     `?`, `:`…), hay que **percent-encodearla** (p. ej. `#` → `%23`), o la URL se
     rompe. Esto ya nos pasó en desarrollo.
   - Usa el **Transaction pooler** (6543), **no** la conexión directa
     `db.<ref>.supabase.co:5432` (es IPv6-only y falla en muchas redes/serverless).

   Eso es el valor de **`DATABASE_URL`**.

3. **Crear el esquema**: en Supabase → **SQL Editor** → **New query** → pega el
   contenido de [`docs/seed.sql`](docs/seed.sql) → **Run**. Es idempotente (se
   puede re-ejecutar). Crea todas las tablas (incluida la migración `User.company_id`),
   habilita RLS sin políticas e inserta los catálogos de skills/idiomas.

> **Supabase Storage (fotos/CVs/miniaturas, Fase 2 · T21):** la subida de ficheros
> ya está implementada (subida por proxy desde el backend). Para que funcione en
> producción hay que crear **tres buckets públicos** en Supabase → Storage:
> `fotos`, `cvs` y `miniaturas`; y definir en Vercel `SUPABASE_URL` y
> `SUPABASE_SERVICE_ROLE_KEY` (Project Settings → API). **Si no se configuran**, el
> almacenamiento cae a un doble **en memoria**: las subidas responden `200` pero los
> ficheros no se persisten (las URLs devueltas no resuelven). El pegado manual de
> URL en la ficha sigue funcionando sin Storage.

---

## 2. Variables de entorno (Vercel)

En Vercel → Project → **Settings → Environment Variables** (entorno *Production*):

| Variable | Obligatoria | Valor |
|----------|-------------|-------|
| `DATABASE_URL` | **Sí** | La URI del Transaction pooler del paso 1. |
| `RESEND_API_KEY` | No* | API key de [Resend](https://resend.com) para enviar emails. |
| `RESEND_FROM` | No* | Remitente verificado, p. ej. `Xarxatec Activa <no-reply@tudominio.com>`. |
| `APP_URL` | No* | URL pública de la app (p. ej. `https://tu-app.vercel.app`); se usa en el enlace de verificación. |
| `CRON_SECRET` | No** | Secreto que protege `POST /api/cron/recordatorios` (cron de recordatorios, Fase 3). |
| `SUPABASE_URL` | No*** | URL del proyecto Supabase (`https://<ref>.supabase.co`), para subir ficheros a Storage. |
| `SUPABASE_SERVICE_ROLE_KEY` | No*** | Service role key (Settings → API). Da acceso de escritura a Storage desde el backend. |

`NODE_ENV=production` lo pone Vercel automáticamente (activa la cookie `Secure`).

\*\* **Cron de recordatorios**: si no defines `CRON_SECRET`, el endpoint del cron
responde `503` y el ciclo de recordatorios (invitación → 14/21/25 días → inactivo a
los 30 → anual) **no corre**. Genera uno con
`node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"` y
añádelo en Vercel. Vercel Cron añade automáticamente `Authorization: Bearer
$CRON_SECRET` al invocar el schedule de `vercel.json` (ver sección 6).

\*\*\* **Storage**: sin `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` (y los buckets
`fotos`/`cvs`/`miniaturas`), las subidas de foto/CV/miniatura caen al doble en
memoria (responden `200` pero no persisten). Ver el bloque de la sección 1.

\* **Email**: si no defines las tres variables `RESEND_*`/`APP_URL`, el envío es un
no-op: las cuentas se crean pero **no se envía la verificación**, y como las cuentas
nacen con `email_verified=false`, los alumnos/empresas invitados **no podrán
entrar** hasta verificar. El ADMIN inicial se crea ya verificado (paso 4), así que
puedes desplegar sin email para probar, pero para onboarding real necesitas Resend
(o pegar el token de verificación a mano). [Resend](https://resend.com): crea cuenta,
verifica un dominio, genera una API key.

---

## 3. Desplegar en Vercel

1. Sube el repo a GitHub (rama `master` para producción).
2. [vercel.com](https://vercel.com) → **Add New… → Project** → importa el repo.
3. Framework Preset: **Other** (ya viene fijado en `vercel.json`:
   `buildCommand: npm run build`, `outputDirectory: public`).
4. Añade las variables de entorno del paso 2.
5. **Deploy**. Vercel: instala deps → `npm run build` (compila `dist/`) → publica
   `public/` como estático y `api/[...path].ts` como función Node.

Comprobación rápida tras el deploy:
- `https://tu-app.vercel.app/api/health` → `{"status":"ok"}`
- `https://tu-app.vercel.app/` → pantalla de login.

---

## 4. Crear el usuario ADMIN inicial (en producción)

El `seed.sql` deja el admin al backend a propósito (el hash Argon2id se genera en
código). Desde tu máquina, apuntando a la BD de producción:

```bash
# Crea un .env temporal SOLO con la DATABASE_URL de producción, o expórtala:
NODE_ENV=production DATABASE_URL='postgresql://…pooler.supabase.com:6543/postgres' \
  npm run crear-admin -- admin@tudominio.com 'UnaContraseñaSegura'
```

Queda creado y **verificado**, listo para entrar. Desde el panel de admin se dan
de alta ediciones, alumnos y empresas.

> `NODE_ENV=production` hace que `src/env.ts` cargue **solo** `.env` (nunca
> `.env.local`), evitando tocar la BD de desarrollo por error.

---

## 5. Notas y limitaciones conocidas

- **Pool de conexiones**: la función usa `max: 1` por instancia (serverless). Bajo
  mucha concurrencia, vigila el límite de conexiones del pooler de Supabase (según
  plan). Si hiciera falta, se puede mover a Supabase "Supavisor"/aumentar plan.
- **Sin email configurado** = invitados no verificables (ver paso 2).
- **Datos de demo**: `npm run seed-demo` es solo para la BD de **desarrollo**; no
  lo ejecutes contra producción.
- **Listado de alumnos para admin**: expuesto en `GET /api/alumnos` (solo ADMIN),
  con filtros opcionales `?q=` (nombre/email) y `?edicion=`. El admin ve todos los
  alumnos sin filtro de privacidad ni de consentimiento.

---

## 6. Cron de recordatorios (Fase 3)

El ciclo de vida de la ficha (invitación al finalizar → recordatorios a los 14/21/25
días → marcado **inactivo** a los 30 si no se rellena → recordatorio **anual** a los
activos completados) lo dispara un endpoint protegido que conviene ejecutar **a diario**:

- Endpoint: `POST /api/cron/recordatorios` (también acepta `GET`). Protegido por
  `CRON_SECRET` (cabecera `Authorization: Bearer <secret>` o `X-Cron-Secret`). Sin
  `CRON_SECRET` → `503`; secreto incorrecto → `401`. Responde el resumen
  `{ recordados, inactivados, anuales }`.
- **Vercel Cron** (recomendado): ya está declarado en `vercel.json`
  (`"crons": [{ "path": "/api/cron/recordatorios", "schedule": "0 6 * * *" }]`, 06:00
  UTC diario). Vercel añade solo la cabecera `Authorization: Bearer $CRON_SECRET`, así
  que basta con tener la variable `CRON_SECRET` configurada. (Nota: Vercel Cron solo
  está disponible en planes que lo incluyan.)
- **Migración de BD**: el ciclo usa la columna `Reminder_state.last_annual_at`. Si tu
  BD se creó antes de la Fase 3, re-ejecuta `docs/seed.sql` (es idempotente e incluye
  `alter table "Reminder_state" add column if not exists last_annual_at timestamptz;`)
  o corre solo ese `alter` en el SQL Editor.
- **Alumnos legados y `filled_at`** (ALTO 2, revisión 2026-12-07): `Student.filled_at`
  no se sellaba antes de la Fase 3, así que los alumnos que rellenaron su ficha antes
  del despliegue lo tienen a `null`. **No** hace falta un backfill manual: la
  auto-reparación del tick (`repararReminderStatesFaltantes`) crea su `Reminder_state`
  ya como `completado` cuando detecta contenido de ficha (bio, CV, consentimiento,
  etc.), con `filled_at = coalesce(filled_at, consent_at, created_at)`. Así el primer
  tick **no** los inactiva ni les manda recordatorios de "completa tu ficha". Si aun
  así prefieres un backfill explícito previo al primer tick, puedes correr:
  `update "Student" set filled_at = coalesce(consent_at, created_at) where filled_at
  is null and (bio is not null or cv_url is not null or consent_at is not null);`
- **Alternativa sin Vercel Cron** (`pg_cron` en Supabase): programa una llamada HTTP
  con las extensiones `pg_cron` + `pg_net`:
  ```sql
  -- En Supabase (una vez): habilita las extensiones en Database → Extensions.
  select cron.schedule(
    'recordatorios-diario', '0 6 * * *',
    $$ select net.http_post(
         url    := 'https://tu-app.vercel.app/api/cron/recordatorios',
         headers:= jsonb_build_object('Authorization', 'Bearer ' || '<CRON_SECRET>')
       ); $$
  );
  ```
