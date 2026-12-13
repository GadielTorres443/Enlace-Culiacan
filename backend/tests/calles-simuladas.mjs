// Servicio de calles simulado para las pruebas (se carga con --import): no usa internet.
// Responde trayectos en escuadra y rechaza las peticiones en ráfaga, como el servicio real.
const realFetch = globalThis.fetch;
let last = 0;
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (!u.includes('routing.openstreetmap.de')) return realFetch(url, opts);
  const now = Date.now();
  const burst = now - last < 900;
  last = now;
  if (burst) return new Response('{}', { status: 429 });
  const pts = u.match(/driving\/([^?]+)/)[1].split(';').map((p) => p.split(',').map(Number));
  const route = (corner) => {
    const coords = [pts[0]];
    for (let i = 1; i < pts.length; i++) coords.push(corner(pts[i - 1], pts[i]), pts[i]);
    let distance = 0;
    for (let i = 1; i < coords.length; i++) {
      distance += Math.hypot((coords[i][0] - coords[i - 1][0]) * 101000, (coords[i][1] - coords[i - 1][1]) * 111000);
    }
    return { geometry: { type: 'LineString', coordinates: coords }, distance };
  };
  const routes = [route((a, b) => [b[0], a[1]])];
  if (pts.length === 2) routes.push(route((a, b) => [a[0], b[1]]));
  return new Response(JSON.stringify({ code: 'Ok', routes }), { status: 200 });
};
