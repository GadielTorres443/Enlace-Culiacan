// Copia de seguridad de la base: una por día, se conservan las últimas 14.
// Usa VACUUM INTO, que genera una copia consistente aunque el servidor esté escribiendo.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const backendDir = path.dirname(fileURLToPath(import.meta.url));
const source = process.env.DB_PATH || 'C:\\EnlaceData\\enlace_culiacan.db';
const targetDir = process.env.BACKUP_DIR || path.resolve(backendDir, '..', '_respaldos_bd');
const KEEP = 14;
const NAME = /^enlace_culiacan_\d{4}-\d{2}-\d{2}\.db$/;

if (!fs.existsSync(source)) {
  console.error(`No existe la base: ${source}`);
  process.exit(1);
}
fs.mkdirSync(targetDir, { recursive: true });

const now = new Date();
const pad = (n) => String(n).padStart(2, '0');
const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const target = path.join(targetDir, `enlace_culiacan_${day}.db`);
const temp = `${target}.tmp`;
fs.rmSync(temp, { force: true });

const db = new DatabaseSync(source);
db.exec('PRAGMA busy_timeout = 10000');
db.prepare('VACUUM INTO ?').run(temp);
db.close();

// La copia no debe llevar sesiones de administrador vigentes
const copy = new DatabaseSync(temp);
copy.exec('DELETE FROM gov_sessions; VACUUM;');
const check = copy.prepare('PRAGMA integrity_check').get().integrity_check;
copy.close();
if (check !== 'ok') {
  console.error(`La copia no pasó la revisión de integridad: ${check}`);
  process.exit(1);
}
fs.renameSync(temp, target);

const old = fs.readdirSync(targetDir).filter((f) => NAME.test(f)).sort().slice(0, -KEEP);
for (const f of old) fs.rmSync(path.join(targetDir, f));

console.log(`Copia creada: ${target}`);
