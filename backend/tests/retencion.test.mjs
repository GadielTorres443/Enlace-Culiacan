import { test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { startServer } from './helpers.mjs';

const DAY = 24 * 3600000;

test('la limpieza borra solo lo vencido y conserva el historial si no se configura', async (t) => {
  const s = await startServer();
  const sql = new pg.Client({ connectionString: s.dbUrl });
  await sql.connect();
  t.after(async () => {
    await sql.end();
    await s.stop();
  });
  const now = Date.now();
  const count = async (table) => (await sql.query(`SELECT count(*)::int AS c FROM ${table}`)).rows[0].c;
  for (const days of [100, 1]) {
    await sql.query('INSERT INTO events (type, route_id, created_ms) VALUES ($1, $2, $3)', ['demand', 'r001', now - days * DAY]);
    await sql.query("INSERT INTO alerts (type, badge, title, detail, time_label, created_at) VALUES ('warning', 'x', 'x', 'x', '10:00', to_char(localtimestamp(0) - ($1 || ' days')::interval, 'YYYY-MM-DD HH24:MI:SS'))", [days]);
  }
  await sql.query("INSERT INTO gov_sessions (token, username, display_name, expires_at_ms) VALUES ('vencida', 'x', 'x', $1), ('vigente', 'x', 'x', $2)", [now - 1, now + DAY]);

  const run = async (retention) => {
    process.env.DATABASE_URL = s.dbUrl;
    process.env.RETENTION_DAYS = retention;
    const mod = await import(`../retencion.mjs?dias=${retention}`);
    return mod.purgeOldData(now);
  };
  assert.equal(await run(''), null);
  assert.equal(await count('events'), 2);
  assert.equal(await count('gov_sessions'), 1);
  await run('90');
  assert.equal(await count('events'), 1);
  assert.equal(await count('alerts'), 1);
  const { closeDb } = await import('../conexion.mjs');
  await closeDb();
});
