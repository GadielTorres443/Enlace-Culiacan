// Acceso a PostgreSQL: pool de conexiones, API sencilla con parámetros "?" y migraciones versionadas.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { APP_TIMEZONE, DATABASE_POOL_MAX, DATABASE_SSL, DATABASE_URL } from './env.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.join(here, 'migrations');

// BIGINT (20) y NUMERIC (1700) llegan como número, no como texto
pg.types.setTypeParser(20, (v) => Number(v));
pg.types.setTypeParser(1700, (v) => Number(v));

function sslOption() {
  if (!DATABASE_SSL || ['0', 'false', 'disable', 'off'].includes(DATABASE_SSL)) return undefined;
  if (DATABASE_SSL === 'no-verify') return { rejectUnauthorized: false };
  return true;
}

export const pool = new pg.Pool({
  connectionString: DATABASE_URL,
  max: DATABASE_POOL_MAX,
  ssl: sslOption(),
  connectionTimeoutMillis: 8000,
  idleTimeoutMillis: 30000,
  options: `-c timezone=${APP_TIMEZONE}`,
});
pool.on('error', (e) => console.error('Conexión a la base inactiva con error:', e.message));

// "?" -> $1, $2 ... (ignora los "?" dentro de texto entre comillas simples)
export function toPgSql(sql) {
  let n = 0;
  let out = '';
  let quoted = false;
  for (const ch of sql) {
    if (ch === "'") quoted = !quoted;
    out += ch === '?' && !quoted ? `$${++n}` : ch;
  }
  return out;
}

// Tablas con id autogenerado: los INSERT devuelven lastInsertRowid
const ID_TABLES = /^\s*INSERT\s+INTO\s+(drivers|alerts|gps_history|events)\b/i;

function makeApi(run) {
  const exec = (sql, params) => run(toPgSql(sql), params);
  return {
    // Misma forma que antes: db.prepare(sql).get/all/run(...params), ahora con await
    prepare(sql) {
      const withId = ID_TABLES.test(sql) && !/\bRETURNING\b/i.test(sql);
      return {
        get: async (...params) => (await exec(sql, params)).rows[0],
        all: async (...params) => (await exec(sql, params)).rows,
        run: async (...params) => {
          const res = await exec(withId ? `${sql} RETURNING id` : sql, params);
          return { changes: res.rowCount ?? 0, lastInsertRowid: withId ? res.rows[0]?.id : undefined };
        },
      };
    },
    exec: async (sql) => {
      await run(sql, undefined);
    },
  };
}

export const db = {
  ...makeApi((sql, params) => pool.query(sql, params)),
  // db.transaction(async (tx) => { ... }) — tx tiene la misma API; confirma al terminar o revierte si falla
  async transaction(fn) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(makeApi((sql, params) => client.query(sql, params)));
      await client.query('COMMIT');
      return result;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  },
};

export async function closeDb() {
  await pool.end();
}

export function describeConnection() {
  try {
    const u = new URL(DATABASE_URL);
    return `${u.hostname}:${u.port || 5432}${u.pathname}`;
  } catch {
    return '(DATABASE_URL no válida)';
  }
}

// ---------- Migraciones versionadas (backend/migrations/NNNN_nombre.sql) ----------
export function listMigrations() {
  return fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d{4}_.+\.sql$/.test(f))
    .sort()
    .map((file) => {
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
      // La huella ignora el tipo de salto de línea: el mismo archivo en Windows (CRLF) y Linux (LF) es la misma migración
      const hash = (text) => crypto.createHash('sha256').update(text).digest('hex');
      return { version: file.slice(0, 4), file, sql, checksum: hash(sql.replace(/\r\n/g, '\n')), rawChecksum: hash(sql) };
    });
}

export async function migrate({ quiet = false } = {}) {
  const client = await pool.connect();
  try {
    // Un solo proceso migra a la vez aunque haya varias instancias arrancando
    await client.query('SELECT pg_advisory_lock(727001)');
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY, file TEXT NOT NULL, checksum TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    const applied = new Map((await client.query('SELECT version, checksum FROM schema_migrations')).rows.map((r) => [r.version, r.checksum]));
    const done = [];
    for (const m of listMigrations()) {
      if (applied.has(m.version)) {
        // Las bases creadas antes guardaron la huella con los saltos de línea originales
        if (applied.get(m.version) !== m.checksum && applied.get(m.version) !== m.rawChecksum) {
          throw new Error(`La migración ${m.file} cambió después de aplicarse. Crea una migración nueva en lugar de editarla.`);
        }
        continue;
      }
      try {
        await client.query('BEGIN');
        await client.query(m.sql);
        await client.query('INSERT INTO schema_migrations (version, file, checksum) VALUES ($1, $2, $3)', [m.version, m.file, m.checksum]);
        await client.query('COMMIT');
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        throw new Error(`Falló la migración ${m.file}: ${e.message}`);
      }
      done.push(m.file);
      if (!quiet) console.log(`Migración aplicada: ${m.file}`);
    }
    return done;
  } finally {
    await client.query('SELECT pg_advisory_unlock(727001)').catch(() => {});
    client.release();
  }
}

export async function connectAndMigrate() {
  try {
    await pool.query('SELECT 1');
  } catch (e) {
    console.error(
      `\nNo se pudo conectar a la base de datos (${describeConnection()}): ${e.message || e.code}\n` +
        '• Revisa DATABASE_URL en .env.\n' +
        '• En desarrollo, levanta PostgreSQL local en otra terminal con:  npm run bd:local\n'
    );
    process.exit(1);
  }
  await migrate();
}
