// Volcado lógico de la base (NDJSON comprimido). Sirve para respaldar, restaurar y migrar de un servidor a otro
// sin depender de pg_dump. Excluye sesiones de administrador y códigos de verificación (son secretos temporales).
import fs from 'node:fs';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { db, pool } from './conexion.mjs';

// Orden de dependencias (los hijos después de los padres)
export const DUMP_TABLES = [
  'drivers',
  'strategic_stops',
  'alerts',
  'gps_history',
  'events',
  'route_overrides',
  'route_detours',
];
const BATCH = 2000;
// Tablas con id autogenerado (necesitan reajustar su secuencia al cargar datos)
const ID_TABLES = ['drivers', 'alerts', 'gps_history', 'events', 'route_detours'];

async function columnsOf(table) {
  const r = await pool.query(
    `SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1 ORDER BY ordinal_position`,
    [table]
  );
  return r.rows.map((c) => c.column_name);
}

export async function writeDump(file) {
  // Una sola foto de la base: sin esto, lo que se escribe durante el respaldo lo deja incoherente
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await writeDumpFrom(client, file);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

async function writeDumpFrom(client, file) {
  const { rows: ver } = await client.query('SELECT max(version) AS v FROM schema_migrations');
  async function* lines() {
    yield JSON.stringify({ format: 'enlace-dump', version: 1, schema: ver[0].v, createdAt: new Date().toISOString() }) + '\n';
    for (const table of DUMP_TABLES) {
      const cols = await columnsOf(table);
      if (!cols.length) continue;
      yield JSON.stringify({ table, columns: cols }) + '\n';
      for (let offset = 0; ; offset += BATCH) {
        const { rows } = await client.query(`SELECT ${cols.map((c) => `"${c}"`).join(', ')} FROM ${table} ORDER BY 1 LIMIT ${BATCH} OFFSET ${offset}`);
        for (const row of rows) yield JSON.stringify(cols.map((c) => row[c])) + '\n';
        if (rows.length < BATCH) break;
      }
    }
    yield JSON.stringify({ end: true }) + '\n';
  }
  await pipeline(Readable.from(lines()), zlib.createGzip(), fs.createWriteStream(file));
}

// Inserta filas de una tabla ignorando columnas que la base destino no tenga
export async function insertRows(client, table, srcColumns, rows, destColumns) {
  const idx = srcColumns.map((c, i) => [c, i]).filter(([c]) => destColumns.includes(c));
  if (!rows.length || !idx.length) return 0;
  const colSql = idx.map(([c]) => `"${c}"`).join(', ');
  let total = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    const params = [];
    const values = chunk
      .map((r) => `(${idx.map(([, k]) => { params.push(r[k] === undefined ? null : r[k]); return `$${params.length}`; }).join(', ')})`)
      .join(', ');
    await client.query(`INSERT INTO ${table} (${colSql}) VALUES ${values} ON CONFLICT DO NOTHING`, params);
    total += chunk.length;
  }
  return total;
}

async function resetSequences(client) {
  for (const table of ID_TABLES) {
    const seq = (await client.query(`SELECT pg_get_serial_sequence($1, 'id') AS s`, [table])).rows[0]?.s;
    if (!seq) continue;
    await client.query(`SELECT setval($1, GREATEST((SELECT COALESCE(MAX(id), 0) FROM ${table}), 1), (SELECT COUNT(*) > 0 FROM ${table}))`, [seq]);
  }
}

// La llave de huellas no va en el respaldo: si no está en .env, al restaurar en otro servidor se genera otra
// y deja de detectarse un INE ya registrado. Devuelve el aviso, o null si no hace falta.
export async function appSecretWarning() {
  if (process.env.APP_SECRET) return null;
  const { rowCount } = await pool.query('SELECT 1 FROM drivers WHERE ine_hash IS NOT NULL LIMIT 1');
  return rowCount ? 'AVISO: APP_SECRET no está en .env. Guárdala (npm run clave, en el servidor original) para poder detectar INE repetidos al restaurar en otro servidor.' : null;
}

export async function tablesHaveData() {
  for (const t of DUMP_TABLES) {
    if ((await pool.query(`SELECT 1 FROM ${t} LIMIT 1`)).rowCount) return true;
  }
  return false;
}

// replace=true vacía las tablas antes de cargar
export async function restoreDump(file, { replace = false } = {}) {
  if (!replace && (await tablesHaveData())) {
    throw new Error('La base de destino ya tiene datos. Usa --reemplazar para sobrescribirla.');
  }
  const client = await pool.connect();
  const counts = {};
  try {
    await client.query('BEGIN');
    if (replace) await client.query(`TRUNCATE ${DUMP_TABLES.join(', ')} RESTART IDENTITY CASCADE`);
    const rl = readline.createInterface({ input: fs.createReadStream(file).pipe(zlib.createGunzip()), crlfDelay: Infinity });
    let header = null;
    let current = null;
    let buffer = [];
    const flush = async () => {
      if (current && buffer.length) counts[current.table] = (counts[current.table] || 0) + (await insertRows(client, current.table, current.columns, buffer, current.dest));
      buffer = [];
    };
    for await (const line of rl) {
      if (!line.trim()) continue;
      const item = JSON.parse(line);
      if (!header) {
        if (item.format !== 'enlace-dump') throw new Error('El archivo no es un respaldo de Enlace Culiacán.');
        header = item;
      } else if (Array.isArray(item)) {
        buffer.push(item);
        if (buffer.length >= 2000) await flush();
      } else if (item.table) {
        await flush();
        if (!DUMP_TABLES.includes(item.table)) throw new Error(`Tabla no permitida en el respaldo: ${item.table}`);
        current = { ...item, dest: await columnsOf(item.table) };
      }
    }
    await flush();
    await resetSequences(client);
    await client.query('COMMIT');
    return counts;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

export { db, resetSequences };
