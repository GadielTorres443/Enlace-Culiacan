// Clave interna para huellas HMAC (códigos de verificación e INE). Se toma de APP_SECRET;
// si no existe se genera una vez y se guarda en la base (tabla app_secrets).
import crypto from 'node:crypto';
import { db } from '../conexion.mjs';

let cached = null;

export async function getAppSecret() {
  if (cached) return cached;
  if (process.env.APP_SECRET && process.env.APP_SECRET.length >= 16) {
    cached = process.env.APP_SECRET;
    return cached;
  }
  await db.prepare('INSERT INTO app_secrets (name, value) VALUES (?, ?) ON CONFLICT (name) DO NOTHING').run(
    'app_secret',
    crypto.randomBytes(32).toString('hex')
  );
  cached = (await db.prepare("SELECT value FROM app_secrets WHERE name = 'app_secret'").get()).value;
  return cached;
}

export async function hmac(purpose, value) {
  return crypto.createHmac('sha256', await getAppSecret()).update(`${purpose}:${value}`).digest('hex');
}

export function safeEqualHex(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
