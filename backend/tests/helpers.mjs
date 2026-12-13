// Levanta el servidor real en un puerto libre y con una base temporal (nunca la de producción)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import pg from 'pg';

const BACKEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const GOV_USER = 'pruebas@example.test';
export const GOV_PASS = 'clave-solo-para-pruebas';

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    // Al azar y no el siguiente libre: los archivos corren en paralelo y dos llegaban a tomar el mismo puerto
    srv.on('error', () => freePort().then(resolve, reject));
    srv.listen(crypto.randomInt(20000, 45000), () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

export async function startServer(extraEnv = {}) {
  if (!process.env.TEST_DATABASE_URL) throw new Error('Corre las pruebas con "npm test" (levanta un PostgreSQL desechable) o define TEST_DATABASE_URL.');
  // Base propia por prueba en el servidor de pruebas
  const adminUrl = process.env.TEST_DATABASE_URL;
  const dbName = `enlace_test_${crypto.randomBytes(5).toString('hex')}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${dbName}`);
  const u = new URL(adminUrl);
  u.pathname = `/${dbName}`;
  const dbUrl = u.toString();
  const port = await freePort();
  const child = spawn(process.execPath, ['--no-warnings', 'server.mjs'], {
    cwd: BACKEND_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      DATABASE_URL: dbUrl,
      // Las pruebas generales registran choferes directo; el registro verificado se prueba aparte
      REGISTRO_VERIFICADO: '0',
      EMAIL_MODE: 'consola',
      SMS_MODE: 'consola',
      GOV_VERIFY_MODE: 'simulado',
      NODE_ENV: 'test',
      ...extraEnv,
      GOV_USER,
      GOV_PASS,
      TRUST_PROXY: extraEnv.TRUST_PROXY ?? '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));

  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 25000;
  for (;;) {
    try {
      if ((await fetch(`${base}/api/health`)).ok) break;
    } catch {}
    if (Date.now() > deadline || child.exitCode !== null) {
      child.kill();
      throw new Error(`El servidor de pruebas no arrancó:\n${log}`);
    }
    await new Promise((r) => setTimeout(r, 100));
  }

  async function api(pathname, { method = 'GET', body, raw, token, driverToken, headers = {} } = {}) {
    const res = await fetch(base + pathname, {
      method,
      headers: {
        ...(body !== undefined || raw !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(driverToken ? { 'X-Driver-Token': driverToken } : {}),
        ...headers,
      },
      body: raw !== undefined ? raw : body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {}
    return { status: res.status, headers: res.headers, data, text };
  }

  async function stop() {
    if (child.exitCode === null) {
      const done = new Promise((r) => child.once('exit', r));
      child.kill();
      await done;
    }
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`).catch(() => {});
    await admin.end().catch(() => {});
  }

  const login = async () =>
    (await api('/api/auth/login', { method: 'POST', body: { username: GOV_USER, password: GOV_PASS } }))
      .data.token;

  return { base, port, api, login, stop, dbUrl, isAlive: () => child.exitCode === null, log: () => log };
}

let serial = 0;
export function driverPayload(overrides = {}) {
  serial += 1;
  return {
    firstName: 'Prueba',
    paternalSurname: 'Apellido',
    maternalSurname: 'Materno',
    phone: '6671234567',
    licenseNumber: `LIC-T${serial}`,
    unitCode: `U-T${serial}`,
    plate: `VXA-${100 + serial}`,
    routeId: 'r001-loma-de-rodriguera',
    accessible: true,
    ...overrides,
  };
}
