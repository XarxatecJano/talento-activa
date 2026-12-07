// Siembra datos de DEMO en la BD de desarrollo para ver la UX.
// Uso: npm run seed-demo         (opera sobre .env.local, nunca producción)
// Es repetible: borra primero los datos de demo anteriores (marcados) y recrea.
import { cargarEnv } from '../src/env.js';
import { guardaSeedProduccion, SeedEnProduccionError } from '../src/seed-guard.js';
import { createDb } from '../src/model/db.js';
import { crearUsuario } from '../src/model/user.js';
import { crearTokenVerificacion, verificarEmail } from '../src/model/email_verification.js';
import { crearEdicion } from '../src/model/edition.js';
import { crearEmpresa } from '../src/model/company.js';
import {
  crearAlumno, actualizarFicha, cambiarEstadoPorUserId, registrarConsentimiento,
} from '../src/model/student.js';
import { crearProyecto } from '../src/model/project.js';
import { asignarEmpresaActual } from '../src/model/empleo.js';
import { SKILL_CFG, LANGUAGE_CFG, listarCatalogo, asociarAlumno } from '../src/model/catalog.js';
import { EmailYaRegistradoError } from '../src/model/errors.js';

if (process.env.NODE_ENV === 'production') { console.error('✗ seed-demo NO se ejecuta en producción.'); process.exit(1); }
cargarEnv();
// Guarda por host (MENOR 4): aborta si DATABASE_URL apunta a un host de producción
// (Supabase gestionado) salvo que se pase --force, aunque NODE_ENV no sea 'production'.
const force = process.argv.includes('--force');
let host: string;
try {
  host = guardaSeedProduccion(process.env.DATABASE_URL, { force });
} catch (e) {
  if (e instanceof SeedEnProduccionError) { console.error(`✗ ${e.message}`); process.exit(1); }
  throw e;
}
const sql = createDb();
const PASS = 'Password1234';

async function verificar(userId: string) {
  const { token } = await crearTokenVerificacion(sql, userId);
  await verificarEmail(sql, token);
}

async function crearAlumnoDemo(o: {
  nombre: string; email: string; edition_id: string;
  ficha?: Record<string, unknown>; skills?: [string, string][]; idiomas?: [string, string][];
  proyectos?: { titulo: string; url: string; descripcion: string }[];
  activo?: boolean; consiente?: boolean; empresaId?: string | null;
}) {
  const { usuario, student } = await crearAlumno(sql, { nombre: o.nombre, email: o.email, password: PASS, edition_id: o.edition_id }, null);
  await verificar(usuario.id);
  if (o.ficha) await actualizarFicha(sql, usuario.id, o.ficha, null);
  for (const [name, nivel] of o.skills || []) { const id = skillId(name); if (id) await asociarAlumno(sql, SKILL_CFG, usuario.id, id, nivel, null); }
  for (const [name, nivel] of o.idiomas || []) { const id = langId(name); if (id) await asociarAlumno(sql, LANGUAGE_CFG, usuario.id, id, nivel, null); }
  for (const p of o.proyectos || []) await crearProyecto(sql, usuario.id, { ...p, thumbnail_url: null }, null);
  if (o.activo) await cambiarEstadoPorUserId(sql, usuario.id, 'activo', null);
  if (o.consiente) await registrarConsentimiento(sql, usuario.id, null);
  if (o.empresaId) await asignarEmpresaActual(sql, student.id, o.empresaId, null);
  console.log(`  · alumno ${o.nombre} (${o.email}) → student ${student.id}`);
  return student;
}

let skills: { id: string; nombre: string }[] = [];
let langs: { id: string; nombre: string }[] = [];
const skillId = (n: string) => skills.find((s) => s.nombre.toLowerCase() === n.toLowerCase())?.id;
const langId = (n: string) => langs.find((s) => s.nombre.toLowerCase() === n.toLowerCase())?.id;

try {
  console.log(`Sembrando DEMO en ${host} …`);

  // --- Limpieza de demo anterior (marcadores: email @demo.activa, nombres 'DEMO ') ---
  await sql`delete from "Company" where nombre like 'DEMO %'`;            // cascada: usuarios SOCIO
  await sql`delete from "User" where email like '%@demo.activa'`;          // cascada: alumnos y sus datos
  await sql`delete from "Edition" where nombre like 'DEMO %'`;
  console.log('  limpieza previa hecha');

  // --- Admin de demo (idempotente) ---
  try {
    const admin = await crearUsuario(sql, { email: 'admin@activa.dev', password: PASS, rol: 'ADMIN' });
    await verificar(admin.id);
    console.log('  · admin creado: admin@activa.dev');
  } catch (e) { if (e instanceof EmailYaRegistradoError) console.log('  · admin ya existía: admin@activa.dev'); else throw e; }

  skills = await listarCatalogo(sql, SKILL_CFG);
  langs = await listarCatalogo(sql, LANGUAGE_CFG);

  // --- Ediciones ---
  const primavera = await crearEdicion(sql, { nombre: 'DEMO Primavera', anio: 2025, fecha_inicio: '2025-02-01', fecha_fin: '2025-06-30' }, null);
  const otono = await crearEdicion(sql, { nombre: 'DEMO Otoño', anio: 2025, fecha_inicio: '2025-09-01', fecha_fin: '2025-12-20' }, null);
  console.log('  · 2 ediciones');

  // --- Empresas ---
  const { company: nortech } = await crearEmpresa(sql, { nombre: 'DEMO Nortech Solutions', email: 'socio1@demo.activa', password: PASS, contacto: 'rrhh@nortech.test', es_socia: true }, null);
  const socio1 = await sql`select id from "User" where email = 'socio1@demo.activa'`;
  await verificar(socio1[0].id);
  const { company: mediterrani } = await crearEmpresa(sql, { nombre: 'DEMO Mediterrani Data', email: 'socio2@demo.activa', password: PASS, contacto: 'talent@mediterrani.test', es_socia: true }, null);
  const socio2 = await sql`select id from "User" where email = 'socio2@demo.activa'`;
  await verificar(socio2[0].id);
  await crearEmpresa(sql, { nombre: 'DEMO Pyme Local', email: 'socio3@demo.activa', password: PASS, contacto: 'info@pyme.test', es_socia: false }, null);
  console.log('  · 3 empresas (2 socias, 1 no socia)');

  // --- Alumnos ---
  await crearAlumnoDemo({
    nombre: 'Ana García', email: 'ana@demo.activa', edition_id: primavera.id, activo: true, consiente: true,
    ficha: { bio: 'Ex-docente reconvertida a frontend. Me entusiasma el CSS y la accesibilidad.', ubicacion: 'Castelló', modalidad: 'remoto', estado_laboral: 'buscando', disponibilidad_traslado: true, linkedin: 'https://linkedin.com/in/ana-demo', github: 'https://github.com/ana-demo' },
    skills: [['JavaScript', 'avanzado'], ['TypeScript', 'medio'], ['React', 'medio'], ['CSS', 'avanzado']],
    idiomas: [['English', 'B2']],
    proyectos: [
      { titulo: 'Panel de accesibilidad', url: 'https://github.com/ana-demo/a11y-panel', descripcion: 'Herramienta para auditar contraste y foco en webs.' },
      { titulo: 'Clon de Kanban', url: 'https://github.com/ana-demo/kanban', descripcion: 'SPA de tableros con drag & drop en Vanilla JS.' },
    ],
  });
  await crearAlumnoDemo({
    nombre: 'Marc Soler', email: 'marc@demo.activa', edition_id: primavera.id, activo: true, consiente: true, empresaId: nortech.id,
    ficha: { bio: 'Backend en Node/Python. Vengo de administración de sistemas.', ubicacion: 'València', modalidad: 'hibrido', estado_laboral: 'trabajando', disponibilidad_traslado: false, linkedin: 'https://linkedin.com/in/marc-demo' },
    skills: [['Python', 'avanzado'], ['Node.js', 'medio'], ['TypeScript', 'basico']],
    idiomas: [['English', 'C1']],
    proyectos: [{ titulo: 'API de reservas', url: 'https://github.com/marc-demo/booking-api', descripcion: 'API REST con autenticación propia y tests.' }],
  });
  await crearAlumnoDemo({
    nombre: 'Laia Fernández', email: 'laia@demo.activa', edition_id: otono.id, activo: true, consiente: true,
    ficha: { bio: 'Diseñadora que ahora programa sus propias interfaces.', ubicacion: 'Alacant', modalidad: 'remoto', estado_laboral: 'buscando', disponibilidad_traslado: false, github: 'https://github.com/laia-demo', privacy: { email: false } },
    skills: [['Vue', 'medio'], ['CSS', 'avanzado'], ['JavaScript', 'medio']],
    idiomas: [['English', 'B1']],
    proyectos: [{ titulo: 'Design system en Vue', url: 'https://github.com/laia-demo/ds', descripcion: 'Librería de componentes accesibles.' }],
  });
  await crearAlumnoDemo({
    nombre: 'Youssef El Amrani', email: 'youssef@demo.activa', edition_id: otono.id, activo: true, consiente: true, empresaId: mediterrani.id,
    ficha: { bio: 'Data analyst en formación continua. Oculto mi empleo actual.', ubicacion: 'València', modalidad: 'presencial', estado_laboral: 'trabajando', disponibilidad_traslado: true, privacy: { empleo: false } },
    skills: [['Python', 'medio'], ['JavaScript', 'basico']],
    idiomas: [['English', 'B2']],
  });
  // Activo pero SIN consentimiento → no debe aparecer en el escaparate.
  await crearAlumnoDemo({ nombre: 'Carla Ruiz (sin consentir)', email: 'carla@demo.activa', edition_id: primavera.id, activo: true, consiente: false, ficha: { bio: 'No ha dado consentimiento aún.' } });
  // Inactivo → oculto en todo el escaparate.
  await crearAlumnoDemo({ nombre: 'David Pons (inactivo)', email: 'david@demo.activa', edition_id: otono.id, activo: false, consiente: true, ficha: { bio: 'Perfil inactivo.' } });

  // Las cuentas nacen con must_change_password=true (cambio obligatorio en el 1er
  // acceso). Para la demo lo desactivamos: los accesos de abajo entran directos.
  await sql`update "User" set must_change_password = false where email like '%@demo.activa' or email = 'admin@activa.dev'`;

  console.log('\n✓ DEMO sembrada. Accesos (contraseña: ' + PASS + '):');
  console.log('  ADMIN   admin@activa.dev');
  console.log('  EMPRESA socio1@demo.activa  (Nortech, socia)');
  console.log('  ALUMNO  ana@demo.activa');
} finally {
  await sql.end();
}
