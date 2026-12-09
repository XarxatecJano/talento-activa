import type { Sql, ISql } from 'postgres';
import { registrarAuditoria } from './audit.js';
import { DatosInvalidosError } from './errors.js';

export type EstadoEdicion = 'abierta' | 'cerrada';

export interface Edition {
  id: string;
  nombre: string;
  anio: number;
  fecha_inicio: string | null;
  fecha_fin: string | null;
  estado: EstadoEdicion;
}

export interface DatosNuevaEdicion {
  nombre: string;
  anio: number;
  fecha_inicio?: string | null;
  fecha_fin?: string | null;
}

// Fechas como texto ('YYYY-MM-DD') para una proyección estable en la API.
const PROYECCION = (sql: ISql) => sql`
  id, nombre, anio, fecha_inicio::text, fecha_fin::text, estado
`;

/** Crea una edición (estado 'abierta') y audita el INSERT. */
export async function crearEdicion(
  sql: Sql,
  datos: DatosNuevaEdicion,
  idActor: string | null,
): Promise<Edition> {
  const nombre = datos.nombre.trim();
  if (nombre.length === 0) throw new DatosInvalidosError('El nombre de la edición es obligatorio.');
  if (!Number.isInteger(datos.anio)) throw new DatosInvalidosError('El año debe ser un entero.');

  const ed = await sql.begin(async (tx) => {
    const filas = await tx<Edition[]>`
      insert into "Edition" (nombre, anio, fecha_inicio, fecha_fin)
      values (${nombre}, ${datos.anio}, ${datos.fecha_inicio ?? null}, ${datos.fecha_fin ?? null})
      returning ${PROYECCION(tx)}
    `;
    const creada = filas[0]!;
    await registrarAuditoria(tx, {
      idUsuario: idActor,
      tabla: 'Edition',
      idRegistro: creada.id,
      operacion: 'INSERT',
      datosNuevos: { ...creada },
    });
    return creada;
  });
  return ed as Edition;
}

/** Cambios admitidos al editar una edición (todos opcionales). */
export interface CambiosEdicion {
  nombre?: string;
  anio?: number;
  fecha_inicio?: string | null;
  fecha_fin?: string | null;
  estado?: EstadoEdicion;
}

// Acepta 'YYYY-MM-DD' o un ISO más completo; descarta valores no parseables.
const RE_FECHA_ISO = /^\d{4}-\d{2}-\d{2}([Tt].*)?$/;

/**
 * Valida una fecha opcional de edición: `null`/ausente pasa (borra el campo);
 * cualquier otro valor debe ser una fecha ISO bien formada.
 * @throws {DatosInvalidosError} si la fecha no es ISO válida.
 */
function validarFechaOpcional(valor: unknown): void {
  if (valor === null || valor === undefined) return;
  if (typeof valor !== 'string' || !RE_FECHA_ISO.test(valor) || Number.isNaN(Date.parse(valor))) {
    throw new DatosInvalidosError('Fecha no válida (se espera formato ISO).');
  }
}

/**
 * Edita una edición (solo los campos presentes en `cambios`): nombre, año, fechas
 * y estado (reabrir/cerrar, `abierta`↔`cerrada`). Audita el UPDATE con el diff de
 * los campos enviados.
 *
 * @returns la edición actualizada, o `null` si no existe.
 * @throws {DatosInvalidosError} si algún campo enviado no es válido.
 */
export async function actualizarEdicion(
  sql: Sql,
  id: string,
  cambios: CambiosEdicion,
  idActor: string | null,
): Promise<Edition | null> {
  if (cambios.nombre !== undefined && (typeof cambios.nombre !== 'string' || cambios.nombre.trim().length === 0)) {
    throw new DatosInvalidosError('El nombre de la edición es obligatorio.');
  }
  if (cambios.anio !== undefined && (!Number.isInteger(cambios.anio) || cambios.anio < 1900 || cambios.anio > 2100)) {
    throw new DatosInvalidosError('El año debe ser un entero razonable.');
  }
  if (cambios.estado !== undefined && cambios.estado !== 'abierta' && cambios.estado !== 'cerrada') {
    throw new DatosInvalidosError('Estado de edición no válido.');
  }
  if ('fecha_inicio' in cambios) validarFechaOpcional(cambios.fecha_inicio);
  if ('fecha_fin' in cambios) validarFechaOpcional(cambios.fecha_fin);

  const resultado = await sql.begin(async (tx) => {
    const previas = await tx<Edition[]>`select ${PROYECCION(tx)} from "Edition" where id = ${id} for update`;
    const previa = previas[0];
    if (!previa) return null;

    const tiene = <K extends keyof CambiosEdicion>(k: K): boolean =>
      Object.prototype.hasOwnProperty.call(cambios, k);
    const nombre = tiene('nombre') ? (cambios.nombre as string).trim() : previa.nombre;
    const anio = tiene('anio') ? (cambios.anio as number) : previa.anio;
    const fechaInicio = tiene('fecha_inicio') ? (cambios.fecha_inicio ?? null) : previa.fecha_inicio;
    const fechaFin = tiene('fecha_fin') ? (cambios.fecha_fin ?? null) : previa.fecha_fin;
    const estado = tiene('estado') ? (cambios.estado as EstadoEdicion) : previa.estado;

    const filas = await tx<Edition[]>`
      update "Edition" set
        nombre = ${nombre}, anio = ${anio}, fecha_inicio = ${fechaInicio},
        fecha_fin = ${fechaFin}, estado = ${estado}
      where id = ${id}
      returning ${PROYECCION(tx)}
    `;
    const actualizada = filas[0]!;

    const claves = Object.keys(cambios) as (keyof CambiosEdicion)[];
    const datosAnteriores: Record<string, unknown> = {};
    const datosNuevos: Record<string, unknown> = {};
    for (const k of claves) {
      datosAnteriores[k] = (previa as unknown as Record<string, unknown>)[k];
      datosNuevos[k] = (actualizada as unknown as Record<string, unknown>)[k];
    }
    await registrarAuditoria(tx, {
      idUsuario: idActor,
      tabla: 'Edition',
      idRegistro: id,
      operacion: 'UPDATE',
      datosAnteriores,
      datosNuevos,
    });
    return actualizada;
  });
  return (resultado as Edition | null) ?? null;
}

/** Lista todas las ediciones (vista admin), de la más reciente a la más antigua. */
export async function listarEdiciones(sql: Sql): Promise<Edition[]> {
  return sql<Edition[]>`select ${PROYECCION(sql)} from "Edition" order by anio desc, nombre`;
}

/** Obtiene una edición por id, o `null`. */
export async function obtenerEdicion(sql: Sql, id: string): Promise<Edition | null> {
  const filas = await sql<Edition[]>`select ${PROYECCION(sql)} from "Edition" where id = ${id}`;
  return filas[0] ?? null;
}

/**
 * Cierra una edición (estado 'cerrada') y audita el UPDATE.
 * @returns la edición actualizada, o `null` si no existe.
 */
export async function cerrarEdicion(sql: Sql, id: string, idActor: string | null): Promise<Edition | null> {
  const resultado = await sql.begin(async (tx) => {
    const previas = await tx<Edition[]>`select ${PROYECCION(tx)} from "Edition" where id = ${id} for update`;
    const previa = previas[0];
    if (!previa) return null;

    const filas = await tx<Edition[]>`
      update "Edition" set estado = 'cerrada' where id = ${id}
      returning ${PROYECCION(tx)}
    `;
    const actualizada = filas[0]!;
    await registrarAuditoria(tx, {
      idUsuario: idActor,
      tabla: 'Edition',
      idRegistro: id,
      operacion: 'UPDATE',
      datosAnteriores: { estado: previa.estado },
      datosNuevos: { estado: 'cerrada' },
    });
    return actualizada;
  });
  return (resultado as Edition | null) ?? null;
}
