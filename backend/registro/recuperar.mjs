// "Ya estoy registrado": para vincular el perfil a otro teléfono se confirma con un código enviado al celular
// registrado (o al correo verificado si el SMS falla). Los códigos viven en memoria, solo como huella, y vencen.
import crypto from 'node:crypto';
import { hmac, safeEqualHex } from './secretos.mjs';
import { sendEmailCode, sendSmsCode } from './canales.mjs';
import { CODE_TTL_MS, MAX_CODE_ATTEMPTS, RESEND_COOLDOWN_MS, normalizePhone } from './rutas.mjs';

const MAX_SENDS_PER_HOUR = 5;
const pending = new Map(); // recoveryId -> { driverId, hash, expiresMs, attempts }
const sends = new Map(); // driverId -> [ms, ...]

const fail = (statusCode, error, code, extra = {}) => Object.assign(new Error(error), { statusCode, code, extra });

function prune(now) {
  for (const [id, p] of pending) if (p.expiresMs <= now) pending.delete(id);
  for (const [id, list] of sends) if (list.every((ts) => now - ts > 3600000)) sends.delete(id);
}

export async function startRecovery(row) {
  const now = Date.now();
  prune(now);
  const recent = (sends.get(row.id) || []).filter((ts) => now - ts < 3600000);
  const wait = (recent.at(-1) || 0) + RESEND_COOLDOWN_MS - now;
  if (wait > 0) throw fail(429, `Espera ${Math.ceil(wait / 1000)} s para pedir otro código.`, 'RESEND_COOLDOWN');
  if (recent.length >= MAX_SENDS_PER_HOUR) {
    throw fail(429, 'Se enviaron demasiados códigos a este operador. Intenta en una hora o comunícate con el Centro de Movilidad.', 'RESEND_LIMIT');
  }
  // Se reserva antes de enviar: varias solicitudes en paralelo no mandan varios mensajes
  sends.set(row.id, [...recent, now]);

  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const minutes = CODE_TTL_MS / 60000;
  const phone = normalizePhone(row.phone);
  let sentTo = null;
  if (phone) {
    try {
      await sendSmsCode(phone.e164, code, minutes);
      sentTo = `tu celular terminado en ${phone.digits.slice(-4)}`;
    } catch (e) {
      console.error('[recuperar] No se pudo enviar el SMS:', e.message);
    }
  }
  if (!sentTo && row.email && row.email_verified_at) {
    try {
      await sendEmailCode(row.email, code, minutes);
      sentTo = 'tu correo registrado';
    } catch (e) {
      console.error('[recuperar] No se pudo enviar el correo:', e.message);
    }
  }
  if (!sentTo) {
    sends.set(row.id, recent);
    throw fail(502, 'No pudimos enviarte el código. Intenta más tarde o comunícate con el Centro de Movilidad.', 'SEND_FAILED');
  }
  // Un código nuevo invalida el anterior del mismo operador
  for (const [id, p] of pending) if (p.driverId === row.id) pending.delete(id);
  const recoveryId = crypto.randomUUID();
  pending.set(recoveryId, {
    driverId: row.id,
    hash: await hmac('codigo-recuperar', `${recoveryId}:${code}`),
    expiresMs: now + CODE_TTL_MS,
    attempts: 0,
  });
  return { needsCode: true, recoveryId, sentTo, expiresInSec: CODE_TTL_MS / 1000, resendInSec: RESEND_COOLDOWN_MS / 1000 };
}

// Devuelve el id del operador si el código es correcto; si no, lanza el error con su mensaje
export async function confirmRecovery(recoveryId, rawCode) {
  const entry = pending.get(String(recoveryId || ''));
  if (!entry || entry.expiresMs <= Date.now()) throw fail(410, 'El código venció. Solicita uno nuevo.', 'CODE_EXPIRED');
  const code = String(rawCode || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(code)) throw fail(400, 'El código tiene 6 dígitos.', 'CODE_FORMAT');
  // El intento se cuenta antes de comparar: varias pruebas en paralelo no evaden el límite
  entry.attempts += 1;
  const left = MAX_CODE_ATTEMPTS - entry.attempts;
  if (left < 0) throw fail(410, 'Demasiados intentos. Solicita un código nuevo.', 'CODE_EXPIRED');
  if (!safeEqualHex(await hmac('codigo-recuperar', `${recoveryId}:${code}`), entry.hash)) {
    if (left === 0) {
      pending.delete(recoveryId);
      throw fail(410, 'Demasiados intentos. Solicita un código nuevo.', 'CODE_EXPIRED');
    }
    throw fail(400, `Código incorrecto. Te quedan ${left} intento${left === 1 ? '' : 's'}.`, 'CODE_INVALID', { attemptsLeft: left });
  }
  if (!pending.delete(recoveryId)) throw fail(410, 'El código ya se usó. Solicita uno nuevo.', 'CODE_EXPIRED');
  return entry.driverId;
}
