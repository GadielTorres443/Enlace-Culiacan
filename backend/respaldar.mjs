// Copia de seguridad de la base PostgreSQL: una por día, se conservan las últimas 14.
// Es un volcado lógico comprimido (no necesita pg_dump) que también sirve para migrar a otro servidor.
import fs from 'node:fs';
import path from 'node:path';
import { BACKUP_DIR as targetDir } from './env.mjs';
import { closeDb, describeConnection, pool } from './conexion.mjs';
import { appSecretWarning, writeDump } from './volcado.mjs';

const KEEP = 14;
const NAME = /^enlace_culiacan_\d{4}-\d{2}-\d{2}\.ndjson\.gz$/;

try {
  await pool.query('SELECT 1');
} catch (e) {
  console.error(`No se pudo conectar a la base (${describeConnection()}): ${e.message}`);
  process.exit(1);
}
fs.mkdirSync(targetDir, { recursive: true });

const now = new Date();
const pad = (n) => String(n).padStart(2, '0');
const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const target = path.join(targetDir, `enlace_culiacan_${day}.ndjson.gz`);
const temp = `${target}.tmp`;
fs.rmSync(temp, { force: true });

await writeDump(temp);
fs.renameSync(temp, target);

const old = fs.readdirSync(targetDir).filter((f) => NAME.test(f)).sort().slice(0, -KEEP);
for (const f of old) fs.rmSync(path.join(targetDir, f));

console.log(`Copia creada: ${target}`);
const warning = await appSecretWarning();
if (warning) console.warn(warning);
await closeDb();
