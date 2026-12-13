// Restaura un respaldo:  npm run restore -- <archivo.ndjson.gz> [--reemplazar]
import fs from 'node:fs';
import { closeDb, describeConnection, migrate } from './conexion.mjs';
import { appSecretWarning, restoreDump } from './volcado.mjs';

const args = process.argv.slice(2);
const replace = args.includes('--reemplazar');
const file = args.find((a) => !a.startsWith('--'));
if (!file || !fs.existsSync(file)) {
  console.error('Uso: npm run restore -- <archivo.ndjson.gz> [--reemplazar]');
  process.exit(1);
}
try {
  await migrate({ quiet: true });
  console.log(`Restaurando en ${describeConnection()} …`);
  const counts = await restoreDump(file, { replace });
  console.log('Listo:', counts);
  const warning = await appSecretWarning();
  if (warning) console.warn(warning);
} catch (e) {
  console.error(`Error: ${e.message}`);
  process.exitCode = 1;
}
await closeDb();
