// Envío de códigos por correo y SMS mediante adaptadores. El proveedor se elige con variables de entorno:
//   EMAIL_MODE = auto | smtp | consola      SMS_MODE = auto | twilio | consola
// "auto" usa el proveedor real si está configurado y, si no, la consola (solo permitido fuera de producción).
import nodemailer from 'nodemailer';

export const IS_PRODUCTION = process.env.NODE_ENV === 'production';

function resolveMode(value, hasProvider, providerName) {
  const mode = String(value || 'auto').toLowerCase();
  if (mode === 'auto') return hasProvider ? providerName : 'consola';
  return mode === providerName ? providerName : 'consola';
}

export const emailMode = () => resolveMode(process.env.EMAIL_MODE, Boolean(process.env.SMTP_HOST), 'smtp');
export const smsMode = () =>
  resolveMode(process.env.SMS_MODE, Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN), 'twilio');

// En producción la consola no es un canal válido: el código nunca debe quedar en un registro de texto
export const emailAvailable = () => emailMode() !== 'consola' || !IS_PRODUCTION;
export const smsAvailable = () => smsMode() !== 'consola' || !IS_PRODUCTION;

let transport = null;
function getTransport() {
  if (!transport) {
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT) || 587,
      secure: ['1', 'true', 'si'].includes(String(process.env.SMTP_SECURE || '').toLowerCase()),
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || '' } : undefined,
      connectionTimeout: 10000,
      socketTimeout: 15000,
    });
  }
  return transport;
}

const EMAIL_SUBJECT = 'Tu código de verificación · Enlace Culiacán';
const emailText = (code, minutes) =>
  `Tu código de verificación de Enlace Culiacán es: ${code}\n\nVence en ${minutes} minutos. Si no lo solicitaste, ignora este mensaje.`;
const emailHtml = (code, minutes) =>
  `<div style="font-family:system-ui,Arial,sans-serif;max-width:420px;margin:auto;padding:24px">
  <h2 style="margin:0 0 8px;color:#7a2e1a">Enlace Culiacán</h2>
  <p style="margin:0 0 16px;color:#333">Tu código de verificación:</p>
  <p style="font-size:34px;letter-spacing:8px;font-weight:800;margin:0 0 16px;color:#111">${code}</p>
  <p style="color:#555;font-size:13px">Vence en ${minutes} minutos. Si no lo solicitaste, ignora este mensaje.</p></div>`;

export async function sendEmailCode(email, code, minutes) {
  const mode = emailMode();
  if (mode === 'consola') {
    if (IS_PRODUCTION) throw Object.assign(new Error('Correo no configurado'), { statusCode: 503 });
    console.log(`[VERIFICACIÓN · SOLO DESARROLLO] código de correo para ${email}: ${code}`);
    return 'consola';
  }
  await getTransport().sendMail({
    from: process.env.MAIL_FROM || process.env.SMTP_USER,
    to: email,
    subject: EMAIL_SUBJECT,
    text: emailText(code, minutes),
    html: emailHtml(code, minutes),
  });
  return 'smtp';
}

export async function sendSmsCode(e164, code, minutes) {
  const mode = smsMode();
  if (mode === 'consola') {
    if (IS_PRODUCTION) throw Object.assign(new Error('SMS no configurado'), { statusCode: 503 });
    console.log(`[VERIFICACIÓN · SOLO DESARROLLO] código SMS para ${e164}: ${code}`);
    return 'consola';
  }
  const sid = process.env.TWILIO_ACCOUNT_SID;
  const body = new URLSearchParams({
    To: e164,
    Body: `Enlace Culiacán: tu código es ${code}. Vence en ${minutes} min. No lo compartas.`,
  });
  if (process.env.TWILIO_MESSAGING_SERVICE_SID) body.set('MessagingServiceSid', process.env.TWILIO_MESSAGING_SERVICE_SID);
  else body.set('From', process.env.TWILIO_FROM || '');
  const base = process.env.TWILIO_API_BASE || 'https://api.twilio.com';
  const res = await fetch(`${base}/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body,
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`El proveedor de SMS respondió ${res.status}`);
  return 'twilio';
}
