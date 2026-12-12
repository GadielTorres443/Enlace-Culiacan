import { getDistanceKm, projectPointOnRoute } from '../data/culiacanRoutes';

// Un desvío de ruta = tramo cerrado (rojo) + trayecto alterno. Estos auxiliares los comparten las tres apps.

export const DEMO_DETOUR_PREFIX = 'demo-detour-';
export const isDemoDetour = (detour) => String(detour?.id || '').startsWith(DEMO_DETOUR_PREFIX);

// off = desactivado · scheduled = aún no empieza · expired = ya terminó · active = en vigor
export function detourStatus(detour, now = Date.now()) {
  if (!detour.active) return 'off';
  if (detour.startsAtMs && now < detour.startsAtMs) return 'scheduled';
  if (detour.endsAtMs && now >= detour.endsAtMs) return 'expired';
  return 'active';
}

export const STATUS_LABEL = {
  active: 'En vigor',
  scheduled: 'Programado',
  expired: 'Terminado',
  off: 'Desactivado',
};

// Cambia cuando el desvío cambia (la versión sube en cada edición): las apps avisan solo de lo nuevo
export const detourKey = (detour) => `${detour.id}:${detour.version}`;

export const activeDetours = (detours, routeId) =>
  (detours || []).filter((d) => d.status === 'active' && (!routeId || d.routeId === routeId));

const formatMoment = (ms) =>
  new Date(ms).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export function formatDetourWindow(detour) {
  if (detour.startsAtMs && detour.endsAtMs) return `${formatMoment(detour.startsAtMs)} a ${formatMoment(detour.endsAtMs)}`;
  if (detour.endsAtMs) return `Hasta ${formatMoment(detour.endsAtMs)}`;
  if (detour.startsAtMs) return `Desde ${formatMoment(detour.startsAtMs)}`;
  return 'Sin fecha de fin';
}

// Valor de <input type="datetime-local"> (hora local del navegador) <-> milisegundos UNIX
export function msToLocalInput(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export function localInputToMs(value) {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

const polylineKm = (pts) => pts.slice(1).reduce((km, p, i) => km + getDistanceKm(pts[i], p), 0);

// Sub-trazo de la ruta entre dos puntos cualquiera (se pegan al trazo). Devuelve null si no hay tramo.
export function extractRouteSegment(polyline, pointA, pointB) {
  if (!Array.isArray(polyline) || polyline.length < 2) return null;
  let a = projectPointOnRoute(pointA, polyline);
  let b = projectPointOnRoute(pointB, polyline);
  if (a.alongKm > b.alongKm) [a, b] = [b, a];
  if (b.alongKm - a.alongKm < 0.03) return null; // menos de 30 m no es un tramo
  const out = [a.snappedCoords];
  let walked = 0;
  for (let i = 1; i < polyline.length; i++) {
    walked += getDistanceKm(polyline[i - 1], polyline[i]);
    if (walked > a.alongKm && walked < b.alongKm) out.push(polyline[i]);
  }
  out.push(b.snappedCoords);
  return out;
}

export const segmentKm = (segment) => Number(polylineKm(segment).toFixed(2));

// Ejemplo del Modo DEMO: cierra un tramo de la ruta y lo rodea desplazado unas calles al lado
export function buildSampleDetour(route, { n = 1, minutesAgo = 0 } = {}) {
  const path = route?.ida?.length > 3 ? route.ida : route?.waypoints;
  if (!path || path.length < 8) return null;
  const from = Math.floor(path.length * (n === 1 ? 0.3 : 0.62));
  // Cierre de cerca de 1 km sobre el trazo
  const closed = [path[from]];
  let km = 0;
  for (let i = from + 1; i < path.length && km < 1; i++) {
    km += getDistanceKm(path[i - 1], path[i]);
    closed.push(path[i]);
  }
  if (closed.length < 3) return null;
  const shift = [0.0035, 0.0035];
  const first = closed[0];
  const last = closed[closed.length - 1];
  const detour = [first, ...closed.slice(1, -1).map(([lat, lng]) => [lat + shift[0], lng + shift[1]]), last];
  return {
    id: `${DEMO_DETOUR_PREFIX}${n}`,
    routeId: route.id,
    direction: 'ida',
    reason: n === 1 ? 'Obra en la calle (ejemplo del Modo DEMO)' : 'Evento en la vía (ejemplo del Modo DEMO)',
    closed,
    detour,
    startsAtMs: null,
    endsAtMs: Date.now() + 6 * 3600 * 1000 - minutesAgo * 60000,
    active: true,
    status: 'active',
    version: 1,
  };
}
