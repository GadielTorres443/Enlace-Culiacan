// Mide la cobertura de calles de OpenStreetMap en Culiacán (solo lectura; no toca la app ni la base de datos).
// Uso:  node scripts/osm-cobertura.mjs
// Variables opcionales:
//   OSM_BBOX       "sur,oeste,norte,este"  (por defecto el área urbana de Culiacán)
//   OVERPASS_URL   endpoint Overpass       (por defecto https://overpass-api.de/api/interpreter)
//   OSM_SALIDA     carpeta donde guardar el JSON de resultados (por defecto ./auditoria)
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const BBOX = process.env.OSM_BBOX || '24.72,-107.52,24.88,-107.30';
const URL_OVERPASS = process.env.OVERPASS_URL || 'https://overpass-api.de/api/interpreter';
const SALIDA = process.env.OSM_SALIDA || 'auditoria';

const consulta = `[out:json][timeout:180];
way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link|service)$"](${BBOX});
out tags geom;`;

const km = (g) => {
  let t = 0;
  for (let i = 1; i < g.length; i++) {
    const dLat = ((g[i].lat - g[i - 1].lat) * Math.PI) / 180;
    const dLon = ((g[i].lon - g[i - 1].lon) * Math.PI) / 180;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos((g[i].lat * Math.PI) / 180) * Math.cos((g[i - 1].lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
    t += 12742 * Math.asin(Math.sqrt(a));
  }
  return t;
};

const t0 = Date.now();
let elements;
for (let intento = 1; intento <= 4; intento++) {
  try {
    const res = await fetch(URL_OVERPASS, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'EnlaceCuliacan-cobertura/1.0' },
      body: 'data=' + encodeURIComponent(consulta),
      signal: AbortSignal.timeout(200000),
    });
    if (!res.ok) throw new Error(`Overpass respondió ${res.status}`);
    ({ elements } = await res.json());
    break;
  } catch (e) {
    console.error(`Intento ${intento} falló: ${e.message}`);
    if (intento === 4) throw new Error('Overpass saturado: reintenta más tarde, reduce OSM_BBOX o usa un extracto local (ver auditoria/CALLES_Culiacan.md)');
    await new Promise((r) => setTimeout(r, 15000 * intento));
  }
}

const porClase = {};
for (const w of elements) {
  const t = w.tags || {};
  const c = (porClase[t.highway] ||= { tramos: 0, km: 0, conNombre: 0, kmConNombre: 0, conSentido: 0, conVelocidad: 0, conCarriles: 0, conSuperficie: 0 });
  const L = km(w.geometry || []);
  c.tramos++; c.km += L;
  if (t.name) { c.conNombre++; c.kmConNombre += L; }
  if (t.oneway) c.conSentido++;
  if (t.maxspeed) c.conVelocidad++;
  if (t.lanes) c.conCarriles++;
  if (t.surface) c.conSuperficie++;
}
const tot = Object.values(porClase).reduce((a, c) => ({ tramos: a.tramos + c.tramos, km: a.km + c.km, kmConNombre: a.kmConNombre + c.kmConNombre }), { tramos: 0, km: 0, kmConNombre: 0 });
const resumen = {
  fecha: new Date().toISOString(), bbox: BBOX, fuente: URL_OVERPASS, segundos: Math.round((Date.now() - t0) / 1000),
  tramosTotal: tot.tramos, kmTotal: +tot.km.toFixed(1), pctKmConNombre: +((100 * tot.kmConNombre) / tot.km).toFixed(1),
  porClase: Object.fromEntries(Object.entries(porClase).map(([k, c]) => [k, { ...c, km: +c.km.toFixed(1), kmConNombre: +c.kmConNombre.toFixed(1) }])),
};
mkdirSync(SALIDA, { recursive: true });
writeFileSync(join(SALIDA, 'osm-cobertura.json'), JSON.stringify(resumen, null, 2));
console.log(JSON.stringify(resumen, null, 2));
