// Datos que deben sobrevivir sin señal: última foto pública del servicio y cola de envíos del chofer.

const SNAPSHOT_KEY = 'enlace_culiacan_snapshot';
const QUEUE_KEY = 'enlace_culiacan_driver_queue';
const MAX_QUEUE = 500;
const STALE_BUS_MS = 30 * 60 * 1000;
// Nunca se guardan datos personales de operadores
export const PRIVATE_DRIVER_FIELDS = [
  'fullName',
  'paternalSurname',
  'maternalSurname',
  'phone',
  'licenseNumber',
  'createdAt',
  'email',
  'emailVerified',
  'phoneVerified',
  'ineLast4',
  'licenseCheck',
  'ineCheck',
  'docsCheckMode',
  'docsCheckedAt',
];

function read(key, fallback) {
  try {
    return JSON.parse(window.localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

const toPublic = (driver) => {
  const copy = { ...driver };
  for (const field of [...PRIVATE_DRIVER_FIELDS, 'rampCoords']) delete copy[field];
  return copy;
};

export function saveSnapshot(patch) {
  const next = { ...read(SNAPSHOT_KEY, {}), ...patch };
  if (patch.drivers) next.drivers = patch.drivers.map(toPublic);
  next.savedAt = Date.now();
  write(SNAPSHOT_KEY, next);
}

export function loadSnapshot() {
  const snapshot = read(SNAPSHOT_KEY, null);
  if (!snapshot) return null;
  const now = Date.now();
  // Un camión sin posición reciente ya no se pinta como en ruta
  snapshot.drivers = (snapshot.drivers || []).map((d) =>
    d.status === 'active' && now - (d.lastGpsMs || snapshot.savedAt) > STALE_BUS_MS
      ? { ...d, status: 'offline' }
      : d
  );
  return snapshot;
}

const pending = (queue) => queue.filter((q) => !q.rejected);
export const queueSize = () => pending(read(QUEUE_KEY, [])).length;
// SOS que el servidor no aceptó (teléfono desvinculado o registro rechazado): se conserva y se avisa al chofer
export const rejectedSos = () => read(QUEUE_KEY, []).find((q) => q.kind === 'sos' && q.rejected) || null;
export const discardRejectedSos = () => saveQueue(pending(read(QUEUE_KEY, [])));
// Al volver a vincular el perfil se intenta de nuevo
export const retryRejectedSos = () => saveQueue(read(QUEUE_KEY, []).map(({ rejected, ...q }) => q));

const listeners = new Set();
export function onQueueChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function saveQueue(queue) {
  write(QUEUE_KEY, queue);
  listeners.forEach((listener) => listener(pending(queue).length));
}

export function enqueue(item) {
  let queue = read(QUEUE_KEY, []);
  // Del SOS solo importa el último estado pedido
  if (item.kind === 'sos') queue = queue.filter((q) => !(q.kind === 'sos' && q.driverId === item.driverId));
  queue.push({ ...item, id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, at: Date.now() });
  // Si se llena, se descartan primero las posiciones más viejas
  while (queue.length > MAX_QUEUE) {
    const oldest = queue.findIndex((q) => q.kind === 'location');
    queue.splice(oldest >= 0 ? oldest : 0, 1);
  }
  saveQueue(queue);
}

let flushing = false;

// Envía en orden (el SOS primero). Se detiene si sigue sin red; lo que el servidor rechaza se descarta, salvo un SOS.
export async function flushQueue(send) {
  if (flushing) return;
  flushing = true;
  try {
    for (;;) {
      const queue = read(QUEUE_KEY, []);
      const ready = pending(queue);
      const item = ready.find((q) => q.kind === 'sos') || ready[0];
      if (!item) break;
      try {
        await send(item);
      } catch (err) {
        if (err?.code === 'NETWORK' || err?.status === 429 || err?.status >= 500) break;
        if (item.kind === 'sos' && item.active && (err?.status === 401 || err?.status === 403)) {
          saveQueue(read(QUEUE_KEY, []).map((q) => (q.id === item.id ? { ...q, rejected: true } : q)));
          continue;
        }
      }
      saveQueue(read(QUEUE_KEY, []).filter((q) => q.id !== item.id));
    }
  } finally {
    flushing = false;
  }
}
