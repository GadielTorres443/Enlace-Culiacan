import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'respaldar.mjs');

test('respaldo: copia consistente, sin sesiones y con las últimas 14', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'enlace-resp-'));
  const source = path.join(dir, 'origen.db');
  const out = path.join(dir, 'copias');

  const db = new DatabaseSync(source);
  // La base sigue abierta, como con el servidor encendido; en Windows hay que cerrarla antes de borrar
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  db.exec(`PRAGMA journal_mode = WAL;
    CREATE TABLE gov_sessions (token TEXT); INSERT INTO gov_sessions VALUES ('secreto');
    CREATE TABLE drivers (name TEXT); INSERT INTO drivers VALUES ('uno');`);

  fs.mkdirSync(out);
  for (let d = 1; d <= 20; d++) fs.writeFileSync(path.join(out, `enlace_culiacan_2000-01-${String(d).padStart(2, '0')}.db`), '');
  fs.writeFileSync(path.join(out, 'otro.txt'), 'no tocar');

  const run = spawnSync(process.execPath, ['--no-warnings', script], {
    env: { ...process.env, DB_PATH: source, BACKUP_DIR: out },
    encoding: 'utf8',
  });
  assert.equal(run.status, 0, run.stderr);

  const files = fs.readdirSync(out).sort();
  const backups = files.filter((f) => f.startsWith('enlace_culiacan_'));
  assert.equal(backups.length, 14);
  assert.ok(files.includes('otro.txt'));

  const copy = new DatabaseSync(path.join(out, backups.at(-1)));
  assert.equal(copy.prepare('SELECT COUNT(*) AS c FROM drivers').get().c, 1);
  assert.equal(copy.prepare('SELECT COUNT(*) AS c FROM gov_sessions').get().c, 0);
  copy.close();
});
