import { enqueue, flushQueue, retryRejectedSos } from './offlineStore';
// Vacío = mismo origen (web). Las apps empaquetadas definen VITE_API_BASE con la URL del servidor.
const API_BASE = String(import.meta.env.VITE_API_BASE || '').replace(/\/+$/, '');

const GOV_TOKEN_KEY = 'enlace_culiacan_gov_token';
const DRIVER_AUTH_KEY = 'enlace_culiacan_driver_auth';
const TRIP_CACHE_KEY = 'enlace_culiacan_trip_cache_v1';

function readTripSessionCache() {
  try {
    const raw = window.sessionStorage.getItem(TRIP_CACHE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeTripSessionCache(key, value) {
  try {
    const store = readTripSessionCache();
    const keys = Object.keys(store);
    if (keys.length >= 35) {
      delete store[keys[0]];
    }
    store[key] = value;
    window.sessionStorage.setItem(TRIP_CACHE_KEY, JSON.stringify(store));
  } catch {}
}

function makeTripCacheSignature(walks = [], points = []) {
  const wSig = walks
    .map((w) =>
      `${w.key}:${Number(w.from?.[0] || 0).toFixed(4)},${Number(w.from?.[1] || 0).toFixed(4)}->${Number(
        w.to?.[0] || 0
      ).toFixed(4)},${Number(w.to?.[1] || 0).toFixed(4)}`
    )
    .join('|');
  const pSig = points
    .map((p) => `${p.key}:${Number(p.coords?.[0] || 0).toFixed(4)},${Number(p.coords?.[1] || 0).toFixed(4)}`)
    .join('|');
  return `${wSig}::${pSig}`;
}

export function getGovToken() {
  try {
    return window.sessionStorage.getItem(GOV_TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setGovToken(token) {
  try {
    if (token) {
      window.sessionStorage.setItem(GOV_TOKEN_KEY, token);
    } else {
      window.sessionStorage.removeItem(GOV_TOKEN_KEY);
    }
  } catch {}
}

// Operator device token ({ id, token }), issued by the server on register/recover
export function getDriverAuth() {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(DRIVER_AUTH_KEY) || 'null');
    return parsed && typeof parsed.id === 'number' && parsed.token ? parsed : null;
  } catch {
    return null;
  }
}

export function setDriverAuth(id, token) {
  try {
    if (id && token) {
      window.localStorage.setItem(DRIVER_AUTH_KEY, JSON.stringify({ id, token }));
    } else {
      window.localStorage.removeItem(DRIVER_AUTH_KEY);
    }
  } catch {}
}

function driverHeaders(driverId) {
  const auth = getDriverAuth();
  return auth && auth.id === Number(driverId) ? { 'X-Driver-Token': auth.token } : {};
}

function storeDriverToken(data) {
  if (data?.driver?.id && data.driverToken) {
    setDriverAuth(data.driver.id, data.driverToken);
    retryRejectedSos();
    flushDriverQueue();
  }
  return data;
}

// Los fallos de red del navegador llegan en inglés ("Failed to fetch"): se traducen aquí
async function safeFetch(url, options) {
  try {
    return await fetch(url, options);
  } catch (cause) {
    if (cause?.name === 'AbortError') throw cause;
    const err = new Error('Sin conexión con el servidor. Revise su internet e intente de nuevo.');
    err.code = 'NETWORK';
    throw err;
  }
}

function httpError(res, data) {
  const err = new Error(
    data.error ||
      (res.status >= 500
        ? 'El servidor no está disponible. Intente de nuevo en un momento.'
        : 'No fue posible completar la solicitud (error ' + res.status + ').')
  );
  err.status = res.status;
  err.code = data.code || null;
  return err;
}

// Identificador anónimo del teléfono: sirve para limitar abusos, no dice quién es la persona
function getDeviceId() {
  try {
    let id = window.localStorage.getItem('enlace_culiacan_device_id');
    if (!id) {
      id = window.crypto?.randomUUID?.() || `d-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
      window.localStorage.setItem('enlace_culiacan_device_id', id);
    }
    return id;
  } catch {
    return '';
  }
}

async function apiRequest(path, options = {}) {
  const token = getGovToken();
  const headers = {
    'Content-Type': 'application/json',
    'X-Device-Id': getDeviceId(),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };

  const res = await safeFetch(API_BASE + path, {
    ...options,
    headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw httpError(res, data);
  return data;
}

// Si no hay red, la acción del chofer queda en cola y se envía al volver la señal
async function orQueue(item, request, offlineMessage) {
  try {
    return await request();
  } catch (err) {
    if (err.code !== 'NETWORK') throw err;
    enqueue(item);
    if (offlineMessage) err.message = offlineMessage;
    err.queued = true;
    throw err;
  }
}

const sendLocation = (id, body, compact) =>
  apiRequest(`/api/drivers/${id}/location${compact ? '?compact=1' : ''}`, {
    method: 'PATCH',
    headers: driverHeaders(id),
    body: JSON.stringify(body),
  });
const sendEmergency = (id, active, note) =>
  apiRequest(`/api/drivers/${id}/emergency`, {
    method: 'PATCH',
    headers: driverHeaders(id),
    body: JSON.stringify({ active, note }),
  });
const sendAlert = (payload, driverId) =>
  apiRequest('/api/alerts', {
    method: 'POST',
    headers: driverId ? { ...driverHeaders(driverId), 'X-Driver-Id': String(driverId) } : {},
    body: JSON.stringify(payload),
  });

export function flushDriverQueue() {
  return flushQueue((item) => {
    if (item.kind === 'location') return sendLocation(item.driverId, { ...item.body, recordedMs: item.at, sentMs: Date.now() }, true);
    if (item.kind === 'sos') return sendEmergency(item.driverId, item.active, item.note);
    return sendAlert(
      { ...item.payload, detail: `${item.payload.detail || ''} · Enviado al recuperar señal`.slice(0, 300) },
      item.driverId
    );
  });
}

export const api = {
  getState: () => apiRequest('/api/state'),
  geocodePlaces: (query, signal) =>
    apiRequest(`/api/geocode?q=${encodeURIComponent(query)}`, { signal }),
  getTripDetails: async (walks, points, signal) => {
    const sig = makeTripCacheSignature(walks, points);
    const cached = readTripSessionCache()[sig];
    if (cached) return cached;
    const data = await apiRequest('/api/trip-details', {
      method: 'POST',
      body: JSON.stringify({ walks, points }),
      signal,
    });
    if (data && Array.isArray(data.walks)) {
      // Only cache in sessionStorage when longer walks resolved on real streets (do not cache OSRM timeouts)
      const hasDegradedWalk = data.walks.some(
        (w) => !w.isRealStreet && Number(w.distanceMeters || 0) >= 45
      );
      if (!hasDegradedWalk) {
        writeTripSessionCache(sig, data);
      }
    }
    return data;
  },

  // Real-time Server-Sent Events subscription with delta ('loc' & 'patch') + route-filtering support
  subscribeEvents: (configOrOnState, legacyOnStatusChange) => {
    if (typeof window === 'undefined' || typeof EventSource === 'undefined') {
      return () => {};
    }
    const cfg =
      typeof configOrOnState === 'function'
        ? { onState: configOrOnState, onStatusChange: legacyOnStatusChange }
        : configOrOnState || {};

    const params = new URLSearchParams();
    if (cfg.cid) params.set('cid', cfg.cid);
    if (cfg.scope) params.set('scope', cfg.scope);
    if (Array.isArray(cfg.routes) && cfg.routes.length > 0) {
      params.set('routes', cfg.routes.join(','));
    }
    if (cfg.driverId) params.set('driverId', String(cfg.driverId));

    const qs = params.toString();
    let es = null;
    let retryTimer = null;
    let closed = false;
    const open = () => {
    es = new EventSource(`${API_BASE}/api/events${qs ? `?${qs}` : ''}`);

    es.addEventListener('state', (evt) => {
      try {
        const parsed = JSON.parse(evt.data);
        if (cfg.onStatusChange) cfg.onStatusChange(true);
        if (cfg.onState) cfg.onState(parsed);
      } catch {}
    });

    es.addEventListener('loc', (evt) => {
      try {
        const parsed = JSON.parse(evt.data);
        if (cfg.onLoc) cfg.onLoc(parsed);
      } catch {}
    });

    es.addEventListener('patch', (evt) => {
      try {
        const parsed = JSON.parse(evt.data);
        if (cfg.onPatch) cfg.onPatch(parsed);
      } catch {}
    });

    es.onopen = () => {
      if (cfg.onStatusChange) cfg.onStatusChange(true);
    };
    es.onerror = () => {
      if (cfg.onStatusChange) cfg.onStatusChange(false);
      // Si el navegador dio el canal por cerrado ya no reintenta solo
      if (!closed && es.readyState === 2) {
        clearTimeout(retryTimer);
        retryTimer = setTimeout(open, 5000);
      }
    };
    };
    open();
    return () => {
      closed = true;
      clearTimeout(retryTimer);
      es.close();
    };
  },

  updateEventsSubscription: (cid, { scope = 'filtered', routes = [], driverId = null } = {}) =>
    apiRequest('/api/events/sub', {
      method: 'PATCH',
      body: JSON.stringify({ cid, scope, routes, driverId }),
    }),

  // Institutional Gov Authentication
  loginGov: async (username, password) => {
    const data = await apiRequest('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    if (data.token) setGovToken(data.token);
    return data;
  },
  getGovSession: () => apiRequest('/api/auth/me'),
  logoutGov: async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } finally {
      setGovToken('');
    }
  },
  getReport: (from, to) => apiRequest(`/api/reports?from=${from}&to=${to}`),
  downloadExport: async (filename, query = '') => {
    const token = getGovToken();
    const res = await safeFetch(`${API_BASE}/api/export/${encodeURIComponent(filename)}${query}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw httpError(res, data);
    }
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
  },

  // Drivers & Telemetry
  registerDriver: (payload, registroToken = '') =>
    apiRequest('/api/drivers', {
      method: 'POST',
      headers: registroToken ? { 'X-Registro-Token': registroToken } : {},
      body: JSON.stringify(payload),
    }).then(storeDriverToken),
  // Registro verificado: correo -> SMS -> licencia e INE
  registroConfig: () => apiRequest('/api/registro/config'),
  registroIniciar: (email, phone) =>
    apiRequest('/api/registro/iniciar', { method: 'POST', body: JSON.stringify({ email, phone }) }),
  registroVerificar: (reg, canal, codigo) =>
    apiRequest('/api/registro/verificar', {
      method: 'POST',
      headers: { 'X-Registro-Token': reg.registroToken },
      body: JSON.stringify({ registroId: reg.registroId, canal, codigo }),
    }),
  registroReenviar: (reg, canal) =>
    apiRequest('/api/registro/reenviar', {
      method: 'POST',
      headers: { 'X-Registro-Token': reg.registroToken },
      body: JSON.stringify({ registroId: reg.registroId, canal }),
    }),
  registroDocumentos: (reg, docs) =>
    apiRequest('/api/registro/documentos', {
      method: 'POST',
      headers: { 'X-Registro-Token': reg.registroToken },
      body: JSON.stringify({ registroId: reg.registroId, ...docs }),
    }),
  setDriverAc: (id, hasAc) =>
    apiRequest(`/api/drivers/${id}/ac`, {
      method: 'PATCH',
      headers: driverHeaders(id),
      body: JSON.stringify({ hasAc }),
    }),
  recoverDriver: (identifier, phoneLast4 = '') =>
    apiRequest('/api/drivers/recover', {
      method: 'POST',
      body: JSON.stringify({ identifier, phoneLast4 }),
    }).then(storeDriverToken),
  confirmRecovery: (recoveryId, code) =>
    apiRequest('/api/drivers/recover/confirm', {
      method: 'POST',
      body: JSON.stringify({ recoveryId, code }),
    }).then(storeDriverToken),
  getDriverProfile: (id) =>
    apiRequest(`/api/drivers/${id}/profile`, { headers: driverHeaders(id) }),
  getDriversFull: () => apiRequest('/api/drivers'),
  updateDriverProfile: (id, payload) =>
    apiRequest(`/api/drivers/${id}`, {
      method: 'PATCH',
      headers: driverHeaders(id),
      body: JSON.stringify(payload),
    }),
  setDriverApproval: (id, approval) =>
    apiRequest(`/api/drivers/${id}/approval`, {
      method: 'PATCH',
      body: JSON.stringify({ approval }),
    }),
  deleteDriver: (id) =>
    apiRequest(`/api/drivers/${id}`, {
      method: 'DELETE',
    }),
  toggleDriverStatus: (id, status, extra = null) =>
    apiRequest(`/api/drivers/${id}/status`, {
      method: 'PATCH',
      headers: driverHeaders(id),
      body: JSON.stringify(extra ? { status, ...extra } : { status }),
    }),
  updateDriverLocation: (id, lat, lng, meta = null, compact = true) => {
    const body = meta ? { lat, lng, ...meta } : { lat, lng };
    return orQueue({ kind: 'location', driverId: id, body }, () => sendLocation(id, body, compact));
  },
  heartbeatDriver: (id) =>
    apiRequest(`/api/drivers/${id}/heartbeat`, {
      method: 'PATCH',
      headers: driverHeaders(id),
    }),
  updateDriverRamp: (id, requested, stopName = null, coords = null) =>
    apiRequest(`/api/drivers/${id}/ramp`, {
      method: 'PATCH',
      headers: driverHeaders(id),
      body: JSON.stringify({ requested, stopName, coords }),
    }),
  toggleDriverEmergency: (id, active, note = null) =>
    orQueue(
      { kind: 'sos', driverId: id, active, note },
      () => sendEmergency(id, active, note),
      'Sin señal: la alerta quedó en cola. En una emergencia llame al 911.'
    ),
  getDriverHistory: (id) =>
    apiRequest(`/api/drivers/${id}/history`, { headers: driverHeaders(id) }),

  // Stops & Hotspots
  reportWaiting: (payload) =>
    apiRequest('/api/hotspots/report', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  createOfficialStop: (payload) =>
    apiRequest('/api/hotspots/official', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateOfficialStop: (id, payload) =>
    apiRequest(`/api/hotspots/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  approveHotspot: (id) =>
    apiRequest(`/api/hotspots/${encodeURIComponent(id)}/approve`, {
      method: 'PATCH',
    }),
  rejectHotspot: (id) =>
    apiRequest(`/api/hotspots/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Route Remapping (Street Snap + SQLite Overrides)
  snapRouteSegment: (points, signal, profile, avoid) =>
    apiRequest('/api/routes/snap', {
      method: 'POST',
      body: JSON.stringify({ points, ...(profile ? { profile } : {}), ...(avoid?.length >= 2 ? { avoid } : {}) }),
      signal,
    }),
  saveRouteGeometry: (routeId, payload) =>
    apiRequest(`/api/routes/${encodeURIComponent(routeId)}/geometry`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  resetRouteGeometry: (routeId) =>
    apiRequest(`/api/routes/${encodeURIComponent(routeId)}/geometry`, {
      method: 'DELETE',
    }),

  // Desvíos de ruta (tramo cerrado + trayecto alterno)
  createRouteDetour: (routeId, payload) =>
    apiRequest(`/api/routes/${encodeURIComponent(routeId)}/detours`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  suggestRouteDetour: (payload, signal) =>
    apiRequest('/api/detours/suggest', {
      method: 'POST',
      body: JSON.stringify(payload),
      signal,
    }),
  updateRouteDetour: (id, payload) =>
    apiRequest(`/api/detours/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteRouteDetour: (id) =>
    apiRequest(`/api/detours/${id}`, {
      method: 'DELETE',
    }),

  // Alerts
  createAlert: (payload, driverId = null) =>
    driverId
      ? orQueue({ kind: 'alert', driverId, payload }, () => sendAlert(payload, driverId))
      : sendAlert(payload),
};
