// Compara el motor propio (Valhalla) con el servicio público sobre trayectos reales de las 47 rutas, sin tocar la app.
// Uso:  npm run calles:comparar            (N trayectos con ROUTING_URL, por defecto http://localhost:8002)
// Variables: ROUTING_URL, COMPARAR_N (por defecto 20), COMPARAR_PERFIL (car|foot), COMPARAR_COSTING (auto|bus),
//            COMPARAR_SALIDA (carpeta del JSON; por defecto auditoria)
// El servicio público se consulta espaciado (1 petición por segundo) para no ser bloqueado.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { configDesdeEntorno, crearRuteo } from '../backend/ruteo.mjs';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rutas = JSON.parse(fs.readFileSync(path.join(raiz, 'demo/src/data/officialRoutes.json'), 'utf8'));
const N = Number(process.env.COMPARAR_N) || 20;
const perfil = process.env.COMPARAR_PERFIL === 'foot' ? 'foot' : 'car';

const propio = crearRuteo(
  configDesdeEntorno({
    ROUTING_ENGINE: 'valhalla',
    ROUTING_URL: process.env.ROUTING_URL || 'http://localhost:8002',
    ROUTING_CAR_COSTING: process.env.COMPARAR_COSTING || 'auto',
    ROUTING_FALLBACK: '0',
  })
);
const publico = crearRuteo(configDesdeEntorno({ ROUTING_ENGINE: 'publico' }));

// Un trayecto por ruta: un punto cualquiera de la ida y otro ~1.5-3 km adelante
const dist = (a, b) => Math.hypot((a[0] - b[0]) * 111.32, (a[1] - b[1]) * 101);
const pares = [];
for (const r of rutas) {
  const ida = (r.ida || []).filter((p) => Array.isArray(p) && p.length >= 2);
  if (ida.length < 20) continue;
  const i = Math.floor(ida.length * 0.2);
  const j = ida.findIndex((p, k) => k > i && dist(ida[i], p) > 1.5);
  if (j > 0) pares.push({ ruta: r.code || r.id, a: ida[i], b: ida[j] });
}
const muestra = pares.filter((_, k) => k % Math.max(1, Math.floor(pares.length / N)) === 0).slice(0, N);

const filas = [];
for (const par of muestra) {
  const fila = { ruta: par.ruta };
  for (const [nombre, motor] of [['propio', propio], ['publico', publico]]) {
    const t0 = Date.now();
    try {
      const [rt] = await motor.rutear({ perfil, puntos: [par.a, par.b] });
      fila[nombre] = { km: +(rt.dist / 1000).toFixed(2), ms: Date.now() - t0, calles: rt.calles.slice(0, 3) };
    } catch (e) {
      fila[nombre] = { error: String(e.message || e), ms: Date.now() - t0 };
    }
    if (nombre === 'publico') await new Promise((r) => setTimeout(r, 1100));
  }
  filas.push(fila);
  console.log(fila.ruta, JSON.stringify(fila.propio), JSON.stringify(fila.publico));
}

const ok = filas.filter((f) => f.propio?.km && f.publico?.km);
const med = (xs) => (xs.length ? xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)] : null);
const resumen = {
  fecha: new Date().toISOString(),
  perfil,
  trayectos: filas.length,
  propioFalla: filas.filter((f) => f.propio?.error).length,
  publicoFalla: filas.filter((f) => f.publico?.error).length,
  msMedianaPropio: med(filas.map((f) => f.propio?.ms).filter(Boolean)),
  msMedianaPublico: med(filas.map((f) => f.publico?.ms).filter(Boolean)),
  difKmMediana: med(ok.map((f) => +(f.propio.km - f.publico.km).toFixed(2))),
  pctDentro10: ok.length ? Math.round((100 * ok.filter((f) => Math.abs(f.propio.km - f.publico.km) / f.publico.km <= 0.1).length) / ok.length) : null,
};
const salida = path.resolve(raiz, process.env.COMPARAR_SALIDA || 'auditoria');
fs.mkdirSync(salida, { recursive: true });
fs.writeFileSync(path.join(salida, 'calles-comparacion.json'), JSON.stringify({ resumen, filas }, null, 2));
console.log(JSON.stringify(resumen, null, 2));
