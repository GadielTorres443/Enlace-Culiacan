// Registro verificado de choferes: correo → SMS → licencia e INE → creación del perfil.
// Códigos de 6 dígitos con expiración, límite de intentos y de reenvíos; solo se guardan como huella HMAC.
import crypto from 'node:crypto';
import { db } from '../conexion.mjs';
import { hmac, safeEqualHex } from './secretos.mjs';
import { emailAvailable, emailMode, sendEmailCode, sendSmsCode, smsAvailable, smsMode } from './canales.mjs';
import {
  INE_FORMAT,
  LICENSE_FORMAT,
  consultarIne,
  consultarLicencia,
  normalizeIne,
  normalizeLicense,
  verifyMode,
} from './verificacion.mjs';

export const CODE_TTL_MS = 10 * 60 * 1000;
export const MAX_CODE_ATTEMPTS = 5;
export const RESEND_COOLDOWN_MS = 30 * 1000;
export const MAX_SENDS_PER_CHANNEL = 4; // el primero + 3 reenvíos
const REGISTRATION_TTL_MS = 60 * 60 * 1000;
const MAX_DOC_ATTEMPTS = 6;
const MAX_STARTS_PER_HOUR = 5;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

export const verifiedRegistrationRequired = () => !['0', 'false', 'no'].includes(String(process.env.REGISTRO_VERIFICADO ?? '1').toLowerCase());
const onUnavailable = () => (String(process.env.VERIFY_ON_UNAVAILABLE || 'pending').toLowerCase() === 'block' ? 'block' : 'pending');

const fail = (statusCode, error, code, extra = {}) => Object.assign(new Error(error), { statusCode, code, extra });

const maskEmail = (e) => e.replace(/^(.).*(@.*)$/, (_, a, b) => `${a}***${b}`);
const maskPhone = (p) => `******${p.slice(-4)}`;

// 10 dígitos de México (admite +52 / 52 al inicio) → { digits, e164 }
export function normalizePhone(value) {
  let d = String(value || '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('52')) d = d.slice(2);
  if (d.length === 13 && d.startsWith('521')) d = d.slice(3);
  return d.length === 10 ? { digits: d, e164: `+52${d}` } : null;
}

const nowLabel = () => new Date().toISOString();

function stateOf(reg, now = Date.now()) {
  const wait = (last) => Math.max(0, Math.ceil((Number(last || 0) + RESEND_COOLDOWN_MS - now) / 1000));
  return {
    registroId: reg.id,
    email: maskEmail(reg.email),
    phone: maskPhone(reg.phone),
    emailVerified: Boolean(reg.email_verified_at),
    phoneVerified: Boolean(reg.phone_verified_at),
    docsChecked: Boolean(reg.license_hash),
    emailCode: reg.email_code_hash
      ? { expiresInSec: Math.max(0, Math.ceil((Number(reg.email_code_expires_ms) - now) / 1000)), resendInSec: wait(reg.email_last_sent_ms), resendsLeft: Math.max(0, MAX_SENDS_PER_CHANNEL - reg.email_sends) }
      : null,
    phoneCode: reg.phone_code_hash
      ? { expiresInSec: Math.max(0, Math.ceil((Number(reg.phone_code_expires_ms) - now) / 1000)), resendInSec: wait(reg.phone_last_sent_ms), resendsLeft: Math.max(0, MAX_SENDS_PER_CHANNEL - reg.phone_sends) }
      : null,
    expiresInSec: Math.max(0, Math.ceil((Number(reg.expires_ms) - now) / 1000)),
  };
}

export async function loadRegistration(req, registroId) {
  const token = String(req.headers['x-registro-token'] || '').trim();
  if (!UUID.test(String(registroId || '')) || !token) throw fail(401, 'Tu registro no es válido. Empieza de nuevo.', 'REGISTRATION_INVALID');
  const reg = await db.prepare('SELECT * FROM driver_registrations WHERE id = ?').get(registroId);
  if (!reg || !safeEqualHex(await hmac('registro-token', token), reg.token_hash)) {
    throw fail(401, 'Tu registro no es válido. Empieza de nuevo.', 'REGISTRATION_INVALID');
  }
  if (reg.consumed_ms) throw fail(409, 'Este registro ya se completó.', 'REGISTRATION_USED');
  if (Number(reg.expires_ms) < Date.now()) throw fail(410, 'Tu registro venció. Empieza de nuevo.', 'REGISTRATION_EXPIRED');
  return reg;
}

const channelCols = (channel) =>
  channel === 'correo'
    ? { c: 'email', name: 'correo' }
    : { c: 'phone', name: 'teléfono' };

// Genera, guarda (huella) y envía un código nuevo del canal. Respeta enfriamiento y tope de envíos.
async function issueCode(reg, channel) {
  const { c } = channelCols(channel);
  const now = Date.now();
  if (reg[`${c}_sends`] >= MAX_SENDS_PER_CHANNEL) {
    throw fail(429, 'Llegaste al límite de códigos para este registro. Empieza de nuevo más tarde.', 'RESEND_LIMIT');
  }
  const wait = Number(reg[`${c}_last_sent_ms`] || 0) + RESEND_COOLDOWN_MS - now;
  if (wait > 0) {
    throw fail(429, `Espera ${Math.ceil(wait / 1000)} s para pedir otro código.`, 'RESEND_COOLDOWN', { retryAfterSec: Math.ceil(wait / 1000) });
  }
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const minutes = CODE_TTL_MS / 60000;
  try {
    if (channel === 'correo') await sendEmailCode(reg.email, code, minutes);
    else await sendSmsCode(`+52${reg.phone}`, code, minutes);
  } catch (e) {
    if (e.statusCode === 503) throw fail(503, 'El envío de códigos no está configurado en este servidor.', 'CHANNEL_UNAVAILABLE');
    console.error(`[registro] No se pudo enviar el código por ${channel}:`, e.message);
    throw fail(502, `No pudimos enviar el código por ${channel === 'correo' ? 'correo' : 'SMS'}. Intenta de nuevo en un momento.`, 'SEND_FAILED');
  }
  const hash = await hmac(`codigo-${channel}`, `${reg.id}:${code}`);
  await db
    .prepare(
      `UPDATE driver_registrations SET ${c}_code_hash = ?, ${c}_code_expires_ms = ?, ${c}_attempts = 0,
         ${c}_sends = ${c}_sends + 1, ${c}_last_sent_ms = ? WHERE id = ?`
    )
    .run(hash, now + CODE_TTL_MS, now, reg.id);
}

const reload = (id) => db.prepare('SELECT * FROM driver_registrations WHERE id = ?').get(id);

export async function handleRegistro(req, res, { pathname, readBody, sendJson, checkRateLimit }) {
  if (!pathname.startsWith('/api/registro')) return false;
  const send = (status, payload) => {
    sendJson(req, res, status, payload);
    return true;
  };

  try {
    if (req.method === 'GET' && pathname === '/api/registro/config') {
      return send(200, {
        required: verifiedRegistrationRequired(),
        email: { available: emailAvailable(), mode: emailMode() },
        sms: { available: smsAvailable(), mode: smsMode() },
        documents: { mode: verifyMode(), simulated: verifyMode() === 'simulado' },
        codeLength: 6,
        codeTtlSec: CODE_TTL_MS / 1000,
        resendCooldownSec: RESEND_COOLDOWN_MS / 1000,
        maxAttempts: MAX_CODE_ATTEMPTS,
      });
    }
    if (req.method !== 'POST') return false;

    if (pathname === '/api/registro/iniciar') {
      if (!checkRateLimit(req, 'registro-iniciar', 8, 3600000)) throw fail(429, 'Demasiados intentos de registro. Intenta más tarde.', 'RATE_LIMIT');
      if (!emailAvailable() || !smsAvailable()) throw fail(503, 'El envío de códigos no está configurado en este servidor.', 'CHANNEL_UNAVAILABLE');
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const phone = normalizePhone(body.phone);
      if (!EMAIL.test(email) || email.length > 254) throw fail(400, 'Ingresa un correo válido.', 'EMAIL_INVALID');
      if (!phone) throw fail(400, 'Ingresa un celular de 10 dígitos.', 'PHONE_INVALID');
      if (await db.prepare('SELECT 1 AS x FROM drivers WHERE lower(email) = ?').get(email)) {
        throw fail(409, 'Este correo ya está registrado. Usa "Ya estoy registrado" para vincular tu perfil.', 'EMAIL_TAKEN');
      }
      const since = Date.now() - 3600000;
      const recent = await db
        .prepare('SELECT COUNT(*) AS c FROM driver_registrations WHERE (lower(email) = ? OR phone = ?) AND created_ms > ?')
        .get(email, phone.digits, since);
      if (recent.c >= MAX_STARTS_PER_HOUR) throw fail(429, 'Demasiados intentos con este correo o teléfono. Intenta en una hora.', 'RATE_LIMIT');

      const token = crypto.randomBytes(32).toString('hex');
      const now = Date.now();
      const row = await db
        .prepare(
          `INSERT INTO driver_registrations (token_hash, email, phone, created_ms, expires_ms)
           VALUES (?, ?, ?, ?, ?) RETURNING id`
        )
        .get(await hmac('registro-token', token), email, phone.digits, now, now + REGISTRATION_TTL_MS);
      try {
        await issueCode(await reload(row.id), 'correo');
      } catch (e) {
        await db.prepare('DELETE FROM driver_registrations WHERE id = ?').run(row.id);
        throw e;
      }
      return send(201, { ...stateOf(await reload(row.id)), registroToken: token });
    }

    if (pathname === '/api/registro/verificar') {
      const body = await readBody(req);
      const reg = await loadRegistration(req, body.registroId);
      const channel = body.canal === 'telefono' ? 'telefono' : body.canal === 'correo' ? 'correo' : null;
      if (!channel) throw fail(400, 'Canal no válido.', 'CHANNEL_INVALID');
      const { c, name } = channelCols(channel);
      if (channel === 'telefono' && !reg.email_verified_at) throw fail(400, 'Primero verifica tu correo.', 'EMAIL_FIRST');
      if (reg[`${c}_verified_at`]) return send(200, stateOf(reg));
      const code = String(body.codigo || '').replace(/\s/g, '');
      if (!/^\d{6}$/.test(code)) throw fail(400, 'El código tiene 6 dígitos.', 'CODE_FORMAT');
      if (!reg[`${c}_code_hash`] || Number(reg[`${c}_code_expires_ms`]) < Date.now()) {
        throw fail(410, 'El código venció. Solicita uno nuevo.', 'CODE_EXPIRED');
      }
      // El intento se cuenta antes de comparar: varias pruebas en paralelo no evaden el límite
      const counted = await db
        .prepare(`UPDATE driver_registrations SET ${c}_attempts = ${c}_attempts + 1 WHERE id = ? AND ${c}_attempts < ? RETURNING ${c}_attempts AS attempts`)
        .get(reg.id, MAX_CODE_ATTEMPTS);
      if (!counted) {
        await db.prepare(`UPDATE driver_registrations SET ${c}_code_hash = NULL WHERE id = ?`).run(reg.id);
        throw fail(429, 'Demasiados intentos. Solicita un código nuevo.', 'TOO_MANY_ATTEMPTS');
      }
      const expected = await hmac(`codigo-${channel}`, `${reg.id}:${code}`);
      if (!safeEqualHex(expected, reg[`${c}_code_hash`])) {
        const left = MAX_CODE_ATTEMPTS - counted.attempts;
        if (left <= 0) await db.prepare(`UPDATE driver_registrations SET ${c}_code_hash = NULL WHERE id = ?`).run(reg.id);
        throw fail(400, left > 0 ? `Código incorrecto. Te quedan ${left} intento${left === 1 ? '' : 's'}.` : 'Demasiados intentos. Solicita un código nuevo.', left > 0 ? 'CODE_INVALID' : 'TOO_MANY_ATTEMPTS', { attemptsLeft: Math.max(0, left) });
      }
      await db.prepare(`UPDATE driver_registrations SET ${c}_verified_at = ?, ${c}_code_hash = NULL WHERE id = ?`).run(nowLabel(), reg.id);
      // Con el correo verificado se envía de inmediato el código SMS
      let smsError = null;
      if (channel === 'correo') {
        // Si el SMS falla, el correo ya quedó verificado: se avanza y el chofer reintenta con "Reenviar código"
        try {
          await issueCode(await reload(reg.id), 'telefono');
        } catch (e) {
          if (!e.statusCode) throw e;
          smsError = e.message;
        }
      }
      return send(200, { ...stateOf(await reload(reg.id)), ...(smsError ? { smsError } : {}) });
    }

    if (pathname === '/api/registro/reenviar') {
      const body = await readBody(req);
      const reg = await loadRegistration(req, body.registroId);
      const channel = body.canal === 'telefono' ? 'telefono' : 'correo';
      const { c } = channelCols(channel);
      if (reg[`${c}_verified_at`]) return send(200, stateOf(reg));
      if (channel === 'telefono' && !reg.email_verified_at) throw fail(400, 'Primero verifica tu correo.', 'EMAIL_FIRST');
      if (!checkRateLimit(req, 'registro-reenviar', 12, 3600000)) throw fail(429, 'Demasiados reenvíos. Intenta más tarde.', 'RATE_LIMIT');
      await issueCode(reg, channel);
      return send(200, stateOf(await reload(reg.id)));
    }

    if (pathname === '/api/registro/documentos') {
      const body = await readBody(req);
      const reg = await loadRegistration(req, body.registroId);
      if (!reg.email_verified_at || !reg.phone_verified_at) throw fail(400, 'Verifica tu correo y tu teléfono primero.', 'CONTACT_FIRST');
      if (reg.docs_attempts >= MAX_DOC_ATTEMPTS) throw fail(429, 'Demasiados intentos de validación. Empieza de nuevo más tarde.', 'TOO_MANY_ATTEMPTS');
      const licenseNumber = normalizeLicense(body.licenseNumber);
      const claveElector = normalizeIne(body.claveElector);
      const clean = (v) => String(v || '').trim().replace(/\s+/g, ' ');
      const fullName = [body.firstName, body.paternalSurname, body.maternalSurname].map(clean).filter(Boolean).join(' ');
      if (!LICENSE_FORMAT.test(licenseNumber)) throw fail(400, 'Ingresa tu número de licencia (4 a 25 caracteres, letras, números o guiones).', 'LICENSE_FORMAT');
      if (!INE_FORMAT.test(claveElector)) throw fail(400, 'La clave de elector del INE tiene 18 caracteres (6 letras, 8 números, H o M y 3 números).', 'INE_FORMAT');
      await db.prepare('UPDATE driver_registrations SET docs_attempts = docs_attempts + 1 WHERE id = ?').run(reg.id);

      const licenseHash = await hmac('licencia', licenseNumber);
      const ineHash = await hmac('ine', claveElector);
      if (await db.prepare('SELECT 1 AS x FROM drivers WHERE UPPER(license_number) = ?').get(licenseNumber)) {
        throw fail(409, 'Esta licencia ya está registrada. Usa "Ya estoy registrado" para vincular tu perfil.', 'LICENSE_TAKEN');
      }
      if (await db.prepare('SELECT 1 AS x FROM drivers WHERE ine_hash = ?').get(ineHash)) {
        throw fail(409, 'Este INE ya está registrado con otro operador.', 'INE_TAKEN');
      }

      const [lic, ine] = await Promise.all([
        consultarLicencia({ licenseNumber, fullName }),
        consultarIne({ claveElector, fullName }),
      ]);
      if (lic.status === 'not_found' || ine.status === 'not_found') {
        throw fail(422, `No se encontró ${lic.status === 'not_found' && ine.status === 'not_found' ? 'tu licencia ni tu INE' : lic.status === 'not_found' ? 'tu licencia' : 'tu INE'} en el padrón. Revisa los datos.`, 'DOCUMENT_NOT_FOUND', {
          license: lic.status,
          ine: ine.status,
          simulated: lic.simulated || ine.simulated,
        });
      }
      if ((lic.status === 'unavailable' || ine.status === 'unavailable') && onUnavailable() === 'block') {
        throw fail(503, 'El servicio de validación no responde. Intenta de nuevo en unos minutos.', 'VERIFY_UNAVAILABLE');
      }
      const check = (r) => (r.status === 'verified' ? 'verified' : r.status === 'unavailable' ? 'unavailable' : 'unchecked');
      await db
        .prepare(
          `UPDATE driver_registrations SET license_hash = ?, ine_hash = ?, ine_last4 = ?, license_check = ?, ine_check = ?, docs_mode = ? WHERE id = ?`
        )
        .run(licenseHash, ineHash, claveElector.slice(-4), check(lic), check(ine), lic.mode, reg.id);
      return send(200, {
        ...stateOf(await reload(reg.id)),
        license: check(lic),
        ine: check(ine),
        simulated: Boolean(lic.simulated || ine.simulated),
        pendingManual: lic.status === 'unavailable' || ine.status === 'unavailable',
      });
    }
  } catch (err) {
    if (err.code && err.statusCode) {
      return send(err.statusCode, { error: err.message, code: err.code, ...(err.extra || {}) });
    }
    throw err;
  }
  return false;
}

// Usado por POST /api/drivers: valida que el registro esté completo y que los datos enviados coincidan
export async function prepareVerifiedRegistration(req, body) {
  const reg = await loadRegistration(req, body.registroId);
  if (!reg.email_verified_at || !reg.phone_verified_at) throw fail(403, 'Verifica tu correo y tu teléfono para registrarte.', 'CONTACT_NOT_VERIFIED');
  if (!reg.license_hash) throw fail(403, 'Falta validar tu licencia e INE.', 'DOCUMENTS_NOT_CHECKED');
  const license = normalizeLicense(body.licenseNumber);
  if (!safeEqualHex(await hmac('licencia', license), reg.license_hash)) {
    throw fail(400, 'La licencia no coincide con la que validaste. Vuelve al paso de documentos.', 'LICENSE_CHANGED');
  }
  return reg;
}

// Marca el registro como usado dentro de la transacción de creación del perfil
export async function consumeRegistration(tx, regId) {
  const r = await tx.prepare('UPDATE driver_registrations SET consumed_ms = ? WHERE id = ? AND consumed_ms IS NULL').run(Date.now(), regId);
  if (!r.changes) throw fail(409, 'Este registro ya se completó.', 'REGISTRATION_USED');
}

// Limpieza de registros vencidos o usados (se llama de forma periódica)
let lastPurge = 0;
export async function purgeRegistrations() {
  if (Date.now() - lastPurge < 600000) return;
  lastPurge = Date.now();
  const cutoff = Date.now() - 24 * 3600000;
  await db.prepare('DELETE FROM driver_registrations WHERE expires_ms < ? OR consumed_ms < ?').run(cutoff, cutoff);
}
