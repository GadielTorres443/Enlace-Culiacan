// Servidor PostgreSQL local para desarrollo: un proceso aparte de la app, sin Docker ni permisos de administrador.
// Es solo una comodidad mientras no exista un servidor de base de datos; la app solo conoce DATABASE_URL.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const LOCAL_USER = 'enlace';
export const LOCAL_PASSWORD = 'enlace_local';

export function defaultDataDir() {
  if (process.env.PG_LOCAL_DIR) return path.resolve(process.env.PG_LOCAL_DIR);
  const base =
    process.platform === 'win32'
      ? process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
      : process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  // Fuera de la carpeta del proyecto: no debe quedar en OneDrive ni en el repositorio
  return path.join(base, 'EnlaceCuliacan', 'postgres');
}

export function urlFor(port, database) {
  return `postgres://${LOCAL_USER}:${LOCAL_PASSWORD}@127.0.0.1:${port}/${database}`;
}

export async function startLocalPostgres({ dataDir = defaultDataDir(), port = 5432, database = 'enlace_culiacan', persistent = true, quiet = false } = {}) {
  const { default: EmbeddedPostgres } = await import('embedded-postgres');
  const log = quiet ? () => {} : (m) => console.log(String(m).trim());
  const pg = new EmbeddedPostgres({
    databaseDir: dataDir,
    port,
    user: LOCAL_USER,
    password: LOCAL_PASSWORD,
    persistent,
    initdbFlags: ['--encoding=UTF8', '--locale=C', '--no-instructions'],
    onLog: quiet ? () => {} : log,
    onError: quiet ? () => {} : (m) => console.error(String(m instanceof Error ? m.message : m).trim()),
  });
  fs.mkdirSync(path.dirname(dataDir), { recursive: true });
  if (!fs.existsSync(path.join(dataDir, 'PG_VERSION'))) await pg.initialise();
  await pg.start();
  try {
    await pg.createDatabase(database);
  } catch (e) {
    if (!/already exists|ya existe/i.test(String(e?.message))) throw e;
  }
  return { pg, url: urlFor(port, database), dataDir };
}
