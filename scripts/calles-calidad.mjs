// Revisa la calidad de las calles del motor propio contra el trazo oficial GTFS de las 47 rutas:
//  1) distancia de cada punto del trazo a la calle más cercana (vacíos o trazos desalineados);
//  2) ajuste del trazo a la red respetando sentidos (map matching): puntos sin ajustar = calle faltante o sentido incorrecto.
// Uso: npm run calles:calidad     Variables: ROUTING_URL (http://localhost:8002), COMPARAR_SALIDA (auditoria)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const url = (process.env.ROUTING_URL || 'http://localhost:8002').replace(/\/+$/, '');
const rutas = JSON.parse(fs.readFileSync(path.join(raiz, 'demo/src/data/officialRoutes.json'), 'utf8'));
const post = async (ruta, cuerpo) => {
  const r = await fetch(`${url}/${ruta}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo), signal: AbortSignal.timeout(60000) });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, j };
};
const dM = (a, b) => Math.hypot((a[0] - b[0]) * 111320, (a[1] - b[1]) * 101000);

const filas = [];
for (const r of rutas) {
  for (const sentido of ['ida', 'vuelta']) {
    const pts = (r[sentido] || []).filter((p) => Array.isArray(p) && p.length >= 2);
    if (pts.length < 2) continue;
    const fila = { ruta: r.code || r.id, sentido, puntos: pts.length };
    // 1) calle más cercana por punto (en lotes)
    const dist = [];
    for (let i = 0; i < pts.length; i += 200) {
      const lote = pts.slice(i, i + 200);
      const { ok, j } = await post('locate', { locations: lote.map(([lat, lon]) => ({ lat, lon })), costing: 'auto', verbose: true });
      if (!ok) { fila.errorLocate = JSON.stringify(j).slice(0, 120); break; }
      j.forEach((loc, k) => {
        const e = (loc.edges || [])[0];
        dist.push(e ? dM(lote[k], [e.correlated_lat, e.correlated_lon]) : Infinity);
      });
    }
    if (dist.length) {
      const ord = [...dist].sort((a, b) => a - b);
      fila.pctA15m = Math.round((100 * dist.filter((d) => d <= 15).length) / dist.length);
      fila.pctA30m = Math.round((100 * dist.filter((d) => d <= 30).length) / dist.length);
      fila.maxM = Math.round(ord[ord.length - 1]);
    }
    // 2) ajuste a la red respetando sentidos
    const m = await post('trace_attributes', {
      shape: pts.map(([lat, lon]) => ({ lat, lon })),
      costing: 'auto',
      shape_match: 'map_snap',
      trace_options: { gps_accuracy: 12, search_radius: 40, turn_penalty_factor: 0 },
      filters: { attributes: ['matched.type'], action: 'include' },
    });
    if (m.ok) {
      const mp = m.j.matched_points || [];
      const sin = mp.filter((p) => p.type === 'unmatched').length;
      fila.ajusteSinCalle = sin;
      fila.pctAjustado = mp.length ? Math.round((100 * (mp.length - sin)) / mp.length) : null;
    } else {
      fila.ajusteError = (m.j.error || JSON.stringify(m.j)).slice(0, 100);
    }
    filas.push(fila);
  }
}
const prom = (k) => Math.round(filas.filter((f) => f[k] != null).reduce((a, f) => a + f[k], 0) / Math.max(1, filas.filter((f) => f[k] != null).length));
const resumen = {
  fecha: new Date().toISOString(),
  trazos: filas.length,
  pctPuntosA15m: prom('pctA15m'),
  pctPuntosA30m: prom('pctA30m'),
  pctAjustadoPromedio: prom('pctAjustado'),
  trazosConErrorDeAjuste: filas.filter((f) => f.ajusteError).length,
  peores: [...filas].filter((f) => f.pctA30m != null).sort((a, b) => a.pctA30m - b.pctA30m).slice(0, 8),
  peoresAjuste: [...filas].filter((f) => f.pctAjustado != null).sort((a, b) => a.pctAjustado - b.pctAjustado).slice(0, 8),
};
const salida = path.resolve(raiz, process.env.COMPARAR_SALIDA || 'auditoria');
fs.mkdirSync(salida, { recursive: true });
fs.writeFileSync(path.join(salida, 'calles-calidad.json'), JSON.stringify({ resumen, filas }, null, 2));
console.log(JSON.stringify(resumen, null, 1));
