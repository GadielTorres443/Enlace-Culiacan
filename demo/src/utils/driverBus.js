import { ROUTES } from '../data/culiacanRoutes';

// Unidad que se dibuja en el mapa a partir de un registro de chofer
export function realDriverToBus(driver) {
  const route = ROUTES.find((r) => r.id === driver.routeId) || ROUTES[0];
  const fallbackCoords = route.stops?.[0]?.coords || route.waypoints[0];
  const coords =
    typeof driver.lat === 'number' && typeof driver.lng === 'number'
      ? [driver.lat, driver.lng]
      : fallbackCoords;

  return {
    id: `bus-db-${driver.id}`,
    driverDbId: driver.id,
    isReal: true,
    isSimulated: false,
    unitCode: driver.unitCode,
    plate: driver.plate,
    licenseNumber: driver.licenseNumber,
    concessionaire: driver.concessionaire,
    routeId: route.id,
    routeCode: route.code,
    routeName: route.name,
    routeColor: route.color,
    driverName: driver.fullName || driver.firstName || '',
    coords,
    speedKmh: driver.speedKmh ?? null,
    heading: driver.heading ?? null,
    direction: driver.direction || 'Ida',
    signalStatus: driver.signalStatus || 'ok',
    offRoute: Boolean(driver.offRoute),
    emergencyActive: Boolean(driver.emergencyActive),
    emergencyNote: driver.emergencyNote || null,
    lastGpsAt: driver.lastGpsAt,
    lastGpsMs: driver.lastGpsMs || null,
    accessible: Boolean(driver.accessible),
    hasAc: Boolean(driver.hasAc),
    status: 'normal',
    rampRequested: Boolean(driver.rampRequested),
    rampStopName: driver.rampStopName || null,
    rampCoords: driver.rampCoords || null,
    shiftStartedMs: driver.shiftStartedMs || null,
    rampsAssisted: Number(driver.rampsAssisted || 0),
  };
}
