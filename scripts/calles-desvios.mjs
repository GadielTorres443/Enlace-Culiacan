// Prueba lado a lado de desvíos: cierra un tramo (~300-600 m) de varias rutas oficiales y compara qué rodeo da
// el servicio público (sin poder bloquear; se toma la mejor de sus 3 alternativas) contra el motor propio (con bloqueo).
// Uso: npm run calles:desvios     Variables: ROUTING_URL, COMPARAR_N (12), COMPARAR_SALIDA (auditoria)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { configDesdeEntorno, crearRuteo } from '../backend/ruteo.mjs';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rutas = JSON.parse(fs.readFileSync(path.join(raiz, 'demo/src/data/officialRoutes.json'), 'utf8'));
const N = Number(process.env.COMPARAR_N) || 12;
const propio = crearRuteo(configDesdeEntorno({ ROUTING_ENGINE: 'valhalla', ROUTING_URL: process.env.ROUTING_URL || 'http://localhost:8002', ROUTING_FALLBACK: '0' }));
const publico = crearRuteo(configDesdeEntorno({ ROUTING_ENGINE: 'publico' }));
const dM = (a, b) => Math.hypot((a[0] - b[0]) * 111320, (a[1] - b[1]) * 101000);
const largo = (c) => c.slice(1).reduce((s, p, i) => s + dM(c[i], p), 0);
// % del cierre que el trayecto recorre (puntos del cierre a menos de 10 m del trayecto)
const solape = (ruta, cierre) => {
  let n = 0;
  for (const q of cierre) if (ruta.some((p) => dM(p, q) < 10)) n++;
  return Math.round((100 * n) / cierre.length);
};
const densa = (c) => { const o = [c[0]]; for (let i = 1; i < c.length; i++) { const k = Math.ceil(dM(c[i - 1], c[i]) / 10); for (let t = 1; t <= k; t++) o.push([c[i - 1][0] + ((c[i][0] - c[i - 1][0]) * t) / k, c[i - 1][1] + ((c[i][1] - c[i - 1][1]) * t) / k]); } return o; };

const casos = [];
for (const r of rutas) {
  const ida = (r.ida || []).filter((p) => Array.isArray(p));
  if (ida.length < 30) continue;
  const i = Math.floor(ida.length * 0.4);
  let j = i;
  while (j < ida.length - 1 && largo(ida.slice(i, j + 1)) < 450) j++;
  const cierre = ida.slice(i, j + 1);
  if (cierre.length >= 2 && largo(cierre) >= 250) casos.push({ ruta: r.code || r.id, cierre });
}
const sel = casos.filter((_, k) => k % Math.max(1, Math.floor(casos.length / N)) === 0).slice(0, N);

const filas = [];
for (const c of sel) {
  const cierre = densa(c.cierre);
  const A = c.cierre[0];
  const B = c.cierre[c.cierre.length - 1];
  const fila = { ruta: c.ruta, cierreM: Math.round(largo(c.cierre)) };
  try {
    const rs = await propio.rutear({ perfil: 'car', puntos: [A, B], alternativas: true, evitar: c.cierre });
    const mejor = rs.map((x) => ({ s: solape(x.coords, cierre), km: x.dist / 1000 })).sort((a, b) => a.s - b.s || a.km - b.km)[0];
    fila.propio = { solapePct: mejor.s, km: +mejor.km.toFixed(2) };
  } catch (e) { fila.propio = { error: String(e.message) }; }
  try {
    const rs = await publico.rutear({ perfil: 'car', puntos: [A, B], alternativas: true });
    const mejor = rs.map((x) => ({ s: solape(x.coords, cierre), km: x.dist / 1000 })).sort((a, b) => a.s - b.s || a.km - b.km)[0];
    fila.publico = { solapePct: mejor.s, km: +mejor.km.toFixed(2) };
  } catch (e) { fila.publico = { error: String(e.message) }; }
  await new Promise((r) => setTimeout(r, 1100));
  filas.push(fila);
  console.log(fila.ruta, fila.cierreM + ' m', JSON.stringify(fila.propio), JSON.stringify(fila.publico));
}
const evita = (k) => filas.filter((f) => f[k]?.solapePct != null && f[k].solapePct <= 10).length;
const resumen = { fecha: new Date().toISOString(), casos: filas.length, propioEvitaCierre: evita('propio'), publicoEvitaCierre: evita('publico'), propioErrores: filas.filter((f) => f.propio?.error).length, publicoErrores: filas.filter((f) => f.publico?.error).length };
const salida = path.resolve(raiz, process.env.COMPARAR_SALIDA || 'auditoria');
fs.mkdirSync(salida, { recursive: true });
fs.writeFileSync(path.join(salida, 'calles-desvios.json'), JSON.stringify({ resumen, filas }, null, 2));
console.log(JSON.stringify(resumen));
