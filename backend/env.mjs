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

// Ruta de la base: DB_PATH, o <proyecto>/data/enlace_culiacan.db por defecto.
// Las rutas relativas se resuelven desde la raíz del proyecto.
const root = path.resolve(here, '..');
export const DB_FILE = path.resolve(root, process.env.DB_PATH || path.join('data', 'enlace_culiacan.db'));
export const BACKUP_DIR = path.resolve(root, process.env.BACKUP_DIR || path.join('data', 'respaldos'));
