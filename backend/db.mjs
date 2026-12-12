// Capa de datos: conexión PostgreSQL (conexion.mjs), migraciones al arrancar y formateadores de filas.
import { connectAndMigrate, db } from './conexion.mjs';

await connectAndMigrate();
export { db };

// Privacidad: el nombre de un punto no debe llevar las coordenadas de quien lo envió
export const SHARED_POINT_LABEL = 'Punto del pasajero';
export function stripCoords(text) {
  return String(text)
    .replace(/Mi ubicación GPS\s*\([^)]*\)/gi, SHARED_POINT_LABEL)
    .replace(/\s*\(\s*-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}\s*\)/g, '');
}
export function splitLegacyFullName(fullName = '') {
  const tokens = String(fullName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return { firstName: '', paternalSurname: '', maternalSurname: '' };
  if (tokens.length === 1) return { firstName: tokens[0], paternalSurname: '', maternalSurname: '' };
  if (tokens.length === 2) {
    return { firstName: tokens[0], paternalSurname: tokens[1], maternalSurname: '' };
  }
  return {
    firstName: tokens.slice(0, -2).join(' '),
    paternalSurname: tokens[tokens.length - 2],
    maternalSurname: tokens[tokens.length - 1],
  };
}

export function formatDriverRow(row) {
  const fallbackName = splitLegacyFullName(row.full_name);
  const firstName = row.first_name != null && String(row.first_name).trim()
    ? String(row.first_name).trim()
    : fallbackName.firstName;
  const paternalSurname = row.paternal_surname != null && String(row.paternal_surname).trim()
    ? String(row.paternal_surname).trim()
    : fallbackName.paternalSurname;
  const maternalSurname = row.maternal_surname != null && String(row.maternal_surname).trim()
    ? String(row.maternal_surname).trim()
    : fallbackName.maternalSurname;

  return {
    id: row.id,
    fullName: row.full_name,
    firstName,
    paternalSurname,
    maternalSurname,
    phone: row.phone,
    licenseNumber: row.license_number,
    unitCode: row.unit_code,
    plate: row.plate,
    concessionaire: row.concessionaire,
    routeId: row.route_id,
    routeCode: row.route_code,
    routeName: row.route_name,
    accessible: Boolean(row.accessible),
    // Aire acondicionado: dato público de la unidad (lo edita el operador en cualquier momento)
    hasAc: Boolean(row.has_ac),
    // Contacto y validación de documentos: solo operador y administración
    email: row.email || null,
    emailVerified: Boolean(row.email_verified_at),
    phoneVerified: Boolean(row.phone_verified_at),
    ineLast4: row.ine_last4 || null,
    licenseCheck: row.license_check || 'unchecked',
    ineCheck: row.ine_check || 'unchecked',
    docsCheckMode: row.docs_check_mode || null,
    docsCheckedAt: row.docs_checked_at || null,
    status: row.status,
    approval: row.approval || 'approved',
    lat: row.lat !== null && row.lat !== undefined ? Number(row.lat) : null,
    lng: row.lng !== null && row.lng !== undefined ? Number(row.lng) : null,
    heading: row.heading !== null && row.heading !== undefined ? Number(row.heading) : null,
    speedKmh: row.speed_kmh !== null && row.speed_kmh !== undefined ? Number(row.speed_kmh) : null,
    direction: row.direction || 'Ida',
    signalStatus: row.signal_status || 'ok',
    offRoute: Boolean(row.off_route),
    emergencyActive: Boolean(row.emergency_active),
    emergencyNote: row.emergency_note || null,
    lastGpsAt: row.last_gps_at || null,
    lastGpsMs: row.last_gps_ms ? Number(row.last_gps_ms) : null,
    rampRequested: Boolean(row.ramp_requested),
    rampStopName: row.ramp_stop_name || null,
    rampCoords:
      row.ramp_lat !== null &&
      row.ramp_lat !== undefined &&
      row.ramp_lng !== null &&
      row.ramp_lng !== undefined
        ? [Number(row.ramp_lat), Number(row.ramp_lng)]
        : null,
    shiftStartedMs: row.shift_started_ms ? Number(row.shift_started_ms) : null,
    rampsAssisted: Number(row.ramps_assisted || 0),
    createdAt: row.created_at,
  };
}

// Personal fields only visible to the operator himself and to the admin panel
export const PRIVATE_DRIVER_FIELDS = [
  'fullName',
  'paternalSurname',
  'maternalSurname',
  'phone',
  'licenseNumber',
  'createdAt',
  'email',
  'emailVerified',
  'phoneVerified',
  'ineLast4',
  'licenseCheck',
  'ineCheck',
  'docsCheckMode',
  'docsCheckedAt',
];

export function toPublicDriver(driver) {
  if (!driver) return driver;
  const publicDriver = { ...driver };
  for (const key of PRIVATE_DRIVER_FIELDS) delete publicDriver[key];
  // La ubicación del pasajero que pide rampa solo la reciben su chofer y el panel de administración
  delete publicDriver.rampCoords;
  // Fuera de turno la posición es personal del chofer: no se publica
  if (publicDriver.status !== 'active') {
    publicDriver.lat = null;
    publicDriver.lng = null;
    publicDriver.heading = null;
    publicDriver.speedKmh = null;
  }
  return publicDriver;
}

export function formatPublicDriverRow(row) {
  return toPublicDriver(formatDriverRow(row));
}

export function formatStopRow(row) {
  let routeIds = [];
  if (row.route_ids) {
    try {
      const parsed = JSON.parse(row.route_ids);
      if (Array.isArray(parsed)) routeIds = parsed;
    } catch {
      routeIds = [];
    }
  }
  if (routeIds.length === 0 && row.route_id) {
    routeIds = [row.route_id];
  }
  return {
    id: row.id,
    name: row.name,
    routeId: row.route_id,
    routeIds,
    coords: [row.lat, row.lng],
    waitingCount: row.waiting_count,
    peakHour: row.peak_hour,
    status: row.status,
  };
}

export function formatAlertRow(row) {
  return {
    id: `db-${row.id}`,
    dbId: row.id,
    type: row.type,
    badge: row.badge,
    title: row.title,
    detail: row.detail,
    time: row.time_label,
    createdAt: row.created_at,
    verified: row.verified === undefined ? true : Boolean(row.verified),
  };
}

export function formatRouteOverrideRow(row) {
  const safeParse = (raw) => {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };
  return {
    routeId: row.route_id,
    ida: safeParse(row.ida_json),
    vuelta: safeParse(row.vuelta_json),
    waypoints: safeParse(row.waypoints_json),
    kmIda: Number(row.km_ida || 0),
    updatedBy: row.updated_by || null,
    updatedAt: row.updated_at || null,
  };
}

// Dato público: no incluye quién lo creó
export function formatRouteDetourRow(row) {
  const safeParse = (raw) => {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };
  const ms = (v) => (v === null || v === undefined ? null : Number(v));
  return {
    id: Number(row.id),
    routeId: row.route_id,
    direction: row.direction,
    reason: row.reason,
    closed: safeParse(row.closed_json),
    detour: safeParse(row.detour_json),
    startsAtMs: ms(row.starts_ms),
    endsAtMs: ms(row.ends_ms),
    active: Boolean(row.active),
    version: Number(row.version || 1),
    updatedAt: row.updated_at || null,
  };
}
