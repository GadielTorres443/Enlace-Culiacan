// Ruteo por calles: decodificación, polígonos del tramo cerrado y los dos motores (Valhalla simulado + respaldo público).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { configDesdeEntorno, crearRuteo, decodificarPolilinea, poligonosDeCierre } from '../ruteo.mjs';

function codificar(coords, precision = 6) {
  const f = 10 ** precision;
  let pl = 0;
  let pg = 0;
  let out = '';
  const un = (v) => {
    v = v < 0 ? ~(v << 1) : v << 1;
    let s = '';
    while (v >= 0x20) {
      s += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
      v >>= 5;
    }
    return s + String.fromCharCode(v + 63);
  };
  for (const [lat, lng] of coords) {
    const la = Math.round(lat * f);
    const ln = Math.round(lng * f);
    out += un(la - pl) + un(ln - pg);
    pl = la;
    pg = ln;
  }
  return out;
}

function servidor(handler) {
  return new Promise((resolve) => {
    const s = http.createServer(async (req, res) => {
      let body = '';
      for await (const c of req) body += c;
      const { status = 200, json } = handler(req, body ? JSON.parse(body) : null);
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(json));
    });
    s.listen(0, '127.0.0.1', () => resolve({ s, url: `http://127.0.0.1:${s.address().port}` }));
  });
}

const A = [24.8, -107.4];
const B = [24.81, -107.39];

test('decodifica polilíneas de precisión 6', () => {
  const pts = [[24.80123, -107.39456], [24.8105, -107.3901], [24.82, -107.38]];
  const out = decodificarPolilinea(codificar(pts));
  assert.equal(out.length, 3);
  out.forEach((p, i) => {
    assert.ok(Math.abs(p[0] - pts[i][0]) < 1e-6 && Math.abs(p[1] - pts[i][1]) < 1e-6);
  });
});

test('polígonos del cierre: dejan libres los extremos, caben en el perímetro y se omiten si es muy corto', () => {
  const largo = [[24.8, -107.4], [24.8, -107.39]]; // ~1 km
  const polys = poligonosDeCierre(largo);
  assert.ok(polys.length >= 10);
  for (const ring of polys) {
    assert.equal(ring.length, 5);
    assert.deepEqual(ring[0], ring[4]);
    // formato [lng, lat]
    assert.ok(ring[0][0] < -100 && ring[0][1] > 20);
  }
  const lngs = polys.flat().map((p) => p[0]);
  assert.ok(Math.min(...lngs) > -107.4 + 0.0002, 'no bloquea el extremo inicial');
  assert.ok(Math.max(...lngs) < -107.39 - 0.0002, 'no bloquea el extremo final');
  assert.deepEqual(poligonosDeCierre([[24.8, -107.4], [24.8003, -107.4]]), []);
  assert.deepEqual(poligonosDeCierre(largo, { perimetroMaxM: 50 }), []);
});

test('Valhalla: pide el perfil, bloquea el cierre y devuelve las alternativas', async () => {
  let recibido;
  const motor = await servidor((req, body) => {
    recibido = { url: req.url, body };
    const trip = (coords, km) => ({ legs: [{ shape: codificar(coords), maneuvers: [{ street_names: ['Calle Uno'] }] }], summary: { length: km } });
    return { json: { trip: trip([A, B], 1.2), alternates: [{ trip: trip([A, [24.8, -107.39], B], 1.9) }] } };
  });
  try {
    const r = crearRuteo(configDesdeEntorno({ ROUTING_ENGINE: 'valhalla', ROUTING_URL: motor.url, ROUTING_CAR_COSTING: 'bus' }));
    assert.equal(r.soportaEvitar, true);
    const cierre = [[24.8, -107.4], [24.8, -107.39]];
    const rutas = await r.rutear({ perfil: 'car', puntos: [A, B], alternativas: true, evitar: cierre, pasos: true });
    assert.equal(recibido.url, '/route');
    assert.equal(recibido.body.costing, 'bus');
    assert.equal(recibido.body.alternates, 3);
    assert.ok(recibido.body.exclude_polygons.length >= 10);
    assert.equal(rutas.length, 2);
    assert.equal(rutas[0].dist, 1200);
    assert.deepEqual(rutas[0].calles, ['Calle Uno']);
    assert.ok(Math.abs(rutas[0].coords[0][0] - A[0]) < 1e-6);

    await r.rutear({ perfil: 'foot', puntos: [A, B] });
    assert.equal(recibido.body.costing, 'pedestrian');
    assert.equal(recibido.body.exclude_polygons, undefined);
  } finally {
    motor.s.close();
  }
});

test('Valhalla: si bloquear el cierre no deja camino, reintenta sin bloquear', async () => {
  const llamadas = [];
  const motor = await servidor((req, body) => {
    llamadas.push(!!body.exclude_polygons);
    if (body.exclude_polygons) return { status: 400, json: { error_code: 442 } };
    return { json: { trip: { legs: [{ shape: codificar([A, B]) }], summary: { length: 1 } } } };
  });
  try {
    const r = crearRuteo(configDesdeEntorno({ ROUTING_ENGINE: 'valhalla', ROUTING_URL: motor.url }));
    const rutas = await r.rutear({ perfil: 'car', puntos: [A, B], evitar: [[24.8, -107.4], [24.8, -107.39]] });
    assert.equal(rutas.length, 1);
    assert.deepEqual(llamadas, [true, false]);
  } finally {
    motor.s.close();
  }
});

test('Si el motor propio no responde se usa el servicio público; con ROUTING_FALLBACK=0 falla', async () => {
  const publico = await servidor((req) => {
    assert.match(req.url, /^\/route\/v1\/driving\/-107\.40000,24\.80000;-107\.39000,24\.81000/);
    return {
      json: {
        routes: [{ distance: 1500, geometry: { coordinates: [[-107.4, 24.8], [-107.39, 24.81]] }, legs: [{ steps: [{ name: 'Obregón' }] }] }],
      },
    };
  });
  const base = { ROUTING_ENGINE: 'valhalla', ROUTING_URL: 'http://127.0.0.1:1', ROUTING_PUBLIC_CAR_URL: publico.url, ROUTING_PUBLIC_FOOT_URL: publico.url, ROUTING_PUBLIC_GAP_MS: '0' };
  try {
    const r = crearRuteo(configDesdeEntorno(base));
    const rutas = await r.rutear({ perfil: 'car', puntos: [A, B] });
    assert.deepEqual(rutas[0].coords, [A, B]);
    assert.deepEqual(rutas[0].calles, ['Obregón']);
    assert.equal(r.estado.usoRespaldo, 1);

    const estricto = crearRuteo(configDesdeEntorno({ ...base, ROUTING_FALLBACK: '0' }));
    await assert.rejects(() => estricto.rutear({ perfil: 'car', puntos: [A, B] }));
  } finally {
    publico.s.close();
  }
});

test('Por defecto se usa el servicio público y no se bloquea el cierre', () => {
  const r = crearRuteo(configDesdeEntorno({}));
  assert.equal(r.config.motor, 'publico');
  assert.equal(r.soportaEvitar, false);
});
