# Plan de desarrollo — App Alumnos Xarxatec Activa

Documento que gobierna el trabajo **autónomo** del agente Desarrollador y del
agente Revisor. El Desarrollador trabaja sobre la rama `develop`.

## Protocolo del Desarrollador (cada ejecución, 06:00–22:00 cada hora)

En cada conexión, de forma autónoma:

1. **Sincroniza:** sitúate en `develop` y haz `git pull` (si no existe en remoto,
   créala desde `master`).
2. **Prioriza el trabajo de esta ejecución, en este orden:**
   1. **Cambios propuestos por el Revisor** aún abiertos: lee el informe abierto
      más reciente en `docs/revisiones/` (los marcados `ESTADO: ABIERTO`) y
      resuelve sus hallazgos **bloqueantes** primero.
   2. Si no hay hallazgos abiertos, coge la **siguiente tarea pendiente** (primera
      `[ ]` sin terminar) del Backlog de abajo, respetando el orden.
3. **Desarrolla con TDD:** rojo → verde → refactor. Nada de código de producción
   sin un test que lo pida (ver `CLAUDE.md`).
4. **Alcance por ejecución:** avanza en incrementos pequeños y dejables. Si una
   tarea no cabe en una hora, haz un commit con progreso coherente y tests en
   verde; continúa en la siguiente conexión.
5. **Al terminar una tarea o sub-tarea:**
   - Ejecuta toda la suite de tests y `node scripts/check-locked-tests.mjs check`.
   - **Bloquea** los tests de lo acabado:
     `node scripts/check-locked-tests.mjs lock <rutas...>`.
   - Marca la tarea como `[x]` en este documento.
   - Si resolviste hallazgos de un informe de revisión y no quedan abiertos en él,
     cambia su cabecera a `ESTADO: RESUELTO`.
6. **Commit y push a `develop`** (ver convención). No hagas merge a `master`.
7. **Nunca** modifiques un test bloqueado. Si crees que es imprescindible, **no lo
   toques**: déjalo anotado en el commit/resumen y en el informe de revisión para
   que un humano dé el OK.

### Definición de "hecho" (Definition of Done)

- Tests que cubren el comportamiento, escritos antes del código, en verde.
- `check-locked-tests` en verde y tests de la tarea **bloqueados**.
- Cumple los invariantes de seguridad y la arquitectura MVC de `CLAUDE.md`.
- Commit(s) en `develop` con mensaje según convención.

### Convención de commits

`tipo(ámbito): descripción` — tipos: `feat`, `fix`, `test`, `refactor`, `chore`,
`docs`. Ejemplos: `feat(auth): login con anti-enumeración`,
`test(session): expiración y renovación deslizante`.

## Protocolo del Revisor (una vez al día, 00:00)

1. Sitúate en `develop` y haz `git pull`.
2. Revisa **todo el código generado ese día** (commits de `develop` con fecha de
   hoy: `git log --since=midnight`).
3. Audita según `revisor.md` (seguridad, TDD y tests bloqueados, corrección, MVC,
   convenciones, simplicidad). Ejecuta tests y `check-locked-tests`.
4. **Escribe el informe** en `docs/revisiones/AAAA-MM-DD.md` con esta cabecera:

   ```
   # Revisión AAAA-MM-DD
   ESTADO: ABIERTO            # ABIERTO mientras haya hallazgos sin resolver
   VEREDICTO: CAMBIOS NECESARIOS | APROBADO
   ```

   Debajo, los hallazgos ordenados por severidad, cada uno con: fichero:línea,
   qué está mal, por qué, y la corrección sugerida (describir, no aplicar).
5. El Revisor **no modifica código**; solo deja el informe para el Desarrollador.

---

## Backlog de tareas (Fase 1 — Núcleo)

> Orden por dependencias. El Desarrollador coge la primera `[ ]` no terminada.

### Bootstrap
- [x] **T00 · Andamiaje del proyecto:** `package.json` (TS), runner de tests
  (vitest), `tsconfig`, estructura de carpetas MVC (`src/model`, `src/controller`,
  `src/view`, `tests/`), scripts `test`/`build`. Primer test trivial en verde.
- [x] **T01 · Cliente de datos:** conexión a Supabase/Postgres desde el backend
  (service role / conexión directa). Test de conectividad/consulta básica.
- [x] **T02 · Capa de auditoría:** helper que escribe en `Audit_log` desde la capa
  de aplicación (nunca hash ni token). Test de inserción y de exclusiones.

### Autenticación
- [x] **T03 · Hashing de contraseñas:** Argon2id `m=19456,t=2,p=1`; validación de
  longitud 12–256 → error de datos no válidos. Tests de hash/verify y límites.
- [x] **T04 · Modelo User:** alta por invitación (rol, `email_verified=false`),
  email único sobre `lower(email)`. Tests.
- [x] **T05 · Sesiones:** token opaco 32 bytes base64url; guardar solo SHA-256;
  resolver sesión (null + borrado si no existe/caduca/usuario inexistente) y
  devolver `Actor {id, rol}`; renovación deslizante (<15 días → 30). Tests.
- [x] **T06 · Cookie de sesión:** helpers para `sesion` (`HttpOnly`, `SameSite=Lax`,
  `Path=/`, `Secure` en prod, `Expires` absoluto). Tests.
- [x] **T07 · Login:** `POST /api/auth/login` crea sesión nueva e invalida la
  previa de la cookie; anti-enumeración con `HASH_SEÑUELO` (mismo error y mismo
  coste temporal). Tests incl. tiempos.
- [x] **T08 · Logout y /me:** `POST /api/auth/logout` (idempotente, limpia cookie)
  y `GET /api/me` (proyección pública sin hash). Tests.
- [x] **T09 · Middleware de autorización:** resuelve sesión y exige rol por ruta.
  Tests de acceso por rol.
- [x] **T10 · Registro restringido:** `POST /api/auth/register` solo ADMIN (alta por
  invitación). Tests.
- [x] **T11 · Verificación de email:** token de un solo uso con caducidad + envío;
  bloquear acceso hasta verificar. Tests.
  > Nota: el bloqueo se hace con el middleware `requiereEmailVerificado` (se
  > aplicará a las rutas de recursos desde T15); login/logout/me no bloquean a no
  > verificados para no romper tests ya bloqueados (decisión acordada con el
  > responsable el 2026-11-26).

### Administración
- [x] **T12 · Ediciones:** CRUD de `Edition` (crear, cerrar). Tests.
- [x] **T13 · Alta de alumnos finalizados:** crear `Student` (usuario ALUMNO) y
  asociar a una edición. Tests.
- [x] **T14 · Alta de empresas:** crear `Company` por invitación y marcar `es_socia`.
  Tests.

### Alumno
- [x] **T15 · Ficha de alumno:** modelo `Student` + endpoints de lectura/edición de
  su ficha; `privacy` por campo. Tests.
- [x] **T16 · Estado activo/inactivo:** el alumno (y el admin) cambian `estado`;
  un `inactivo` no es consultable por empresas. Tests de enforcement.
- [x] **T17 · Derecho al olvido:** borrado en cascada de datos del alumno. Tests.
- [x] **T18 · Proyectos:** CRUD de `Project` vinculado al alumno; validar URL;
  miniatura por subida manual. Tests.
- [x] **T19 · Skills e idiomas:** catálogo + asociación N:M con nivel
  (`Skill_student_rel`, `Language_student_rel`). Tests.
- [x] **T20 · Consentimiento al publicar (RGPD):** endpoint de consentimiento
  (`POST /api/alumnos/me/consentimiento`, fija `consent_at`) y enforcement: un
  alumno sin `consent_at` no es consultable por empresas. Tests. (Añadida tras la
  revisión 2026-11-26, hallazgo MEDIO 1; con OK del responsable para actualizar el
  test bloqueado `estado.test.ts`.)

> Fases 3 (automatizaciones/emails) y 4 (chatbot) se detallarán cuando la Fase 2
> esté cerrada y revisada.

## Backlog de tareas (Fase 2 — Escaparate y empresas)

> Detallada el 2026-11-26. **Decisiones de producto tomadas con el responsable:**
> (1) el escaparate es **solo para empresas autenticadas** (SOCIO verificado), no
> público en internet; (2) el **frontend** (VanillaJS + TS) se desarrolla **en
> paralelo** al backend; (3) el **contacto** se hace **revelando el email** del
> alumno a la empresa cuando el alumno ha consentido (y la privacidad lo permite),
> no por relay.
>
> Convenciones nuevas: endpoints de escaparate bajo `/api/escaparate/*`, todos tras
> `requiereAuth` + `requiereRol('SOCIO')` + `requiereEmailVerificado`. Siguen TDD y
> tests bloqueados. El frontend se prueba con vitest (jsdom) y/o E2E.

### Habilitadores
- [x] **T21 · Supabase Storage:** abstracción `Almacenamiento` (como
  `EnviadorEmail`) + implementación Supabase; buckets para **foto de alumno, CV y
  miniatura de proyecto**; subida (URLs firmadas o proxy) y borrado; guardar la URL
  en la ficha/proyecto. Tests con doble de almacenamiento. **Hecho:**
  `src/controller/storage.ts` (interfaz `Almacenamiento`, `TipoArchivo`,
  `validarArchivo` — whitelist content-type + límites 5/10 MB, doble en memoria
  `crearAlmacenamientoMemoria`, `generarPath`/`pathDesdeUrl`/`pathBorrableSeguro`)
  y `storage-supabase.ts` (impl REST Supabase vía `fetch` + raíz de composición
  `crearAlmacenamiento()`, memoria si faltan env vars). **Subida por proxy**: el
  backend recibe multipart y reenvía a Storage; nunca expone claves al cliente.
  Endpoints `POST /api/alumnos/me/foto|cv` y `.../proyectos/:id/miniatura`
  (ALUMNO dueño + email verificado), que reutilizan `actualizarFicha`/
  `actualizarProyecto` (auditan) y aplican `bodyLimit`. **Seguridad (revisión
  2026-12-07):** el path incrusta el id del dueño (`<bucket>/<ownerId>/<uuid>.ext`)
  y el borrado al reemplazar pasa por `pathBorrableSeguro` (solo objetos del propio
  actor) → cierra IDOR de borrado cruzado; `bodyLimit` 11 MB evita DoS de memoria.
  Tests en `tests/controller/storage.test.ts` (puros) y `storage-upload.test.ts`
  (endpoint, requieren BD), **bloqueados**.
- [x] **T22 · Email real (Resend):** implementación real detrás de `EnviadorEmail`
  (hoy *noop*), configurada por entorno (API key en `.env`/`.env.local`), para que
  la **verificación** envíe de verdad en producción. En test/dev se usa el doble.
  **Hecho:** `src/controller/email-resend.ts` — `crearEnviador()` (raíz de
  composición) devuelve un enviador que manda vía la API REST de Resend (`fetch`,
  sin dependencias) cuando están `RESEND_API_KEY`+`RESEND_FROM`+`APP_URL`, y el
  `enviadorNoop` en otro caso. Cubre verificación y reseteo de contraseña con
  plantilla HTML de marca (navy/magenta). `.env.example` documenta las variables.

### Escaparate (lectura; solo SOCIO)
- [x] **T23 · Privacidad por campo:** define la forma de `Student.privacy`
  (propuesta: `{ "<campo>": boolean }`, visible por defecto salvo `false`) y aplica
  el filtrado en la proyección pública. Resuelve el MEDIO 2 aplazado. Test de
  enforcement (campo privado no aparece). **Hecho:** `campoVisible`,
  `proyectarAlumnoPublico` (pura, reutilizable) y `CAMPOS_PRIVABLES` en
  `student.ts`; `obtenerAlumnoPublico` aplica el filtrado. La identidad
  (`id`/`edition_id`/`nombre`) nunca se oculta. Tests en `tests/model/privacy.test.ts`.
- [x] **T24 · Ediciones → cards de alumnos:** `GET /api/escaparate/ediciones` y
  `.../ediciones/:id` devuelven los alumnos **activos + consentidos** de la edición,
  proyección pública con `privacy` aplicada. Oculta inactivos/no-consentidos/
  privados. Tests. **Hecho:** `src/model/escaparate.ts` (`agruparEscaparate` pura +
  `listarEscaparate`/`obtenerEdicionEscaparate` con enforcement en SQL), endpoints
  bajo `/api/escaparate/*` tras `requiereAuth`+`requiereRol('SOCIO')`+
  `requiereEmailVerificado`. Reutiliza `proyectarAlumnoPublico` (T23). Tests en
  `tests/model/escaparate.test.ts` y `tests/controller/escaparate.test.ts`.
- [x] **T25 · Escaparate de proyectos:** `GET /api/escaparate/proyectos` con
  miniatura, respetando la visibilidad del alumno dueño. Tests. **Hecho:**
  `proyectarProyectoEscaparate` (pura: combina los campos públicos del proyecto
  con la card del alumno dueño vía `proyectarAlumnoPublico`) y
  `listarProyectosEscaparate` (join `Project`×`Student` con enforcement en SQL:
  solo dueños activos + consentidos) en `src/model/escaparate.ts`; endpoint
  `GET /api/escaparate/proyectos` tras `requiereAuth`+`requiereRol('SOCIO')`+
  `requiereEmailVerificado`. Un proyecto no tiene privacidad propia: se expone
  solo si su alumno dueño es consultable, y la card del dueño respeta `privacy`.
  Tests en `tests/model/proyectos-escaparate.test.ts` (puros, verifican el
  filtrado) y `tests/controller/proyectos-escaparate.test.ts` (permisos +
  enforcement, requieren BD).
- [x] **T26 · Búsqueda y filtrado estructurado:** `GET /api/escaparate/alumnos` con
  filtros combinables (`skill`, `edicion`, `modalidad`, `disponibilidad`,
  `estado_laboral`), solo sobre visibles. Tests de combinaciones. **Hecho:**
  `FiltrosAlumno`, `filtrarAlumnosPublicos` (pura, filtrado por campo con AND) y
  `listarAlumnosEscaparate` (enforcement activo+consentido + `skill` vía `exists`
  en SQL) en `src/model/escaparate.ts`; endpoint `GET /api/escaparate/alumnos`
  tras `requiereAuth`+`requiereRol('SOCIO')`+`requiereEmailVerificado`, con
  `parsearFiltrosAlumno` (valores no válidos → 400). **Privacidad:** un filtro
  sobre un campo privable (`modalidad`/`disponibilidad`/`estado_laboral`) solo
  casa si el valor coincide **y** el campo es visible (`privacy[campo] !== false`),
  para no revelar por inferencia un valor oculto; `edicion` es identidad (siempre
  visible) y `skill` es relación N:M (sin privacidad propia). Reutiliza
  `proyectarAlumnoPublico` (T23). Tests en `tests/model/alumnos-escaparate.test.ts`
  (puros: combinaciones + no-fuga por campo privado) y
  `tests/controller/alumnos-escaparate.test.ts` (permisos + validación + filtrado
  combinado, requieren BD).
- [x] **T27 · Ficha completa para empresa + contacto:** `GET /api/escaparate/alumnos/:id`
  con la ficha pública (privacy aplicada) **incluyendo el email de contacto** cuando
  el alumno consintió y no lo marcó privado (contacto por revelación). Tests.
  **Hecho:** `proyectarAlumnoConContacto` (pura: reutiliza `proyectarAlumnoPublico`
  y añade `email` solo si `privacy.email !== false`) y `obtenerAlumnoPublicoConContacto`
  (join `Student`×`User`, mismo enforcement que `obtenerAlumnoPublico`: solo
  activos + consentidos) en `src/model/student.ts`; endpoint
  `GET /api/escaparate/alumnos/:id` tras `requiereAuth`+`requiereRol('SOCIO')`+
  `requiereEmailVerificado` (no consultable o inexistente → 404). El email vive en
  `User`, no en la ficha, por eso no está en `CAMPOS_PRIVABLES`: su revelación se
  rige por `campoVisible(privacy, 'email')`. Tests en `tests/model/ficha-contacto.test.ts`
  (puros: revelación/ocultación del email + privacidad del resto) y
  `tests/controller/ficha-contacto.test.ts` (permisos + enforcement + revelación,
  requieren BD).

### Empresa (acciones; solo SOCIO)
- [x] **T28 · Bookmarks:** `Company_student_rel` — guardar/quitar/listar perfiles de
  interés de la empresa; solo alumnos visibles; aislamiento por empresa. Tests.
  **Hecho:** `src/model/bookmark.ts` con `proyectarBookmarks` (pura: cards públicas
  con privacidad por campo, reutiliza `proyectarAlumnoPublico`),
  `obtenerEmpresaDeUsuario` (resuelve la empresa del SOCIO vía `Company_user_rel`),
  `guardarBookmark` (solo si el alumno es consultable = activo + consentido; si no
  → `sin-alumno`; idempotente vía `on conflict do nothing`; audita INSERT),
  `quitarBookmark` (idempotente, audita DELETE, aislamiento en el `where`) y
  `listarBookmarks` (join `Company_student_rel`×`Student` con enforcement en SQL:
  solo activos + consentidos, aislado por `company_id`, orden por `created_at`).
  Endpoints `GET/PUT/DELETE /api/escaparate/bookmarks[/:id]` tras
  `requiereAuth`+`requiereRol('SOCIO')`+`requiereEmailVerificado`; empresa no
  asociada → 409, alumno no consultable/inexistente al guardar → 404. Tests en
  `tests/model/bookmark.test.ts` (puros: proyección + privacidad) y
  `tests/controller/bookmark.test.ts` (permisos + idempotencia + privacidad +
  no-consultable + aislamiento entre empresas, requieren BD).
- [x] **T29 · Alumnos en empresas socias:** gestión de `Student.current_company_id`
  (asignar/quitar, por admin) y sección "alumnos que trabajan en empresas socias".
  Tests. **Hecho:** `src/model/empleo.ts` con `proyectarAlumnoEnEmpresa`/
  `proyectarAlumnosEnEmpresas` (puras: card pública + empresa, privacidad por campo
  aplicada, reutilizan `proyectarAlumnoPublico`), `asignarEmpresaActual`
  (`'ok' | 'sin-alumno' | 'sin-empresa'`; solo empresas **socias** existentes;
  audita el UPDATE de `current_company_id`), `quitarEmpresaActual` (pone a `null`,
  idempotente, audita si cambia) y `listarAlumnosEnEmpresasSocias` (join
  `Student`×`Company` con enforcement en SQL: solo alumnos consultables
  activo+consentido cuya empresa actual es socia). Endpoints ADMIN
  `PUT/DELETE /api/alumnos/:id/empresa-actual` (empresa no socia/inexistente → 400,
  alumno inexistente → 404) y `GET /api/escaparate/empresas-socias` tras
  `requiereAuth`+`requiereRol('SOCIO')`+`requiereEmailVerificado`. **Decisiones:**
  (1) `current_company_id` solo admite empresas con `es_socia = true` (el campo
  modela empleo en empresa socia); (2) la sección es empresa-facing y respeta la
  visibilidad del alumno (como el resto del escaparate), así un alumno asignado
  pero no consultable no aparece. Tests en `tests/model/empleo.test.ts` (puros +
  BD) y `tests/controller/empleo.test.ts` (permisos + asignar/quitar + validación
  + enforcement, requieren BD).

### Frontend (VanillaJS) — en paralelo
> **Desviación de diseño (acordada en desarrollo):** el frontend se implementó en
> **JS plano (módulos ES servidos estáticos desde `public/`), sin vite ni un paso
> de compilación TypeScript**. La SPA usa enrutado por hash, `public/js/core.js`
> (cliente API + helpers DOM) y una vista por rol (`views-auth/alumno/empresa/
> admin.js`). Hono sirve `public/` tras las rutas `/api/*` (`src/server.ts`); en
> Vercel los estáticos van por CDN. Se mantiene así por simplicidad; T30 queda
> cubierto por esta estructura (sin bundler).

- [x] **T30 · Andamiaje frontend:** estructura en `public/` + `public/js/`, servir
  estáticos desde Hono (dev y prod) con enrutado por hash. Primer render. **Hecho**
  (como JS plano sin vite, ver desviación arriba).
- [x] **T31 · UI de autenticación:** login/logout y estado de sesión (`/api/me`).
  **Hecho:** `public/js/views-auth.js` — login, verificación, olvido/reset de
  contraseña y cambio obligatorio en el primer acceso; `core.js` resuelve la sesión
  vía `/api/me`.
- [x] **T32 · UI de la ficha del alumno:** editar ficha, estado, consentimiento,
  proyectos, skills/idiomas y subidas (foto/CV/miniatura). **Hecho:**
  `public/js/views-alumno.js` con pestañas ficha/proyectos/skills-idiomas/privacidad/
  cuenta, consentimiento RGPD, estado activo/inactivo y derecho al olvido. **Subidas
  (2026-12-07):** `apiUpload` (multipart) en `core.js` + botones de subida de foto y
  CV en la ficha y de miniatura al editar un proyecto, cableados a los endpoints T21
  (`/api/alumnos/me/foto|cv`, `.../proyectos/:id/miniatura`); conviven con el pegado
  manual de URL.
- [x] **T33 · UI de empresa (escaparate):** cards por edición, búsqueda/filtro,
  ficha de alumno, bookmarks y contacto. **Hecho:** `public/js/views-empresa.js`
  (escaparate por edición, búsqueda/filtro, guardados/bookmarks, empresas socias,
  equipo) + contacto por revelación de email.
- [x] **T34 · UI de administración:** ediciones, alta de alumnos y empresas,
  marcado de socia, estados. **Hecho:** `public/js/views-admin.js`.

> Orden sugerido: T21/T22 (habilitadores) → T23 → T24/T25/T26/T27 → T28/T29. El
> frontend (T30→T34) avanza en paralelo según haya endpoints; T30 primero.

## Backlog de tareas (Fase 3 — Automatizaciones)

> Detallada el 2026-12-07. El actor es **el Sistema** (job programado), no un
> humano. Modela el ciclo de vida de la ficha del alumno con `Reminder_state`
> (ya en `seed.sql`: `student_id, invited_at, recordatorios_enviados, filled_at,
> estado ∈ {pendiente, completado, inactivo}`). TDD + tests bloqueados.
>
> **Decisiones de arquitectura:**
> (1) **Disparador = endpoint protegido** `POST /api/cron/recordatorios` con un
> secreto `CRON_SECRET` (cabecera `Authorization: Bearer` o `X-Cron-Secret`),
> invocable por **Vercel Cron**; `pg_cron` queda documentado como alternativa. El
> endpoint solo invoca el "tick"; toda la lógica vive en el modelo y es lo testeable.
> (2) **Idempotencia y determinismo:** el tick recibe `ahora` por parámetro (no
> `Date.now()` dentro) para poder testear cada hito; nunca reenvía el mismo hito
> (se guía por `recordatorios_enviados`/marcas) → se puede ejecutar N veces al día
> sin duplicar correos. (3) **Auditoría** en cada mutación de negocio (inactivación,
> avance del ciclo); los envíos de email no se auditan como secretos.

### Habilitadores de email
- [x] **T35 · Plantillas y métodos de email del ciclo:** extiende `EnviadorEmail`
  con `enviarInvitacion`, `enviarRecordatorio(destino, token?, nºhito)` y
  `enviarRecordatorioAnual`, con sus plantillas de marca en `email-resend.ts`
  (reutiliza `plantilla()`). Dobles de test actualizados. Opcionales (`?.`) para no
  romper dobles existentes. **Hecho:** métodos opcionales en `email.ts`
  (+`enviadorNoop`), 3 plantillas de marca en `email-resend.ts` (la invitación
  incrusta el token de verificación; el recordatorio distingue el último aviso).
  Tests en `tests/controller/email-ciclo.test.ts` (puros, `fetch` mockeado).

### Ciclo de vida
- [x] **T36 · Invitación al finalizar + arranque del ciclo:** al dar de alta un
  alumno (alta = finalizado), crear `Reminder_state` con `invited_at=ahora`,
  `estado='pendiente'`, y enviar el **email de invitación** a rellenar la ficha
  (distinto de la verificación). Al rellenar la ficha por primera vez (`filled_at`
  pasa de null a valor en `actualizarFicha`), reflejarlo en `Reminder_state`
  (`filled_at`, `estado='completado'`) → el ciclo se detiene. Audita. Tests.
  **Hecho:** `actualizarFicha` sella `filled_at` (`coalesce`) y llama a
  `reflejarFichaCompletada` (idempotente, audita); `crearReminderState` (audita
  INSERT). **Decisión:** el `Reminder_state` se crea en el **controlador**
  `POST /api/alumnos`, no dentro de `crearAlumno` (evita romper el test bloqueado
  `olvido.test.ts`, que inserta la fila a mano); la pérdida de atomicidad se cubre
  con la auto-reparación de T37. Tests en `ciclo-ficha.test.ts` e
  `invitacion-alta.test.ts`.
- [x] **T37 · Motor de recordatorios (tick):** `procesarRecordatorios(sql, ahora,
  enviador)` (modelo, determinista respecto a `ahora`): para cada alumno `pendiente`
  sin `filled_at`, según los días desde `invited_at` → recordatorio a los **14, 21 y
  25** (avance con **UPDATE condicional** `recordatorios_enviados < hito ... returning`
  → envía solo si afectó fila, sin duplicar bajo concurrencia) y a los **≥30** marcar
  el alumno **inactivo** (`for update`) + `Reminder_state.estado='inactivo'`. Audita.
  Devuelve `{recordados, inactivados}`. **Auto-reparación:** al inicio,
  `repararReminderStatesFaltantes` crea la fila que falte a cualquier `Student`
  (`invited_at=created_at`; `completado` si ya tenía `filled_at`), con reintento ante
  FK `23503` (carrera con el derecho al olvido) — cubre el primer despliegue y el gap
  de atomicidad de T36. Tests en `recordatorios.test.ts` (hitos/no-duplicación) y
  `reparar-reminder.test.ts`.
- [x] **T38 · Recordatorio anual:** a alumnos **activos + completados**, un email
  anual de revisión de datos. Columna idempotente `last_annual_at` en
  `Reminder_state` (`add column if not exists`). `procesarRecordatoriosAnuales` envía
  cuando ha pasado ≥365 días desde `coalesce(last_annual_at, filled_at)`, con UPDATE
  condicional (sin duplicar). **Hecho.** Tests en `recordatorio-anual.test.ts`.

### Disparador
- [x] **T39 · Endpoint de cron protegido:** `POST|GET /api/cron/recordatorios` que
  valida `CRON_SECRET` (`Authorization: Bearer`/`X-Cron-Secret`; 401 si falta/
  incorrecto con comparación en **tiempo constante**; sin secreto configurado → 503),
  ejecuta el tick + el anual (`ahora=new Date()`) y responde el resumen. **Hecho.**
  Documentado en `.env.example` (`CRON_SECRET`), `vercel.json` (cron diario 06:00 UTC)
  y `DEPLOY.md` (§6: endpoint, Vercel Cron, migración `last_annual_at`, `pg_cron`).
  Tests en `cron.test.ts` (503/401 puros + 200 con BD).

> Orden sugerido: T35 → T36 → T37 → T38 → T39. **Fase 3 COMPLETA (2026-12-07).**
> **Fase 4** (chatbot con guardarraíles, auto-miniaturas): **APLAZADA** por decisión
> del responsable (2026-12-07). No se implementa de momento; sin detallar en tareas.

## Administración ampliada — edición de registros (2026-12-09)

> A petición del responsable: el admin puede **editar y actualizar cualquier
> registro** que haya introducido. Decisiones: editar alumno incluye ficha +
> skills/idiomas + estado **+ email y contraseña**; borrado de skill/idioma del
> catálogo **en cascada**; ediciones editables (nombre/año/fechas) y **reabribles**.

- [x] **Backend:** modelos `actualizarEdicion`, `actualizarEmpresa`,
  `actualizarFichaComoAdmin` (refactor de `actualizarFicha` a interno parametrizado,
  firma intacta), `listarAlumnosAdmin`, `obtenerFichaAlumnoAdmin`, `cambiarEmailAlumno`
  (re-verificación + anti-enumeración 409), `cambiarPasswordAlumno`
  (`must_change_password`, sin hash en auditoría), catálogo `renombrarItemCatalogo` y
  `borrarItemCatalogoEnCascada`. Endpoints ADMIN: `PATCH /api/ediciones/:id`,
  `PATCH /api/empresas/:id` (ampliado), `GET /api/alumnos` (lista+búsqueda — cierra el
  pendiente de DEPLOY.md §5), `GET|PATCH /api/alumnos/:id` (GET ramifica por rol:
  ADMIN ve todo / SOCIO mantiene el enforcement), `PATCH /:id/email|password`,
  `PUT|DELETE /:id/skills|idiomas/:catalogId`, `PATCH|DELETE /api/{skills,idiomas}/:id`.
  Todo auditado (actor=admin). Tests bloqueados `tests/{model,controller}/admin-edit.test.ts`.
- [x] **Frontend (`views-admin.js`):** editar edición/empresa; **lista + búsqueda** de
  alumnos (reemplaza el "pega el UUID") con panel de edición en 4 secciones
  (ficha / skills-idiomas / acceso-email-password / estado-empresa-olvido); renombrar
  y borrar (cascada) en catálogos. Verificado E2E en navegador (login admin, búsqueda,
  editar ficha → PATCH persiste).
- Revisión 2026-12-09: APTO, sin bloqueantes; cerrado un BAJO (el reenvío de
  verificación tras cambiar email ya no se traga en silencio: loguea y devuelve
  `verificacion_enviada`).

## Decisiones de cierre de Fase 1 (revisión 2026-11-26)

Documentadas a raíz de la auditoría `docs/revisiones/2026-11-26.md`:

- **Auditoría de sesiones/tokens (MENOR 3):** `crearSesion`,
  `eliminarSesionPorToken` y `crearTokenVerificacion` **no** escriben en
  `Audit_log` a propósito: son plomería de autenticación (ruido alto por
  petición) y nunca se auditaría el secreto. `verificarEmail` sí audita el cambio
  de `email_verified`. El invariante "cada mutación audita" se aplica a las
  mutaciones de **datos de negocio**.
- **Longitud de contraseña (MENOR 5):** `validarLongitudPassword` mide con
  `String.length` (unidades UTF-16). Es el criterio aceptado para el rango 12–256.

- **Consentimiento al publicar (MEDIO 1):** RESUELTO en T20 (el responsable dio OK
  para actualizar `estado.test.ts`).
- **Filtrado `privacy` por campo (MEDIO 2):** ~~APLAZADO a Fase 2~~ **RESUELTO en
  T23** (2026-11-26). Regla: un campo se oculta de la proyección pública solo si
  `privacy[campo] === false`; la identidad (`id`/`edition_id`/`nombre`) nunca se
  oculta. `obtenerAlumnoPublico` aplica el filtrado vía `proyectarAlumnoPublico`.
- **Verificación de email en rutas de admin (MENOR 4):** ACEPTADO como está. El
  admin inicial nace verificado (seed); endurecerlo requeriría tocar tests
  bloqueados y se deja para más adelante si hiciera falta.

Todos los hallazgos de la revisión 2026-11-26 están resueltos o con decisión
tomada. **Fase 1 cerrada.**
