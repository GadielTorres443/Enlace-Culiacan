import officialRoutes from './officialRoutes.json';

export const CULIACAN_CENTER = [24.8068, -107.396];

export function normalizeText(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function isValidCoords(coords) {
  return (
    Array.isArray(coords) &&
    coords.length === 2 &&
    Number.isFinite(Number(coords[0])) &&
    Number.isFinite(Number(coords[1]))
  );
}

// All 47 official Culiacán GTFS routes sorted naturally A -> Z (es-MX)
export const ROUTES = [...officialRoutes]
  .map((r) => ({ ...r }))
  .sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base', numeric: true }));

const ORIGINAL_ROUTE_GEOMETRIES = new Map(
  ROUTES.map((r) => [
    r.id,
    {
      ida: r.ida,
      vuelta: r.vuelta,
      waypoints: r.waypoints,
      kmIda: r.kmIda,
    },
  ])
);

export function getOriginalRouteGeometry(routeId) {
  const orig = ORIGINAL_ROUTE_GEOMETRIES.get(routeId);
  return orig ? { ...orig } : null;
}

export function applyRouteOverrides(overrides = []) {
  const byId = new Map(
    (Array.isArray(overrides) ? overrides : [])
      .filter((ov) => ov && ov.routeId)
      .map((ov) => [ov.routeId, ov])
  );
  for (const r of ROUTES) {
    const orig = ORIGINAL_ROUTE_GEOMETRIES.get(r.id);
    if (!orig) continue;
    const ov = byId.get(r.id);
    if (ov && Array.isArray(ov.ida) && ov.ida.length >= 2) {
      r.ida = ov.ida;
      r.vuelta = Array.isArray(ov.vuelta) ? ov.vuelta : orig.vuelta;
      r.waypoints =
        Array.isArray(ov.waypoints) && ov.waypoints.length >= 2
          ? ov.waypoints
          : ov.vuelta?.length >= 2
          ? [...ov.ida, ...ov.vuelta]
          : [...ov.ida];
      r.kmIda = Number.isFinite(ov.kmIda) && ov.kmIda > 0 ? ov.kmIda : orig.kmIda;
      r.isRemapped = true;
      r.remappedAt = ov.updatedAt || null;
    } else {
      r.ida = orig.ida;
      r.vuelta = orig.vuelta;
      r.waypoints = orig.waypoints;
      r.kmIda = orig.kmIda;
      r.isRemapped = false;
      r.remappedAt = null;
    }
  }
  cachedTransferGraph = null;
}

export const DEFAULT_ROUTE_ID =
  ROUTES.find((r) => r.code === 'R009')?.id || ROUTES[0]?.id;

// Comprehensive Culiacán catalog (Universities, Malls, Hospitals, Parks, Gov, Neighborhoods)
export const CULIACAN_LANDMARKS = [
  // Universidades y Escuelas
  { id: 'lm-cu', name: 'Ciudad Universitaria (UAS)', zone: 'Universitaria', coords: [24.8287, -107.3798], kind: 'Educación' },
  { id: 'lm-uadeo', name: 'Campus UAdeO / Blvd. Lola Beltrán', zone: 'Pradera Dorada', coords: [24.8069, -107.4311], kind: 'Educación' },
  { id: 'lm-itc', name: 'Tecnológico de Culiacán (ITC)', zone: 'Guadalupe', coords: [24.7885, -107.3984], kind: 'Educación' },
  { id: 'lm-itesm', name: 'Tec de Monterrey Campus Sinaloa', zone: 'Desarrollo Urbano Tres Ríos', coords: [24.8266, -107.4081], kind: 'Educación' },
  { id: 'lm-prepa-zapata', name: 'Preparatoria Emiliano Zapata (UAS)', zone: 'Centro Sinaloa', coords: [24.7978, -107.4006], kind: 'Educación' },
  { id: 'lm-prepa-central', name: 'Preparatoria Central Diurna (UAS)', zone: 'Centro', coords: [24.8064, -107.3935], kind: 'Educación' },
  { id: 'lm-uas-med', name: 'Facultad de Medicina UAS', zone: 'Los Pinos', coords: [24.7966, -107.3818], kind: 'Educación' },
  { id: 'lm-cbtis224', name: 'CBTis 224', zone: 'Rosales / Guadalupe', coords: [24.7848, -107.3932], kind: 'Educación' },
  { id: 'lm-cobaes26', name: 'COBAES 26', zone: 'Las Quintas', coords: [24.8065, -107.3752], kind: 'Educación' },

  // Plazas y Centros Comerciales
  { id: 'lm-forum', name: 'Fórum Culiacán / Tres Ríos', zone: 'Desarrollo Urbano Tres Ríos', coords: [24.8127, -107.4024], kind: 'Plaza' },
  { id: 'lm-explanada', name: 'Plaza Explanada Culiacán', zone: 'Blvd. Jesús Kumate / Barrancos', coords: [24.7654, -107.4258], kind: 'Plaza' },
  { id: 'lm-sendero', name: 'Plaza Sendero Culiacán', zone: 'Blvd. José Limón / Humaya', coords: [24.8321, -107.4192], kind: 'Plaza' },
  { id: 'lm-ceiba', name: 'Plaza Ceiba', zone: 'Tres Ríos', coords: [24.8165, -107.4046], kind: 'Plaza' },
  { id: 'lm-sanmiguel', name: 'Galerías San Miguel', zone: 'Av. Álvaro Obregón Sur', coords: [24.7809, -107.3911], kind: 'Plaza' },
  { id: 'lm-fiesta', name: 'Plaza Fiesta', zone: 'Centro Sinaloa', coords: [24.7961, -107.4018], kind: 'Plaza' },
  { id: 'lm-zapata', name: 'Ley del Valle / Blvd. Zapata', zone: 'El Vallado', coords: [24.7974, -107.4129], kind: 'Plaza' },
  { id: 'lm-costco', name: 'Costco / Blvd. Pedro Infante', zone: 'Recursos Hidráulicos', coords: [24.8012, -107.4241], kind: 'Plaza' },
  { id: 'lm-cuatro-rios', name: 'Plaza Cuatro Ríos', zone: 'Tres Ríos', coords: [24.8147, -107.4001], kind: 'Plaza' },
  { id: 'lm-abastos', name: 'Mercado de Abastos', zone: 'Calz. Heroico Colegio Militar', coords: [24.7646, -107.3782], kind: 'Comercio' },

  // Hospitales y Salud
  { id: 'lm-hgeneral', name: 'Hospital General de Culiacán', zone: 'Aldama / Los Pinos', coords: [24.7932, -107.3812], kind: 'Salud' },
  { id: 'lm-imss', name: 'Hospital Regional IMSS #1', zone: 'Francisco Zarco', coords: [24.8034, -107.3837], kind: 'Salud' },
  { id: 'lm-issste', name: 'Hospital ISSSTE Culiacán', zone: 'Calz. H. Colegio Militar', coords: [24.7897, -107.3849], kind: 'Salud' },
  { id: 'lm-pediatrico', name: 'Hospital Pediátrico de Sinaloa', zone: 'Jorge Almada', coords: [24.8037, -107.4012], kind: 'Salud' },
  { id: 'lm-angeles', name: 'Hospital Ángeles Culiacán', zone: 'Blvd. Alfonso G. Calderón', coords: [24.8112, -107.4106], kind: 'Salud' },
  { id: 'lm-cruzroja', name: 'Cruz Roja Culiacán', zone: 'Blvd. Gabriel Leyva Solano', coords: [24.8053, -107.3924], kind: 'Salud' },
  { id: 'lm-imss36', name: 'Clínica IMSS 36 (Humaya)', zone: 'Infonavit Humaya', coords: [24.8261, -107.4148], kind: 'Salud' },
  { id: 'lm-imss46', name: 'Clínica IMSS 46 (Cañadas)', zone: 'Infonavit Cañadas', coords: [24.7824, -107.4057], kind: 'Salud' },

  // Centro, Transporte, Gobierno, Parques y Deportes
  { id: 'lm-catedral', name: 'Catedral / Zona Centro', zone: 'Centro', coords: [24.8091, -107.3941], kind: 'Centro' },
  { id: 'lm-garmendia', name: 'Mercado Garmendia', zone: 'Centro', coords: [24.8075, -107.3958], kind: 'Centro' },
  { id: 'lm-palacio', name: 'Palacio de Gobierno de Sinaloa', zone: 'Centro Sinaloa', coords: [24.7959, -107.4052], kind: 'Gobierno' },
  { id: 'lm-use', name: 'USE (Unidad de Servicios Estatales)', zone: 'Congreso / Tres Ríos', coords: [24.8029, -107.4173], kind: 'Gobierno' },
  { id: 'lm-ayuntamiento', name: 'Ayuntamiento de Culiacán', zone: 'Av. Álvaro Obregón / Centro', coords: [24.8082, -107.3946], kind: 'Gobierno' },
  { id: 'lm-milenium', name: 'Central de Autobuses Milenium', zone: 'Recursos Hidráulicos', coords: [24.7999, -107.4202], kind: 'Transporte' },
  { id: 'lm-aeropuerto', name: 'Aeropuerto Internacional de Culiacán', zone: 'Calz. Aeropuerto / Bachigualato', coords: [24.7695, -107.4696], kind: 'Transporte' },
  { id: 'lm-riberas', name: 'Parque Las Riberas', zone: 'Malecón Nuevo', coords: [24.8136, -107.3935], kind: 'Parque' },
  { id: 'lm-botanico', name: 'Jardín Botánico Culiacán', zone: 'Burócrata', coords: [24.8255, -107.3863], kind: 'Parque' },
  { id: 'lm-parque87', name: 'Parque Culiacán 87', zone: 'México 68 / Sur', coords: [24.7735, -107.3822], kind: 'Parque' },
  { id: 'lm-zoo', name: 'Zoológico / Parque Constitución', zone: 'Centro / Malecón', coords: [24.8113, -107.3879], kind: 'Parque' },
  { id: 'lm-estadio', name: 'Estadio Tomateros', zone: 'Almada / Centro', coords: [24.803, -107.3886], kind: 'Deporte' },
  { id: 'lm-dorados', name: 'Estadio Dorados (Banorte)', zone: 'Desarrollo Urbano Tres Ríos', coords: [24.8229, -107.4026], kind: 'Deporte' },

  // Colonias y Sectores Clave
  { id: 'lm-quintas', name: 'Las Quintas', zone: 'Sector Oriente', coords: [24.8087, -107.3728], kind: 'Colonia' },
  { id: 'lm-humaya', name: 'Infonavit Humaya', zone: 'Sector Norte', coords: [24.8282, -107.4163], kind: 'Colonia' },
  { id: 'lm-barrancos', name: 'Infonavit Barrancos', zone: 'Sector Surponiente', coords: [24.7706, -107.4235], kind: 'Colonia' },
  { id: 'lm-conquista', name: 'La Conquista', zone: 'Sector Norponiente', coords: [24.8226, -107.4488], kind: 'Colonia' },
  { id: 'lm-alturas', name: 'Alturas del Sur', zone: 'Sector Sur', coords: [24.7501, -107.3705], kind: 'Colonia' },
  { id: 'lm-tierra-blanca', name: 'Tierra Blanca', zone: 'Sector Norte', coords: [24.8213, -107.3924], kind: 'Colonia' },
  { id: 'lm-aguaruto', name: 'Aguaruto (Centro)', zone: 'Sindicatura Aguaruto', coords: [24.7773, -107.5084], kind: 'Colonia' },
  { id: 'lm-valle-alto', name: 'Valle Alto', zone: 'Sector Poniente', coords: [24.8074, -107.4562], kind: 'Colonia' },
];

export const INITIAL_HOTSPOTS = [
  {
    id: 'hs-1',
    name: 'Acceso Ciudad Universitaria (UAS)',
    routeId: ROUTES.find((r) => r.code === 'R041')?.id || ROUTES[0].id,
    coords: [24.82872, -107.37978],
    waitingCount: 52,
    peakHour: '12:00 PM / 6:00 PM',
    status: 'proposed',
  },
  {
    id: 'hs-2',
    name: 'Campus UAdeO / Blvd. Lola Beltrán',
    routeId: ROUTES.find((r) => r.code === 'R022')?.id || ROUTES[0].id,
    coords: [24.80686, -107.43114],
    waitingCount: 44,
    peakHour: '6:00 AM / 6:00 PM',
    status: 'proposed',
  },
  {
    id: 'hs-3',
    name: 'Blvd. Zapata / Ley del Valle',
    routeId: ROUTES.find((r) => r.code === 'R009')?.id || ROUTES[0].id,
    coords: [24.79736, -107.41293],
    waitingCount: 38,
    peakHour: '6:00 AM / 12:00 PM',
    status: 'proposed',
  },
  {
    id: 'hs-4',
    name: 'Carr. a Navolato / Entronque Aeropuerto',
    routeId: ROUTES.find((r) => r.code === 'R004')?.id || ROUTES[0].id,
    coords: [24.77498, -107.45941],
    waitingCount: 35,
    peakHour: '6:00 AM',
    status: 'proposed',
  },
  {
    id: 'hs-5',
    name: 'Catedral / Zona Centro',
    routeId: ROUTES.find((r) => r.code === 'R001')?.id || ROUTES[0].id,
    coords: [24.80973, -107.39598],
    waitingCount: 61,
    peakHour: '12:00 PM / 6:00 PM',
    status: 'approved',
  },
  {
    id: 'hs-6',
    name: 'Calz. H. Colegio Militar / Madero',
    routeId: ROUTES.find((r) => r.code === 'R008')?.id || ROUTES[0].id,
    coords: [24.79324, -107.38461],
    waitingCount: 31,
    peakHour: '6:00 AM / 12:00 PM',
    status: 'proposed',
  },
];

const arcLengthCache = new WeakMap();
const metricLengthCache = new WeakMap();

function getCumulativeLengths(points) {
  let cached = arcLengthCache.get(points);
  if (cached) return cached;
  const cum = [0];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const dLat = points[i][0] - points[i - 1][0];
    const dLng = points[i][1] - points[i - 1][1];
    total += Math.hypot(dLat, dLng);
    cum.push(total);
  }
  cached = { cum, total: total || 1 };
  arcLengthCache.set(points, cached);
  return cached;
}

export function getDistanceKm([lat1, lng1], [lat2, lng2]) {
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

function getCumulativeMetricKm(waypoints) {
  let cached = metricLengthCache.get(waypoints);
  if (cached) return cached;
  const cumKm = [0];
  let totalKm = 0;
  for (let i = 1; i < waypoints.length; i++) {
    totalKm += getDistanceKm(waypoints[i - 1], waypoints[i]);
    cumKm.push(totalKm);
  }
  cached = { cumKm, totalKm: totalKm || 1 };
  metricLengthCache.set(waypoints, cached);
  return cached;
}

// Detailed projection of [lat, lng] onto a route polyline (snapped street coordinate + alongKm)
export function projectPointOnRoute([pLat, pLng], waypoints) {
  if (!waypoints || waypoints.length < 2 || !Number.isFinite(pLat) || !Number.isFinite(pLng)) {
    return {
      distToRouteKm: Infinity,
      alongKm: 0,
      totalKm: 1,
      snappedCoords: CULIACAN_CENTER,
      segIndex: 0,
    };
  }
  const { cumKm, totalKm } = getCumulativeMetricKm(waypoints);
  const kmPerLat = 111.32;
  const kmPerLng = 111.32 * Math.cos((pLat * Math.PI) / 180);

  let minSq = Infinity;
  let bestAlongKm = 0;
  let bestSeg = 0;
  let bestSnapped = waypoints[0];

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
    if (distSq < minSq) {
      minSq = distSq;
      const segKm = cumKm[i + 1] - cumKm[i];
      bestAlongKm = cumKm[i] + t * segKm;
      bestSeg = i;
      bestSnapped = [
        Number((waypoints[i][0] + t * (waypoints[i + 1][0] - waypoints[i][0])).toFixed(5)),
        Number((waypoints[i][1] + t * (waypoints[i + 1][1] - waypoints[i][1])).toFixed(5)),
      ];
    }
  }

  return {
    distToRouteKm: Math.sqrt(minSq),
    alongKm: bestAlongKm,
    totalKm,
    snappedCoords: bestSnapped,
    segIndex: bestSeg,
  };
}

// Slice exact sub-polyline from startProj to endProj (supports normal forward & circular wrap)
function slicePolyline(waypoints, startProj, endProj, allowWrap = false) {
  if (!waypoints || waypoints.length < 2) return [];
  const { cumKm } = getCumulativeMetricKm(waypoints);
  const startKm = startProj.alongKm;
  const endKm = endProj.alongKm;

  const out = [startProj.snappedCoords];
  if (endKm >= startKm) {
    for (let i = 0; i < waypoints.length; i++) {
      if (cumKm[i] > startKm && cumKm[i] < endKm) {
        out.push(waypoints[i]);
      }
    }
  } else if (allowWrap) {
    for (let i = 0; i < waypoints.length; i++) {
      if (cumKm[i] > startKm) out.push(waypoints[i]);
    }
    for (let i = 0; i < waypoints.length; i++) {
      if (cumKm[i] < endKm) out.push(waypoints[i]);
    }
  }
  out.push(endProj.snappedCoords);
  return out;
}

export function getPointToPolylineDistanceKm(coords, waypoints) {
  return projectPointOnRoute(coords, waypoints).distToRouteKm;
}

// Street-path ETA engine along official GTFS Ida / Vuelta route geometry
export function computeRouteEta(bus, passengerLocation, route, optimizedMode = true) {
  const busCoords = getBusCoords(bus);
  const directDistKm = getDistanceKm(passengerLocation, busCoords);

  let streetDistKm = directDistKm * 1.18;
  let approaching = true;

  if (route) {
    const candidatePolys = [];
    if (bus.direction === 'Ida' && route.ida?.length > 1) {
      candidatePolys.push(route.ida);
    } else if (bus.direction === 'Vuelta' && route.vuelta?.length > 1) {
      candidatePolys.push(route.vuelta);
    } else {
      if (route.ida?.length > 1) candidatePolys.push(route.ida);
      if (route.vuelta?.length > 1) candidatePolys.push(route.vuelta);
    }

    // Check directed Ida / Vuelta polylines first so bidirectional avenues never wrap 20+ km
    let bestDirectedKm = Infinity;
    for (const poly of candidatePolys) {
      const bProj = projectPointOnRoute(busCoords, poly);
      const pProj = projectPointOnRoute(passengerLocation, poly);
      if (bProj.distToRouteKm <= 0.6 && pProj.distToRouteKm <= 1.2) {
        const deltaKm = pProj.alongKm - bProj.alongKm;
        if (deltaKm >= -0.12) {
          const d = Math.max(directDistKm, Math.max(0, deltaKm));
          if (d < bestDirectedKm) bestDirectedKm = d;
        }
      }
    }

    if (Number.isFinite(bestDirectedKm)) {
      streetDistKm = bestDirectedKm;
      approaching = true;
    } else if (route.waypoints?.length > 1) {
      const busProj = projectPointOnRoute(busCoords, route.waypoints);
      const paxProj = projectPointOnRoute(passengerLocation, route.waypoints);
      if (busProj.distToRouteKm <= 0.7 && paxProj.distToRouteKm <= 1.2 && busProj.totalKm > 0.05) {
        const totalKm = busProj.totalKm;
        const forwardKm = (paxProj.alongKm - busProj.alongKm + totalKm) % totalKm;
        const backwardKm = (busProj.alongKm - paxProj.alongKm + totalKm) % totalKm;
        if (forwardKm <= totalKm * 0.55) {
          streetDistKm = Math.max(directDistKm, forwardKm);
          approaching = true;
        } else {
          approaching = backwardKm > 2.5;
          streetDistKm = Math.max(directDistKm, Math.min(forwardKm, directDistKm * 1.35 + 1.8));
        }
      }
    }
  }

  const realSpeed =
    typeof bus.speedKmh === 'number' && bus.speedKmh >= 6 && bus.speedKmh <= 70
      ? bus.speedKmh
      : null;
  const speedKmh = realSpeed || (optimizedMode ? 22 : 13);
  const eta = Math.max(1, Math.round((streetDistKm / speedKmh) * 60) + (optimizedMode ? 1 : 3));

  return {
    distKm: directDistKm,
    streetDistKm: Number(streetDistKm.toFixed(1)),
    eta,
    approaching,
  };
}

// Find all official Culiacán routes converging near a point (sorted nearest first)
export function findRoutesNearPoint(coords, radiusKm = 0.35) {
  if (!isValidCoords(coords)) return [];
  return ROUTES.map((route) => {
    const distKm = getPointToPolylineDistanceKm(coords, route.waypoints);
    return { route, distKm, distMeters: Math.round(distKm * 1000) };
  })
    .filter((item) => item.distKm <= radiusKm)
    .sort((a, b) => a.distKm - b.distKm);
}

// Pre-indexed catalog of all route stops for instant offline search
const ROUTE_STOP_PLACES = (() => {
  const list = [];
  for (const r of ROUTES) {
    for (const s of r.stops || []) {
      if (!s?.name || !isValidCoords(s.coords)) continue;
      list.push({
        id: `rstop-${r.id}-${s.id}`,
        name: s.name,
        zone: `Parada ${r.name} (${r.code})`,
        coords: s.coords,
        kind: 'Parada',
      });
    }
  }
  return list;
})();

// Search Culiacán destinations locally (48 landmarks + official government stops + all 47 route stops)
export function searchDestinations(query, officialStops = []) {
  const q = normalizeText(String(query || '').trim());
  const seen = new Set();
  const candidates = [];

  const pushUnique = (item, priority = 2) => {
    const key = normalizeText(item.name);
    if (!key || seen.has(key)) return;
    seen.add(key);
    candidates.push({ ...item, _priority: priority });
  };

  officialStops.forEach((s) =>
    pushUnique(
      {
        id: `dest-${s.id}`,
        name: s.name,
        zone: 'Parada oficial',
        coords: s.coords,
        kind: 'Parada oficial',
      },
      0
    )
  );
  CULIACAN_LANDMARKS.forEach((lm) => pushUnique(lm, 1));
  ROUTE_STOP_PLACES.forEach((st) => pushUnique(st, 2));

  if (!q) {
    return candidates
      .filter((c) => c._priority <= 1)
      .slice(0, 10)
      .map(({ _priority, ...rest }) => rest);
  }

  const tokens = q.split(/\s+/).filter(Boolean);
  return candidates
    .map((item) => {
      const nName = normalizeText(item.name);
      const nZone = normalizeText(item.zone);
      const hay = `${nName} ${nZone}`;
      if (!tokens.every((tok) => hay.includes(tok))) return null;
      let score = item._priority * 10;
      if (nName.startsWith(q)) score -= 8;
      else if (nName.includes(q)) score -= 4;
      return { item, score };
    })
    .filter(Boolean)
    .sort((a, b) => a.score - b.score)
    .slice(0, 12)
    .map(({ item: { _priority, ...rest } }) => rest);
}

// Resolve human-readable corner/stop name near a boarding/alighting/transfer point
function resolvePointLabel(coords, route, officialStops = []) {
  let bestName = null;
  let bestKm = Infinity;

  for (const s of officialStops) {
    if (!isValidCoords(s.coords)) continue;
    if (route && !stopMatchesRoute(s, route.id)) continue;
    const d = getDistanceKm(coords, s.coords);
    if (d <= 0.35 && d < bestKm) {
      bestKm = d;
      bestName = `Parada Oficial: ${s.name}`;
    }
  }
  if (bestName) return bestName;

  if (route?.stops) {
    for (const s of route.stops) {
      if (!isValidCoords(s.coords)) continue;
      const d = getDistanceKm(coords, s.coords);
      if (d <= 0.45 && d < bestKm) {
        bestKm = d;
        bestName = s.name;
      }
    }
  }
  if (bestName) return bestName;

  for (const lm of CULIACAN_LANDMARKS) {
    const d = getDistanceKm(coords, lm.coords);
    if (d <= 0.42 && d < bestKm) {
      bestKm = d;
      bestName = `Zona ${lm.name}`;
    }
  }
  return bestName || (route ? `Corredor ${route.name}` : 'Crucero de transbordo');
}

// Evaluate directional legs (Ida, Vuelta, or turnaround circuit) for a single route from A -> B
function evaluateSingleRouteLeg(route, originCoords, destCoords, maxOriginKm, maxDestKm) {
  const directKm = getDistanceKm(originCoords, destCoords);
  const candidates = [];

  const tryDirectedPoly = (poly, legLabel) => {
    if (!poly || poly.length < 2) return;
    const board = projectPointOnRoute(originCoords, poly);
    if (board.distToRouteKm > maxOriginKm) return;
    const alight = projectPointOnRoute(destCoords, poly);
    if (alight.distToRouteKm > maxDestKm) return;

    const rideKm = alight.alongKm - board.alongKm;
    if (rideKm < 0.15) return; // Must travel forward along this leg
    if (rideKm > directKm * 3.4 + 3.0) return; // Reject absurd loop detours

    const totalWalkKm = board.distToRouteKm + alight.distToRouteKm;
    const estMinutes = Math.round((totalWalkKm / 4.5) * 60 + (rideKm / 20) * 60);
    candidates.push({
      route,
      legLabel,
      originWalkMeters: Math.round(board.distToRouteKm * 1000),
      destWalkMeters: Math.round(alight.distToRouteKm * 1000),
      totalWalkMeters: Math.round(totalWalkKm * 1000),
      rideKm: Number(rideKm.toFixed(1)),
      rideMinutes: Math.max(2, Math.round((rideKm / 20) * 60)),
      boardCoords: board.snappedCoords,
      alightCoords: alight.snappedCoords,
      segmentCoords: slicePolyline(poly, board, alight, false),
      scoreMinutes: estMinutes,
    });
  };

  tryDirectedPoly(route.ida, 'Ida');
  tryDirectedPoly(route.vuelta, 'Vuelta');

  // Fallback to full turnaround circuit only if neither directional leg matched alone
  if (candidates.length === 0 && route.waypoints?.length > 1) {
    const board = projectPointOnRoute(originCoords, route.waypoints);
    if (board.distToRouteKm <= maxOriginKm) {
      const alight = projectPointOnRoute(destCoords, route.waypoints);
      if (alight.distToRouteKm <= maxDestKm) {
        const totalKm = board.totalKm;
        const forwardKm = (alight.alongKm - board.alongKm + totalKm) % totalKm;
        if (forwardKm >= 0.15 && forwardKm <= totalKm * 0.62 && forwardKm <= directKm * 3.2 + 2.8) {
          const totalWalkKm = board.distToRouteKm + alight.distToRouteKm;
          candidates.push({
            route,
            legLabel: 'Circuito',
            originWalkMeters: Math.round(board.distToRouteKm * 1000),
            destWalkMeters: Math.round(alight.distToRouteKm * 1000),
            totalWalkMeters: Math.round(totalWalkKm * 1000),
            rideKm: Number(forwardKm.toFixed(1)),
            rideMinutes: Math.max(2, Math.round((forwardKm / 20) * 60)),
            boardCoords: board.snappedCoords,
            alightCoords: alight.snappedCoords,
            segmentCoords: slicePolyline(route.waypoints, board, alight, true),
            scoreMinutes: Math.round((totalWalkKm / 4.5) * 60 + (forwardKm / 20) * 60),
          });
        }
      }
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a.scoreMinutes - b.scoreMinutes);
  return candidates[0];
}

// Compute live fleet metrics for a given route relative to boarding point
function getLiveRouteFleetStats(route, boardCoords, buses = [], onlyAccessible = false, optimizedMode = true) {
  const routeBuses = buses.filter((b) => b.routeId === route.id);
  const accessibleBuses = routeBuses.filter((b) => b.accessible);
  const pool = onlyAccessible ? accessibleBuses : routeBuses;

  if (pool.length === 0) {
    return {
      activeUnits: routeBuses.length,
      accessibleUnits: accessibleBuses.length,
      nextBusEta: null,
      nextBusUnit: null,
      hasAccessibleBus: accessibleBuses.length > 0,
    };
  }

  const nearest = pool
    .map((b) => ({ bus: b, ...computeRouteEta(b, boardCoords, route, optimizedMode) }))
    .sort((a, b) => a.eta - b.eta)[0];

  return {
    activeUnits: routeBuses.length,
    accessibleUnits: accessibleBuses.length,
    nextBusEta: nearest.eta,
    nextBusUnit: nearest.bus.unitCode,
    hasAccessibleBus: accessibleBuses.length > 0,
  };
}

// Adaptive nearest routes: prefers <= 0.65 km, and if fewer than 4 exist, automatically grabs closest avenues (up to 6 km)
function findNearestRoutesAdaptive(coords, preferredKm = 0.65, minCount = 5, maxCount = 12) {
  if (!isValidCoords(coords)) return [];
  const all = ROUTES.map((route) => {
    const distKm = getPointToPolylineDistanceKm(coords, route.waypoints);
    return { route, distKm, distMeters: Math.round(distKm * 1000) };
  })
    .filter((item) => item.distKm <= 6.0)
    .sort((a, b) => a.distKm - b.distKm);

  const withinPreferred = all.filter((item) => item.distKm <= preferredKm);
  if (withinPreferred.length >= minCount) {
    return withinPreferred.slice(0, maxCount);
  }
  return all.slice(0, Math.min(maxCount, Math.max(minCount, withinPreferred.length)));
}

// Precomputed tight route-intersection graph (built lazily once in ~25 ms):
// Maps routeA.id -> Map<routeB.id, Array<{ aCoords, bCoords, walkMeters }>>
let cachedTransferGraph = null;

function getTransferGraph() {
  if (cachedTransferGraph) return cachedTransferGraph;

  // Pre-sample ~22 vertices + stops per route
  const routeSamples = ROUTES.map((route) => {
    const pts = [];
    const wp = route.waypoints || [];
    const step = Math.max(1, Math.floor(wp.length / 22));
    for (let i = 0; i < wp.length; i += step) {
      pts.push(wp[i]);
    }
    for (const s of route.stops || []) {
      if (isValidCoords(s.coords)) pts.push(s.coords);
    }
    return { route, pts };
  });

  const graph = new Map();
  for (const r of ROUTES) graph.set(r.id, new Map());

  for (let i = 0; i < routeSamples.length; i++) {
    const { route: rA, pts: ptsA } = routeSamples[i];
    for (let j = i + 1; j < routeSamples.length; j++) {
      const { route: rB } = routeSamples[j];
      // Find up to 2 tight, well-separated intersections (<= 220 m walk!)
      const hits = [];
      for (const p of ptsA) {
        const projB = projectPointOnRoute(p, rB.waypoints);
        if (projB.distToRouteKm <= 0.22) {
          hits.push({
            aCoords: p,
            bCoords: projB.snappedCoords,
            walkMeters: Math.round(projB.distToRouteKm * 1000),
          });
        }
      }
      if (hits.length === 0) continue;
      hits.sort((x, y) => x.walkMeters - y.walkMeters);

      const chosen = [hits[0]];
      for (let k = 1; k < hits.length && chosen.length < 2; k++) {
        if (getDistanceKm(hits[k].aCoords, chosen[0].aCoords) >= 1.8) {
          chosen.push(hits[k]);
        }
      }

      graph.get(rA.id).set(rB.id, chosen);
      graph.get(rB.id).set(
        rA.id,
        chosen.map((c) => ({
          aCoords: c.bCoords,
          bCoords: c.aCoords,
          walkMeters: c.walkMeters,
        }))
      );
    }
  }

  cachedTransferGraph = graph;
  return graph;
}

// Assemble standardized multi-leg itinerary object (supports 0, 1, or 2 transfers cleanly)
function buildItinerary({
  id,
  origin,
  dest,
  rawLegs,
  buses,
  officialStops,
  onlyAccessible,
  optimizedMode,
}) {
  const transfersCount = rawLegs.length - 1;
  const legs = rawLegs.map((leg) => {
    const fleet = getLiveRouteFleetStats(
      leg.route,
      leg.boardCoords,
      buses,
      onlyAccessible,
      optimizedMode
    );
    return {
      ...leg,
      boardName: resolvePointLabel(leg.boardCoords, leg.route, officialStops),
      alightName: resolvePointLabel(leg.alightCoords, leg.route, officialStops),
      ...fleet,
    };
  });

  // Build ordered walking connectors: [origin->board0, transfer0, (transfer1), alightLast->dest]
  const walks = [];
  const originWalkMeters = Math.round(getDistanceKm(origin, legs[0].boardCoords) * 1000);
  walks.push({
    key: 'origin',
    kind: 'origin',
    fromCoords: origin,
    toCoords: legs[0].boardCoords,
    meters: originWalkMeters,
    minutes: Math.max(1, Math.round((originWalkMeters / 1000 / 4.5) * 60)),
    streetSummary: '',
    coords: [origin, legs[0].boardCoords],
  });

  let transferWalkSum = 0;
  for (let i = 0; i < legs.length - 1; i++) {
    const m = Math.round(getDistanceKm(legs[i].alightCoords, legs[i + 1].boardCoords) * 1000);
    transferWalkSum += m;
    walks.push({
      key: `transfer-${i}`,
      kind: 'transfer',
      fromCoords: legs[i].alightCoords,
      toCoords: legs[i + 1].boardCoords,
      meters: m,
      minutes: Math.max(1, Math.round((m / 1000 / 4.5) * 60)),
      transferName: legs[i].alightName,
      streetSummary: '',
      coords: [legs[i].alightCoords, legs[i + 1].boardCoords],
    });
  }

  const lastLeg = legs[legs.length - 1];
  const destWalkMeters = Math.round(getDistanceKm(lastLeg.alightCoords, dest) * 1000);
  walks.push({
    key: 'dest',
    kind: 'dest',
    fromCoords: lastLeg.alightCoords,
    toCoords: dest,
    meters: destWalkMeters,
    minutes: Math.max(1, Math.round((destWalkMeters / 1000 / 4.5) * 60)),
    streetSummary: '',
    coords: [lastLeg.alightCoords, dest],
  });

  const totalWalkMeters = originWalkMeters + transferWalkSum + destWalkMeters;
  const walkMinutes = Math.max(1, Math.round((totalWalkMeters / 1000 / 4.5) * 60));
  const rideKm = Number(legs.reduce((sum, l) => sum + l.rideKm, 0).toFixed(1));
  const rideMinutes = legs.reduce((sum, l) => sum + l.rideMinutes, 0);

  const wait1 = legs[0].nextBusEta !== null ? legs[0].nextBusEta : 12;
  let extraTransferWait = 0;
  for (let i = 1; i < legs.length; i++) {
    extraTransferWait += legs[i].nextBusEta !== null ? Math.min(10, legs[i].nextBusEta) : 7;
  }
  const totalMinutes = walkMinutes + wait1 + extraTransferWait + rideMinutes;

  const activeUnits = legs.reduce((s, l) => s + l.activeUnits, 0);
  const accessibleUnits = legs.reduce((s, l) => s + l.accessibleUnits, 0);
  const hasAccessibleBus = legs.every((l) => l.hasAccessibleBus);
  const nextBusEta = legs[0].nextBusEta;

  // Balanced ranking: total time + mild preference for fewer transfers + strong priority for live & accessible buses
  let rankScore = totalMinutes + transfersCount * 5;
  if (legs[0].nextBusEta !== null) rankScore -= 10;
  if (onlyAccessible && hasAccessibleBus) rankScore -= 35;

  return {
    id,
    type: transfersCount === 0 ? 'direct' : 'transfer',
    transfersCount,
    route: legs[0].route,
    route2: legs[1]?.route || null,
    route3: legs[2]?.route || null,
    legLabel: legs[0].legLabel,
    legs,
    walks,
    leg1: legs[0],
    leg2: legs[1] || null,
    leg3: legs[2] || null,
    originCoords: origin,
    destCoords: dest,
    boardCoords: legs[0].boardCoords,
    boardName: legs[0].boardName,
    transferCoords: legs[1] ? legs[0].alightCoords : null,
    transferBoardCoords: legs[1] ? legs[1].boardCoords : null,
    transferName: legs[1] ? legs[0].alightName : null,
    transferWalkMeters: legs[1] ? walks[1].meters : 0,
    alightCoords: lastLeg.alightCoords,
    alightName: lastLeg.alightName,
    segmentCoords: legs[0].segmentCoords,
    originWalkMeters,
    destWalkMeters,
    totalWalkMeters,
    walkMinutes,
    rideKm,
    rideMinutes,
    waitMinutes: wait1,
    totalMinutes,
    activeUnits,
    accessibleUnits,
    hasAccessibleBus,
    nextBusEta,
    rankScore,
  };
}

/**
 * Universal Culiacán Door-to-Door Transit Router (0, 1, or 2 Transfers)
 * Never gives up at 750 m: connects ANY two points in Greater Culiacán with exact boarding,
 * tight street-intersection transfers (<= 220 m), alighting, and full walking guidance.
 */
export function planTripOptions(originCoords, destCoords, config = {}) {
  const {
    buses = [],
    officialStops = [],
    onlyAccessible = false,
    optimizedMode = true,
  } = config;

  if (!isValidCoords(originCoords) || !isValidCoords(destCoords)) {
    return { invalid: true, tooClose: false, directOptions: [], transferOptions: [], options: [] };
  }

  const origin = [Number(originCoords[0]), Number(originCoords[1])];
  const dest = [Number(destCoords[0]), Number(destCoords[1])];

  // Guard against coordinates completely outside Greater Culiacán (> 35 km from city center)
  if (
    getDistanceKm(CULIACAN_CENTER, origin) > 35 ||
    getDistanceKm(CULIACAN_CENTER, dest) > 35
  ) {
    return {
      invalid: false,
      outsideCuliacan: true,
      tooClose: false,
      directDistKm: Number(getDistanceKm(origin, dest).toFixed(2)),
      directOptions: [],
      transferOptions: [],
      options: [],
    };
  }

  const directDistKm = getDistanceKm(origin, dest);
  const walkAllMeters = Math.round(directDistKm * 1000);

  if (directDistKm < 0.3) {
    return {
      invalid: false,
      tooClose: true,
      directDistKm: Number(directDistKm.toFixed(2)),
      walkMeters: walkAllMeters,
      walkMinutes: Math.max(1, Math.round((directDistKm / 4.5) * 60)),
      directOptions: [],
      transferOptions: [],
      options: [],
    };
  }

  const nearOrigin = findNearestRoutesAdaptive(origin, 0.65, 5, 12);
  const nearDest = findNearestRoutesAdaptive(dest, 0.65, 5, 12);
  if (nearOrigin.length === 0 || nearDest.length === 0) {
    return {
      invalid: false,
      tooClose: false,
      directDistKm: Number(directDistKm.toFixed(2)),
      directOptions: [],
      transferOptions: [],
      options: [],
    };
  }

  const maxOriginWalkKm = Math.max(0.75, nearOrigin[0].distKm + 0.45);
  const maxDestWalkKm = Math.max(0.75, nearDest[0].distKm + 0.45);

  // 1. DIRECT ROUTES (0 transfers)
  const directOptions = [];
  for (const route of ROUTES) {
    const leg = evaluateSingleRouteLeg(route, origin, dest, maxOriginWalkKm, maxDestWalkKm);
    if (!leg) continue;
    if (leg.totalWalkMeters > walkAllMeters * 0.95 && walkAllMeters < 1100) continue;

    directOptions.push(
      buildItinerary({
        id: `direct-${route.id}-${leg.legLabel}`,
        origin,
        dest,
        rawLegs: [leg],
        buses,
        officialStops,
        onlyAccessible,
        optimizedMode,
      })
    );
  }
  directOptions.sort((a, b) => a.rankScore - b.rankScore);
  const topDirect = directOptions.slice(0, 5);

  // 2. TIGHT 1-TRANSFER ROUTES (<= 220 m transfer walk at actual street crossings!)
  const graph = getTransferGraph();
  const directIds = new Set(topDirect.map((d) => d.route.id));
  const oneTransferOptions = [];

  if (directDistKm >= 0.85) {
    for (const { route: rA } of nearOrigin.slice(0, 10)) {
      const neighborsA = graph.get(rA.id);
      if (!neighborsA) continue;

      for (const { route: rB } of nearDest.slice(0, 10)) {
        if (rA.id === rB.id) continue;
        if (directIds.has(rA.id) && directIds.has(rB.id) && topDirect[0]?.totalWalkMeters <= 450) {
          continue;
        }
        const crossings = neighborsA.get(rB.id);
        if (!crossings || crossings.length === 0) continue;

        let bestOption = null;
        for (const cr of crossings) {
          const leg1 = evaluateSingleRouteLeg(rA, origin, cr.aCoords, maxOriginWalkKm, 0.25);
          if (!leg1 || leg1.rideKm < 0.3) continue;
          const leg2 = evaluateSingleRouteLeg(rB, cr.bCoords, dest, 0.25, maxDestWalkKm);
          if (!leg2 || leg2.rideKm < 0.3) continue;
          if (leg1.rideKm + leg2.rideKm > directDistKm * 3.2 + 4.5) continue;

          const itin = buildItinerary({
            id: `transfer1-${rA.id}-${rB.id}`,
            origin,
            dest,
            rawLegs: [leg1, leg2],
            buses,
            officialStops,
            onlyAccessible,
            optimizedMode,
          });
          if (!bestOption || itin.rankScore < bestOption.rankScore) {
            bestOption = itin;
          }
        }
        if (bestOption) oneTransferOptions.push(bestOption);
      }
    }
    oneTransferOptions.sort((a, b) => a.rankScore - b.rankScore);
  }

  // 3. TIGHT 2-TRANSFER ROUTES (universal guarantee when 0 direct AND 0 1-transfer exist, or walk is very long)
  const twoTransferOptions = [];
  const bestSoFar = [...topDirect, ...oneTransferOptions].sort(
    (a, b) => a.rankScore - b.rankScore
  )[0];
  const needsTwoTransfers =
    !bestSoFar ||
    (topDirect.length === 0 && oneTransferOptions.length === 0) ||
    bestSoFar.totalWalkMeters > 900;

  if (needsTwoTransfers && directDistKm >= 1.5) {
    const destSet = new Set(nearDest.slice(0, 6).map((x) => x.route.id));
    const destById = new Map(nearDest.slice(0, 6).map((x) => [x.route.id, x.route]));

    for (const { route: rA } of nearOrigin.slice(0, 5)) {
      const nA = graph.get(rA.id);
      if (!nA) continue;

      for (const [midId, crossAB] of nA.entries()) {
        if (midId === rA.id || destSet.has(midId)) continue;
        const rMid = ROUTES.find((r) => r.id === midId);
        const nMid = graph.get(midId);
        if (!rMid || !nMid) continue;

        for (const [destId, crossBC] of nMid.entries()) {
          if (!destSet.has(destId) || destId === rA.id) continue;
          const rC = destById.get(destId);
          if (!rC) continue;

          const cr1 = crossAB[0];
          const cr2 = crossBC[0];
          const leg1 = evaluateSingleRouteLeg(rA, origin, cr1.aCoords, maxOriginWalkKm, 0.25);
          if (!leg1 || leg1.rideKm < 0.3) continue;
          const leg2 = evaluateSingleRouteLeg(rMid, cr1.bCoords, cr2.aCoords, 0.25, 0.25);
          if (!leg2 || leg2.rideKm < 0.3) continue;
          const leg3 = evaluateSingleRouteLeg(rC, cr2.bCoords, dest, 0.25, maxDestWalkKm);
          if (!leg3 || leg3.rideKm < 0.3) continue;

          if (leg1.rideKm + leg2.rideKm + leg3.rideKm > directDistKm * 3.5 + 6) continue;

          twoTransferOptions.push(
            buildItinerary({
              id: `transfer2-${rA.id}-${rMid.id}-${rC.id}`,
              origin,
              dest,
              rawLegs: [leg1, leg2, leg3],
              buses,
              officialStops,
              onlyAccessible,
              optimizedMode,
            })
          );
          if (twoTransferOptions.length >= 12) break;
        }
        if (twoTransferOptions.length >= 12) break;
      }
      if (twoTransferOptions.length >= 12) break;
    }
    twoTransferOptions.sort((a, b) => a.rankScore - b.rankScore);
  }

  // Merge top balanced choices (best overall first — so a tight 1-transfer with 100 m walk beats a 1.2 km walk direct!)
  const combinedTransfers = [...oneTransferOptions.slice(0, 4), ...twoTransferOptions.slice(0, 2)];
  const merged = [...topDirect, ...combinedTransfers]
    .sort((a, b) => a.rankScore - b.rankScore)
    .slice(0, 7);

  return {
    invalid: false,
    outsideCuliacan: false,
    tooClose: false,
    directDistKm: Number(directDistKm.toFixed(2)),
    directOptions: topDirect,
    transferOptions: combinedTransfers,
    options: merged,
  };
}

// Backward-compatible wrapper
export function planRoutesToDestination(originCoords, destCoords, maxWalkKm = 0.7) {
  return planTripOptions(originCoords, destCoords, { maxWalkKm }).directOptions;
}

export function stopMatchesRoute(stop, routeId) {
  if (!routeId || routeId === 'all') return true;
  if (Array.isArray(stop.routeIds) && stop.routeIds.length > 0) {
    return stop.routeIds.includes('all') || stop.routeIds.includes(routeId);
  }
  return !stop.routeId || stop.routeId === 'all' || stop.routeId === routeId;
}

export function getBusCoords(bus) {
  if (Array.isArray(bus.coords) && bus.coords.length === 2) {
    return bus.coords;
  }
  const route = ROUTES.find((r) => r.id === bus.routeId);
  if (!route) return CULIACAN_CENTER;
  return interpolatePath(route.waypoints, bus.progress || 0);
}

export function interpolatePath(waypoints, t) {
  if (!waypoints || waypoints.length === 0) return CULIACAN_CENTER;
  if (waypoints.length === 1) return waypoints[0];
  const wrapped = ((t % 1) + 1) % 1;
  const { cum, total } = getCumulativeLengths(waypoints);
  const targetDist = wrapped * total;

  let lo = 0;
  let hi = cum.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= targetDist) lo = mid;
    else hi = mid;
  }

  const segLen = cum[hi] - cum[lo] || 1e-9;
  const localT = (targetDist - cum[lo]) / segLen;
  const [lat1, lng1] = waypoints[lo];
  const [lat2, lng2] = waypoints[hi];
  return [lat1 + (lat2 - lat1) * localT, lng1 + (lng2 - lng1) * localT];
}

const DRIVER_NAMES = [
  'Carlos Mendoza',
  'Jesús Félix',
  'Ramón Beltrán',
  'Luis Enrique Gastélum',
  'Jorge Armando López',
  'Miguel Ángel Quintero',
  'Roberto Zamudio',
  'Óscar Iván Reyes',
  'Manuel Ochoa',
  'Francisco Javier Soto',
  'Pedro Inzunza',
  'Eduardo Verdugo',
  'Alejandro Tirado',
  'Martín Valenzuela',
  'Héctor Barraza',
  'Sergio Carrillo',
];

export function createInitialBuses() {
  const buses = [];
  let unitNum = 101;
  ROUTES.forEach((route, rIdx) => {
    const offset = (rIdx * 0.07) % 0.5;
    const startPositions = [offset, (offset + 0.5) % 1];
    startPositions.forEach((pos, bIdx) => {
      buses.push({
        id: `bus-${route.id}-${bIdx + 1}`,
        unitCode: `CLN-${unitNum++}`,
        routeId: route.id,
        routeCode: route.code,
        routeName: route.name,
        routeColor: route.color,
        driverName: DRIVER_NAMES[(rIdx * 2 + bIdx) % DRIVER_NAMES.length],
        progress: pos,
        direction: bIdx === 0 ? 'Ida' : 'Vuelta',
        speed: 0.004,
        accessible: (rIdx + bIdx) % 3 !== 2,
        occupancy: bIdx === 0 ? 74 : 46,
        status: 'normal',
        rampRequested: false,
      });
    });
  });
  return buses;
}
