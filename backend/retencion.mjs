// Limpieza periódica. Las sesiones vencidas del panel se borran siempre. El historial (GPS, eventos y avisos) solo se
// borra si se define RETENTION_DAYS: es definitivo y los reportes dejan de cubrir las fechas borradas.
import { db } from './conexion.mjs';

const days = Number(process.env.RETENTION_DAYS);
export const RETENTION_DAYS = Number.isFinite(days) && days >= 1 ? Math.floor(days) : 0;

export async function purgeOldData(now = Date.now()) {
  await db.prepare('DELETE FROM gov_sessions WHERE expires_at_ms <= ?').run(now);
  if (!RETENTION_DAYS) return null;
  const cutoff = now - RETENTION_DAYS * 24 * 3600000;
  const gps = await db.prepare('DELETE FROM gps_history WHERE recorded_ms < ?').run(cutoff);
  const events = await db.prepare('DELETE FROM events WHERE created_ms < ?').run(cutoff);
  const alerts = await db
    .prepare("DELETE FROM alerts WHERE created_at < to_char(to_timestamp(? / 1000.0), 'YYYY-MM-DD HH24:MI:SS')")
    .run(cutoff);
  const out = { gps: gps.changes, events: events.changes, alerts: alerts.changes };
  if (out.gps + out.events + out.alerts) console.log(`Limpieza de más de ${RETENTION_DAYS} días:`, out);
  return out;
}

let last = 0;
export async function purgeOldDataPeriodically() {
  if (Date.now() - last < 6 * 3600000) return;
  last = Date.now();
  await purgeOldData();
}
