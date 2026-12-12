import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import pg from 'pg';
import { fileURLToPath } from 'node:url';
import { startServer, driverPayload } from './helpers.mjs';

const dirBackend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const run = (script, args, env) =>
  spawnSync(process.execPath, ['--no-warnings', path.join(dirBackend, script), ...args], { env: { ...process.env, ...env }, encoding: 'utf8' });

test('respaldo: volcado consistente, sin sesiones, últimas 14 y restauración en otra base', async (t) => {
  const s = await startServer();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'enlace-resp-'));
  const out = path.join(dir, 'copias');
  const admin = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
  await admin.connect();
  const copyDb = `enlace_copia_${Date.now()}`;
  t.after(async () => {
    await admin.query(`DROP DATABASE IF EXISTS ${copyDb} WITH (FORCE)`).catch(() => {});
    await admin.end();
    await s.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  await s.login(); // deja una sesión de administrador en la base
  const reg = await s.api('/api/drivers', { method: 'POST', body: driverPayload() });
  assert.equal(reg.status, 201);

  fs.mkdirSync(out);
  for (let d = 1; d <= 20; d++) fs.writeFileSync(path.join(out, `enlace_culiacan_2000-01-${String(d).padStart(2, '0')}.ndjson.gz`), '');
  fs.writeFileSync(path.join(out, 'otro.txt'), 'no tocar');

  const r = run('respaldar.mjs', [], { DATABASE_URL: s.dbUrl, BACKUP_DIR: out });
  assert.equal(r.status, 0, r.stderr);
  const files = fs.readdirSync(out).sort();
  const backups = files.filter((f) => f.startsWith('enlace_culiacan_'));
  assert.equal(backups.length, 14);
  assert.ok(files.includes('otro.txt'));

  const text = zlib.gunzipSync(fs.readFileSync(path.join(out, backups.at(-1)))).toString('utf8');
  assert.ok(text.includes('"table":"drivers"'));
  assert.ok(!text.includes('gov_sessions'), 'no debe incluir sesiones');

  // Restauración en una base nueva y vacía
  await admin.query(`CREATE DATABASE ${copyDb}`);
  const u = new URL(process.env.TEST_DATABASE_URL);
  u.pathname = `/${copyDb}`;
  const rr = run('restaurar.mjs', [path.join(out, backups.at(-1))], { DATABASE_URL: u.toString() });
  assert.equal(rr.status, 0, rr.stderr + rr.stdout);
  const copy = new pg.Client({ connectionString: u.toString() });
  await copy.connect();
  assert.equal((await copy.query('SELECT COUNT(*)::int AS c FROM drivers')).rows[0].c, 1);
  // La secuencia queda lista para insertar sin chocar con los ids restaurados
  await copy.query(`INSERT INTO drivers (full_name, phone, license_number, unit_code, plate, route_id, route_code, route_name) VALUES ('x','1','L-9','U-9','P','r','c','n')`);
  await copy.end();
});
