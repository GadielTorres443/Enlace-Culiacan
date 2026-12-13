// Historial de eventos y resumen por rango de fechas para el panel del administrador
import { db } from './db.mjs';

const COLUMNS = {
  bunching: 'bunching',
  detour: 'detour',
  signal_lost: 'signalLost',
  ramp_requested: 'rampRequested',
  ramp_assisted: 'rampAssisted',
  demand: 'demand',
  sos: 'sos',
};
const emptyCounts = () => ({
  bunching: 0,
  detour: 0,
  signalLost: 0,
  offlineMinutes: 0,
  demand: 0,
  rampRequested: 0,
  rampAssisted: 0,
  sos: 0,
});

export async function logEvent(type, routeId = null, driverId = null, value = null) {
  await db.prepare('INSERT INTO events (type, route_id, driver_id, value, created_ms) VALUES (?, ?, ?, ?, ?)').run(
    type,
    routeId,
    driverId,
    value,
    Date.now()
  );
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function parseRange(from, to) {
  if (!DAY.test(from || '') || !DAY.test(to || '') || from > to) return null;
  // new Date() convierte el 31 de febrero en 3 de marzo: la fecha debe existir tal cual
  const exists = (day) => {
    const [y, m, d] = day.split('-').map(Number);
    const date = new Date(Date.UTC(y, m - 1, d));
    return date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
  };
  if (!exists(from) || !exists(to)) return null;
  const fromMs = new Date(`${from}T00:00:00`).getTime();
  const toMs = new Date(`${to}T23:59:59.999`).getTime();
  return Number.isFinite(fromMs) && Number.isFinite(toMs) ? { from, to, fromMs, toMs } : null;
}

export async function buildReport(range, routesById) {
  const rows = await db
    .prepare(
      `SELECT route_id, type, COUNT(*) AS total, SUM(value) AS value FROM events
       WHERE created_ms BETWEEN ? AND ? GROUP BY route_id, type`
    )
    .all(range.fromMs, range.toMs);

  const byRoute = new Map();
  const totals = emptyCounts();
  for (const row of rows) {
    const id = row.route_id || '';
    if (!byRoute.has(id)) {
      const route = routesById.get(id);
      byRoute.set(id, { routeId: id, routeName: route ? `${route.code} ${route.name}` : 'Sin ruta', ...emptyCounts() });
    }
    const target = byRoute.get(id);
    const key = row.type === 'signal_back' ? 'offlineMinutes' : COLUMNS[row.type];
    if (!key) continue;
    const amount = row.type === 'signal_back' ? Math.round(Number(row.value || 0) / 60) : Number(row.total);
    target[key] += amount;
    totals[key] += amount;
  }

  const alerts = (await db
    .prepare(
      `SELECT badge, type, COUNT(*) AS total, SUM(CASE WHEN verified = 0 THEN 1 ELSE 0 END) AS unverified
       FROM alerts WHERE created_at BETWEEN ? AND ? GROUP BY badge, type ORDER BY total DESC`
    )
    .all(`${range.from} 00:00:00`, `${range.to} 23:59:59`))
    .map((a) => ({ badge: a.badge, type: a.type, total: Number(a.total), unverified: Number(a.unverified) }));

  const first = await db.prepare('SELECT MIN(created_ms) AS ms FROM events').get();

  return {
    from: range.from,
    to: range.to,
    historySince: first?.ms ? Number(first.ms) : null,
    totals,
    routes: [...byRoute.values()].sort(
      (a, b) => b.bunching + b.detour + b.demand - (a.bunching + a.detour + a.demand)
    ),
    alerts,
  };
}

export function reportRows(report) {
  const line = (name, c) => [name, c.bunching, c.detour, c.signalLost, c.offlineMinutes, c.demand, c.rampRequested, c.rampAssisted, c.sos];
  return {
    headers: ['Ruta', 'Empalmes', 'Desvíos', 'Pérdidas de señal', 'Minutos sin señal', 'Puntos de espera', 'Rampas solicitadas', 'Rampas atendidas', 'SOS'],
    rows: [
      ...report.routes.map((r) => line(r.routeName, r)),
      line(`Total ${report.from} a ${report.to}`, report.totals),
      [],
      ['Avisos por tipo', 'Cantidad', 'Sin verificar'],
      ...report.alerts.map((a) => [a.badge, a.total, a.unverified]),
    ],
  };
}