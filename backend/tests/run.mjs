// Corre las pruebas contra un PostgreSQL desechable (o contra TEST_DATABASE_URL si ya existe uno).
// Cada prueba crea y borra su propia base, nunca toca la de desarrollo.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
let stopPg = async () => {};
const env = { ...process.env };

if (!env.TEST_DATABASE_URL) {
  const { startLocalPostgres } = await import('../../scripts/pg-local.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'enlace-pg-test-'));
  const { pg, url } = await startLocalPostgres({ dataDir: path.join(dir, 'pg'), port: 55432, database: 'postgres', persistent: false, quiet: true });
  env.TEST_DATABASE_URL = url;
  stopPg = async () => {
    await pg.stop().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  };
}

const files = fs.readdirSync(here).filter((f) => f.endsWith('.test.mjs')).map((f) => path.join(here, f));
const child = spawn(process.execPath, ['--no-warnings', '--test', ...files], { env, stdio: 'inherit' });
const code = await new Promise((r) => child.on('exit', r));
await stopPg();
process.exit(code ?? 1);
