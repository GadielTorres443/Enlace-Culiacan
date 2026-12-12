// Validación de licencia de conducir e INE del operador detrás de una interfaz (adaptador).
//
//   GOV_VERIFY_MODE = simulado (por defecto) | http | off
//
// - simulado: NO consulta ninguna base oficial. Acepta el formato correcto y rechaza los valores que
//             empiezan con NOEXISTE (para probar el rechazo). Todo resultado queda marcado como simulado.
// - http:     envía la consulta a una pasarela HTTP configurable (URL y llave en variables de entorno).
//             Es el punto de conexión con el servicio oficial: cuando se obtenga el convenio y la documentación
//             real de la dependencia, se ajustan SOLO las funciones `consultarLicencia` y `consultarIne` de este
//             archivo (URL, encabezados y mapeo de la respuesta). No se asume ninguna API de gobierno existente.
// - off:      no se valida (queda "unchecked"); para entornos de demostración.
//
// Resultado: { status: 'verified' | 'not_found' | 'unavailable', mode, simulated }
// Los documentos jamás se escriben en registros (logs).

export const verifyMode = () => {
  const m = String(process.env.GOV_VERIFY_MODE || 'simulado').toLowerCase();
  return ['simulado', 'http', 'off'].includes(m) ? m : 'simulado';
};

// Clave de elector: 6 letras, 6 dígitos (fecha), 2 dígitos (entidad), H/M, 3 dígitos = 18 caracteres
export const INE_FORMAT = /^[A-Z]{6}\d{8}[HM]\d{3}$/;
export const LICENSE_FORMAT = /^[A-Z0-9][A-Z0-9\-/ ]{3,24}$/;

export function normalizeIne(value) {
  return String(value || '').toUpperCase().replace(/[\s-]/g, '');
}
export function normalizeLicense(value) {
  return String(value || '').trim().toUpperCase().replace(/\s+/g, ' ');
}

function simulated(value) {
  const found = !/^NOEXISTE/.test(value);
  return { status: found ? 'verified' : 'not_found', mode: 'simulado', simulated: true };
}

async function viaHttp(urlVar, keyVar, payload) {
  const url = process.env[urlVar];
  if (!url) return { status: 'unavailable', mode: 'http', simulated: false, reason: 'not_configured' };
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(process.env[keyVar] ? { Authorization: `Bearer ${process.env[keyVar]}` } : {}),
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(Number(process.env.VERIFY_TIMEOUT_MS) || 8000),
    });
    if (res.status === 404) return { status: 'not_found', mode: 'http', simulated: false };
    if (!res.ok) return { status: 'unavailable', mode: 'http', simulated: false, reason: `http_${res.status}` };
    const data = await res.json().catch(() => ({}));
    // Contrato de la pasarela: { "status": "verified" | "not_found" }  (ajustar al servicio oficial real)
    if (data.status === 'verified') return { status: 'verified', mode: 'http', simulated: false };
    if (data.status === 'not_found') return { status: 'not_found', mode: 'http', simulated: false };
    return { status: 'unavailable', mode: 'http', simulated: false, reason: 'bad_response' };
  } catch {
    return { status: 'unavailable', mode: 'http', simulated: false, reason: 'unreachable' };
  }
}

export async function consultarLicencia({ licenseNumber, fullName }) {
  const mode = verifyMode();
  if (mode === 'off') return { status: 'unchecked', mode, simulated: false };
  if (mode === 'simulado') return simulated(licenseNumber);
  return viaHttp('LICENCIA_API_URL', 'LICENCIA_API_KEY', { licenseNumber, fullName });
}

export async function consultarIne({ claveElector, fullName }) {
  const mode = verifyMode();
  if (mode === 'off') return { status: 'unchecked', mode, simulated: false };
  if (mode === 'simulado') return simulated(claveElector);
  return viaHttp('INE_API_URL', 'INE_API_KEY', { claveElector, fullName });
}
