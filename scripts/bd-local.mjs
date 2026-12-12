// npm run bd:local — levanta PostgreSQL local y lo deja corriendo hasta Ctrl+C
import { startLocalPostgres } from './pg-local.mjs';

const port = Number(process.env.PG_LOCAL_PORT || 5432);
const { pg, url, dataDir } = await startLocalPostgres({ port });
console.log(`\nPostgreSQL local listo. Datos en: ${dataDir}`);
console.log(`DATABASE_URL=${url}\n(Ctrl+C para detenerlo)`);

let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  await pg.stop();
  process.exit(0);
}
process.on('SIGINT', close);
process.on('SIGTERM', close);
setInterval(() => {}, 1 << 30);
