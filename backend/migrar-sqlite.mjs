// Pasa los datos de la base SQLite anterior (archivo .db) a PostgreSQL.
//   npm run migrar:sqlite -- <ruta/enlace_culiacan.db> [--reemplazar]
// No modifica el archivo SQLite. Haz antes un respaldo (npm run backup) si el destino ya tiene datos.
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { closeDb, describeConnection, migrate, pool } from './conexion.mjs';
import { DUMP_TABLES, insertRows, resetSequences, tablesHaveData } from './volcado.mjs';
import { stripCoords } from './db.mjs';

const args = process.argv.slice(2);
const replace = args.includes('--reemplazar');
const file = args.find((a) => !a.startsWith('--'));
if (!file || !fs.existsSync(file)) {
  console.error('Uso: npm run migrar:sqlite -- <archivo.db> [--reemplazar]');
  process.exit(1);
}

const src = new DatabaseSync(file, { readOnly: true });
const client = await pool.connect();
try {
  await migrate({ quiet: true });
  if (!replace && (await tablesHaveData())) throw new Error('La base PostgreSQL ya tiene datos. Usa --reemplazar para sobrescribirla.');
  console.log(`Origen: ${file}\nDestino: ${describeConnection()}`);
  await client.query('BEGIN');
  if (replace) await client.query(`TRUNCATE ${DUMP_TABLES.join(', ')} RESTART IDENTITY CASCADE`);
  const summary = {};
  for (const table of DUMP_TABLES) {
    const exists = src.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
    if (!exists) continue;
    const columns = src.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    const dest = (await client.query(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1`, [table]
    )).rows.map((r) => r.column_name);
    let records = src.prepare(`SELECT * FROM ${table} ORDER BY 1`).all();
    if (table === 'gps_history') {
      // Los puntos de operadores que ya no existen no caben con la clave foránea
      const ids = new Set(src.prepare('SELECT id FROM drivers').all().map((r) => r.id));
      records = records.filter((r) => ids.has(r.driver_id));
    }
    // Privacidad: quitar coordenadas y licencias que versiones anteriores dejaron en textos
    for (const r of records) {
      for (const col of ['title', 'detail', 'name', 'ramp_stop_name']) {
        if (typeof r[col] === 'string' && r[col].includes('Mi ubicación GPS')) r[col] = stripCoords(r[col]);
      }
      if (table === 'alerts' && typeof r.detail === 'string') r.detail = r.detail.replace(/\s*·\s*Lic\.\s*[^\s·]+/g, '');
    }
    const rows = records.map((r) => columns.map((c) => r[c]));
    summary[table] = await insertRows(client, table, columns, rows, dest);
  }
  await resetSequences(client);
  await client.query('COMMIT');
  console.log('Datos migrados:', summary);
} catch (e) {
  await client.query('ROLLBACK').catch(() => {});
  console.error(`Error: ${e.message}`);
  process.exitCode = 1;
} finally {
  client.release();
  src.close();
  await closeDb();
}
