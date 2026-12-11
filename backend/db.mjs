import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// DB_PATH permite guardar la base fuera de la carpeta sincronizada (p. ej. OneDrive)
export const DB_PATH = process.env.DB_PATH
  ? path.resolve(process.env.DB_PATH)
  : path.join(__dirname, 'enlace_culiacan.db');

export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS drivers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    full_name TEXT NOT NULL,
    first_name TEXT,
    paternal_surname TEXT,
    maternal_surname TEXT,
    phone TEXT NOT NULL,
    license_number TEXT NOT NULL UNIQUE,
    unit_code TEXT NOT NULL UNIQUE,
    plate TEXT NOT NULL,
    concessionaire TEXT NOT NULL DEFAULT 'Alianza de Transportes Urbanos de Culiacán',
    route_id TEXT NOT NULL,
    route_code TEXT NOT NULL,
    route_name TEXT NOT NULL,
    accessible INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'offline',
    lat REAL,
    lng REAL,
    heading REAL,
    speed_kmh REAL,
    direction TEXT NOT NULL DEFAULT 'Ida',
    signal_status TEXT NOT NULL DEFAULT 'ok',
    off_route INTEGER NOT NULL DEFAULT 0,
    emergency_active INTEGER NOT NULL DEFAULT 0,
    emergency_note TEXT,
    last_gps_at TEXT,
    last_gps_ms INTEGER,
    ramp_requested INTEGER NOT NULL DEFAULT 0,
    ramp_stop_name TEXT,
    ramp_lat REAL,
    ramp_lng REAL,
    shift_started_ms INTEGER,
    ramps_assisted INTEGER NOT NULL DEFAULT 0,
    driver_token_hash TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );

  CREATE TABLE IF NOT EXISTS strategic_stops (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    route_id TEXT NOT NULL,
    route_ids TEXT,
    lat REAL NOT NULL,
    lng REAL NOT NULL,
    waiting_count INTEGER NOT NULL DEFAULT 1,
    peak_hour TEXT NOT NULL DEFAULT '6:00 AM',
    status TEXT NOT NULL DEFAULT 'proposed',
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );

  CREATE TABLE IF NOT EXISTS alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL,
    badge TEXT NOT NULL,
    title TEXT NOT NULL,
    detail TEXT NOT NULL,
    time_label TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );

  CREATE TABLE IF NOT EXISTS gps_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    driver_id INTEGER NOT NULL,
    route_id TEXT NOT NULL,
    lat REAL NOT NULL,
    lng REAL NOT NULL,
    speed_kmh REAL,
    off_route INTEGER NOT NULL DEFAULT 0,
    recorded_ms INTEGER,
    recorded_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );

  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL,
    route_id TEXT,
    driver_id INTEGER,
    value REAL,
    created_ms INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_events_time ON events (created_ms);

  CREATE TABLE IF NOT EXISTS gov_sessions (
    token TEXT PRIMARY KEY,
    username TEXT NOT NULL,
    display_name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'admin',
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    expires_at_ms INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS route_overrides (
    route_id TEXT PRIMARY KEY,
    ida_json TEXT NOT NULL,
    vuelta_json TEXT NOT NULL,
    waypoints_json TEXT NOT NULL,
    km_ida REAL NOT NULL,
    updated_by TEXT,
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );
`);

// Safely migrate existing SQLite tables if older columns are missing
const existingCols = new Set(
  db.prepare('PRAGMA table_info(drivers)').all().map((c) => c.name)
);
const migrations = [
  ['first_name', 'ALTER TABLE drivers ADD COLUMN first_name TEXT'],
  ['paternal_surname', 'ALTER TABLE drivers ADD COLUMN paternal_surname TEXT'],
  ['maternal_surname', 'ALTER TABLE drivers ADD COLUMN maternal_surname TEXT'],
  ['lat', 'ALTER TABLE drivers ADD COLUMN lat REAL'],
  ['lng', 'ALTER TABLE drivers ADD COLUMN lng REAL'],
  ['heading', 'ALTER TABLE drivers ADD COLUMN heading REAL'],
  ['speed_kmh', 'ALTER TABLE drivers ADD COLUMN speed_kmh REAL'],
  ['direction', "ALTER TABLE drivers ADD COLUMN direction TEXT NOT NULL DEFAULT 'Ida'"],
  ['signal_status', "ALTER TABLE drivers ADD COLUMN signal_status TEXT NOT NULL DEFAULT 'ok'"],
  ['off_route', 'ALTER TABLE drivers ADD COLUMN off_route INTEGER NOT NULL DEFAULT 0'],
  ['emergency_active', 'ALTER TABLE drivers ADD COLUMN emergency_active INTEGER NOT NULL DEFAULT 0'],
  ['emergency_note', 'ALTER TABLE drivers ADD COLUMN emergency_note TEXT'],
  ['last_gps_at', 'ALTER TABLE drivers ADD COLUMN last_gps_at TEXT'],
  ['last_gps_ms', 'ALTER TABLE drivers ADD COLUMN last_gps_ms INTEGER'],
  ['ramp_requested', 'ALTER TABLE drivers ADD COLUMN ramp_requested INTEGER NOT NULL DEFAULT 0'],
  ['ramp_stop_name', 'ALTER TABLE drivers ADD COLUMN ramp_stop_name TEXT'],
  ['ramp_lat', 'ALTER TABLE drivers ADD COLUMN ramp_lat REAL'],
  ['ramp_lng', 'ALTER TABLE drivers ADD COLUMN ramp_lng REAL'],
  ['shift_started_ms', 'ALTER TABLE drivers ADD COLUMN shift_started_ms INTEGER'],
  ['ramps_assisted', 'ALTER TABLE drivers ADD COLUMN ramps_assisted INTEGER NOT NULL DEFAULT 0'],
  ['driver_token_hash', 'ALTER TABLE drivers ADD COLUMN driver_token_hash TEXT'],
  // Los operadores que ya existían quedan aprobados; los nuevos se registran como pendientes
  ['approval', "ALTER TABLE drivers ADD COLUMN approval TEXT NOT NULL DEFAULT 'approved'"],
];
for (const [col, sql] of migrations) {
  if (!existingCols.has(col)) {
    db.exec(sql);
  }
}

if (!db.prepare('PRAGMA table_info(alerts)').all().some((c) => c.name === 'verified')) {
  db.exec('ALTER TABLE alerts ADD COLUMN verified INTEGER NOT NULL DEFAULT 1');
}

// Privacidad: las alertas antiguas guardaban nombre completo y licencia del operador.
// Se reduce a solo el nombre de pila y se elimina la licencia (idempotente).
{
  const legacy = db
    .prepare("SELECT id, detail FROM alerts WHERE detail LIKE '%Lic.%' OR detail LIKE 'Operador: %'")
    .all();
  const upd = db.prepare('UPDATE alerts SET detail = ? WHERE id = ?');
  for (const row of legacy) {
    const cleaned = row.detail
      .replace(/\s*·\s*Lic\.\s*[^\s·]+/g, '')
      .replace(/Operador: ([^\s·]+)(?:\s[^·]*?)?(?=\s·|$)/, 'Operador: $1');
    if (cleaned !== row.detail) upd.run(cleaned, row.id);
  }
}

// Privacidad: el nombre de un punto no debe llevar las coordenadas de quien lo envió
export const SHARED_POINT_LABEL = 'Punto del pasajero';
export function stripCoords(text) {
  return String(text)
    .replace(/Mi ubicación GPS\s*\([^)]*\)/gi, SHARED_POINT_LABEL)
    .replace(/\s*\(\s*-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}\s*\)/g, '');
}
for (const [table, column] of [
  ['alerts', 'title'],
  ['alerts', 'detail'],
  ['strategic_stops', 'name'],
  ['drivers', 'ramp_stop_name'],
]) {
  const rows = db.prepare(`SELECT id, ${column} AS value FROM ${table} WHERE ${column} LIKE '%Mi ubicación GPS%'`).all();
  const upd = db.prepare(`UPDATE ${table} SET ${column} = ? WHERE id = ?`);
  for (const row of rows) upd.run(stripCoords(row.value), row.id);
}

// Backfill last_gps_ms for any active driver migrated from older schema
db.prepare("UPDATE drivers SET last_gps_ms = ? WHERE status = 'active' AND last_gps_ms IS NULL").run(
  Date.now()
);

const stopCols = new Set(
  db.prepare('PRAGMA table_info(strategic_stops)').all().map((c) => c.name)
);
if (!stopCols.has('route_ids')) {
  db.exec('ALTER TABLE strategic_stops ADD COLUMN route_ids TEXT');
}

const histCols = new Set(
  db.prepare('PRAGMA table_info(gps_history)').all().map((c) => c.name)
);
if (!histCols.has('recorded_ms')) {
  db.exec('ALTER TABLE gps_history ADD COLUMN recorded_ms INTEGER');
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
];

export function toPublicDriver(driver) {
  if (!driver) return driver;
  const publicDriver = { ...driver };
  for (const key of PRIVATE_DRIVER_FIELDS) delete publicDriver[key];
  // La ubicación del pasajero que pide rampa solo la reciben su chofer y el panel de administración
  delete publicDriver.rampCoords;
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
