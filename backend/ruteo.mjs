// Ruteo por calles. Un solo punto de entrada (`rutear`) con dos motores intercambiables:
//   publico  → servicio gratuito de FOSSGIS (OSRM). Es el valor por defecto: lento, con cola y sin poder bloquear calles.
//   valhalla → motor propio autoalojado (docker compose --profile calles up -d). Sin cola, permite excluir el tramo
//              cerrado en cada petición y usar el perfil de autobús.
// Todo se configura con variables de entorno (ver INSTALACION.md); no hay rutas ni direcciones fijas.
// Coordenadas de entrada y salida: [lat, lng]. Distancias en metros.

import { crearDisyuntor } from './disyuntor.mjs';

const num = (v, d) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : d);

export function configDesdeEntorno(env = process.env) {
  const quitaBarra = (s) => String(s).replace(/\/+$/, '');
  return {
    motor: String(env.ROUTING_ENGINE || 'publico').toLowerCase() === 'valhalla' ? 'valhalla' : 'publico',
    url: quitaBarra(env.ROUTING_URL || 'http://localhost:8002'),
    // 'auto' (coche) o 'bus' (respeta carriles y giros de autobús). Las caminatas siempre usan 'pedestrian'.
    costoAuto: String(env.ROUTING_CAR_COSTING || 'auto').toLowerCase() === 'bus' ? 'bus' : 'auto',
    // Si el motor propio no responde, se usa el servicio público (ROUTING_FALLBACK=0 lo desactiva)
    respaldoPublico: String(env.ROUTING_FALLBACK ?? '1') !== '0',
    timeoutMs: num(env.ROUTING_TIMEOUT_MS, 5000),
    publico: {
      car: quitaBarra(env.ROUTING_PUBLIC_CAR_URL || 'https://routing.openstreetmap.de/routed-car'),
      foot: quitaBarra(env.ROUTING_PUBLIC_FOOT_URL || 'https://routing.openstreetmap.de/routed-foot'),
      pausaMs: num(env.ROUTING_PUBLIC_GAP_MS, 1100),
      maxCola: num(env.ROUTING_PUBLIC_MAX_QUEUE, 20),
      userAgent: env.ROUTING_USER_AGENT || 'EnlaceCuliacan/1.0 (Movilidad Culiacan)',
    },
    // Cómo se bloquea el tramo cerrado en Valhalla (polígonos finos a lo largo de la calle)
    cierre: {
      anchoM: num(env.ROUTING_CLOSURE_WIDTH_M, 14),
      recorteM: num(env.ROUTING_CLOSURE_TRIM_M, 25), // no se bloquean los extremos para poder salir/entrar por ellos
      perimetroMaxM: num(env.ROUTING_EXCLUDE_MAX_PERIMETER_M, 9500), // Valhalla rechaza más de 10 000 m por defecto
    },
  };
}

// ---------- utilidades geométricas ----------
const KM_LAT = 111.32;
const distM = (a, b) => {
  const kmLng = KM_LAT * Math.cos((((a[0] + b[0]) / 2) * Math.PI) / 180);
  return Math.hypot((b[0] - a[0]) * KM_LAT, (b[1] - a[1]) * kmLng) * 1000;
};

// Decodifica una polilínea de Google/Valhalla (precisión 6 en Valhalla) a [[lat, lng], ...]
export function decodificarPolilinea(texto, precision = 6) {
  const f = 10 ** precision;
  const out = [];
  let i = 0;
  let lat = 0;
  let lng = 0;
  const lee = () => {
    let r = 0;
    let s = 0;
    let b;
    do {
      b = texto.charCodeAt(i++) - 63;
      r |= (b & 0x1f) << s;
      s += 5;
    } while (b >= 0x20 && i <= texto.length);
    return r & 1 ? ~(r >> 1) : r >> 1;
  };
  while (i < texto.length) {
    lat += lee();
    lng += lee();
    out.push([lat / f, lng / f]);
  }
  return out;
}

// Recorta `recorteM` de cada extremo de la polilínea y la remuestrea cada ~`pasoM` metros
function tramoInterior(coords, recorteM, pasoM) {
  const acum = [0];
  for (let i = 1; i < coords.length; i++) acum.push(acum[i - 1] + distM(coords[i - 1], coords[i]));
  const total = acum[acum.length - 1];
  if (total < recorteM * 2 + 40) return [];
  const en = (d) => {
    let i = 1;
    while (i < acum.length - 1 && acum[i] < d) i++;
    const seg = acum[i] - acum[i - 1] || 1;
    const t = Math.min(1, Math.max(0, (d - acum[i - 1]) / seg));
    return [coords[i - 1][0] + (coords[i][0] - coords[i - 1][0]) * t, coords[i - 1][1] + (coords[i][1] - coords[i - 1][1]) * t];
  };
  const ini = recorteM;
  const fin = total - recorteM;
  const n = Math.max(1, Math.ceil((fin - ini) / pasoM));
  const out = [];
  for (let k = 0; k <= n; k++) out.push(en(ini + ((fin - ini) * k) / n));
  return out;
}

// Polígonos finos ([[lng, lat], ...] cerrados) a lo largo del tramo cerrado, para `exclude_polygons` de Valhalla.
// Devuelve [] si el tramo es muy corto o si no cabe en el perímetro que acepta el motor (se confía entonces en la
// validación de solape del servidor).
export function poligonosDeCierre(coords, { anchoM = 14, recorteM = 25, perimetroMaxM = 9500 } = {}) {
  for (const pasoM of [40, 80, 160, 320]) {
    const pts = tramoInterior(coords, recorteM, pasoM);
    if (pts.length < 2) return [];
    const polys = [];
    let perimetro = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const kmLng = KM_LAT * Math.cos((a[0] * Math.PI) / 180);
      let dx = (b[1] - a[1]) * kmLng * 1000; // metros
      let dy = (b[0] - a[0]) * KM_LAT * 1000;
      const len = Math.hypot(dx, dy);
      if (len < 1) continue;
      dx /= len;
      dy /= len;
      const mitad = anchoM / 2;
      const ext = 3; // solapa un poco con el rectángulo vecino
      const punto = (p, along, side) => [
        p[1] + ((dx * along - dy * side) / 1000) / kmLng,
        p[0] + ((dy * along + dx * side) / 1000) / KM_LAT,
      ];
      const ring = [punto(a, -ext, -mitad), punto(b, ext, -mitad), punto(b, ext, mitad), punto(a, -ext, mitad)];
      ring.push(ring[0]);
      polys.push(ring);
      perimetro += 2 * (len + 2 * ext + anchoM);
    }
    if (polys.length && perimetro <= perimetroMaxM) return polys;
  }
  return [];
}

// ---------- motor público (OSRM de FOSSGIS) ----------
function crearPublico(cfg) {
  const p = cfg.publico;
  let cola = Promise.resolve();
  let pendientes = 0;
  let ultimo = 0;
  const disyuntor = crearDisyuntor();
  const pedir = async (url, timeoutMs) => {
    if (disyuntor.abierto) throw new Error('Servicio de calles en pausa por fallos seguidos');
    let r;
    try {
      r = await fetch(url, { headers: { 'User-Agent': p.userAgent }, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      disyuntor.fallo();
      throw e;
    }
    if (r.status >= 500 || r.status === 429) disyuntor.fallo();
    else disyuntor.ok();
    if (!r.ok) {
      const e = new Error(`Servicio de calles: ${r.status}`);
      e.status = r.status;
      throw e;
    }
    return r.json();
  };
  // El servicio público bloquea a quien le manda ráfagas: una petición a la vez y espaciadas
  const enCola = (url) => {
    if (pendientes >= p.maxCola) return Promise.reject(new Error('Servicio de calles saturado'));
    pendientes++;
    const run = cola.then(async () => {
      const espera = ultimo + p.pausaMs - Date.now();
      if (espera > 0) await new Promise((r) => setTimeout(r, espera));
      ultimo = Date.now();
      return pedir(url, cfg.timeoutMs);
    });
    cola = run.catch(() => {}).finally(() => pendientes--);
    return run;
  };
  return async ({ perfil, puntos, alternativas, pasos, directo, timeoutMs }) => {
    const coords = puntos.map(([la, ln]) => `${ln.toFixed(5)},${la.toFixed(5)}`).join(';');
    const base = perfil === 'foot' ? p.foot : p.car;
    const via = perfil === 'foot' && pasos ? 'foot' : 'driving';
    const url =
      `${base}/route/v1/${via}/${coords}?overview=full&geometries=geojson` +
      (pasos ? '&steps=true' : '&continue_straight=false') +
      (alternativas && puntos.length === 2 ? '&alternatives=3' : '');
    const json = directo ? await pedir(url, timeoutMs || cfg.timeoutMs) : await enCola(url);
    return (json?.routes || []).map((rt) => {
      const calles = [];
      for (const leg of rt.legs || []) {
        for (const st of leg.steps || []) {
          const nm = String(st?.name || '').trim();
          if (nm && !calles.includes(nm)) calles.push(nm);
        }
      }
      return {
        coords: (rt?.geometry?.coordinates || []).map(([ln, lt]) => [lt, ln]),
        dist: Number(rt?.distance) || Infinity,
        calles,
      };
    });
  };
}

// ---------- motor propio (Valhalla) ----------
function viajeARuta(trip) {
  const coords = [];
  const calles = [];
  for (const leg of trip?.legs || []) {
    const pts = decodificarPolilinea(leg.shape || '');
    coords.push(...(coords.length ? pts.slice(1) : pts));
    for (const m of leg.maneuvers || []) {
      for (const nm of m.street_names || []) if (nm && !calles.includes(nm)) calles.push(nm);
    }
  }
  const km = Number(trip?.summary?.length);
  return { coords, dist: Number.isFinite(km) ? km * 1000 : Infinity, calles };
}

function crearValhalla(cfg) {
  const llamar = async (cuerpo, timeoutMs) => {
    const r = await fetch(`${cfg.url}/route`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cuerpo),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) {
      const e = new Error(`Motor de calles: ${r.status}`);
      e.status = r.status;
      throw e;
    }
    return r.json();
  };
  return async ({ perfil, puntos, alternativas, pasos, evitar, timeoutMs }) => {
    const cuerpo = {
      locations: puntos.map(([lat, lon]) => ({ lat, lon, type: 'break' })),
      costing: perfil === 'foot' ? 'pedestrian' : cfg.costoAuto,
      directions_options: { units: 'kilometers', ...(pasos ? {} : { directions_type: 'none' }) },
    };
    if (alternativas && puntos.length === 2) cuerpo.alternates = 3;
    const polys = evitar && evitar.length >= 2 ? poligonosDeCierre(evitar, cfg.cierre) : [];
    const t = timeoutMs || cfg.timeoutMs;
    let json;
    try {
      json = await llamar(polys.length ? { ...cuerpo, exclude_polygons: polys } : cuerpo, t);
    } catch (e) {
      // Si al bloquear el tramo no queda ningún camino, se devuelve el mejor sin bloquear: el servidor
      // comprueba cuánto recorre del cierre y lo marca (avoidsClosed) en lugar de no dar nada.
      if (polys.length && e.status >= 400 && e.status < 500) json = await llamar(cuerpo, t);
      else throw e;
    }
    return [json?.trip, ...(json?.alternates || []).map((a) => a?.trip)].filter(Boolean).map(viajeARuta);
  };
}

// ---------- fachada ----------
export function crearRuteo(cfg = configDesdeEntorno()) {
  const publico = crearPublico(cfg);
  const propio = cfg.motor === 'valhalla' ? crearValhalla(cfg) : null;
  const estado = { motor: cfg.motor, ultimoError: null, usoRespaldo: 0, ok: 0 };
  let avisoRespaldoMs = 0;

  async function rutear(opts) {
    let rutas;
    if (propio) {
      try {
        rutas = await propio(opts);
        estado.ok++;
      } catch (e) {
        estado.ultimoError = String(e?.message || e);
        // 4xx = el motor respondió que no hay camino: no tiene caso preguntar al servicio público
        const sinCamino = e?.status >= 400 && e?.status < 500;
        if (sinCamino || !cfg.respaldoPublico) throw e;
        estado.usoRespaldo++;
        if (Date.now() - avisoRespaldoMs > 60000) {
          avisoRespaldoMs = Date.now();
          console.warn(`[ruteo] El motor propio no respondió (${estado.ultimoError}); se usa el servicio público.`);
        }
        rutas = await publico(opts);
      }
    } else {
      rutas = await publico(opts);
    }
    if (!rutas.length) throw new Error('Sin trayecto');
    return rutas;
  }

  return {
    config: cfg,
    estado,
    rutear,
    // Solo el motor propio puede bloquear el tramo cerrado en la petición
    soportaEvitar: cfg.motor === 'valhalla',
  };
}

export const ruteo = crearRuteo();
