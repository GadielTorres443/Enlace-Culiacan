import React, { useState, useEffect, useMemo } from 'react';
import DriverApp from './DriverApp';
import { ROUTES, DEFAULT_ROUTE_ID, getDistanceKm } from '../data/culiacanRoutes';
import { realDriverToBus } from '../utils/driverBus';
import { buildSampleDetour } from '../utils/detours';

// Modo DEMO de la app del Chofer: todo vive en memoria. Este componente no usa la API,
// así que nada de lo que se haga aquí llega al servidor ni a la base de datos.

const DEMO_ID = -1;
const PEER_ID = -2;
const METERS_PER_SEC = 11; // unos 40 km/h
const PEER_LEAD_M = 2000; // segunda unidad por delante, para el radar de separación
const FIRST_RAMP_MS = 9000;
const NEXT_RAMP_MS = 45000;
const LIVE_DETOUR_MS = 30000; // un segundo desvío llega con la jornada en curso, para ver el aviso en tiempo real

const sampleDetours = (routeId, withLive = false) =>
  [1, ...(withLive ? [2] : [])]
    .map((n) => buildSampleDetour(ROUTES.find((r) => r.id === routeId), { n }))
    .filter(Boolean);

const SAMPLE_DRIVER = {
  id: DEMO_ID,
  fullName: 'Operador de Demostración',
  firstName: 'Operador',
  paternalSurname: 'de',
  maternalSurname: 'Demostración',
  phone: '667-000-0000',
  licenseNumber: 'DEMO-0001',
  unitCode: 'DEMO-01',
  plate: 'DEMO-000',
  concessionaire: 'Alianza de Camiones Urbanos de Culiacán',
  routeId: DEFAULT_ROUTE_ID,
  accessible: true,
  hasAc: true,
  status: 'offline',
  direction: 'Ida',
  rampRequested: false,
  rampsAssisted: 0,
  emergencyActive: false,
  shiftStartedMs: null,
};

function pathFor(routeId, direction) {
  const route = ROUTES.find((r) => r.id === routeId) || ROUTES[0];
  const ida = route.ida?.length > 1 ? route.ida : route.waypoints;
  if (direction !== 'Vuelta') return ida;
  return route.vuelta?.length > 1 ? route.vuelta : [...ida].reverse();
}

// Punto a `meters` del inicio del trazo (al llegar al final vuelve a empezar)
function pointAt(path, meters) {
  const lengths = path.slice(1).map((p, i) => getDistanceKm(path[i], p) * 1000);
  const total = lengths.reduce((a, b) => a + b, 0);
  if (!total) return path[0];
  let rest = meters % total;
  for (let i = 0; i < lengths.length; i++) {
    if (rest <= lengths[i]) {
      const k = lengths[i] ? rest / lengths[i] : 0;
      return [
        path[i][0] + (path[i + 1][0] - path[i][0]) * k,
        path[i][1] + (path[i + 1][1] - path[i][1]) * k,
      ];
    }
    rest -= lengths[i];
  }
  return path[path.length - 1];
}

// Distancia desde el inicio hasta el vértice del trazo más cercano a `coords`
function metersNear(path, coords) {
  let walked = 0;
  let best = 0;
  let bestKm = Infinity;
  path.forEach((p, i) => {
    if (i > 0) walked += getDistanceKm(path[i - 1], p) * 1000;
    const km = getDistanceKm(p, coords);
    if (km < bestKm) {
      bestKm = km;
      best = walked;
    }
  });
  return best;
}

export default function DriverDemo(props) {
  const [driver, setDriver] = useState(SAMPLE_DRIVER);
  const [meters, setMeters] = useState(0);
  const [traveled, setTraveled] = useState(0);
  // Desvíos de ejemplo: uno ya vigente al iniciar y otro que llega a los 30 s de la jornada
  const [detours, setDetours] = useState(() => sampleDetours(DEFAULT_ROUTE_ID));

  const active = driver?.status === 'active';
  const patch = (changes) => setDriver((d) => (d ? { ...d, ...changes } : d));

  useEffect(() => {
    if (!active) return undefined;
    const timer = setInterval(() => {
      setMeters((m) => m + METERS_PER_SEC);
      setTraveled((m) => m + METERS_PER_SEC);
    }, 1000);
    return () => clearInterval(timer);
  }, [active]);

  useEffect(() => {
    if (!active) return undefined;
    const timer = setTimeout(() => setDetours(sampleDetours(driver.routeId, true)), LIVE_DETOUR_MS);
    return () => clearTimeout(timer);
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps

  // Un pasajero ficticio pide rampa durante la jornada
  const canRequestRamp = active && driver.accessible && !driver.rampRequested;
  useEffect(() => {
    if (!canRequestRamp) return undefined;
    const timer = setTimeout(
      () => {
        setMeters((m) => {
          patch({
            rampRequested: true,
            rampStopName: 'Punto del pasajero',
            rampCoords: pointAt(pathFor(driver.routeId, driver.direction), m + 250),
          });
          return m;
        });
      },
      driver.rampsAssisted ? NEXT_RAMP_MS : FIRST_RAMP_MS
    );
    return () => clearTimeout(timer);
  }, [canRequestRamp]); // eslint-disable-line react-hooks/exhaustive-deps

  const buses = useMemo(() => {
    if (!driver || driver.status !== 'active') return [];
    const path = pathFor(driver.routeId, driver.direction);
    const place = (record, at) => {
      const [lat, lng] = pointAt(path, at);
      return realDriverToBus({ ...record, lat, lng, speedKmh: Math.round(METERS_PER_SEC * 3.6) });
    };
    return [
      place(driver, meters),
      place(
        { ...SAMPLE_DRIVER, id: PEER_ID, unitCode: 'DEMO-02', routeId: driver.routeId, direction: driver.direction, status: 'active' },
        meters + PEER_LEAD_M
      ),
    ];
  }, [driver, meters, props.routesVersion]);

  const startShift = (routeId, direction) => {
    setMeters(0);
    setTraveled(0);
    setDetours(sampleDetours(routeId));
    patch({ status: 'active', routeId, direction, shiftStartedMs: Date.now(), rampsAssisted: 0 });
  };

  const stopShift = async () => {
    const summary = {
      durationSec: Math.max(1, Math.round((Date.now() - driver.shiftStartedMs) / 1000)),
      distanceKm: traveled / 1000,
      rampsAssisted: driver.rampsAssisted,
    };
    setDetours(sampleDetours(driver.routeId));
    patch({
      status: 'offline',
      shiftStartedMs: null,
      rampRequested: false,
      rampCoords: null,
      emergencyActive: false,
    });
    return summary;
  };

  return (
    <DriverApp
      {...props}
      demo
      demoMode={false}
      detours={detours}
      buses={buses}
      myDriver={driver}
      passengerLocation={null}
      onRegisterDriver={async (form) => setDriver({ ...SAMPLE_DRIVER, ...form })}
      onRecoverDriver={async () => setDriver(SAMPLE_DRIVER)}
      onUpdateDriverProfile={async (id, form) => patch(form)}
      onSetDriverAc={async (id, hasAc) => patch({ hasAc })}
      onUnlinkDeviceDriver={() => setDriver(null)}
      onStartRoute={async (_driver, routeId, _coords, direction) => startShift(routeId, direction)}
      onStopRoute={stopShift}
      onUpdateDriverLocation={(id, lat, lng, meta) => {
        const direction = meta?.direction || driver.direction;
        setMeters(metersNear(pathFor(driver.routeId, direction), [lat, lng]));
        patch({ direction });
      }}
      onHeartbeatDriver={() => {}}
      onToggleEmergency={async (id, on) => patch({ emergencyActive: on })}
      onDriverAlert={() => {}}
      onConfirmRamp={() =>
        setDriver((d) => ({
          ...d,
          rampRequested: false,
          rampCoords: null,
          rampsAssisted: d.rampsAssisted + 1,
        }))
      }
    />
  );
}
