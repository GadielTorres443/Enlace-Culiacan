import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import {
  db,
  formatDriverRow,
  formatPublicDriverRow,
  toPublicDriver,
  formatStopRow,
  formatAlertRow,
  formatRouteOverrideRow,
  formatRouteDetourRow,
  splitLegacyFullName,
  stripCoords,
  SHARED_POINT_LABEL,
} from './db.mjs';
import { closeDb, describeConnection } from './conexion.mjs';
import {
  consumeRegistration,
  handleRegistro,
  prepareVerifiedRegistration,
  purgeRegistrations,
  verifiedRegistrationRequired,
} from './registro/rutas.mjs';
import { confirmRecovery, startRecovery } from './registro/recuperar.mjs';
import { buildReport, logEvent, parseRange, reportRows } from './reports.mjs';
import { crearDisyuntor } from './disyuntor.mjs';
import { purgeOldDataPeriodically } from './retencion.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '..', 'demo', 'dist');
import './env.mjs';
import { ruteo } from './ruteo.mjs';
const PORT = Number(process.env.PORT) || 4000;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

const COMPRESSIBLE_EXTS = new Set([
  '.html',
  '.js',
  '.mjs',
  '.css',
  '.json',
  '.webmanifest',
  '.svg',
  '.txt',
]);
const staticAssetCache = new Map();

function pickClientEncoding(req) {
  const accept = String(req.headers['accept-encoding'] || '');
  if (/\bbr\b/i.test(accept)) return 'br';
  if (/\bgzip\b/i.test(accept)) return 'gzip';
  return null;
}

function compressBuffer(buf, encoding) {
  if (!encoding || buf.length < 512) return { body: buf, encoding: null };
  if (encoding === 'br') {
    const compressed = zlib.brotliCompressSync(buf, {
      params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 },
    });
    return compressed.length < buf.length
      ? { body: compressed, encoding: 'br' }
      : { body: buf, encoding: null };
  }
  if (encoding === 'gzip') {
    const compressed = zlib.gzipSync(buf, { level: 6 });
    return compressed.length < buf.length
      ? { body: compressed, encoding: 'gzip' }
      : { body: buf, encoding: null };
  }
  return { body: buf, encoding: null };
}

function serveStaticDist(req, res, pathname) {
  if (!fs.existsSync(DIST_DIR)) return false;

  let decoded = '/';
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return false;
  }

  const relPath = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  let targetPath = path.resolve(DIST_DIR, relPath);

  // Prevent directory traversal (including sibling prefix bypass like demo/dist-backup)
  if (targetPath !== DIST_DIR && !targetPath.startsWith(`${DIST_DIR}${path.sep}`)) return false;

  let stat = fs.existsSync(targetPath) ? fs.statSync(targetPath) : null;
  if (!stat || stat.isDirectory()) {
    // Only fall back to SPA index.html for navigation routes (not missing static files with extensions)
    if (path.extname(relPath)) return false;
    // Pasajero y Chofer tienen su propia página; el resto usa index.html
    const entry = /^(pasajero|chofer)(\/|$)/.exec(relPath)?.[1];
    targetPath = path.join(DIST_DIR, entry ? `${entry}.html` : 'index.html');
    if (!fs.existsSync(targetPath)) return false;
    stat = fs.statSync(targetPath);
  }

  const ext = path.extname(targetPath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const isImmutableAsset = targetPath.includes(`${path.sep}assets${path.sep}`);
  const cacheControl = isImmutableAsset
    ? 'public, max-age=31536000, immutable'
    : 'no-cache';

  const preferredEnc = COMPRESSIBLE_EXTS.has(ext) ? pickClientEncoding(req) : null;
  const cacheKey = `${targetPath}:${stat.mtimeMs}:${preferredEnc || 'raw'}`;
  let cached = staticAssetCache.get(cacheKey);
  if (!cached) {
    const raw = fs.readFileSync(targetPath);
    cached = compressBuffer(raw, preferredEnc);
    if (staticAssetCache.size > 120) {
      const oldest = staticAssetCache.keys().next().value;
      if (oldest) staticAssetCache.delete(oldest);
    }
    staticAssetCache.set(cacheKey, cached);
  }

  const headers = {
    'Content-Type': contentType,
    'Content-Length': cached.body.length,
    'Cache-Control': cacheControl,
    ...SECURITY_HEADERS,
    ...(COMPRESSIBLE_EXTS.has(ext) ? { Vary: 'Accept-Encoding' } : {}),
    ...(cached.encoding ? { 'Content-Encoding': cached.encoding } : {}),
  };

  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : cached.body);
  return true;
}

// Institutional Government Auth Credentials (override via env in production)
const GOV_USER = process.env.GOV_USER || 'movilidad@culiacan.gob.mx';
const GOV_PASS = process.env.GOV_PASS || 'EnlaceCLN2026';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

// Auto-disconnect thresholds for real GPS units
const STALE_SIGNAL_MS = 5 * 60 * 1000; // 5 min -> "Sin señal"
const AUTO_OFFLINE_MS = 15 * 60 * 1000; // 15 min -> auto offline

// Load official 47 Culiacán GTFS routes for real server-side detour & bunching telemetry
let OFFICIAL_ROUTES = [];
try {
  const routesPath = path.join(__dirname, '..', 'demo', 'src', 'data', 'officialRoutes.json');
  OFFICIAL_ROUTES = JSON.parse(fs.readFileSync(routesPath, 'utf-8'));
} catch {
  OFFICIAL_ROUTES = [];
}
const ORIGINAL_ROUTES_BY_ID = new Map(OFFICIAL_ROUTES.map((r) => [r.id, r]));
const ROUTES_BY_ID = new Map(OFFICIAL_ROUTES.map((r) => [r.id, { ...r }]));

async function loadRouteOverridesFromDb() {
  try {
    const rows = (await db.prepare('SELECT * FROM route_overrides').all()).map(formatRouteOverrideRow);
    for (const ov of rows) {
      const orig = ORIGINAL_ROUTES_BY_ID.get(ov.routeId);
      if (!orig) continue;
      ROUTES_BY_ID.set(ov.routeId, {
        ...orig,
        ida: Array.isArray(ov.ida) && ov.ida.length >= 2 ? ov.ida : orig.ida,
        vuelta: Array.isArray(ov.vuelta) ? ov.vuelta : orig.vuelta,
        waypoints:
          Array.isArray(ov.waypoints) && ov.waypoints.length >= 2 ? ov.waypoints : orig.waypoints,
        kmIda: Number.isFinite(ov.kmIda) && ov.kmIda > 0 ? ov.kmIda : orig.kmIda,
      });
    }
  } catch {
    // Ignore if table not initialized yet
  }
}
await loadRouteOverridesFromDb();

// In-memory SSE client pool (res -> subscription meta), persistent cid subscriptions, GPS timestamps, cooldowns & caches
const sseClients = new Map();
const sseSubsByCid = new Map();
const lastLocBroadcastMs = new Map();
const lastHistoryMs = new Map();
const alertCooldowns = new Map();
const rateLimitBuckets = new Map();
const deviceBuckets = new Map();
const recentWaitingReports = new Map(); // dispositivo -> [{ routeId, coords, at, stopId }]
const waitingByIp = new Map(); // `ip|parada` -> [ms, ...]
const WAITING_PER_IP_AND_STOP = 5; // en 10 min; el identificador del teléfono se puede inventar, la IP no
const servicios = { photon: crearDisyuntor(), nominatim: crearDisyuntor() };
const SSE_MAX_TOTAL = 500;
const SSE_MAX_PER_IP = 40;
const recoverFailures = new Map(); // identificador -> { count, lockedUntil }
const RECOVER_MAX_FAILS = 5;
const RECOVER_LOCK_MS = 15 * 60 * 1000;
const geocodeCache = new Map();
const walkCache = new Map();
const reverseCache = new Map();
const GEOCODE_TTL_MS = 15 * 60 * 1000;
const CULIACAN_CENTER_COORDS = [24.8068, -107.396];

async function computeWalkingLeg(fromCoords, toCoords) {
  const lat1 = Number(fromCoords?.[0]);
  const lng1 = Number(fromCoords?.[1]);
  const lat2 = Number(toCoords?.[0]);
  const lng2 = Number(toCoords?.[1]);
  if (!Number.isFinite(lat1) || !Number.isFinite(lng1) || !Number.isFinite(lat2) || !Number.isFinite(lng2)) {
    return null;
  }

  const straightKm = getDistanceKm([lat1, lng1], [lat2, lng2]);
  const fallbackMeters = Math.round(straightKm * 1000 * 1.18);
  const fallback = {
    coords: [
      [Number(lat1.toFixed(5)), Number(lng1.toFixed(5))],
      [Number(lat2.toFixed(5)), Number(lng2.toFixed(5))],
    ],
    distanceMeters: fallbackMeters,
    durationMinutes: Math.max(1, Math.round((fallbackMeters / 1000 / 4.5) * 60)),
    streetSummary: '',
    isRealStreet: false,
  };

  // Very short walks (< 35 m) skip external pedestrian routing calls
  if (straightKm < 0.035) {
    const meters = Math.round(straightKm * 1000);
    return {
      ...fallback,
      distanceMeters: meters,
      durationMinutes: meters <= 15 ? 0 : Math.max(1, Math.round((meters / 1000 / 4.5) * 60)),
    };
  }

  const key = `${lat1.toFixed(4)},${lng1.toFixed(4)}->${lat2.toFixed(4)},${lng2.toFixed(4)}`;
  const cached = walkCache.get(key);
  if (cached && Date.now() - cached.ts < GEOCODE_TTL_MS) {
    return cached.data;
  }

  try {
    // Perfil peatonal real (banquetas, cruces, puentes peatonales, doble sentido)
    const [route] = await ruteo.rutear({
      perfil: 'foot',
      puntos: [[lat1, lng1], [lat2, lng2]],
      pasos: true,
      directo: true,
      timeoutMs: 3200,
    });
    const rawCoords = route?.coords;
    const rawDistance = Math.max(1, Math.round(Number(route?.dist) || fallbackMeters));
    // Sanity check against extreme detours
    if (
      Array.isArray(rawCoords) &&
      rawCoords.length >= 2 &&
      rawDistance <= Math.max(400, fallbackMeters * 3.2)
    ) {
      const coords = rawCoords.map(([lt, ln]) => [Number(lt.toFixed(5)), Number(ln.toFixed(5))]);
      const distanceMeters = rawDistance;
      const durationMinutes =
        distanceMeters <= 15 ? 0 : Math.max(1, Math.round((distanceMeters / 1000 / 4.5) * 60));
      const data = {
        coords,
        distanceMeters,
        durationMinutes,
        streetSummary: route.calles.slice(0, 2).join(' y '),
        isRealStreet: true,
      };
      if (walkCache.size > 400) {
        const firstKey = walkCache.keys().next().value;
        if (firstKey) walkCache.delete(firstKey);
      }
      walkCache.set(key, { ts: Date.now(), data });
      return data;
    }
  } catch {
    // Graceful fallback to straight connector
  }

  return fallback;
}

async function reverseCornerLabel(coords) {
  const lat = Number(coords?.[0]);
  const lng = Number(coords?.[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (getDistanceKm(CULIACAN_CENTER_COORDS, [lat, lng]) > 35) return null;

  const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  const cached = reverseCache.get(key);
  if (cached && Date.now() - cached.ts < GEOCODE_TTL_MS * 2) {
    return cached.label;
  }

  let label = null;
  let respondedOk = false;
  if (servicios.photon.abierto) return null;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2200);
    const revUrl = `https://photon.komoot.io/reverse?lon=${lng.toFixed(5)}&lat=${lat.toFixed(5)}&limit=1`;
    const res = await fetch(revUrl, {
      headers: { 'User-Agent': 'EnlaceCuliacan/1.0 (Movilidad Culiacan)' },
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (res.status >= 500 || res.status === 429) servicios.photon.fallo();
    else servicios.photon.ok();
    if (res.ok) {
      respondedOk = true;
      const json = await res.json();
      const p = json?.features?.[0]?.properties || {};
      const street = p.street || p.name;
      const area = p.district || p.locality;
      if (street && area && street !== area) label = `${street} · ${area}`;
      else if (street) label = street;
      else if (area) label = area;
    }
  } catch {
    servicios.photon.fallo();
    label = null;
  }

  // Only cache valid responses — never negative-cache transient Photon timeouts/outages
  if (respondedOk) {
    if (reverseCache.size > 500) {
      const firstKey = reverseCache.keys().next().value;
      if (firstKey) reverseCache.delete(firstKey);
    }
    reverseCache.set(key, { ts: Date.now(), label });
  }
  return label;
}

async function geocodeInCuliacan(rawQuery) {
  const query = String(rawQuery || '').trim().slice(0, 100);
  if (query.length < 2) return [];
  const cacheKey = query.toLowerCase();
  const cached = geocodeCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < GEOCODE_TTL_MS) {
    return cached.results;
  }

  const results = [];
  const seen = new Set();
  const pushPlace = (name, zone, lat, lng, kind = 'Dirección') => {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    // Strictly keep inside Greater Culiacán (<= 28 km from center)
    if (getDistanceKm(CULIACAN_CENTER_COORDS, [lat, lng]) > 28) return;
    const cleanName = String(name || '').trim();
    if (!cleanName) return;
    const dedupeKey = `${cleanName.toLowerCase()}:${lat.toFixed(3)}:${lng.toFixed(3)}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    results.push({
      id: `geo-${results.length}-${Math.round(lat * 10000)}`,
      name: cleanName,
      zone: String(zone || 'Culiacán, Sin.').trim(),
      coords: [Number(lat.toFixed(5)), Number(lng.toFixed(5))],
      kind,
    });
  };

  let anyProviderResponded = false;

  // Primary: Photon (fast OpenStreetMap geocoder bounded to Culiacán)
  if (!servicios.photon.abierto) try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2800);
    const photonUrl =
      `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}` +
      `&lat=24.8068&lon=-107.396&bbox=-107.58,24.68,-107.25,24.94&limit=8`;
    const res = await fetch(photonUrl, {
      headers: { 'User-Agent': 'EnlaceCuliacan/1.0 (Movilidad Culiacan)' },
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (res.status >= 500 || res.status === 429) servicios.photon.fallo();
    else servicios.photon.ok();
    if (res.ok) {
      anyProviderResponded = true;
      const data = await res.json();
      const feats = Array.isArray(data?.features) ? data.features : [];
      for (const f of feats) {
        const coords = f?.geometry?.coordinates;
        const p = f?.properties || {};
        if (!Array.isArray(coords) || coords.length < 2) continue;
        const lng = Number(coords[0]);
        const lat = Number(coords[1]);
        const primary = p.name || p.street || p.district || p.locality;
        const subParts = [p.street !== primary ? p.street : null, p.district || p.locality, p.city]
          .filter(Boolean);
        pushPlace(
          primary,
          subParts.slice(0, 2).join(' · ') || 'Culiacán, Sinaloa',
          lat,
          lng,
          p.osm_value === 'hospital'
            ? 'Salud'
            : p.osm_key === 'highway'
            ? 'Calle'
            : 'Lugar'
        );
      }
    }
  } catch {
    servicios.photon.fallo();
  }

  // Fallback: Nominatim bounded strictly to Culiacán if Photon returned 0 matches
  if (results.length === 0 && !servicios.nominatim.abierto) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 2800);
      const nomUrl =
        `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&limit=6` +
        `&bounded=1&viewbox=-107.58,24.94,-107.25,24.68&q=${encodeURIComponent(
          `${query}, Culiacán, Sinaloa`
        )}`;
      const res = await fetch(nomUrl, {
        headers: {
          'User-Agent': 'EnlaceCuliacan/1.0 (Movilidad Culiacan)',
          'Accept-Language': 'es-MX,es;q=0.9',
        },
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (res.status >= 500 || res.status === 429) servicios.nominatim.fallo();
      else servicios.nominatim.ok();
      if (res.ok) {
        anyProviderResponded = true;
        const items = await res.json();
        if (Array.isArray(items)) {
          for (const it of items) {
            const lat = Number(it.lat);
            const lng = Number(it.lon);
            const parts = String(it.display_name || '').split(',').map((s) => s.trim());
            const name = it.name || parts[0];
            const zone = parts.slice(1, 3).join(' · ') || 'Culiacán, Sinaloa';
            pushPlace(name, zone, lat, lng, 'Dirección');
          }
        }
      }
    } catch {
      servicios.nominatim.fallo();
      // Offline / timeout -> return empty gracefully (local catalog still covers Culiacán!)
    }
  }

  // Only cache when at least one upstream geocoder responded HTTP 200 (never cache network outages!)
  if (anyProviderResponded) {
    if (geocodeCache.size > 300) {
      const oldest = geocodeCache.keys().next().value;
      if (oldest) geocodeCache.delete(oldest);
    }
    geocodeCache.set(cacheKey, { ts: Date.now(), results });
  }
  return results;
}

function nowTimeLabel() {
  return new Date().toLocaleTimeString('es-MX', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getAllowedOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return null;
  if (process.env.CORS_ORIGIN && origin === process.env.CORS_ORIGIN) return origin;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return origin;
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (host && (origin === `https://${host}` || origin === `http://${host}`)) {
    return origin;
  }
  return process.env.CORS_ORIGIN || null;
}

// Política de contenido: solo código propio; mapas y tipografías desde sus dominios conocidos
const MAP_HOSTS = 'https://server.arcgisonline.com https://tile.openstreetmap.org';
const FONT_HOSTS = 'https://fonts.googleapis.com https://fonts.gstatic.com';
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  `img-src 'self' data: blob: ${MAP_HOSTS}`,
  `connect-src 'self' ${MAP_HOSTS} ${FONT_HOSTS}`,
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

// Cabeceras de seguridad básicas para todas las respuestas
const SECURITY_HEADERS = {
  'Content-Security-Policy': CONTENT_SECURITY_POLICY,
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'geolocation=(self), camera=(), microphone=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

function corsHeaders(req) {
  const allowedOrigin = getAllowedOrigin(req);
  return {
    ...(allowedOrigin ? { 'Access-Control-Allow-Origin': allowedOrigin } : {}),
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Driver-Token, X-Driver-Id, X-Device-Id, X-Registro-Token',
    Vary: 'Origin',
    ...SECURITY_HEADERS,
  };
}

function sendCompressedText(req, res, statusCode, contentType, textPayload, extraHeaders = {}) {
  const rawBuf = Buffer.from(textPayload, 'utf-8');
  const { body, encoding } = compressBuffer(rawBuf, pickClientEncoding(req));
  res.writeHead(statusCode, {
    'Content-Type': contentType,
    'Content-Length': body.length,
    ...corsHeaders(req),
    Vary: 'Origin, Accept-Encoding',
    ...(encoding ? { 'Content-Encoding': encoding } : {}),
    ...extraHeaders,
  });
  res.end(req.method === 'HEAD' ? undefined : body);
}

function sendJson(req, res, statusCode, payload) {
  sendCompressedText(
    req,
    res,
    statusCode,
    'application/json; charset=utf-8',
    JSON.stringify(payload)
  );
}

function isValidLatLng(lat, lng) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

function sanitizeCoordList(list, maxPoints = 1500) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const pt of list.slice(0, maxPoints)) {
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const lat = Number(pt[0]);
    const lng = Number(pt[1]);
    if (!isValidLatLng(lat, lng)) continue;
    if (getDistanceKm(CULIACAN_CENTER_COORDS, [lat, lng]) > 45) continue;
    out.push([Number(lat.toFixed(5)), Number(lng.toFixed(5))]);
  }
  return out;
}

function computePolylineLengthKm(coords = []) {
  if (!Array.isArray(coords) || coords.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    total += getDistanceKm(coords[i - 1], coords[i]);
  }
  return Number(total.toFixed(1));
}

// Recorta y limpia un texto libre que llega de un cliente (sin saltos ni caracteres de control)
function cleanText(value, max) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

// Solo rutas del catálogo oficial (o 'all'), sin repetidas
function knownRouteIds(list) {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.map((r) => String(r ?? '').trim()))].filter((r) => r === 'all' || ROUTES_BY_ID.has(r));
}

function safeDecodeParam(raw) {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

function timingSafeEqualStr(a, b) {
  const bufA = crypto.createHash('sha256').update(String(a)).digest();
  const bufB = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(bufA, bufB);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let exceeded = false;
    req.on('data', (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > 1e6) {
        // Se descarta el resto para poder responder 413; un envío desmedido se corta
        exceeded = true;
        chunks.length = 0;
        if (totalBytes > 8e6) req.destroy();
        return;
      }
      chunks.push(buf);
    });
    const fail = (message, statusCode) => {
      const err = new Error(message);
      err.statusCode = statusCode;
      reject(err);
    };
    req.on('end', () => {
      if (exceeded) return fail('Payload demasiado grande', 413);
      if (totalBytes === 0) return resolve({});
      let parsed;
      try {
        parsed = JSON.parse(Buffer.concat(chunks).toString('utf-8'));
      } catch {
        return fail('JSON inválido', 400);
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return fail('JSON inválido', 400);
      }
      resolve(parsed);
    });
    req.on('error', reject);
  });
}

// X-Forwarded-For solo se respeta si el servidor corre detrás de proxies propios (TRUST_PROXY = cuántos son);
// de lo contrario cualquier cliente podría falsificarlo para evadir los límites de intentos.
const TRUST_PROXY = Math.max(0, Math.floor(Number(process.env.TRUST_PROXY)) || 0);
let proxyWarned = false;

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    if (TRUST_PROXY) {
      // Cada proxy agrega al final la IP que vio: lo anterior lo pudo escribir el propio cliente
      const hops = fwd.split(',').map((ip) => ip.trim()).filter(Boolean);
      return hops[Math.max(0, hops.length - TRUST_PROXY)];
    }
    if (!proxyWarned) {
      proxyWarned = true;
      console.warn('AVISO: llegan solicitudes a través de un proxy y TRUST_PROXY no está definido: todos los usuarios comparten los límites de intentos. Define TRUST_PROXY=1 en .env.');
    }
  }
  return req.socket?.remoteAddress || 'local';
}

function checkRateLimit(req, bucketName, maxRequests, windowMs) {
  const key = `${bucketName}:${getClientIp(req)}`;
  const now = Date.now();
  // Se limpian las llaves vencidas según SU ventana (un límite de 1 hora no puede olvidarse a los 2 minutos)
  if (rateLimitBuckets.size > 500) {
    for (const [k, entry] of rateLimitBuckets.entries()) {
      const fresh = entry.list.filter((ts) => now - ts < entry.windowMs);
      if (fresh.length === 0) rateLimitBuckets.delete(k);
      else rateLimitBuckets.set(k, { list: fresh, windowMs: entry.windowMs });
    }
  }
  const list = (rateLimitBuckets.get(key)?.list || []).filter((ts) => now - ts < windowMs);
  if (list.length >= maxRequests) {
    rateLimitBuckets.set(key, { list, windowMs });
    return false;
  }
  list.push(now);
  rateLimitBuckets.set(key, { list, windowMs });
  return true;
}

// Cada teléfono manda un identificador propio. Se puede falsificar: el límite por IP sigue debajo.
function getDeviceKey(req) {
  const id = String(req.headers['x-device-id'] || '').trim();
  return /^[A-Za-z0-9-]{8,64}$/.test(id) ? id : getClientIp(req);
}

function checkDeviceLimit(req, bucketName, maxRequests, windowMs) {
  const key = `dev-${bucketName}:${getDeviceKey(req)}`;
  const now = Date.now();
  if (deviceBuckets.size > 2000) deviceBuckets.delete(deviceBuckets.keys().next().value);
  const list = (deviceBuckets.get(key) || []).filter((ts) => now - ts < windowMs);
  const allowed = list.length < maxRequests;
  if (allowed) list.push(now);
  deviceBuckets.set(key, list);
  return allowed;
}

function requireApproved(req, res, row) {
  if (!row || row.approval === 'approved') return true;
  sendJson(req, res, 403, {
    error:
      row.approval === 'rejected'
        ? 'El Centro de Movilidad rechazó este registro. Comuníquese con ellos.'
        : 'Su registro está pendiente de aprobación por el Centro de Movilidad.',
    code: 'PENDING_APPROVAL',
  });
  return false;
}

function getDistanceKm([lat1, lng1], [lat2, lng2]) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.min(
    1,
    Math.max(
      0,
      Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2
    )
  );
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function computeBearingDeg([lat1, lng1], [lat2, lng2]) {
  const toRad = (d) => (d * Math.PI) / 180;
  const toDeg = (r) => (r * 180) / Math.PI;
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dLambda = toRad(lng2 - lng1);
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  return Math.round(((toDeg(Math.atan2(y, x)) % 360) + 360) % 360);
}

function getDistanceToRouteCorridorKm(coords, routeObj) {
  if (!routeObj) return Infinity;
  const dists = [];
  if (Array.isArray(routeObj.ida) && routeObj.ida.length > 1) {
    dists.push(getPointToPolylineDistanceKm(coords, routeObj.ida));
  }
  if (Array.isArray(routeObj.vuelta) && routeObj.vuelta.length > 1) {
    dists.push(getPointToPolylineDistanceKm(coords, routeObj.vuelta));
  }
  if (dists.length > 0) return Math.min(...dists);
  if (Array.isArray(routeObj.waypoints) && routeObj.waypoints.length > 1) {
    return getPointToPolylineDistanceKm(coords, routeObj.waypoints);
  }
  return Infinity;
}

function getPointToPolylineDistanceKm([pLat, pLng], waypoints) {
  if (!waypoints || waypoints.length < 2) return Infinity;
  const kmPerLat = 111.32;
  const kmPerLng = 111.32 * Math.cos((pLat * Math.PI) / 180);
  let minSq = Infinity;
  for (let i = 0; i < waypoints.length - 1; i++) {
    const ax = (waypoints[i][1] - pLng) * kmPerLng;
    const ay = (waypoints[i][0] - pLat) * kmPerLat;
    const bx = (waypoints[i + 1][1] - pLng) * kmPerLng;
    const by = (waypoints[i + 1][0] - pLat) * kmPerLat;
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    let t = 0;
    if (lenSq > 1e-12) {
      t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq));
    }
    const cx = ax + t * dx;
    const cy = ay + t * dy;
    const distSq = cx * cx + cy * cy;
    if (distSq < minSq) minSq = distSq;
  }
  return Math.sqrt(minSq);
}

function canEmitCooldownAlert(key, cooldownMs = 180000) {
  const now = Date.now();
  const prev = alertCooldowns.get(key) || 0;
  if (now - prev < cooldownMs) return false;
  alertCooldowns.set(key, now);
  return true;
}

const logDriverEvent = async (type, row, value = null) => await logEvent(type, row.route_id, row.id, value);

async function insertAlert(type, badge, title, detail, verified = true) {
  const res = await db
    .prepare(
      `INSERT INTO alerts (type, badge, title, detail, time_label, verified)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(type, badge, title, detail, nowTimeLabel(), verified ? 1 : 0);
  const row = await db.prepare('SELECT * FROM alerts WHERE id = ?').get(res.lastInsertRowid);
  return formatAlertRow(row);
}

// Sweep stale GPS units to prevent "ghost" buses remaining active forever
async function sweepStaleDrivers() {
  const now = Date.now();
  const activeRows = await db.prepare("SELECT * FROM drivers WHERE status = 'active'").all();
  let changed = false;

  for (const row of activeRows) {
    const lastMs = row.last_gps_ms ? Number(row.last_gps_ms) : now;
    const age = now - lastMs;
    if (age >= AUTO_OFFLINE_MS) {
      // Con varias conexiones a la vez corren varios barridos: solo uno la cierra y avisa
      const closed = await db.prepare(
        `UPDATE drivers
         SET status = 'offline', signal_status = 'offline',
             off_route = 0, shift_started_ms = NULL,
             ramp_requested = 0, ramp_stop_name = NULL,
             ramp_lat = NULL, ramp_lng = NULL,
             emergency_active = 0, emergency_note = NULL
         WHERE id = ? AND status = 'active' AND last_gps_ms = ?`
      ).run(row.id, row.last_gps_ms);
      if (!closed.changes) continue;
      await insertAlert(
        'warning',
        'Inactividad GPS',
        `${row.unit_code} desconectada automáticamente`,
        `Sin transmisión GPS por más de 15 min (${row.route_code} ${row.route_name})`
      );
      changed = true;
    } else if (age >= STALE_SIGNAL_MS && row.signal_status !== 'stale') {
      const marked = await db
        .prepare("UPDATE drivers SET signal_status = 'stale' WHERE id = ? AND signal_status <> 'stale' AND last_gps_ms = ?")
        .run(row.id, row.last_gps_ms);
      if (!marked.changes) continue;
      await logDriverEvent('signal_lost', row);
      changed = true;
    }
  }
  return changed;
}

// El estado completo se comparte entre quienes se conectan a la vez (500 reconexiones no son 500 barridos).
// Cualquier cambio publicado sube la versión y obliga a leerlo de nuevo.
const STATE_CACHE_MS = 1500;
let stateVersion = 0;
let stateCache = null;

function getAllState() {
  const now = Date.now();
  if (stateCache && stateCache.version === stateVersion && now - stateCache.at < STATE_CACHE_MS) return stateCache.promise;
  const entry = { version: stateVersion, at: now, promise: readAllState() };
  entry.promise.catch(() => {
    if (stateCache === entry) stateCache = null;
  });
  stateCache = entry;
  return entry.promise;
}

async function readAllState() {
  // Si este barrido cierra una unidad, los demás conectados también deben enterarse
  if (await sweepStaleDrivers()) {
    setImmediate(() => broadcastState().catch((e) => console.error('No se pudo difundir el estado:', e.message)));
  }
  const drivers = (await db
    .prepare('SELECT * FROM drivers ORDER BY id DESC')
    .all())
    .map(formatPublicDriverRow);
  const hotspots = (await db
    .prepare('SELECT * FROM strategic_stops ORDER BY waiting_count DESC')
    .all())
    .map(formatStopRow);
  const alerts = (await db
    .prepare('SELECT * FROM alerts ORDER BY id DESC LIMIT 50')
    .all())
    .map(formatAlertRow);
  const routeOverrides = (await db
    .prepare('SELECT * FROM route_overrides ORDER BY updated_at DESC')
    .all())
    .map(formatRouteOverrideRow);
  // Desvíos vigentes o terminados hace poco (las apps calculan si están en vigor según la hora)
  const routeDetours = (await db
    .prepare('SELECT * FROM route_detours WHERE ends_ms IS NULL OR ends_ms > ? ORDER BY id DESC LIMIT 300')
    .all(Date.now() - DETOUR_KEEP_MS))
    .map(formatRouteDetourRow);
  return { drivers, hotspots, alerts, routeOverrides, routeDetours };
}

function parseSseSub(rawParams = {}) {
  const cid = String(rawParams.cid || '').trim().slice(0, 48);
  const scope = rawParams.scope === 'filtered' ? 'filtered' : 'all';
  const routesRaw = Array.isArray(rawParams.routes)
    ? rawParams.routes
    : String(rawParams.routes || '').split(',');
  const routes = new Set(
    routesRaw
      .slice(0, 60)
      .map((r) => String(r || '').trim().slice(0, 64))
      .filter(Boolean)
  );
  const rawDrv = rawParams.driverId;
  const driverId =
    rawDrv !== undefined && rawDrv !== null && rawDrv !== '' && Number.isFinite(Number(rawDrv))
      ? Number(rawDrv)
      : null;
  return { cid, scope, routes, driverId };
}

// Un cliente anónimo puede inventar identificadores: la memoria de suscripciones tiene tope
const SSE_SUBS_MAX = 3000;
function rememberSseSub(sub) {
  sseSubsByCid.delete(sub.cid);
  sseSubsByCid.set(sub.cid, { sub, ts: Date.now() });
  while (sseSubsByCid.size > SSE_SUBS_MAX) sseSubsByCid.delete(sseSubsByCid.keys().next().value);
}

function clientWantsDriverLoc(sub, routeId, driverId) {
  if (!sub || sub.scope === 'all') return true;
  if (driverId !== null && sub.driverId === driverId) return true;
  if (routeId && sub.routes.has(routeId)) return true;
  return false;
}

function formatCompactLoc(row) {
  return {
    id: row.id,
    routeId: row.route_id,
    lat: row.lat !== null && row.lat !== undefined ? Number(row.lat) : null,
    lng: row.lng !== null && row.lng !== undefined ? Number(row.lng) : null,
    hd: row.heading !== null && row.heading !== undefined ? Number(row.heading) : null,
    sp: row.speed_kmh !== null && row.speed_kmh !== undefined ? Number(row.speed_kmh) : null,
    dir: row.direction || 'Ida',
    sig: row.signal_status || 'ok',
    off: Boolean(row.off_route),
    at: row.last_gps_at || null,
    ms: row.last_gps_ms ? Number(row.last_gps_ms) : null,
  };
}

function writeSseFrame(res, payload) {
  // Mientras se prepara el estado inicial, los cambios se guardan y se envían justo después
  if (res.__queue) {
    res.__queue.push(payload);
    return;
  }
  try {
    res.write(payload);
  } catch {
    sseClients.delete(res);
  }
}

async function broadcastState() {
  stateVersion += 1;
  if (sseClients.size === 0) return;
  const payload = `event: state\ndata: ${JSON.stringify(await getAllState())}\n\n`;
  for (const res of sseClients.keys()) {
    writeSseFrame(res, payload);
  }
}

// Lightweight structural delta (~350 B vs ~20 KB full state)
function broadcastPatch(patch) {
  stateVersion += 1;
  if (sseClients.size === 0) return;
  const safePatch = patch.driver ? { ...patch, driver: toPublicDriver(patch.driver) } : patch;
  const payload = `event: patch\ndata: ${JSON.stringify(safePatch)}\n\n`;
  for (const res of sseClients.keys()) {
    writeSseFrame(res, payload);
  }
}

// Ultra-lightweight GPS delta (~100 B vs ~20 KB) filtered strictly by client's active route/scope
function broadcastDriverLoc(row, extraAlerts = []) {
  stateVersion += 1;
  // Si el turno se cerró mientras llegaba la posición, ya es personal del chofer y no se difunde
  if (sseClients.size === 0 || row.status !== 'active') return;
  const now = Date.now();
  const prevMs = lastLocBroadcastMs.get(row.id) || 0;
  // Coalesce rapid GPS bursts (< 1.2s apart) unless signal status or detour changed
  if (now - prevMs >= 1200 || extraAlerts.length > 0) {
    lastLocBroadcastMs.set(row.id, now);
    const locPayload = `event: loc\ndata: ${JSON.stringify(formatCompactLoc(row))}\n\n`;
    for (const [res, sub] of sseClients.entries()) {
      if (clientWantsDriverLoc(sub, row.route_id, row.id)) {
        writeSseFrame(res, locPayload);
      }
    }
  }
  for (const alert of extraAlerts) {
    broadcastPatch({ alert });
  }
}

// Periodic background sweep for stale/ghost units, old cid subscriptions & SSE heartbeat
setInterval(async () => {
  try {
    if (await sweepStaleDrivers()) {
      await broadcastState();
    }
    await purgeRegistrations();
    await purgeOldDataPeriodically();
  } catch (e) {
    console.error('Barrido de unidades inactivas falló:', e.message);
  }
  const now = Date.now();
  if (sseSubsByCid.size > 300) {
    for (const [cid, entry] of sseSubsByCid.entries()) {
      if (now - entry.ts > 2 * 3600 * 1000) sseSubsByCid.delete(cid);
    }
  }
}, 30000);

setInterval(() => {
  for (const res of sseClients.keys()) {
    writeSseFrame(res, ': ping\n\n');
  }
}, 25000);

// Auth helpers
async function getSessionFromReq(req, url) {
  const authHeader = String(req.headers.authorization || '');
  let token = '';
  // El token solo se acepta en la cabecera Authorization (nunca en la URL: queda en historiales y logs)
  if (authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  }
  if (!token) return null;
  const row = await db
    .prepare('SELECT * FROM gov_sessions WHERE token = ? AND expires_at_ms > ?')
    .get(hashDriverToken(token), Date.now());
  return row || null;
}

async function requireGovAuth(req, res, url) {
  const session = await getSessionFromReq(req, url);
  if (!session) {
    sendJson(req, res, 401, {
      error: 'Se requiere iniciar sesión en el Panel de Administración para esta acción.',
      code: 'AUTH_REQUIRED',
    });
    return null;
  }
  return session;
}

// Los tokens (sesión del panel y teléfono del chofer) son aleatorios y en la base solo se guarda su SHA-256
function hashDriverToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

async function issueDriverToken(driverId) {
  const token = crypto.randomBytes(32).toString('hex');
  await db.prepare('UPDATE drivers SET driver_token_hash = ? WHERE id = ?').run(hashDriverToken(token), driverId);
  return token;
}

function hasValidDriverToken(req, row) {
  const token = String(req.headers['x-driver-token'] || '').trim();
  if (!token || !row || !row.driver_token_hash) return false;
  return timingSafeEqualStr(hashDriverToken(token), row.driver_token_hash);
}

// Allows the operator's own device (X-Driver-Token) or an admin session. Returns null after replying.
async function requireDriverOrGov(req, res, url, driverId) {
  const row = await db.prepare('SELECT * FROM drivers WHERE id = ?').get(driverId);
  if (row && hasValidDriverToken(req, row)) return { role: 'driver', row };
  if (await getSessionFromReq(req, url)) {
    if (!row) {
      sendJson(req, res, 404, { error: 'Operador no encontrado' });
      return null;
    }
    return { role: 'gov', row };
  }
  sendJson(req, res, 401, {
    error: 'Este dispositivo no está vinculado a este operador. Recupere su perfil para continuar.',
    code: 'DRIVER_AUTH_REQUIRED',
  });
  return null;
}

function escapeCsvCell(val) {
  let str = String(val ?? '');
  // Un aviso público podría empezar con "=" y ejecutarse como fórmula al abrir el CSV en Excel
  if (typeof val === 'string' && /^[=+\-@\t\r]/.test(str) && !/^-?\d+(\.\d+)?$/.test(str)) str = `'${str}`;
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function toCsv(headers, rows) {
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const r of rows) {
    lines.push(r.map(escapeCsvCell).join(','));
  }
  return '\uFEFF' + lines.join('\r\n');
}

// ============================================================
// DESVÍOS DE RUTA (tramo cerrado + trayecto alterno)
// ============================================================
const DETOUR_KEEP_MS = 7 * 24 * 60 * 60 * 1000; // un desvío terminado se sigue listando una semana
const DETOUR_MAX_OFF_ROUTE_KM = 0.25; // el tramo cerrado debe ir sobre el trazo de la ruta
const DETOUR_MAX_GAP_KM = 0.35; // el desvío debe nacer y terminar donde el cierre
const DETOUR_MAX_MS = 4102444800000; // año 2100
const DETOUR_MIN_MS = 946684800000; // año 2000

function routePolylineFor(route, direction) {
  const side = direction === 'vuelta' ? route.vuelta : route.ida;
  if (Array.isArray(side) && side.length >= 2) return side;
  return direction === 'ida' && Array.isArray(route.waypoints) && route.waypoints.length >= 2
    ? route.waypoints
    : [];
}

function cleanDetourReason(value) {
  const reason = String(value ?? '').replace(/\s+/g, ' ').trim();
  return reason.length >= 3 && reason.length <= 200 ? reason : null;
}

// undefined = no se envió; null o '' = sin límite; si no, milisegundos UNIX o fecha ISO
function parseOptionalMs(value) {
  if (value === undefined) return { given: false };
  if (value === null || value === '') return { given: true, ms: null };
  const ms = typeof value === 'number' ? value : Date.parse(String(value));
  if (!Number.isFinite(ms) || ms < DETOUR_MIN_MS || ms > DETOUR_MAX_MS) return { given: true, invalid: true };
  return { given: true, ms: Math.round(ms) };
}

// Largo (km) del trayecto que recorre el tramo cerrado. Se ignoran los extremos del cierre (el desvío nace y muere ahí).
const DETOUR_OVERLAP_TOL_KM = 0.012;
const DETOUR_END_GUARD_KM = 0.06;
const DETOUR_MAX_OVERLAP_KM = 0.05;
function detourOverlapKm(path, closed) {
  if (!Array.isArray(path) || path.length < 2 || !Array.isArray(closed) || closed.length < 2) return 0;
  const first = closed[0];
  const last = closed[closed.length - 1];
  const STEP_KM = 0.01;
  let total = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i];
    const b = path[i + 1];
    const segKm = getDistanceKm(a, b);
    const n = Math.max(1, Math.ceil(segKm / STEP_KM));
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      const pt = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      if (getDistanceKm(pt, first) <= DETOUR_END_GUARD_KM || getDistanceKm(pt, last) <= DETOUR_END_GUARD_KM) continue;
      if (getPointToPolylineDistanceKm(pt, closed) <= DETOUR_OVERLAP_TOL_KM) total += segKm / n;
    }
  }
  return total;
}

// Caché de trayectos ya calculados (mover un punto del desvío solo recalcula los tramos que cambian)
const LEG_CACHE = new Map();
const LEG_CACHE_MAX = 400;
const LEG_CACHE_TTL_MS = 15 * 60 * 1000;
// `avoid` (tramo cerrado) solo se bloquea en la petición si el motor lo permite (Valhalla); en el servicio público se ignora
const avoidTag = (avoid) =>
  avoid && avoid.length >= 2 && ruteo.soportaEvitar
    ? crypto.createHash('sha1').update(avoid.map(([a, b]) => `${a.toFixed(5)},${b.toFixed(5)}`).join(';')).digest('hex').slice(0, 12)
    : '';
const osrmKey = (points, profile, avoid) =>
  `${profile}|${points.map(([lat, lng]) => `${lng.toFixed(5)},${lat.toFixed(5)}`).join(';')}|${avoidTag(avoid)}`;
function cachedOsrm(points, profile, avoid) {
  const hit = LEG_CACHE.get(osrmKey(points, profile, avoid));
  return hit && hit.exp > Date.now() ? hit.cands : null;
}

// Trayectos por calles que pasan por los puntos (con 2 puntos, hasta 3 alternativas). null si el servicio no responde.
async function osrmCandidates(points, profile, avoid) {
  const hit = cachedOsrm(points, profile, avoid);
  if (hit) return hit;
  try {
    const key = osrmKey(points, profile, avoid);
    const rutas = await ruteo.rutear({ perfil: profile, puntos: points, alternativas: points.length === 2, evitar: avoid });
    const cands = rutas
      .map((rt) => ({ coords: sanitizeCoordList(rt.coords, 1500), dist: rt.dist }))
      .filter((c) => c.coords.length >= 2);
    if (!cands.length) return null;
    LEG_CACHE.set(key, { cands, exp: Date.now() + LEG_CACHE_TTL_MS });
    while (LEG_CACHE.size > LEG_CACHE_MAX) LEG_CACHE.delete(LEG_CACHE.keys().next().value);
    return cands;
  } catch {
    return null;
  }
}

// Ruta por calles que no pasa por el tramo cerrado. Primero se pide el trayecto completo en una sola petición;
// solo si recorre el cierre se busca, tramo a tramo, la alternativa que lo evita.
async function snapAvoidingClosed(points, avoid, profile) {
  const result = (coords) => {
    const overlapKm = detourOverlapKm(coords, avoid);
    return {
      coords,
      distanceKm: computePolylineLengthKm(coords),
      snapped: true,
      overlapKm: Number(overlapKm.toFixed(3)),
      avoidsClosed: overlapKm <= DETOUR_MAX_OVERLAP_KM,
    };
  };
  const legPoints = points.slice(0, -1).map((p, i) => [p, points[i + 1]]);
  if (legPoints.filter((l) => !cachedOsrm(l, profile, avoid)).length > 1) {
    const whole = await osrmCandidates(points, profile, avoid);
    if (!whole) return null;
    const out = result(whole[0].coords);
    if (out.avoidsClosed) return out;
  }
  const full = [];
  for (const leg of legPoints) {
    const legCands = await osrmCandidates(leg, profile, avoid);
    if (!legCands) return null;
    const cands = legCands
      .map((c) => ({ ...c, overlap: detourOverlapKm(c.coords, avoid) }))
      .sort((x, y) => {
        const xBad = x.overlap > DETOUR_MAX_OVERLAP_KM ? 1 : 0;
        const yBad = y.overlap > DETOUR_MAX_OVERLAP_KM ? 1 : 0;
        if (xBad !== yBad) return xBad - yBad;
        return xBad ? x.overlap - y.overlap : x.dist - y.dist;
      });
    full.push(...(full.length ? cands[0].coords.slice(1) : cands[0].coords));
  }
  return result(full);
}

// Quita las entradas y salidas por la misma calle (ir a un punto y regresar por donde se vino)
function trimBacktracks(path) {
  const out = [];
  for (const pt of path) {
    if (out.length && getDistanceKm(out[out.length - 1], pt) <= 0.002) continue;
    if (out.length >= 2 && getDistanceKm(out[out.length - 2], pt) <= 0.003) out.pop();
    else out.push(pt);
  }
  return out;
}

function pointAtFraction(path, fraction) {
  const total = computePolylineLengthKm(path);
  let target = total * fraction;
  for (let i = 0; i < path.length - 1; i++) {
    const seg = getDistanceKm(path[i], path[i + 1]);
    if (target <= seg || i === path.length - 2) {
      const t = seg > 0 ? Math.min(1, target / seg) : 0;
      return [path[i][0] + (path[i + 1][0] - path[i][0]) * t, path[i][1] + (path[i + 1][1] - path[i][1]) * t];
    }
    target -= seg;
  }
  return path[0];
}

// Propone hasta 3 desvíos por calles que rodean el tramo cerrado y vuelven a la ruta en su extremo final
async function suggestDetourPaths(closed, profile) {
  const start = closed[0];
  const end = closed[closed.length - 1];
  const closedKm = computePolylineLengthKm(closed);
  const chordKm = getDistanceKm(start, end);
  const mid = pointAtFraction(closed, 0.5);
  const kmLat = 111.32;
  const kmLng = 111.32 * Math.cos((mid[0] * Math.PI) / 180);
  let dx = (end[1] - start[1]) * kmLng;
  let dy = (end[0] - start[0]) * kmLat;
  let len = Math.hypot(dx, dy);
  if (len < 0.03) {
    dx = (closed[1][1] - closed[0][1]) * kmLng;
    dy = (closed[1][0] - closed[0][0]) * kmLat;
    len = Math.hypot(dx, dy) || 1;
  }
  const px = -dy / len;
  const py = dx / len;
  const shift = (pt, km) => [pt[0] + (km * py) / kmLat, pt[1] + (km * px) / kmLng];
  // Directo; por las calles paralelas de cada lado (salir en A, seguir en paralelo y volver en B); y un rodeo más amplio
  const jobs = [[start, end]];
  for (const off of [0.15, 0.35]) {
    for (const km of [off, -off]) jobs.push([start, shift(start, km), shift(end, km), end]);
  }
  const wide = Math.max(0.5, chordKm * 0.5);
  for (const km of [wide, -wide]) jobs.push([start, shift(mid, km), end]);
  const maxKm = Math.max(closedKm, chordKm) * 4 + 2.5;
  const found = [];
  let answered = false;
  // De una en una y solo las necesarias: se detiene al juntar 3 o si el servicio deja de responder
  for (const pts of jobs) {
    const cands = await osrmCandidates(pts, profile, closed);
    if (!cands) break;
    answered = true;
    for (const cand of cands) {
      const coords = trimBacktracks([start, ...cand.coords, end]);
      if (coords.length < 3 || detourOverlapKm(coords, closed) > DETOUR_MAX_OVERLAP_KM) continue;
      const km = computePolylineLengthKm(coords);
      if (km > maxKm) continue;
      // Se descartan trayectos casi iguales a uno ya aceptado
      const dup = found.some((f) => {
        const sample = Array.from({ length: 24 }, (_, i) => pointAtFraction(coords, (i + 1) / 25));
        const near = sample.filter((pt) => getPointToPolylineDistanceKm(pt, f.coords) <= 0.03).length;
        return near / sample.length >= 0.8;
      });
      if (!dup) found.push({ coords, km });
    }
    if (found.length >= 3) break;
  }
  if (!answered) throw new Error('El servicio de calles no respondió');
  found.sort((x, y) => x.km - y.km);
  return found.slice(0, 3).map(({ coords, km }) => {
    const n = km < 0.8 ? 1 : km < 2 ? 2 : 3;
    // Puntos repartidos sobre el propio trazo, para que el administrador pueda arrastrarlos
    const waypoints = Array.from({ length: n }, (_, i) => pointAtFraction(coords, (i + 1) / (n + 1)));
    return {
      coords,
      waypoints,
      distanceKm: Number(km.toFixed(2)),
      extraKm: Number(Math.max(0, km - closedKm).toFixed(2)),
    };
  });
}

function detourGeometryError(base, closed, detour) {
  if (closed.length < 2) return 'El tramo cerrado necesita al menos 2 puntos válidos dentro de Culiacán.';
  if (detour.length < 2) return 'El desvío necesita al menos 2 puntos válidos dentro de Culiacán.';
  if (closed.some((pt) => getPointToPolylineDistanceKm(pt, base) > DETOUR_MAX_OFF_ROUTE_KM)) {
    return 'El tramo cerrado debe ir sobre el trazo de la ruta.';
  }
  const startsOk = getDistanceKm(detour[0], closed[0]) <= DETOUR_MAX_GAP_KM;
  const endsOk = getDistanceKm(detour[detour.length - 1], closed[closed.length - 1]) <= DETOUR_MAX_GAP_KM;
  if (!startsOk || !endsOk) return 'El desvío debe empezar donde inicia el cierre y terminar donde termina.';
  if (detourOverlapKm(detour, closed) > DETOUR_MAX_OVERLAP_KM) {
    return 'El desvío pasa por el tramo cerrado. Mueva o agregue puntos para rodearlo.';
  }
  return null;
}

// Devuelve el texto del error, o null si la vigencia es válida. `endChanged`: solo entonces el fin debe ser futuro.
function detourWindowError(startsMs, endsMs, endChanged) {
  if (endsMs === null) return null;
  if (startsMs !== null && endsMs <= startsMs) return 'La fecha de fin debe ser posterior a la de inicio.';
  if (endChanged && endsMs <= Date.now()) return 'La fecha de fin ya pasó. Para terminar el desvío, desactívelo.';
  return null;
}

async function announceDetour(badge, route, detourRow, extra) {
  const routeDetour = formatRouteDetourRow(detourRow);
  const alert = await insertAlert(
    'warning',
    badge,
    `${route.code} ${route.name}`,
    `${routeDetour.reason}${extra ? ` · ${extra}` : ''}`
  );
  broadcastPatch({ routeDetour, alert });
  return { routeDetour, alert };
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders(req));
    return res.end();
  }

  // Una URL mal formada (p. ej. "//[") no debe tirar el proceso
  let url;
  try {
    url = new URL(req.url, `http://localhost:${PORT}`);
  } catch {
    return sendJson(req, res, 400, { error: 'Solicitud inválida' });
  }
  const pathname = url.pathname;

  try {
    // ============================================================
    // SERVER-SENT EVENTS (REAL-TIME PUSH STREAM + PERSISTENT CID FILTERING)
    // ============================================================
    if (req.method === 'GET' && pathname === '/api/events') {
      const parsedSub = parseSseSub({
        cid: url.searchParams.get('cid') || '',
        scope: url.searchParams.get('scope') || 'all',
        routes: url.searchParams.get('routes') || '',
        driverId: url.searchParams.get('driverId') || '',
      });
      // Preserve latest PATCH /api/events/sub filter across browser EventSource auto-reconnects or mount races!
      const savedEntry = parsedSub.cid ? sseSubsByCid.get(parsedSub.cid) : null;
      const sub = savedEntry ? savedEntry.sub : parsedSub;
      if (sub.cid && !savedEntry) rememberSseSub(sub);

      // Tope de conexiones SSE (total y por IP) para evitar agotar sockets
      const sseIp = getClientIp(req);
      let sseFromIp = 0;
      for (const clientRes of sseClients.keys()) {
        if (clientRes.__ip === sseIp) sseFromIp += 1;
      }
      if (sseClients.size >= SSE_MAX_TOTAL || sseFromIp >= SSE_MAX_PER_IP) {
        return sendJson(req, res, 429, { error: 'Demasiadas conexiones en tiempo real abiertas.' });
      }
      res.__ip = sseIp;

      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
        ...corsHeaders(req),
      });
      // Se registra antes de leer el estado: ocupa su cupo y no pierde los cambios que lleguen mientras tanto
      res.__queue = [];
      sseClients.set(res, sub);
      req.on('close', () => {
        sseClients.delete(res);
      });
      const firstState = await getAllState();
      if (res.destroyed || req.destroyed) return;
      const queued = res.__queue;
      res.__queue = null;
      res.write(`event: state\ndata: ${JSON.stringify(firstState)}\n\n`);
      for (const frame of queued) writeSseFrame(res, frame);
      return;
    }

    // Update active SSE client's route/scope filter without tearing down the stream
    if (req.method === 'PATCH' && pathname === '/api/events/sub') {
      const body = await readBody(req);
      const nextSub = parseSseSub(body);
      if (nextSub.cid) {
        rememberSseSub(nextSub);
        for (const [clientRes, prevSub] of sseClients.entries()) {
          if (prevSub.cid === nextSub.cid) {
            sseClients.set(clientRes, nextSub);
          }
        }
      }
      // Return compact positions for any currently active drivers matching the new subscription
      const activeRows = await db.prepare("SELECT * FROM drivers WHERE status = 'active'").all();
      const locs = activeRows
        .filter((row) => clientWantsDriverLoc(nextSub, row.route_id, row.id))
        .map(formatCompactLoc);
      return sendJson(req, res, 200, { ok: 1, locs });
    }

    // ============================================================
    // ADMIN PANEL AUTHENTICATION (PANEL DE ADMINISTRACIÓN)
    // ============================================================
    if (req.method === 'POST' && pathname === '/api/auth/login') {
      if (!checkRateLimit(req, 'login', 10, 60000)) {
        return sendJson(req, res, 429, {
          error: 'Demasiados intentos de acceso. Espere un minuto e intente nuevamente.',
        });
      }
      const body = await readBody(req);
      const username = String(body.username || '').trim().toLowerCase();
      const password = String(body.password || '');

      if (username !== GOV_USER.toLowerCase() || !timingSafeEqualStr(password, GOV_PASS)) {
        return sendJson(req, res, 401, {
          error: 'Credenciales institucionales incorrectas.',
        });
      }

      // Prune expired sessions
      await db.prepare('DELETE FROM gov_sessions WHERE expires_at_ms <= ?').run(Date.now());

      const token = crypto.randomBytes(32).toString('hex');
      const expiresAtMs = Date.now() + SESSION_TTL_MS;
      const displayName = 'Panel de Administración Culiacán';
      await db.prepare(
        `INSERT INTO gov_sessions (token, username, display_name, role, expires_at_ms)
         VALUES (?, ?, ?, 'admin', ?)`
      ).run(hashDriverToken(token), GOV_USER, displayName, expiresAtMs);

      return sendJson(req, res, 200, {
        token,
        user: { username: GOV_USER, displayName, role: 'admin' },
      });
    }

    if (req.method === 'GET' && pathname === '/api/auth/me') {
      const session = await getSessionFromReq(req, url);
      if (!session) {
        return sendJson(req, res, 200, { authenticated: false, user: null });
      }
      return sendJson(req, res, 200, {
        authenticated: true,
        user: {
          username: session.username,
          displayName: session.display_name,
          role: session.role,
        },
      });
    }

    if (req.method === 'POST' && pathname === '/api/auth/logout') {
      const session = await getSessionFromReq(req, url);
      if (session) {
        await db.prepare('DELETE FROM gov_sessions WHERE token = ?').run(session.token);
      }
      return sendJson(req, res, 200, { ok: true });
    }

    // ============================================================
    // HEALTH & FULL STATE
    // ============================================================
    if (req.method === 'GET' && pathname === '/api/health') {
      // Lo público solo dice si el servidor y la base responden; los conteos son para el panel
      if (!(await getSessionFromReq(req, url))) {
        await db.prepare('SELECT 1 AS x').get();
        return sendJson(req, res, 200, { ok: true });
      }
      const drivers = (await db.prepare('SELECT COUNT(*) AS c FROM drivers').get()).c;
      const activeDrivers = (await db
        .prepare("SELECT COUNT(*) AS c FROM drivers WHERE status = 'active'")
        .get()).c;
      const stops = (await db.prepare('SELECT COUNT(*) AS c FROM strategic_stops').get()).c;
      const alerts = (await db.prepare('SELECT COUNT(*) AS c FROM alerts').get()).c;
      const historyPoints = (await db.prepare('SELECT COUNT(*) AS c FROM gps_history').get()).c;
      const routeOverrides = (await db.prepare('SELECT COUNT(*) AS c FROM route_overrides').get()).c;
      return sendJson(req, res, 200, {
        ok: true,
        sseClients: sseClients.size,
        routing: { engine: ruteo.estado.motor, fallbackUses: ruteo.estado.usoRespaldo },
        counts: { drivers, activeDrivers, stops, alerts, historyPoints, routeOverrides },
      });
    }

    if (req.method === 'GET' && pathname === '/api/state') {
      return sendJson(req, res, 200, await getAllState());
    }

    // Live Culiacán-bounded street, neighborhood & POI geocoder (with cache & graceful fallback)
    if (req.method === 'GET' && pathname === '/api/geocode') {
      if (!checkRateLimit(req, 'geocode', 35, 60000)) {
        return sendJson(req, res, 429, { error: 'Demasiadas búsquedas seguidas. Espere unos segundos.' });
      }
      const q = url.searchParams.get('q') || '';
      const results = await geocodeInCuliacan(q);
      return sendJson(req, res, 200, { results });
    }

    // Batch street-level walking polylines & real intersection/street names for a chosen trip
    if (req.method === 'POST' && pathname === '/api/trip-details') {
      if (!checkRateLimit(req, 'trip-details', 40, 60000)) {
        return sendJson(req, res, 429, { error: 'Demasiadas consultas de ruta seguidas.' });
      }
      const body = await readBody(req);
      const walkRequests = Array.isArray(body.walks)
        ? body.walks.filter((w) => w && typeof w === 'object').slice(0, 5)
        : [];
      const pointRequests = Array.isArray(body.points)
        ? body.points.filter((pt) => pt && typeof pt === 'object').slice(0, 6)
        : [];

      const [walks, pointLabels] = await Promise.all([
        Promise.all(
          walkRequests.map(async (w) => {
            const leg = await computeWalkingLeg(w.from, w.to);
            return leg ? { key: String(w.key || ''), ...leg } : { key: String(w.key || ''), invalid: true };
          })
        ),
        Promise.all(
          pointRequests.map(async (pt) => ({
            key: String(pt.key || ''),
            label: await reverseCornerLabel(pt.coords),
          }))
        ),
      ]);

      return sendJson(req, res, 200, { walks, pointLabels });
    }

    // ============================================================
    // ROUTE REMAPPING: STREET SNAPPING & SQLITE GEOMETRY OVERRIDES
    // ============================================================
    if (req.method === 'POST' && pathname === '/api/routes/snap') {
      if (!checkRateLimit(req, 'route-snap', 90, 60000)) {
        return sendJson(req, res, 429, { error: 'Demasiadas solicitudes de ajuste en poco tiempo.' });
      }
      const body = await readBody(req);
      const cleanPoints = sanitizeCoordList(body.points, 25);
      if (cleanPoints.length < 2) {
        return sendJson(req, res, 400, {
          error: 'Se requieren al menos 2 coordenadas válidas dentro de Culiacán.',
        });
      }

      // 'car' respeta los sentidos de las calles; 'foot' los ignora y da el camino más directo
      const snapProfile = body.profile === 'foot' ? 'foot' : 'car';

      const fallbackRes = {
        coords: cleanPoints,
        distanceKm: computePolylineLengthKm(cleanPoints),
        snapped: false,
      };

      // Con `avoid` (el tramo cerrado) se busca, en cada tramo, una alternativa que no lo recorra
      const avoid = sanitizeCoordList(body.avoid, 1500);
      if (avoid.length >= 2) {
        try {
          const out = await snapAvoidingClosed(cleanPoints, avoid, snapProfile);
          if (out) return sendJson(req, res, 200, out);
        } catch {
          // Graceful fallback to straight polyline
        }
        return sendJson(req, res, 200, fallbackRes);
      }

      try {
        const cands = await osrmCandidates(cleanPoints, snapProfile);
        if (cands) {
          const { coords, dist } = cands[0];
          return sendJson(req, res, 200, {
            coords,
            distanceKm: Number.isFinite(dist) ? Number((dist / 1000).toFixed(1)) : computePolylineLengthKm(coords),
            snapped: true,
          });
        }
      } catch {
        // Graceful fallback to straight polyline
      }

      return sendJson(req, res, 200, fallbackRes);
    }

    const routeGeoMatch = pathname.match(/^\/api\/routes\/([^/]+)\/geometry$/);
    if ((req.method === 'PUT' || req.method === 'PATCH') && routeGeoMatch) {
      const session = await requireGovAuth(req, res, url);
      if (!session) return;
      const routeId = safeDecodeParam(routeGeoMatch[1]);
      if (!routeId) return sendJson(req, res, 400, { error: 'ID de ruta inválido.' });
      const orig = ORIGINAL_ROUTES_BY_ID.get(routeId);
      if (!orig) return sendJson(req, res, 404, { error: 'Ruta oficial no encontrada.' });

      const body = await readBody(req);
      const ida = sanitizeCoordList(body.ida, 1500);
      if (ida.length < 2) {
        return sendJson(req, res, 400, {
          error: 'El trazo de Ida requiere al menos 2 coordenadas válidas dentro de Culiacán.',
        });
      }
      const hasVueltaInput = Array.isArray(body.vuelta) && body.vuelta.length > 0;
      const vuelta = hasVueltaInput ? sanitizeCoordList(body.vuelta, 1500) : [];
      if (hasVueltaInput && vuelta.length < 2) {
        return sendJson(req, res, 400, {
          error: 'Si incluye sentido Vuelta, debe contener al menos 2 coordenadas válidas.',
        });
      }

      const waypoints = vuelta.length >= 2 ? [...ida, ...vuelta] : [...ida];
      const kmIda = computePolylineLengthKm(ida);
      const updatedBy = session.display_name || session.username || 'Admin';

      await db.prepare(
        `INSERT INTO route_overrides (route_id, ida_json, vuelta_json, waypoints_json, km_ida, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, app_now())
         ON CONFLICT(route_id) DO UPDATE SET
           ida_json = excluded.ida_json,
           vuelta_json = excluded.vuelta_json,
           waypoints_json = excluded.waypoints_json,
           km_ida = excluded.km_ida,
           updated_by = excluded.updated_by,
           updated_at = app_now()`
      ).run(
        routeId,
        JSON.stringify(ida),
        JSON.stringify(vuelta),
        JSON.stringify(waypoints),
        kmIda,
        updatedBy
      );

      ROUTES_BY_ID.set(routeId, {
        ...orig,
        ida,
        vuelta,
        waypoints,
        kmIda,
      });

      const savedRow = await db.prepare('SELECT * FROM route_overrides WHERE route_id = ?').get(routeId);
      const routeOverride = formatRouteOverrideRow(savedRow);
      const alert = await insertAlert(
        'accessibility',
        'Ruta Remapeada',
        `Trazo actualizado: ${orig.code} ${orig.name}`,
        `Nuevo recorrido guardado en base de datos (${kmIda} km Ida) por ${updatedBy}`
      );
      broadcastPatch({ routeOverride, alert });
      return sendJson(req, res, 200, { routeOverride, alert });
    }

    if (req.method === 'DELETE' && routeGeoMatch) {
      if (!(await requireGovAuth(req, res, url))) return;
      const routeId = safeDecodeParam(routeGeoMatch[1]);
      if (!routeId) return sendJson(req, res, 400, { error: 'ID de ruta inválido.' });
      const orig = ORIGINAL_ROUTES_BY_ID.get(routeId);
      if (!orig) return sendJson(req, res, 404, { error: 'Ruta oficial no encontrada.' });

      await db.prepare('DELETE FROM route_overrides WHERE route_id = ?').run(routeId);
      ROUTES_BY_ID.set(routeId, { ...orig });

      const alert = await insertAlert(
        'warning',
        'Ruta Restaurada',
        `Trazo oficial restaurado: ${orig.code} ${orig.name}`,
        'Se restableció la geometría GTFS original'
      );
      broadcastPatch({ deletedRouteOverrideId: routeId, alert });
      return sendJson(req, res, 200, { deletedRouteId: routeId, alert });
    }

    // ============================================================
    // DESVÍOS DE RUTA: el administrador define el tramo cerrado y el trayecto alterno
    // ============================================================
    const detourCreateMatch = pathname.match(/^\/api\/routes\/([^/]+)\/detours$/);
    if (req.method === 'POST' && detourCreateMatch) {
      const session = await requireGovAuth(req, res, url);
      if (!session) return;
      const routeId = safeDecodeParam(detourCreateMatch[1]);
      const route = routeId ? ROUTES_BY_ID.get(routeId) : null;
      if (!route) return sendJson(req, res, 404, { error: 'Ruta oficial no encontrada.' });

      const body = await readBody(req);
      const direction = body.direction === 'vuelta' ? 'vuelta' : 'ida';
      const base = routePolylineFor(route, direction);
      if (base.length < 2) {
        return sendJson(req, res, 400, {
          error: `${route.name} no tiene trazo de ${direction === 'vuelta' ? 'Vuelta' : 'Ida'}.`,
        });
      }
      const reason = cleanDetourReason(body.reason);
      if (!reason) {
        return sendJson(req, res, 400, { error: 'Escriba el motivo del desvío (de 3 a 200 caracteres).' });
      }
      const closed = sanitizeCoordList(body.closed, 1500);
      const detour = sanitizeCoordList(body.detour, 1500);
      const geoError = detourGeometryError(base, closed, detour);
      if (geoError) return sendJson(req, res, 400, { error: geoError });

      const starts = parseOptionalMs(body.startsAt);
      const ends = parseOptionalMs(body.endsAt);
      if (starts.invalid || ends.invalid) {
        return sendJson(req, res, 400, { error: 'La fecha de inicio o de fin no es válida.' });
      }
      const windowError = detourWindowError(starts.ms ?? null, ends.ms ?? null, true);
      if (windowError) return sendJson(req, res, 400, { error: windowError });

      const createdBy = session.display_name || session.username || 'Admin';
      const row = await db
        .prepare(
          `INSERT INTO route_detours (route_id, direction, reason, closed_json, detour_json, starts_ms, ends_ms, active, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`
        )
        .get(
          routeId,
          direction,
          reason,
          JSON.stringify(closed),
          JSON.stringify(detour),
          starts.ms ?? null,
          ends.ms ?? null,
          body.active === false ? 0 : 1,
          createdBy
        );
      const out = await announceDetour('Desvío de ruta', route, row, `creado por ${createdBy}`);
      return sendJson(req, res, 201, out);
    }

    if (req.method === 'POST' && pathname === '/api/detours/suggest') {
      const session = await requireGovAuth(req, res, url);
      if (!session) return;
      if (!checkRateLimit(req, 'detour-suggest', 20, 60000)) {
        return sendJson(req, res, 429, { error: 'Demasiadas sugerencias en poco tiempo. Espere un momento.' });
      }
      const body = await readBody(req);
      const route = ROUTES_BY_ID.get(String(body.routeId || ''));
      if (!route) return sendJson(req, res, 404, { error: 'Ruta oficial no encontrada.' });
      const direction = body.direction === 'vuelta' ? 'vuelta' : 'ida';
      const base = routePolylineFor(route, direction);
      const closed = sanitizeCoordList(body.closed, 1500);
      if (closed.length < 2 || base.length < 2) {
        return sendJson(req, res, 400, { error: 'Marque primero el tramo cerrado sobre la ruta.' });
      }
      if (closed.some((pt) => getPointToPolylineDistanceKm(pt, base) > DETOUR_MAX_OFF_ROUTE_KM)) {
        return sendJson(req, res, 400, { error: 'El tramo cerrado debe ir sobre el trazo de la ruta.' });
      }
      const profile = body.profile === 'car' ? 'car' : 'foot';
      try {
        const proposals = await suggestDetourPaths(closed, profile);
        return sendJson(req, res, 200, { proposals, closedKm: Number(computePolylineLengthKm(closed).toFixed(2)) });
      } catch {
        return sendJson(req, res, 200, { proposals: [], unavailable: true });
      }
    }

    const detourMatch = pathname.match(/^\/api\/detours\/(\d{1,15})$/);
    if ((req.method === 'PATCH' || req.method === 'DELETE') && detourMatch) {
      if (!(await requireGovAuth(req, res, url))) return;
      const detourId = Number(detourMatch[1]);
      const row = await db.prepare('SELECT * FROM route_detours WHERE id = ?').get(detourId);
      if (!row) return sendJson(req, res, 404, { error: 'Desvío no encontrado.' });
      const route = ROUTES_BY_ID.get(row.route_id) || { code: row.route_id, name: '' };

      if (req.method === 'DELETE') {
        await db.prepare('DELETE FROM route_detours WHERE id = ?').run(detourId);
        const alert = await insertAlert('warning', 'Desvío eliminado', `${route.code} ${route.name}`, row.reason);
        broadcastPatch({ deletedRouteDetourId: detourId, alert });
        return sendJson(req, res, 200, { deletedDetourId: detourId, alert });
      }

      const body = await readBody(req);
      const reason = body.reason === undefined ? row.reason : cleanDetourReason(body.reason);
      if (!reason) {
        return sendJson(req, res, 400, { error: 'Escriba el motivo del desvío (de 3 a 200 caracteres).' });
      }
      const starts = parseOptionalMs(body.startsAt);
      const ends = parseOptionalMs(body.endsAt);
      if (starts.invalid || ends.invalid) {
        return sendJson(req, res, 400, { error: 'La fecha de inicio o de fin no es válida.' });
      }
      const startsMs = starts.given ? starts.ms : row.starts_ms === null ? null : Number(row.starts_ms);
      const endsMs = ends.given ? ends.ms : row.ends_ms === null ? null : Number(row.ends_ms);
      const windowError = detourWindowError(startsMs, endsMs, ends.given);
      if (windowError) return sendJson(req, res, 400, { error: windowError });
      const active = typeof body.active === 'boolean' ? (body.active ? 1 : 0) : row.active;

      const saved = await db
        .prepare(
          `UPDATE route_detours
           SET reason = ?, starts_ms = ?, ends_ms = ?, active = ?, version = version + 1, updated_at = app_now()
           WHERE id = ? RETURNING *`
        )
        .get(reason, startsMs, endsMs, active, detourId);
      const badge =
        active !== row.active ? (active ? 'Desvío activado' : 'Desvío desactivado') : 'Desvío actualizado';
      return sendJson(req, res, 200, await announceDetour(badge, route, saved));
    }

    // ============================================================
    // OFFICIAL EXPORTS (CSV / GEOJSON)
    // ============================================================
    const exportMatch = pathname.match(/^\/api\/export\/([a-z]+\.(csv|geojson))$/);
    if (req.method === 'GET' && (pathname === '/api/reports' || pathname === '/api/export/report.csv')) {
      if (!(await requireGovAuth(req, res, url))) return;
      const range = parseRange(url.searchParams.get('from'), url.searchParams.get('to'));
      if (!range) return sendJson(req, res, 400, { error: 'Indique un rango de fechas válido.' });
      const report = await buildReport(range, ROUTES_BY_ID);
      if (pathname === '/api/reports') return sendJson(req, res, 200, report);
      const { headers, rows } = reportRows(report);
      return sendCompressedText(req, res, 200, 'text/csv; charset=utf-8', toCsv(headers, rows), {
        'Content-Disposition': `attachment; filename="reporte_${range.from}_${range.to}.csv"`,
      });
    }
    if (req.method === 'GET' && exportMatch) {
      if (!(await requireGovAuth(req, res, url))) return;
      const file = exportMatch[1];

      if (file === 'drivers.csv') {
        const rows = (await db
          .prepare('SELECT * FROM drivers ORDER BY id DESC')
          .all())
          .map((d) => {
            const fd = formatDriverRow(d);
            return [
              d.unit_code,
              fd.firstName,
              fd.paternalSurname,
              fd.maternalSurname,
              d.full_name,
              d.phone,
              d.license_number,
              d.plate,
              d.concessionaire,
              `${d.route_code} ${d.route_name}`,
              d.accessible ? 'Sí' : 'No',
              d.has_ac ? 'Sí' : 'No',
              { approved: 'Aprobado', rejected: 'Rechazado' }[d.approval] || 'Pendiente',
              d.status === 'active' ? 'Activo' : 'Fuera de turno',
              d.signal_status || 'ok',
              d.off_route ? 'Sí' : 'No',
              d.emergency_active ? 'Sí' : 'No',
              d.lat ?? '',
              d.lng ?? '',
              d.last_gps_at || '',
            ];
          });
        const csv = toCsv(
          [
            'Unidad',
            'Nombre(s)',
            'Apellido Paterno',
            'Apellido Materno',
            'Nombre Completo',
            'Teléfono',
            'Licencia',
            'Placas',
            'Concesionario',
            'Ruta',
            'Rampa Accesible',
            'Aire Acondicionado',
            'Registro',
            'Estado',
            'Señal GPS',
            'Desvío',
            'Auxilio Vial',
            'Latitud',
            'Longitud',
            'Último GPS',
          ],
          rows
        );
        return sendCompressedText(req, res, 200, 'text/csv; charset=utf-8', csv, {
          'Content-Disposition': 'attachment; filename="padron_operadores_culiacan.csv"',
        });
      }

      if (file === 'stops.csv') {
        const stops = (await db
          .prepare('SELECT * FROM strategic_stops ORDER BY status ASC, waiting_count DESC')
          .all())
          .map(formatStopRow);
        const csv = toCsv(
          ['ID', 'Nombre', 'Estado', 'Rutas Asignadas', 'Demanda', 'Latitud', 'Longitud'],
          stops.map((s) => [
            s.id,
            s.name,
            s.status === 'approved' ? 'Oficial' : 'Propuesta',
            s.routeIds.join(' | '),
            s.waitingCount,
            s.coords[0],
            s.coords[1],
          ])
        );
        return sendCompressedText(req, res, 200, 'text/csv; charset=utf-8', csv, {
          'Content-Disposition': 'attachment; filename="paradas_oficiales_culiacan.csv"',
        });
      }

      if (file === 'stops.geojson') {
        const stops = (await db
          .prepare('SELECT * FROM strategic_stops ORDER BY status ASC, waiting_count DESC')
          .all())
          .map(formatStopRow);
        const geojson = {
          type: 'FeatureCollection',
          name: 'Paradas_Enlace_Culiacan',
          features: stops.map((s) => ({
            type: 'Feature',
            geometry: {
              type: 'Point',
              coordinates: [s.coords[1], s.coords[0]],
            },
            properties: {
              id: s.id,
              name: s.name,
              status: s.status,
              routeIds: s.routeIds,
              waitingCount: s.waitingCount,
            },
          })),
        };
        return sendCompressedText(
          req,
          res,
          200,
          'application/geo+json; charset=utf-8',
          JSON.stringify(geojson, null, 2),
          { 'Content-Disposition': 'attachment; filename="paradas_oficiales_culiacan.geojson"' }
        );
      }

      if (file === 'alerts.csv') {
        const rows = (await db
          .prepare('SELECT * FROM alerts ORDER BY id DESC LIMIT 300')
          .all())
          .map((a) => [a.id, a.created_at, a.time_label, a.badge, a.type, a.title, a.detail, a.verified ? 'Sí' : 'No']);
        const csv = toCsv(
          ['ID', 'Fecha', 'Hora', 'Etiqueta', 'Tipo', 'Título', 'Detalle', 'Verificado'],
          rows
        );
        return sendCompressedText(req, res, 200, 'text/csv; charset=utf-8', csv, {
          'Content-Disposition': 'attachment; filename="bitacora_alertas_culiacan.csv"',
        });
      }

      return sendJson(req, res, 404, { error: 'Formato de exportación no soportado.' });
    }

    // Registro verificado del chofer (correo, SMS, licencia e INE)
    if (await handleRegistro(req, res, { pathname, readBody, sendJson, checkRateLimit })) return;

    // ============================================================
    // DRIVERS CRUD + TELEMETRY + EMERGENCY
    // ============================================================
    if (req.method === 'GET' && pathname === '/api/drivers') {
      if (!(await requireGovAuth(req, res, url))) return;
      const drivers = (await db
        .prepare('SELECT * FROM drivers ORDER BY id DESC')
        .all())
        .map(formatDriverRow);
      return sendJson(req, res, 200, { drivers });
    }

    // Full profile of one operator (own device or admin panel)
    const profileMatch = pathname.match(/^\/api\/drivers\/(\d+)\/profile$/);
    if (req.method === 'GET' && profileMatch) {
      const auth = await requireDriverOrGov(req, res, url, Number(profileMatch[1]));
      if (!auth) return;
      return sendJson(req, res, 200, { driver: formatDriverRow(auth.row) });
    }

    if (req.method === 'POST' && pathname === '/api/drivers') {
      if (!checkRateLimit(req, 'register', 12, 60000)) {
        return sendJson(req, res, 429, { error: 'Demasiados registros en poco tiempo.' });
      }
      const body = await readBody(req);
      // Con registro verificado (por defecto) el correo y el teléfono salen de los ya comprobados
      const verifiedReg = verifiedRegistrationRequired() ? await prepareVerifiedRegistration(req, body) : null;
      const hasStructuredName =
        body.firstName !== undefined ||
        body.paternalSurname !== undefined ||
        body.maternalSurname !== undefined;
      const cleanSpace = (v) => cleanText(v, 80);
      const parsedFallback = splitLegacyFullName(cleanSpace(body.fullName));
      const firstName = hasStructuredName ? cleanSpace(body.firstName) : parsedFallback.firstName;
      const paternalSurname = hasStructuredName
        ? cleanSpace(body.paternalSurname)
        : parsedFallback.paternalSurname;
      const maternalSurname = hasStructuredName
        ? cleanSpace(body.maternalSurname)
        : parsedFallback.maternalSurname;
      const fullName =
        [firstName, paternalSurname, maternalSurname].filter(Boolean).join(' ') ||
        cleanSpace(body.fullName);
      const phone = verifiedReg ? verifiedReg.phone : cleanText(body.phone, 20);
      const licenseNumber = cleanText(body.licenseNumber, 30).toUpperCase();
      const unitCode = cleanText(body.unitCode, 20).toUpperCase();
      const plate = cleanText(body.plate, 15).toUpperCase();
      const hasAc = body.hasAc ? 1 : 0;
      const concessionaire =
        cleanText(body.concessionaire, 80) || 'Alianza de Transportes Urbanos de Culiacán';
      const routeId = cleanText(body.routeId, 64);
      const matchedRoute = ROUTES_BY_ID.get(routeId);
      // El código y el nombre de la ruta salen del catálogo oficial, no de lo que mande el cliente
      const routeCode = matchedRoute?.code || '';
      const routeName = matchedRoute?.name || '';
      const accessible = body.accessible ? 1 : 0;
      // Nadie entra en ruta al registrarse: primero lo aprueba el administrador
      const initialStatus = 'offline';
      const initialSignal = 'offline';
      const lat =
        typeof body.lat === 'number' && isValidLatLng(body.lat, body.lng) ? body.lat : null;
      const lng =
        typeof body.lng === 'number' && isValidLatLng(body.lat, body.lng) ? body.lng : null;

      if (hasStructuredName && (!firstName || !paternalSurname || !maternalSurname)) {
        return sendJson(req, res, 400, {
          error: 'Ingrese nombre(s), apellido paterno y apellido materno del operador.',
        });
      }

      if (!fullName || !phone || !licenseNumber || !unitCode || !plate || !routeId) {
        return sendJson(req, res, 400, {
          error: 'Complete todos los campos obligatorios para continuar con el registro.',
        });
      }

      if (phone.replace(/\D/g, '').length < 7) {
        return sendJson(req, res, 400, {
          error: 'Ingrese un teléfono de contacto válido (mínimo 7 dígitos).',
        });
      }
      if (!matchedRoute) {
        return sendJson(req, res, 400, { error: 'Seleccione una ruta oficial válida.' });
      }

      if (req.headers['x-device-id'] && !checkDeviceLimit(req, 'register', 5, 3600000)) {
        return sendJson(req, res, 429, { error: 'Este teléfono ya envió varios registros. Intente más tarde.' });
      }

      try {
        const nowMs = Date.now();
        const shiftStartMs = initialStatus === 'active' ? nowMs : null;
        const checkedAt = verifiedReg ? new Date().toISOString() : null;
        const result = await db.transaction(async (tx) => {
          const inserted = await tx
            .prepare(
              `INSERT INTO drivers (
                full_name, first_name, paternal_surname, maternal_surname,
                phone, license_number, unit_code, plate,
                concessionaire, route_id, route_code, route_name, accessible, has_ac,
                status, lat, lng, signal_status, shift_started_ms, last_gps_at, last_gps_ms, approval,
                email, email_verified_at, phone_verified_at, ine_hash, ine_last4,
                license_check, ine_check, docs_check_mode, docs_checked_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, app_now(), ?, 'pending',
                        ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              fullName,
              firstName,
              paternalSurname,
              maternalSurname,
              phone,
              licenseNumber,
              unitCode,
              plate,
              concessionaire,
              routeId,
              routeCode,
              routeName,
              accessible,
              hasAc,
              initialStatus,
              lat,
              lng,
              initialSignal,
              shiftStartMs,
              nowMs,
              verifiedReg ? verifiedReg.email : null,
              verifiedReg ? verifiedReg.email_verified_at : null,
              verifiedReg ? verifiedReg.phone_verified_at : null,
              verifiedReg ? verifiedReg.ine_hash : null,
              verifiedReg ? verifiedReg.ine_last4 : null,
              verifiedReg ? verifiedReg.license_check || 'unchecked' : 'unchecked',
              verifiedReg ? verifiedReg.ine_check || 'unchecked' : 'unchecked',
              verifiedReg ? verifiedReg.docs_mode : null,
              checkedAt
            );
          if (verifiedReg) await consumeRegistration(tx, verifiedReg.id);
          return inserted;
        });

        const driverToken = await issueDriverToken(result.lastInsertRowid);
        const createdRow = await db
          .prepare('SELECT * FROM drivers WHERE id = ?')
          .get(result.lastInsertRowid);
        const driver = formatDriverRow(createdRow);

        const alert = await insertAlert(
          accessible ? 'accessibility' : 'warning',
          'Por aprobar',
          `${driver.unitCode} registrado · ${driver.routeCode} ${driver.routeName}`,
          `Operador: ${driver.firstName}${driver.accessible ? ' · ♿ Con rampa' : ''}`
        );

        broadcastPatch({ driver, alert });
        return sendJson(req, res, 201, { driver, alert, driverToken });
      } catch (err) {
        if (err.code === '23505') {
          return sendJson(req, res, 409, {
            error: 'Ya existe un operador registrado con ese número de licencia o número económico.',
          });
        }
        throw err;
      }
    }

    // Recover existing registered operator profile (by license number or unit code)
    if (req.method === 'POST' && pathname === '/api/drivers/recover') {
      if (!checkRateLimit(req, 'recover', 15, 60000)) {
        return sendJson(req, res, 429, {
          error: 'Demasiados intentos de recuperación. Intente nuevamente en un minuto.',
        });
      }
      const body = await readBody(req);
      const identifier = cleanText(body.identifier || body.licenseNumber || body.unitCode, 40).toUpperCase();
      const phoneLast4 = String(body.phoneLast4 || '').replace(/\D/g, '');

      if (!identifier || phoneLast4.length !== 4) {
        return sendJson(req, res, 400, {
          error: 'Ingrese su número de licencia o número económico y los últimos 4 dígitos de su teléfono.',
        });
      }

      const digitsOf = (r) => String(r.phone || '').replace(/\D/g, '');
      // La licencia de un operador puede coincidir con el número económico de otro: decide el teléfono
      const matches = await db
        .prepare(
          `SELECT * FROM drivers
           WHERE UPPER(REGEXP_REPLACE(license_number, '\\s+', ' ', 'g')) = ? OR UPPER(unit_code) = ?
           ORDER BY (UPPER(unit_code) = ?) ASC, id ASC`
        )
        .all(identifier, identifier, identifier);
      const row = matches.find((r) => digitsOf(r).endsWith(phoneLast4)) || matches[0];

      // Bloqueo por operador (independiente de la IP): evita adivinar los 4 dígitos.
      // Se cuenta por registro para que alternar licencia y número económico no duplique intentos.
      const lockKey = row ? `id:${row.id}` : identifier;
      const lockState = recoverFailures.get(lockKey);
      if (lockState && lockState.lockedUntil > Date.now()) {
        return sendJson(req, res, 429, {
          error: 'Demasiados intentos fallidos para este operador. Intente de nuevo en 15 minutos o contacte al Centro de Movilidad.',
        });
      }

      if (!row || !digitsOf(row).endsWith(phoneLast4)) {
        const prev = recoverFailures.get(lockKey);
        const count = (prev && prev.lockedUntil <= Date.now() && prev.count < RECOVER_MAX_FAILS ? prev.count : 0) + 1;
        recoverFailures.set(lockKey, {
          count,
          lockedUntil: count >= RECOVER_MAX_FAILS ? Date.now() + RECOVER_LOCK_MS : 0,
        });
        if (recoverFailures.size > 2000) {
          const nowMs = Date.now();
          const stale = [...recoverFailures.entries()].find(([, v]) => v.lockedUntil <= nowMs);
          recoverFailures.delete(stale ? stale[0] : recoverFailures.keys().next().value);
        }
        return sendJson(req, res, 401, {
          error: 'Los datos no coinciden con ningún operador registrado.',
        });
      }

      recoverFailures.delete(lockKey);
      // El número económico es público y 4 dígitos se pueden adivinar: se confirma con un código al celular
      if (verifiedRegistrationRequired()) return sendJson(req, res, 202, await startRecovery(row));
      // A new token unlinks any other device previously linked to this operator
      const driverToken = await issueDriverToken(row.id);
      return sendJson(req, res, 200, { driver: formatDriverRow(row), driverToken });
    }

    // Segundo paso de la recuperación: el código que llegó al celular registrado
    if (req.method === 'POST' && pathname === '/api/drivers/recover/confirm') {
      if (!checkRateLimit(req, 'recover-confirm', 20, 60000)) {
        return sendJson(req, res, 429, { error: 'Demasiados intentos. Espere un minuto.' });
      }
      const body = await readBody(req);
      const driverId = await confirmRecovery(body.recoveryId, body.code);
      const row = await db.prepare('SELECT * FROM drivers WHERE id = ?').get(driverId);
      if (!row) return sendJson(req, res, 404, { error: 'Operador no encontrado' });
      const driverToken = await issueDriverToken(driverId);
      return sendJson(req, res, 200, { driver: formatDriverRow(row), driverToken });
    }

    // Update existing operator profile & assigned unit details
    const editDriverMatch = pathname.match(/^\/api\/drivers\/(\d+)$/);
    if (req.method === 'PATCH' && editDriverMatch) {
      const id = Number(editDriverMatch[1]);
      const auth = await requireDriverOrGov(req, res, url, id);
      if (!auth) return;
      const existing = auth.row;

      const body = await readBody(req);
      const cleanSpace = (v) => cleanText(v, 80);
      const existingFormatted = formatDriverRow(existing);
      const hasStructuredName =
        body.firstName !== undefined ||
        body.paternalSurname !== undefined ||
        body.maternalSurname !== undefined;
      const parsedFromFull =
        !hasStructuredName && body.fullName !== undefined
          ? splitLegacyFullName(body.fullName)
          : null;
      const firstName = hasStructuredName
        ? cleanSpace(body.firstName ?? existingFormatted.firstName)
        : parsedFromFull
        ? parsedFromFull.firstName
        : existingFormatted.firstName;
      const paternalSurname = hasStructuredName
        ? cleanSpace(body.paternalSurname ?? existingFormatted.paternalSurname)
        : parsedFromFull
        ? parsedFromFull.paternalSurname
        : existingFormatted.paternalSurname;
      const maternalSurname = hasStructuredName
        ? cleanSpace(body.maternalSurname ?? existingFormatted.maternalSurname)
        : parsedFromFull
        ? parsedFromFull.maternalSurname
        : existingFormatted.maternalSurname;
      const fullName =
        [firstName, paternalSurname, maternalSurname].filter(Boolean).join(' ') ||
        cleanSpace(body.fullName ?? existing.full_name);

      const phone = cleanText(body.phone ?? existing.phone, 20);
      const licenseNumber = cleanText(body.licenseNumber ?? existing.license_number, 30).toUpperCase();
      const unitCode = cleanText(body.unitCode ?? existing.unit_code, 20).toUpperCase();
      const plate = cleanText(body.plate ?? existing.plate, 15).toUpperCase();
      const concessionaire =
        cleanText(body.concessionaire ?? existing.concessionaire, 80) || existing.concessionaire;
      const routeId = cleanText(body.routeId ?? existing.route_id, 64);
      const matchedRoute = ROUTES_BY_ID.get(routeId);
      // Una ruta que ya no está en el catálogo solo se conserva si no se cambia
      if (!matchedRoute && routeId !== existing.route_id) {
        return sendJson(req, res, 400, { error: 'Seleccione una ruta oficial válida.' });
      }
      const routeCode = matchedRoute?.code ?? existing.route_code;
      const routeName = matchedRoute?.name ?? existing.route_name;
      const accessible =
        typeof body.accessible === 'boolean' ? (body.accessible ? 1 : 0) : existing.accessible;
      const hasAc = typeof body.hasAc === 'boolean' ? (body.hasAc ? 1 : 0) : existing.has_ac;
      // Teléfono, correo y licencia verificados solo los cambia el Centro de Movilidad
      if (auth.role !== 'gov') {
        const lockedChange =
          (existing.phone_verified_at && phone !== existing.phone) ||
          (existing.license_check !== 'unchecked' && licenseNumber !== existing.license_number);
        if (lockedChange) {
          return sendJson(req, res, 403, {
            error: 'El teléfono y la licencia están verificados. Para cambiarlos comunícate con el Centro de Movilidad.',
            code: 'VERIFIED_FIELD_LOCKED',
          });
        }
      }
      const clearRamp = !accessible && Boolean(existing.ramp_requested);
      let nextOffRoute = existing.off_route ? 1 : 0;
      if (routeId !== existing.route_id) {
        if (existing.status === 'active' && matchedRoute && existing.lat !== null && existing.lng !== null) {
          const dKm = getDistanceToRouteCorridorKm([Number(existing.lat), Number(existing.lng)], matchedRoute);
          nextOffRoute = Number.isFinite(dKm) && dKm > 0.35 ? 1 : 0;
        } else {
          nextOffRoute = 0;
        }
      }

      if (hasStructuredName && (!firstName || !paternalSurname || !maternalSurname)) {
        return sendJson(req, res, 400, {
          error: 'Ingrese nombre(s), apellido paterno y apellido materno del operador.',
        });
      }
      if (!fullName || !licenseNumber || !unitCode || !plate || !routeId) {
        return sendJson(req, res, 400, {
          error: 'Complete todos los campos obligatorios del operador.',
        });
      }
      if (phone.replace(/\D/g, '').length < 7) {
        return sendJson(req, res, 400, {
          error: 'Ingrese un teléfono de contacto válido (mínimo 7 dígitos).',
        });
      }

      try {
        await db.prepare(
          `UPDATE drivers
           SET full_name = ?, first_name = ?, paternal_surname = ?, maternal_surname = ?,
               phone = ?, license_number = ?, unit_code = ?, plate = ?,
               concessionaire = ?, route_id = ?, route_code = ?, route_name = ?, accessible = ?, has_ac = ?,
               off_route = ?,
               ramp_requested = CASE WHEN ? = 1 THEN 0 ELSE ramp_requested END,
               ramp_stop_name = CASE WHEN ? = 1 THEN NULL ELSE ramp_stop_name END,
               ramp_lat = CASE WHEN ? = 1 THEN NULL ELSE ramp_lat END,
               ramp_lng = CASE WHEN ? = 1 THEN NULL ELSE ramp_lng END
           WHERE id = ?`
        ).run(
          fullName,
          firstName,
          paternalSurname,
          maternalSurname,
          phone,
          licenseNumber,
          unitCode,
          plate,
          concessionaire,
          routeId,
          routeCode,
          routeName,
          accessible,
          hasAc,
          nextOffRoute,
          clearRamp ? 1 : 0,
          clearRamp ? 1 : 0,
          clearRamp ? 1 : 0,
          clearRamp ? 1 : 0,
          id
        );
      } catch (err) {
        if (err.code === '23505') {
          return sendJson(req, res, 409, {
            error: 'Otra unidad ya tiene registrada esa licencia o número económico.',
          });
        }
        throw err;
      }

      const updated = await db.prepare('SELECT * FROM drivers WHERE id = ?').get(id);
      const driver = formatDriverRow(updated);
      const alert = await insertAlert(
        'warning',
        'Perfil Actualizado',
        `${driver.unitCode} actualizó datos de operación`,
        `Operador: ${driver.firstName} · Placas ${driver.plate}${
          driver.accessible ? ' · ♿ Con rampa' : ''
        }${driver.hasAc ? ' · ❄ Aire' : ''}`
      );
      broadcastPatch({ driver, alert });
      return sendJson(req, res, 200, { driver, alert });
    }

    // Aire acondicionado de la unidad: se cambia en cualquier momento, también en servicio
    const acMatch = pathname.match(/^\/api\/drivers\/(\d+)\/ac$/);
    if (req.method === 'PATCH' && acMatch) {
      const id = Number(acMatch[1]);
      const auth = await requireDriverOrGov(req, res, url, id);
      if (!auth) return;
      const body = await readBody(req);
      if (typeof body.hasAc !== 'boolean') {
        return sendJson(req, res, 400, { error: 'Indique si la unidad tiene aire acondicionado.' });
      }
      await db.prepare('UPDATE drivers SET has_ac = ? WHERE id = ?').run(body.hasAc ? 1 : 0, id);
      const driver = formatDriverRow(await db.prepare('SELECT * FROM drivers WHERE id = ?').get(id));
      broadcastPatch({ driver });
      return sendJson(req, res, 200, { driver });
    }

    // Real GPS telemetry update + server-side detour & bunching checks + history sampling
    const locMatch = pathname.match(/^\/api\/drivers\/(\d+)\/location$/);
    if (req.method === 'PATCH' && locMatch) {
      const id = Number(locMatch[1]);
      const auth = await requireDriverOrGov(req, res, url, id);
      if (!auth) return;
      if (!requireApproved(req, res, auth.row)) return;
      const body = await readBody(req);
      const lat = Number(body.lat);
      const lng = Number(body.lng);
      if (!isValidLatLng(lat, lng)) {
        return sendJson(req, res, 400, { error: 'Coordenadas GPS inválidas' });
      }
      const existing = auth.row;

      // Posición guardada sin señal y enviada después: va al historial con su hora real y no mueve la unidad
      // `sentMs` es la hora del teléfono al enviarla: corrige relojes adelantados o atrasados
      const sentMs = Number(body.sentMs);
      const clockSkewMs = Number.isFinite(sentMs) ? Date.now() - sentMs : 0;
      const recordedMs = Number(body.recordedMs) + clockSkewMs;
      const ageMs = Date.now() - recordedMs;
      // También si es reciente pero ya hay una posición más nueva: si no, la unidad retrocede en el mapa
      const isLate = ageMs > 20000 || recordedMs < Number(existing.last_gps_ms || 0);
      if (Number.isFinite(recordedMs) && isLate && ageMs <= 6 * 3600 * 1000) {
        const lateSpeed = Number.isFinite(body.speedKmh) ? Math.max(0, Math.min(120, body.speedKmh)) : null;
        await db.prepare(
          `INSERT INTO gps_history (driver_id, route_id, lat, lng, speed_kmh, off_route, recorded_ms)
           VALUES (?, ?, ?, ?, ?, 0, ?)`
        ).run(id, existing.route_id, lat, lng, lateSpeed, Math.round(recordedMs));
        return sendJson(req, res, 200, { ok: 1, queued: true });
      }
      if (Number.isFinite(recordedMs) && ageMs > 6 * 3600 * 1000) {
        return sendJson(req, res, 400, { error: 'Posición demasiado antigua.' });
      }

      // Fuera de turno no se guarda ni se transmite la ubicación (es la posición personal del chofer)
      if (existing.status !== 'active') {
        return sendJson(req, res, 200, { ok: 1, ignored: true, sig: 'offline' });
      }

      // Compute compass bearing automatically if client did not provide a GPS heading
      let heading =
        typeof body.heading === 'number' && Number.isFinite(body.heading)
          ? Math.round(((body.heading % 360) + 360) % 360)
          : existing.heading;
      if (
        (body.heading === null || body.heading === undefined) &&
        existing.lat !== null &&
        existing.lng !== null
      ) {
        const movedKm = getDistanceKm([Number(existing.lat), Number(existing.lng)], [lat, lng]);
        if (movedKm >= 0.015) {
          heading = computeBearingDeg([Number(existing.lat), Number(existing.lng)], [lat, lng]);
        }
      }
      const speedKmh =
        typeof body.speedKmh === 'number' && Number.isFinite(body.speedKmh)
          ? Math.max(0, Math.min(120, Math.round(body.speedKmh * 10) / 10))
          : existing.speed_kmh;
      const direction =
        body.direction === 'Vuelta' || body.direction === 'Ida'
          ? body.direction
          : existing.direction || 'Ida';

      // Server-side detour detection (> 350 m from assigned official Ida/Vuelta route polylines) — only for active units
      let offRoute = 0;
      const locAlerts = [];
      const routeObj = ROUTES_BY_ID.get(existing.route_id);
      if (existing.status === 'active' && routeObj) {
        const distToRouteKm = getDistanceToRouteCorridorKm([lat, lng], routeObj);
        if (Number.isFinite(distToRouteKm) && distToRouteKm > 0.35) {
          offRoute = 1;
          if (canEmitCooldownAlert(`detour:${id}`, 180000)) {
            await logDriverEvent('detour', existing);
            locAlerts.push(
              await insertAlert(
                'warning',
                'Desvío Real',
                `${existing.unit_code} fuera de corredor · ${existing.route_code} ${existing.route_name}`,
                `Detectada a ${Math.round(distToRouteKm * 1000)} m del trazo oficial`
              )
            );
          }
        }
      }

      const nowMs = Date.now();
      const nextSignalStatus = existing.status === 'active' ? 'ok' : 'offline';
      if (existing.status === 'active' && existing.signal_status === 'stale' && existing.last_gps_ms) {
        await logDriverEvent('signal_back', existing, (nowMs - Number(existing.last_gps_ms)) / 1000);
      }
      await db.prepare(
        `UPDATE drivers
         SET lat = ?, lng = ?, heading = ?, speed_kmh = ?, direction = ?,
             signal_status = ?, off_route = ?,
             last_gps_at = app_now(), last_gps_ms = ?
         WHERE id = ? AND status = 'active'`
      ).run(lat, lng, heading ?? null, speedKmh ?? null, direction, nextSignalStatus, offRoute, nowMs, id);

      // Sample GPS breadcrumb history every >= 25 seconds per active driver
      const prevHist = lastHistoryMs.get(id) || 0;
      if (existing.status === 'active' && nowMs - prevHist >= 25000) {
        lastHistoryMs.set(id, nowMs);
        await db.prepare(
          `INSERT INTO gps_history (driver_id, route_id, lat, lng, speed_kmh, off_route, recorded_ms)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(id, existing.route_id, lat, lng, speedKmh ?? null, offRoute, nowMs);
      }

      // Server-side real bunching detection (< 450 m to another active real unit on same route)
      if (existing.status === 'active') {
        const peers = await db
          .prepare(
            "SELECT id, unit_code, lat, lng FROM drivers WHERE status = 'active' AND route_id = ? AND id != ?"
          )
          .all(existing.route_id, id);
        for (const peer of peers) {
          if (peer.lat !== null && peer.lng !== null) {
            const dKm = getDistanceKm([lat, lng], [Number(peer.lat), Number(peer.lng)]);
            if (dKm < 0.45 && canEmitCooldownAlert(`bunch:${existing.route_id}`, 180000)) {
              await logDriverEvent('bunching', existing);
              locAlerts.push(
                await insertAlert(
                  'danger',
                  'Empalme Real',
                  `${existing.unit_code} y ${peer.unit_code} empalmadas · ${existing.route_code}`,
                  `Separación actual de ${Math.round(dKm * 1000)} m en ${existing.route_name}`
                )
              );
            }
          }
        }
      }

      const updated = await db.prepare('SELECT * FROM drivers WHERE id = ?').get(id);
      broadcastDriverLoc(updated, locAlerts);

      if (url.searchParams.get('compact') === '1' || body.compact) {
        return sendJson(req, res, 200, {
          ok: 1,
          hd: heading ?? null,
          off: Boolean(offRoute),
          sig: nextSignalStatus,
        });
      }
      return sendJson(req, res, 200, { driver: formatDriverRow(updated) });
    }

    // Driver keep-alive heartbeat (prevents active open driver app from being marked stale)
    const hbMatch = pathname.match(/^\/api\/drivers\/(\d+)\/heartbeat$/);
    if (req.method === 'PATCH' && hbMatch) {
      const id = Number(hbMatch[1]);
      const auth = await requireDriverOrGov(req, res, url, id);
      if (!auth) return;
      const existing = auth.row;
      if (existing.status === 'active') {
        const wasStale = existing.signal_status === 'stale';
        await db.prepare(
          `UPDATE drivers
           SET signal_status = 'ok', last_gps_at = app_now(), last_gps_ms = ?
           WHERE id = ?`
        ).run(Date.now(), id);
        if (wasStale) {
          if (existing.last_gps_ms) {
            await logDriverEvent('signal_back', existing, (Date.now() - Number(existing.last_gps_ms)) / 1000);
          }
          const refreshed = await db.prepare('SELECT * FROM drivers WHERE id = ?').get(id);
          if (refreshed) broadcastDriverLoc(refreshed);
        }
      }
      return sendJson(req, res, 200, { ok: 1 });
    }

    // Driver GPS Breadcrumb History
    const histMatch = pathname.match(/^\/api\/drivers\/(\d+)\/history$/);
    if (req.method === 'GET' && histMatch) {
      const id = Number(histMatch[1]);
      if (!(await requireDriverOrGov(req, res, url, id))) return;
      const points = await db
        .prepare(
          'SELECT lat, lng, speed_kmh AS "speedKmh", off_route AS "offRoute", recorded_at AS "recordedAt" FROM gps_history WHERE driver_id = ? ORDER BY recorded_ms DESC NULLS LAST, id DESC LIMIT 120'
        )
        .all(id);
      return sendJson(req, res, 200, { points });
    }

    // Driver Emergency / Auxilio Vial toggle
    const emergMatch = pathname.match(/^\/api\/drivers\/(\d+)\/emergency$/);
    if (req.method === 'PATCH' && emergMatch) {
      const id = Number(emergMatch[1]);
      const auth = await requireDriverOrGov(req, res, url, id);
      if (!auth) return;
      if (!requireApproved(req, res, auth.row)) return;
      const body = await readBody(req);
      const active = body.active ? 1 : 0;
      if (active && !auth.row.emergency_active) await logDriverEvent('sos', auth.row);
      const note = stripCoords(cleanText(body.note, 160)) || 'Auxilio vial / Emergencia en ruta';

      await db.prepare('UPDATE drivers SET emergency_active = ?, emergency_note = ? WHERE id = ?').run(
        active,
        active ? note : null,
        id
      );

      const updated = await db.prepare('SELECT * FROM drivers WHERE id = ?').get(id);
      const driver = formatDriverRow(updated);
      let alert = null;
      if (active) {
        // Los avisos son públicos: fuera de turno la posición del chofer no se escribe en ellos
        const coordText =
          driver.status === 'active' && driver.lat !== null && driver.lng !== null
            ? `GPS (${driver.lat.toFixed(4)}, ${driver.lng.toFixed(4)})`
            : 'Ubicación de ruta';
        alert = await insertAlert(
          'danger',
          'SOS Auxilio',
          `AUXILIO VIAL: ${driver.unitCode} · ${driver.routeCode} ${driver.routeName}`,
          `${note} · Operador ${driver.firstName} · ${coordText}`
        );
      } else {
        alert = await insertAlert(
          'warning',
          'SOS Cerrado',
          `${driver.unitCode} finalizó alerta de auxilio vial`,
          `Operador ${driver.firstName} reporta situación controlada`
        );
      }
      broadcastPatch({ driver, alert });
      return sendJson(req, res, 200, { driver, alert });
    }

    // Update real ramp request status on a driver unit (with passenger coordinates & assistance counter)
    const rampMatch = pathname.match(/^\/api\/drivers\/(\d+)\/ramp$/);
    if (req.method === 'PATCH' && rampMatch) {
      const id = Number(rampMatch[1]);
      const body = await readBody(req);
      const existing = await db.prepare('SELECT * FROM drivers WHERE id = ?').get(id);
      if (!existing) return sendJson(req, res, 404, { error: 'Operador no encontrado' });

      const requested = body.requested ? 1 : 0;
      // Pedir rampa no exige cuenta: se limita por IP y por teléfono para que no se use para molestar al chofer
      if (requested && (!checkRateLimit(req, 'ramp', 12, 60000) || !checkDeviceLimit(req, 'ramp', 6, 300000))) {
        return sendJson(req, res, 429, { error: 'Has pedido rampa varias veces seguidas. Intenta de nuevo en unos minutos.' });
      }
      // Passengers may request a ramp; only the operator (or admin) can confirm/clear it
      let rampAuth = null;
      if (!requested) {
        rampAuth = await requireDriverOrGov(req, res, url, id);
        if (!rampAuth) return;
      }
      if (requested) {
        if (existing.status !== 'active') {
          return sendJson(req, res, 409, {
            error: 'La unidad se encuentra fuera de turno actualmente.',
          });
        }
        if (!existing.accessible) {
          return sendJson(req, res, 400, {
            error: 'Esta unidad no cuenta con rampa de accesibilidad registrada.',
          });
        }
      }
      const stopName = body.stopName ? stripCoords(String(body.stopName).trim()).slice(0, 120) : null;
      const coords = Array.isArray(body.coords) ? body.coords : null;
      const rawLat = coords ? Number(coords[0]) : NaN;
      const rawLng = coords ? Number(coords[1]) : NaN;
      const rLat = isValidLatLng(rawLat, rawLng) ? rawLat : null;
      const rLng = isValidLatLng(rawLat, rawLng) ? rawLng : null;
      const incrementAssisted = !requested && Boolean(existing.ramp_requested) ? 1 : 0;

      await db.prepare(
        `UPDATE drivers
         SET ramp_requested = ?,
             ramp_stop_name = ?,
             ramp_lat = ?,
             ramp_lng = ?,
             ramps_assisted = ramps_assisted + ?
         WHERE id = ?`
      ).run(
        requested,
        requested ? stopName : null,
        requested ? rLat : null,
        requested ? rLng : null,
        incrementAssisted,
        id
      );
      if (requested && !existing.ramp_requested) await logDriverEvent('ramp_requested', existing);
      if (incrementAssisted) await logDriverEvent('ramp_assisted', existing);

      const updated = await db.prepare('SELECT * FROM drivers WHERE id = ?').get(id);
      const formattedDriver = formatDriverRow(updated);
      broadcastPatch({ driver: formattedDriver });
      return sendJson(req, res, 200, {
        driver: rampAuth ? formattedDriver : toPublicDriver(formattedDriver),
      });
    }

    // Toggle driver active/offline status (with real shift start timestamp & end-of-shift summary)
    const statusMatch = pathname.match(/^\/api\/drivers\/(\d+)\/status$/);
    if (req.method === 'PATCH' && statusMatch) {
      const id = Number(statusMatch[1]);
      const auth = await requireDriverOrGov(req, res, url, id);
      if (!auth) return;
      const body = await readBody(req);
      const prevRow = auth.row;
      if (body.status === 'active' && !requireApproved(req, res, prevRow)) return;

      if (body.status !== 'active' && body.status !== 'offline') {
        return sendJson(req, res, 400, { error: 'Estado de turno inválido (use active u offline).' });
      }
      const shiftRoute = body.routeId ? ROUTES_BY_ID.get(cleanText(body.routeId, 64)) : null;
      if (body.routeId && !shiftRoute) {
        return sendJson(req, res, 400, { error: 'Seleccione una ruta oficial válida.' });
      }
      const nextStatus = body.status;
      const hasCoords =
        typeof body.lat === 'number' &&
        typeof body.lng === 'number' &&
        isValidLatLng(body.lat, body.lng);
      const direction =
        body.direction === 'Vuelta' || body.direction === 'Ida' ? body.direction : 'Ida';
      const nowMs = Date.now();
      const nextSignal = nextStatus === 'active' ? 'ok' : 'offline';

      // Compute end-of-shift summary strictly from THIS shift's GPS breadcrumbs
      let summary = null;
      if (nextStatus === 'offline' && prevRow.status === 'active') {
        const startedMs = prevRow.shift_started_ms ? Number(prevRow.shift_started_ms) : nowMs;
        const durationSec = Math.max(1, Math.round((nowMs - startedMs) / 1000));
        const histRows = await db
          .prepare(
            `SELECT lat, lng FROM gps_history
             WHERE driver_id = ? AND recorded_ms IS NOT NULL AND recorded_ms >= ?
             ORDER BY recorded_ms ASC, id ASC LIMIT 5000`
          )
          .all(id, startedMs);
        // Include final live coordinate if unit moved after the last 25s breadcrumb sample
        if (prevRow.lat !== null && prevRow.lng !== null) {
          const endLat = Number(prevRow.lat);
          const endLng = Number(prevRow.lng);
          const lastSample = histRows[histRows.length - 1];
          if (
            !lastSample ||
            getDistanceKm([Number(lastSample.lat), Number(lastSample.lng)], [endLat, endLng]) > 0.015
          ) {
            histRows.push({ lat: endLat, lng: endLng });
          }
        }
        let distanceKm = 0;
        for (let i = 1; i < histRows.length; i++) {
          distanceKm += getDistanceKm(
            [Number(histRows[i - 1].lat), Number(histRows[i - 1].lng)],
            [Number(histRows[i].lat), Number(histRows[i].lng)]
          );
        }
        summary = {
          durationSec,
          distanceKm: Number(distanceKm.toFixed(1)),
          rampsAssisted: Number(prevRow.ramps_assisted || 0),
          routeName: prevRow.route_name,
          routeCode: prevRow.route_code,
          unitCode: prevRow.unit_code,
        };
      }

      const nextShiftStartMs =
        nextStatus === 'active'
          ? prevRow.status === 'active' && prevRow.shift_started_ms
            ? Number(prevRow.shift_started_ms)
            : nowMs
          : null;
      const nextRampsAssisted = nextStatus === 'active' && prevRow.status !== 'active' ? 0 : prevRow.ramps_assisted || 0;

      if (shiftRoute) {
        if (hasCoords) {
          await db.prepare(
            `UPDATE drivers
             SET status = ?, signal_status = ?, route_id = ?, route_code = ?, route_name = ?,
                 direction = ?, lat = ?, lng = ?, off_route = 0,
                 shift_started_ms = ?, ramps_assisted = ?,
                 last_gps_at = app_now(), last_gps_ms = ?,
                 ramp_requested = CASE WHEN ? = 'offline' THEN 0 ELSE ramp_requested END,
                 ramp_stop_name = CASE WHEN ? = 'offline' THEN NULL ELSE ramp_stop_name END,
                 ramp_lat = CASE WHEN ? = 'offline' THEN NULL ELSE ramp_lat END,
                 ramp_lng = CASE WHEN ? = 'offline' THEN NULL ELSE ramp_lng END,
                 emergency_active = CASE WHEN ? = 'offline' THEN 0 ELSE emergency_active END,
                 emergency_note = CASE WHEN ? = 'offline' THEN NULL ELSE emergency_note END
             WHERE id = ?`
          ).run(
            nextStatus,
            nextSignal,
            shiftRoute.id,
            shiftRoute.code,
            shiftRoute.name,
            direction,
            body.lat,
            body.lng,
            nextShiftStartMs,
            nextRampsAssisted,
            nowMs,
            nextStatus,
            nextStatus,
            nextStatus,
            nextStatus,
            nextStatus,
            nextStatus,
            id
          );
        } else {
          await db.prepare(
            `UPDATE drivers
             SET status = ?, signal_status = ?, route_id = ?, route_code = ?, route_name = ?,
                 direction = ?, off_route = CASE WHEN ? = 'offline' THEN 0 ELSE off_route END,
                 shift_started_ms = ?, ramps_assisted = ?, last_gps_ms = ?,
                 ramp_requested = CASE WHEN ? = 'offline' THEN 0 ELSE ramp_requested END,
                 ramp_stop_name = CASE WHEN ? = 'offline' THEN NULL ELSE ramp_stop_name END,
                 ramp_lat = CASE WHEN ? = 'offline' THEN NULL ELSE ramp_lat END,
                 ramp_lng = CASE WHEN ? = 'offline' THEN NULL ELSE ramp_lng END,
                 emergency_active = CASE WHEN ? = 'offline' THEN 0 ELSE emergency_active END,
                 emergency_note = CASE WHEN ? = 'offline' THEN NULL ELSE emergency_note END
             WHERE id = ?`
          ).run(
            nextStatus,
            nextSignal,
            shiftRoute.id,
            shiftRoute.code,
            shiftRoute.name,
            direction,
            nextStatus,
            nextShiftStartMs,
            nextRampsAssisted,
            nowMs,
            nextStatus,
            nextStatus,
            nextStatus,
            nextStatus,
            nextStatus,
            nextStatus,
            id
          );
        }
      } else if (hasCoords) {
        await db.prepare(
          `UPDATE drivers
           SET status = ?, signal_status = ?, lat = ?, lng = ?, off_route = 0,
               shift_started_ms = ?, ramps_assisted = ?,
               last_gps_at = app_now(), last_gps_ms = ?,
               ramp_requested = CASE WHEN ? = 'offline' THEN 0 ELSE ramp_requested END,
               ramp_stop_name = CASE WHEN ? = 'offline' THEN NULL ELSE ramp_stop_name END,
               ramp_lat = CASE WHEN ? = 'offline' THEN NULL ELSE ramp_lat END,
               ramp_lng = CASE WHEN ? = 'offline' THEN NULL ELSE ramp_lng END,
               emergency_active = CASE WHEN ? = 'offline' THEN 0 ELSE emergency_active END,
               emergency_note = CASE WHEN ? = 'offline' THEN NULL ELSE emergency_note END
           WHERE id = ?`
        ).run(
          nextStatus,
          nextSignal,
          body.lat,
          body.lng,
          nextShiftStartMs,
          nextRampsAssisted,
          nowMs,
          nextStatus,
          nextStatus,
          nextStatus,
          nextStatus,
          nextStatus,
          nextStatus,
          id
        );
      } else {
        await db.prepare(
          `UPDATE drivers
           SET status = ?, signal_status = ?,
               off_route = CASE WHEN ? = 'offline' THEN 0 ELSE off_route END,
               shift_started_ms = ?, ramps_assisted = ?, last_gps_ms = ?,
               ramp_requested = CASE WHEN ? = 'offline' THEN 0 ELSE ramp_requested END,
               ramp_stop_name = CASE WHEN ? = 'offline' THEN NULL ELSE ramp_stop_name END,
               ramp_lat = CASE WHEN ? = 'offline' THEN NULL ELSE ramp_lat END,
               ramp_lng = CASE WHEN ? = 'offline' THEN NULL ELSE ramp_lng END,
               emergency_active = CASE WHEN ? = 'offline' THEN 0 ELSE emergency_active END,
               emergency_note = CASE WHEN ? = 'offline' THEN NULL ELSE emergency_note END
           WHERE id = ?`
        ).run(
          nextStatus,
          nextSignal,
          nextStatus,
          nextShiftStartMs,
          nextRampsAssisted,
          nowMs,
          nextStatus,
          nextStatus,
          nextStatus,
          nextStatus,
          nextStatus,
          nextStatus,
          id
        );
      }

      const updated = await db.prepare('SELECT * FROM drivers WHERE id = ?').get(id);
      // Seed initial shift breadcrumb so short/first legs count accurately in end-of-shift km
      if (nextStatus === 'active' && prevRow.status !== 'active' && updated.lat !== null && updated.lng !== null) {
        lastHistoryMs.set(id, nowMs);
        await db.prepare(
          `INSERT INTO gps_history (driver_id, route_id, lat, lng, speed_kmh, off_route, recorded_ms)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(id, updated.route_id, Number(updated.lat), Number(updated.lng), 0, updated.off_route ? 1 : 0, nowMs);
      }
      const driver = formatDriverRow(updated);
      const alert = await insertAlert(
        nextStatus === 'active' ? 'accessibility' : 'warning',
        nextStatus === 'active' ? 'En Ruta' : 'Fuera de Turno',
        nextStatus === 'active'
          ? `${driver.unitCode} inició jornada · ${driver.routeCode} ${driver.routeName}`
          : `${driver.unitCode} finalizó jornada`,
        `Operador: ${driver.firstName}`
      );

      broadcastPatch({ driver, alert });
      return sendJson(req, res, 200, { driver, alert, summary });
    }

    // Aprobar o rechazar un registro (solo administrador)
    const approvalMatch = pathname.match(/^\/api\/drivers\/(\d+)\/approval$/);
    if (req.method === 'PATCH' && approvalMatch) {
      if (!(await requireGovAuth(req, res, url))) return;
      const id = Number(approvalMatch[1]);
      const body = await readBody(req);
      if (body.approval !== 'approved' && body.approval !== 'rejected') {
        return sendJson(req, res, 400, { error: 'Indique approved o rejected.' });
      }
      const existing = await db.prepare('SELECT * FROM drivers WHERE id = ?').get(id);
      if (!existing) return sendJson(req, res, 404, { error: 'Operador no encontrado' });
      await db.prepare('UPDATE drivers SET approval = ? WHERE id = ?').run(body.approval, id);
      if (body.approval === 'rejected') {
        await db.prepare(
          "UPDATE drivers SET status = 'offline', signal_status = 'offline', shift_started_ms = NULL, off_route = 0, ramp_requested = 0, ramp_stop_name = NULL, ramp_lat = NULL, ramp_lng = NULL, emergency_active = 0, emergency_note = NULL WHERE id = ?"
        ).run(id);
      }
      const driver = formatDriverRow(await db.prepare('SELECT * FROM drivers WHERE id = ?').get(id));
      const alert = await insertAlert(
        'warning',
        body.approval === 'approved' ? 'Aprobado' : 'Rechazado',
        `Registro ${body.approval === 'approved' ? 'aprobado' : 'rechazado'}: ${driver.unitCode}`,
        `Operador: ${driver.firstName}`
      );
      broadcastPatch({ driver, alert });
      return sendJson(req, res, 200, { driver, alert });
    }

    // Delete driver (Government Auth required)
    const deleteMatch = pathname.match(/^\/api\/drivers\/(\d+)$/);
    if (req.method === 'DELETE' && deleteMatch) {
      if (!(await requireGovAuth(req, res, url))) return;
      const id = Number(deleteMatch[1]);
      const existing = await db.prepare('SELECT * FROM drivers WHERE id = ?').get(id);
      if (!existing) return sendJson(req, res, 404, { error: 'Operador no encontrado' });
      await db.prepare('DELETE FROM drivers WHERE id = ?').run(id);
      await db.prepare('DELETE FROM gps_history WHERE driver_id = ?').run(id);
      lastHistoryMs.delete(id);
      lastLocBroadcastMs.delete(id);
      alertCooldowns.delete(`detour:${id}`);
      broadcastPatch({ deletedDriverId: id });
      return sendJson(req, res, 200, { deletedId: id });
    }

    // ============================================================
    // HOTSPOTS & OFFICIAL STOPS
    // ============================================================
    if (req.method === 'POST' && pathname === '/api/hotspots/report') {
      if (!checkRateLimit(req, 'hotspot-report', 10, 60000)) {
        return sendJson(req, res, 429, {
          error: 'Has enviado varios reportes seguidos. Intenta de nuevo en un minuto.',
        });
      }
      const body = await readBody(req);
      const stopName = stripCoords(String(body.stopName || SHARED_POINT_LABEL))
        .replace(/^★\s*Parada Oficial:\s*/i, '')
        .trim()
        .slice(0, 120);
      const routeId = cleanText(body.routeId, 64);
      if (!routeId || !ROUTES_BY_ID.has(routeId)) {
        return sendJson(req, res, 400, { error: 'Debe indicar una ruta válida.' });
      }
      const routeName = cleanText(body.routeName, 80);
      const rawCoords = Array.isArray(body.coords) ? body.coords : null;
      const lat = rawCoords ? Number(rawCoords[0]) : NaN;
      const lng = rawCoords ? Number(rawCoords[1]) : NaN;
      if (!isValidLatLng(lat, lng)) {
        return sendJson(req, res, 400, { error: 'Coordenadas inválidas para el punto de espera.' });
      }
      if (getDistanceKm(CULIACAN_CENTER_COORDS, [lat, lng]) > 45) {
        return sendJson(req, res, 400, { error: 'El punto de espera debe estar en Culiacán.' });
      }
      const peakHour = cleanText(body.peakHour, 24) || 'En vivo';

      // Un mismo teléfono no suma dos veces el mismo punto en 10 minutos
      const deviceKey = getDeviceKey(req);
      const mine = (recentWaitingReports.get(deviceKey) || []).filter((r) => Date.now() - r.at < 600000);
      const repeated = mine.find((r) => r.routeId === routeId && getDistanceKm(r.coords, [lat, lng]) <= 0.15);
      if (repeated) {
        const row = await db.prepare('SELECT * FROM strategic_stops WHERE id = ?').get(repeated.stopId);
        if (row) return sendJson(req, res, 200, { hotspot: formatStopRow(row), alert: null, duplicate: true });
      }
      if (!checkDeviceLimit(req, 'waiting', 4, 600000)) {
        return sendJson(req, res, 429, { error: 'Has enviado varios reportes seguidos. Intenta más tarde.' });
      }

      // Cluster demand reports within <= 80 m (or exact name) on the same route so real GPS users aggregate properly
      const sameRouteProposals = await db
        .prepare("SELECT * FROM strategic_stops WHERE route_id = ? AND status = 'proposed'")
        .all(routeId);
      const existing = sameRouteProposals.find(
        (row) =>
          // El nombre genérico no identifica un lugar: esos puntos solo se agrupan por cercanía
          (stopName !== SHARED_POINT_LABEL && row.name === stopName) ||
          getDistanceKm([Number(row.lat), Number(row.lng)], [lat, lng]) <= 0.08
      );

      // Cambiar el identificador del teléfono no infla la demanda: la misma conexión suma hasta 5 en un punto
      const ipKey = existing ? `${getClientIp(req)}|${existing.id}` : null;
      const fromIp = (waitingByIp.get(ipKey) || []).filter((ts) => Date.now() - ts < 600000);
      if (existing && fromIp.length >= WAITING_PER_IP_AND_STOP) {
        return sendJson(req, res, 200, { hotspot: formatStopRow(existing), alert: null, duplicate: true });
      }

      let stopRow;
      if (existing) {
        await db.prepare(
          `UPDATE strategic_stops
           SET waiting_count = waiting_count + 1, updated_at = app_now()
           WHERE id = ?`
        ).run(existing.id);
        stopRow = await db.prepare('SELECT * FROM strategic_stops WHERE id = ?').get(existing.id);
      } else {
        const newId = `hs-real-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
        await db.prepare(
          `INSERT INTO strategic_stops (id, name, route_id, route_ids, lat, lng, waiting_count, peak_hour, status)
           VALUES (?, ?, ?, ?, ?, ?, 1, ?, 'proposed')`
        ).run(newId, stopName, routeId, JSON.stringify([routeId]), lat, lng, peakHour);
        stopRow = await db.prepare('SELECT * FROM strategic_stops WHERE id = ?').get(newId);
      }

      const alert = await insertAlert(
        'warning',
        'Demanda',
        `Solicitud de parada en ${stopName}`,
        `Ruta ${routeName || routeId} · Registrado en Mapa de Calor`,
        false
      );
      await logEvent('demand', routeId);
      if (recentWaitingReports.size > 2000) recentWaitingReports.delete(recentWaitingReports.keys().next().value);
      if (waitingByIp.size > 2000) waitingByIp.delete(waitingByIp.keys().next().value);
      waitingByIp.set(`${getClientIp(req)}|${stopRow.id}`, [...fromIp, Date.now()]);
      recentWaitingReports.set(deviceKey, [...mine, { routeId, coords: [lat, lng], at: Date.now(), stopId: stopRow.id }]);

      const hotspot = formatStopRow(stopRow);
      broadcastPatch({ hotspot, alert });
      return sendJson(req, res, 201, { hotspot, alert });
    }

    // Create an official stop directly assigned by Government (Auth required)
    if (req.method === 'POST' && pathname === '/api/hotspots/official') {
      if (!(await requireGovAuth(req, res, url))) return;
      const body = await readBody(req);
      const name = cleanText(body.name, 120);
      const rawRouteIds = knownRouteIds(body.routeIds);
      const fallbackRouteId = knownRouteIds([body.routeId])[0] || 'all';
      const routeIds = rawRouteIds.length > 0 ? rawRouteIds : [fallbackRouteId];
      const primaryRouteId = routeIds.length === 1 ? routeIds[0] : 'multi';
      const routeSummary = cleanText(body.routeSummary || body.routeName, 200) || 'Red Urbana';
      const coords = Array.isArray(body.coords) ? body.coords : null;
      const lat = coords ? Number(coords[0]) : NaN;
      const lng = coords ? Number(coords[1]) : NaN;

      if (!name || !isValidLatLng(lat, lng)) {
        return sendJson(req, res, 400, {
          error: 'Indique el nombre y seleccione una ubicación válida en el mapa.',
        });
      }

      const newId = `stop-of-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
      await db.prepare(
        `INSERT INTO strategic_stops (id, name, route_id, route_ids, lat, lng, waiting_count, peak_hour, status)
         VALUES (?, ?, ?, ?, ?, ?, 0, 'Parada oficial', 'approved')`
      ).run(newId, name, primaryRouteId, JSON.stringify(routeIds), lat, lng);

      const stopRow = await db.prepare('SELECT * FROM strategic_stops WHERE id = ?').get(newId);
      const alert = await insertAlert(
        'accessibility',
        'Parada Oficial',
        `Nueva parada oficial: ${name}`,
        `${routeSummary} · Publicada en el mapa`
      );

      const hotspot = formatStopRow(stopRow);
      broadcastPatch({ hotspot, alert });
      return sendJson(req, res, 201, { hotspot, alert });
    }

    // Approve strategic stop (Auth required)
    const approveMatch = pathname.match(/^\/api\/hotspots\/([^/]+)\/approve$/);
    if (req.method === 'PATCH' && approveMatch) {
      if (!(await requireGovAuth(req, res, url))) return;
      const stopId = safeDecodeParam(approveMatch[1]);
      if (!stopId) return sendJson(req, res, 400, { error: 'ID de parada inválido' });
      const existing = await db.prepare('SELECT * FROM strategic_stops WHERE id = ?').get(stopId);
      if (!existing) return sendJson(req, res, 404, { error: 'Parada no encontrada' });

      await db.prepare(
        `UPDATE strategic_stops SET status = 'approved', updated_at = app_now() WHERE id = ?`
      ).run(stopId);
      const updated = await db.prepare('SELECT * FROM strategic_stops WHERE id = ?').get(stopId);
      const alert = await insertAlert(
        'warning',
        'Parada Oficial',
        `Parada aprobada: ${updated.name}`,
        'Aprobada e integrada al padrón oficial de movilidad'
      );

      const hotspot = formatStopRow(updated);
      broadcastPatch({ hotspot, alert });
      return sendJson(req, res, 200, { hotspot, alert });
    }

    // Edit existing official stop (name & assigned routes) — Auth required
    const editStopMatch = pathname.match(/^\/api\/hotspots\/([^/]+)$/);
    if (req.method === 'PATCH' && editStopMatch) {
      if (!(await requireGovAuth(req, res, url))) return;
      const stopId = safeDecodeParam(editStopMatch[1]);
      if (!stopId) return sendJson(req, res, 400, { error: 'ID de parada inválido' });
      const existing = await db.prepare('SELECT * FROM strategic_stops WHERE id = ?').get(stopId);
      if (!existing) return sendJson(req, res, 404, { error: 'Parada no encontrada' });

      const body = await readBody(req);
      const name = cleanText(body.name || existing.name, 120);
      if (!name) return sendJson(req, res, 400, { error: 'El nombre de la parada es obligatorio.' });

      const rawRouteIds = knownRouteIds(body.routeIds);
      const nextRouteIds =
        rawRouteIds.length > 0
          ? rawRouteIds
          : formatStopRow(existing).routeIds;
      const primaryRouteId = nextRouteIds.length === 1 ? nextRouteIds[0] : 'multi';

      await db.prepare(
        `UPDATE strategic_stops
         SET name = ?, route_id = ?, route_ids = ?, updated_at = app_now()
         WHERE id = ?`
      ).run(name, primaryRouteId, JSON.stringify(nextRouteIds), stopId);

      const updated = await db.prepare('SELECT * FROM strategic_stops WHERE id = ?').get(stopId);
      const alert = await insertAlert(
        'accessibility',
        'Parada Actualizada',
        `Parada editada: ${name}`,
        `${
          nextRouteIds.includes('all') ? 'Todas las rutas' : `${nextRouteIds.length} rutas asignadas`
        }`
      );

      const hotspot = formatStopRow(updated);
      broadcastPatch({ hotspot, alert });
      return sendJson(req, res, 200, { hotspot, alert });
    }

    // Reject / deny / delete strategic stop (Auth required)
    const rejectStopMatch = pathname.match(/^\/api\/hotspots\/([^/]+)$/);
    if (req.method === 'DELETE' && rejectStopMatch) {
      if (!(await requireGovAuth(req, res, url))) return;
      const stopId = safeDecodeParam(rejectStopMatch[1]);
      if (!stopId) return sendJson(req, res, 400, { error: 'ID de parada inválido' });
      const existing = await db.prepare('SELECT * FROM strategic_stops WHERE id = ?').get(stopId);
      if (!existing) return sendJson(req, res, 404, { error: 'Parada no encontrada' });

      await db.prepare('DELETE FROM strategic_stops WHERE id = ?').run(stopId);
      const alert = await insertAlert(
        'danger',
        existing.status === 'approved' ? 'Parada Eliminada' : 'Parada Denegada',
        existing.status === 'approved'
          ? `Parada oficial eliminada: ${existing.name}`
          : `Propuesta de parada denegada: ${existing.name}`,
        'Acción registrada por el Panel de Administración'
      );

      broadcastPatch({ deletedHotspotId: stopId, alert });
      return sendJson(req, res, 200, { deletedId: stopId, alert });
    }

    // Save live alert
    if (req.method === 'POST' && pathname === '/api/alerts') {
      if (!checkRateLimit(req, 'alerts', 20, 60000)) {
        return sendJson(req, res, 429, { error: 'Demasiados avisos enviados en un minuto.' });
      }
      const body = await readBody(req);
      const clean = (v, fallback, max) =>
        String(v ?? fallback)
          .replace(/[\u0000-\u001f\u007f]/g, ' ')
          .trim()
          .slice(0, max) || fallback;
      const rawType = String(body.type || 'warning');
      const type = /^[a-z]{1,20}$/.test(rawType) ? rawType : 'warning';
      const badge = clean(body.badge, 'Aviso', 24);
      const title = stripCoords(clean(body.title, 'Aviso de operación', 140));
      const detail = stripCoords(clean(body.detail, '', 300));
      // Verificado solo si lo manda un operador aprobado con su token o el panel
      const driverId = Number(req.headers['x-driver-id']);
      const driverRow = driverId ? await db.prepare('SELECT * FROM drivers WHERE id = ?').get(driverId) : null;
      const verified = Boolean(
        (await getSessionFromReq(req, url)) ||
          (driverRow && driverRow.approval === 'approved' && hasValidDriverToken(req, driverRow))
      );
      if (!verified) {
        const repeated = await db
          .prepare(
            "SELECT * FROM alerts WHERE verified = 0 AND title = ? AND detail = ? AND created_at >= to_char(localtimestamp(0) - interval '10 minutes', 'YYYY-MM-DD HH24:MI:SS') ORDER BY id DESC LIMIT 1"
          )
          .get(title, detail);
        if (repeated) return sendJson(req, res, 200, { alert: formatAlertRow(repeated), duplicate: true });
        if (!checkDeviceLimit(req, 'alerts', 8, 600000)) {
          return sendJson(req, res, 429, { error: 'Demasiados avisos desde este teléfono. Intente más tarde.' });
        }
      }
      const alert = await insertAlert(type, badge, title, detail, verified);
      broadcastPatch({ alert });
      return sendJson(req, res, 201, { alert });
    }

    // Serve compiled frontend static assets & SPA shell for non-API requests
    if ((req.method === 'GET' || req.method === 'HEAD') && !pathname.startsWith('/api/')) {
      if (serveStaticDist(req, res, pathname)) return;
    }

    return sendJson(req, res, 404, { error: 'Ruta de API no encontrada' });
  } catch (err) {
    // Con la respuesta ya empezada (tiempo real) no se puede contestar otra cosa: se corta y el cliente reintenta
    if (res.headersSent) {
      console.error('[API Error]', err);
      return res.destroy();
    }
    // PostgreSQL rechaza números fuera de rango (22003), mal formados (22P02) o textos con bytes nulos (22021)
    if (['22003', '22P02', '22021'].includes(err?.code)) {
      return sendJson(req, res, 400, { error: 'Solicitud no válida' });
    }
    const statusCode =
      Number.isInteger(err?.statusCode) && err.statusCode >= 400 && err.statusCode < 600
        ? err.statusCode
        : 500;
    if (statusCode >= 500) {
      console.error('[API Error]', err);
    }
    // Los errores internos (SQL, red) no se muestran al cliente; quedan en el registro del servidor
    const known = Number.isInteger(err?.statusCode);
    return sendJson(req, res, statusCode, {
      error: statusCode >= 500 && !known ? 'Error interno del servidor' : err.message || 'Solicitud no válida',
      ...(known && err.code ? { code: err.code, ...(err.extra || {}) } : {}),
    });
  }
});

server.listen(PORT, () => {
  console.log(`Enlace Culiacán API corriendo en http://localhost:${PORT}`);
  console.log(`Base de datos: ${describeConnection()}`);
  console.log(`Ruteo por calles: ${ruteo.config.motor === 'valhalla' ? `motor propio (${ruteo.config.url})` : 'servicio público'}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close();
    closeDb().finally(() => process.exit(0));
  });
}
