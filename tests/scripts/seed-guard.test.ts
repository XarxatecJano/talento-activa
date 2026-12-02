import { describe, it, expect } from 'vitest';
import {
  extraerHost,
  esHostProduccion,
  guardaSeedProduccion,
  SeedEnProduccionError,
} from '../../src/seed-guard.js';

// Hallazgo MENOR 4 (revisión 2026-12-01): `seed-demo` solo se protegía con
// `NODE_ENV === 'production'`. Si desde un entorno dev `DATABASE_URL` apunta a la
// BD de producción (Supabase gestionado), sembraba usuarios verificados con una
// contraseña pública. Guarda pura (sin BD): rechaza hosts de producción salvo
// `--force`. Tests puros.

const PROD_DIRECTO = 'postgres://postgres:secret@db.abcdefghijklmnop.supabase.co:5432/postgres';
const PROD_POOLER =
  'postgres://postgres.abcdefghijklmnop:secret@aws-0-eu-west-1.pooler.supabase.com:6543/postgres';
const DEV_LOCALHOST = 'postgres://app:app@localhost:5432/app_dev';
const DEV_IP = 'postgres://app:app@127.0.0.1:5432/app_dev';
const DEV_EFIMERO = 'postgres://app:app@test-db:5432/app?sslmode=require';

describe('extraerHost', () => {
  it('extrae el host de una URL de conexión estándar (con puerto)', () => {
    expect(extraerHost(PROD_DIRECTO)).toBe('db.abcdefghijklmnop.supabase.co');
    expect(extraerHost(DEV_LOCALHOST)).toBe('localhost');
  });

  it('normaliza a minúsculas y no se confunde con la ruta/query', () => {
    expect(extraerHost('postgres://u:p@DB.Example.CO:5432/x?sslmode=require')).toBe('db.example.co');
    expect(extraerHost(DEV_EFIMERO)).toBe('test-db');
  });

  it('devuelve null si la URL está vacía o es undefined', () => {
    expect(extraerHost(undefined)).toBeNull();
    expect(extraerHost('')).toBeNull();
  });
});

describe('esHostProduccion', () => {
  it('reconoce los hosts gestionados de Supabase como producción', () => {
    expect(esHostProduccion(PROD_DIRECTO)).toBe(true);
    expect(esHostProduccion(PROD_POOLER)).toBe(true);
  });

  it('no marca como producción hosts locales/efímeros ni undefined', () => {
    expect(esHostProduccion(DEV_LOCALHOST)).toBe(false);
    expect(esHostProduccion(DEV_IP)).toBe(false);
    expect(esHostProduccion(DEV_EFIMERO)).toBe(false);
    expect(esHostProduccion(undefined)).toBe(false);
    expect(esHostProduccion('')).toBe(false);
  });

  it('no se deja engañar por un host que solo contiene el sufijo en otra posición', () => {
    // El sufijo debe estar al final del host, no en medio (anti-spoofing básico).
    expect(esHostProduccion('postgres://u:p@supabase.co.atacante.test:5432/x')).toBe(false);
    expect(esHostProduccion('postgres://u:p@pooler.supabase.com.evil.test:5432/x')).toBe(false);
  });
});

describe('guardaSeedProduccion', () => {
  it('lanza SeedEnProduccionError ante un host de producción sin --force', () => {
    expect(() => guardaSeedProduccion(PROD_DIRECTO)).toThrow(SeedEnProduccionError);
    expect(() => guardaSeedProduccion(PROD_POOLER, { force: false })).toThrow(SeedEnProduccionError);
  });

  it('permite el host de producción si se pasa --force y devuelve el host', () => {
    expect(guardaSeedProduccion(PROD_DIRECTO, { force: true })).toBe('db.abcdefghijklmnop.supabase.co');
  });

  it('permite hosts no productivos y devuelve el host', () => {
    expect(guardaSeedProduccion(DEV_LOCALHOST)).toBe('localhost');
    expect(guardaSeedProduccion(DEV_EFIMERO)).toBe('test-db');
  });

  it('devuelve "?" si DATABASE_URL no está definida (no es producción, no lanza)', () => {
    expect(guardaSeedProduccion(undefined)).toBe('?');
    expect(guardaSeedProduccion('')).toBe('?');
  });
});
