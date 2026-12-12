// Carga opcional de un archivo .env (en la raíz del proyecto o en backend/) sin dependencias.
// Las variables ya definidas en el entorno tienen prioridad sobre el archivo.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

for (const file of [path.join(here, '..', '.env'), path.join(here, '.env')]) {
  if (!fs.existsSync(file)) continue;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
    if (!(key in process.env)) process.env[key] = value;
  }
}

const root = path.resolve(here, '..');

// Base de datos PostgreSQL. Para migrar a otro servidor solo se cambia esta URL.
// Por defecto apunta al PostgreSQL local de desarrollo (npm run bd:local).
export const DATABASE_URL =
  process.env.DATABASE_URL || 'postgres://enlace:enlace_local@127.0.0.1:5432/enlace_culiacan';
// 1/true/require = conexión cifrada (servidores en la nube); no-verify = cifrada sin validar certificado
export const DATABASE_SSL = String(process.env.DATABASE_SSL || '').toLowerCase();
export const DATABASE_POOL_MAX = Math.max(1, Number(process.env.DATABASE_POOL_MAX) || 10);
// Zona horaria para las fechas guardadas como texto local
export const APP_TIMEZONE = process.env.APP_TIMEZONE || 'America/Mazatlan';
export const BACKUP_DIR = path.resolve(root, process.env.BACKUP_DIR || path.join('data', 'respaldos'));
