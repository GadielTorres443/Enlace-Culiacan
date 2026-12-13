import React, { useState, useEffect, useRef, useMemo, useCallback, Suspense, lazy } from 'react';
import {
  Bus,
  User,
  X,
  Lock,
  ShieldCheck,
  WifiOff
} from 'lucide-react';

import { CULIACAN_THEMES } from './data/culiacanThemes';
import { buildCustomTheme, customThemeCss } from './utils/customTheme';
import { useAppPrefs, appScope } from './hooks/useAppPrefs';
import usePresence from './hooks/usePresence';
import {
  ROUTES,
  DEFAULT_ROUTE_ID,
  INITIAL_HOTSPOTS,
  createInitialBuses,
  getDistanceKm,
  applyRouteOverrides,
} from './data/culiacanRoutes';
import { useDeviceLayout } from './hooks/useDeviceLayout';
import { speakText } from './utils/accessibility';
import { api, getDriverAuth, setDriverAuth, flushDriverQueue } from './utils/api';
import { realDriverToBus } from './utils/driverBus';
import { PRIVATE_DRIVER_FIELDS, loadSnapshot, saveSnapshot } from './utils/offlineStore';
import { withThemeFade } from './utils/themeFade';
import useNow from './hooks/useNow';
import { buildSampleDetour, detourStatus, isDemoDetour } from './utils/detours';
import {
  prefetchCuliacanMapInBackground,
  prefetchUserZoneTiles,
} from './utils/offlineMapCache';

// Cada app se descarga por separado: /pasajero no carga el código del chofer ni al revés
const DriverStation = lazy(() => import('./components/DriverStation'));
const PassengerApp = lazy(() => import('./components/PassengerApp'));
// Code-split Admin Dashboard for faster initial mobile load
const GovDashboard = lazy(() => import('./components/GovDashboard'));

const ADMIN_DARK_KEY = 'enlace_culiacan_admin_dark';
const PASSENGER_DARK_KEY = 'enlace_culiacan_passenger_dark';
// El admin (/admin) y las apps (/) son páginas distintas: el Modo DEMO se comparte por localStorage
const DEMO_MODE_KEY = 'enlace_culiacan_demo_mode';
const DEMO_OPTIMIZED_KEY = 'enlace_culiacan_demo_optimized';
// Modo DEMO propio de la app del Chofer (independiente del Modo DEMO del panel)
const DRIVER_DEMO_KEY = 'enlace_culiacan_driver_demo';

function loadBoolPref(key) {
  try {
    return window.localStorage.getItem(key) === 'true';
  } catch {
    return false;
  }
}

function getTimeStr() {
  return new Date().toLocaleTimeString('es-MX', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

// Personal operator fields: the public API omits them, so keep the copy this device already has
// (own profile or admin panel) when a public snapshot or patch for the same driver arrives.
function pickPrivateDriverFields(driver) {
  const out = {};
  if (!driver) return out;
  for (const key of PRIVATE_DRIVER_FIELDS) {
    if (driver[key] !== undefined) out[key] = driver[key];
  }
  return out;
}

function stripPrivateDriverFields(driver) {
  const out = { ...driver };
  for (const key of PRIVATE_DRIVER_FIELDS) delete out[key];
  return out;
}

// Personal fields this device is allowed to know (own profile, or admin panel while logged in)
const privateDriverCache = new globalThis.Map();

function rememberPrivateDriver(driver) {
  if (driver && driver.phone !== undefined) {
    privateDriverCache.set(driver.id, pickPrivateDriverFields(driver));
  }
}

function mergeDriver(prevDriver, nextDriver) {
  rememberPrivateDriver(nextDriver);
  return {
    ...pickPrivateDriverFields(prevDriver),
    ...privateDriverCache.get(nextDriver.id),
    ...nextDriver,
  };
}

// Aplica a un registro ya en pantalla los datos personales recién recibidos (los nuevos mandan)
const withFreshPrivateFields = (driver) => ({ ...driver, ...privateDriverCache.get(driver.id) });

export default function App() {
  const device = useDeviceLayout();

  // 2 clear worlds según la dirección: '/' = apps (Pasajero y Chofer), '/admin' = Panel web
  const world = /^\/admin(\/|$)/.test(window.location.pathname) ? 'gov' : 'apps';
  // '/pasajero' y '/chofer' muestran una sola app, sin selector; '/' muestra las dos para presentar
  const soloApp = /^\/pasajero(\/|$)/.test(window.location.pathname)
    ? 'passenger'
    : /^\/chofer(\/|$)/.test(window.location.pathname)
    ? 'driver'
    : null;
  const [mobilePhoneTab, setMobilePhoneTab] = useState(soloApp || 'passenger');
  const showPassenger = soloApp ? soloApp === 'passenger' : !device.isMobile || mobilePhoneTab === 'passenger';
  const showDriver = soloApp ? soloApp === 'driver' : !device.isMobile || mobilePhoneTab === 'driver';

  // Temporary Presentation Demo Mode (OFF by default -> 100% REAL units only!)
  const [demoMode, setDemoMode] = useState(() => loadBoolPref(DEMO_MODE_KEY));
  const [optimizedMode, setOptimizedMode] = useState(
    () => !loadBoolPref(DEMO_OPTIMIZED_KEY + '_off')
  );

  useEffect(() => {
    try {
      window.localStorage.setItem(DEMO_MODE_KEY, String(demoMode));
      window.localStorage.setItem(DEMO_OPTIMIZED_KEY + '_off', String(!optimizedMode));
    } catch {}
  }, [demoMode, optimizedMode]);

  useEffect(() => {
    const onStorage = (e) => {
      if (e.key === DEMO_MODE_KEY) setDemoMode(e.newValue === 'true');
      if (e.key === DEMO_OPTIMIZED_KEY + '_off') setOptimizedMode(e.newValue !== 'true');
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const [driverDemo, setDriverDemo] = useState(() => loadBoolPref(DRIVER_DEMO_KEY));
  useEffect(() => {
    try {
      window.localStorage.setItem(DRIVER_DEMO_KEY, String(driverDemo));
    } catch {}
  }, [driverDemo]);

  // Navigation & Map filters ('all' = Seleccionar ruta -> muestra las 47 rutas sin unidades bus)
  const [selectedRouteId, setSelectedRouteId] = useState('all');
  const [govRouteFilter, setGovRouteFilter] = useState('all');
  const [showHeatmap, setShowHeatmap] = useState(true);

  // Real fixed user GPS location (requested via browser permission immediately on page load)
  const [passengerLocation, setPassengerLocation] = useState(null);
  const [locationPermission, setLocationPermission] = useState('requesting'); // 'requesting' | 'granted' | 'outside' | 'denied' | 'unavailable'
  const [locationAccuracyM, setLocationAccuracyM] = useState(null);
  const [locationRecenterTick, setLocationRecenterTick] = useState(0);
  const geoWatchIdRef = useRef(null);

  // Persisted Accessibility, Culiacán Color Theme & Hidden-Menu Dark Mode preferences
  const passengerPrefs = useAppPrefs('passenger');
  const driverPrefs = useAppPrefs('driver');
  const adminPrefs = useAppPrefs('admin');
  const [adminDark, setAdminDark] = useState(() => loadBoolPref(ADMIN_DARK_KEY));
  const [passengerDark, setPassengerDark] = useState(() => loadBoolPref(PASSENGER_DARK_KEY));
  const [offlineMapState, setOfflineMapState] = useState({ status: 'idle', percent: 0 });
  const sseClientIdRef = useRef(
    `cid-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  );
  const [tabHidden, setTabHidden] = useState(
    () => typeof document !== 'undefined' && document.visibilityState === 'hidden'
  );

  // Institutional Gov Authentication state
  const [govUser, setGovUser] = useState(null);
  const [govLoginOpen, setGovLoginOpen] = useState(false);
  const loginPresence = usePresence(govLoginOpen);
  const [govAuthPrompt, setGovAuthPrompt] = useState('');
  const [loginUser, setLoginUser] = useState('');
  const [loginPass, setLoginPass] = useState('');
  const [loginError, setLoginError] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);

  // 100% REAL state hydrated & streamed via SSE
  const [dbConnected, setDbConnected] = useState(false);
  const [registeredDrivers, setRegisteredDrivers] = useState([]);
  const registeredDriversRef = useRef(registeredDrivers);
  registeredDriversRef.current = registeredDrivers;
  const [realHotspots, setRealHotspots] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [routeOverrides, setRouteOverrides] = useState([]);
  const [routesVersion, setRoutesVersion] = useState(0);
  const routeOverridesRef = useRef([]);
  // Desvíos de ruta: los reales vienen del servidor; los de ejemplo solo existen con el Modo DEMO
  const [realDetours, setRealDetours] = useState([]);
  const [demoDetours, setDemoDetours] = useState([]);
  const detourNow = useNow(30000);
  const [myDriverId, setMyDriverId] = useState(() => {
    try {
      const saved = window.localStorage.getItem('enlace_culiacan_device_driver_id');
      return saved ? Number(saved) : null;
    } catch {
      return null;
    }
  });
  const [activeBusId, setActiveBusId] = useState(null);
  const [rampConfirmedMsg, setRampConfirmedMsg] = useState('');
  const rampConfirmTimerRef = useRef(null);
  const [actionError, setActionError] = useState('');
  const [passengerAlertsOn, setPassengerAlertsOn] = useState(false);
  const actionErrorTimerRef = useRef(null);
  const myRampRequestRef = useRef(null); // { driverId, assisted } de la rampa que pidió este pasajero
  const [rampPendingMine, setRampPendingMine] = useState(false);

  useEffect(() => {
    return () => {
      if (rampConfirmTimerRef.current) clearTimeout(rampConfirmTimerRef.current);
      clearTimeout(actionErrorTimerRef.current);
    };
  }, []);

  const showRampConfirmed = useCallback((unitCode) => {
    setRampConfirmedMsg(`Operador (${unitCode}) confirmó asistencia de rampa`);
    if (rampConfirmTimerRef.current) clearTimeout(rampConfirmTimerRef.current);
    rampConfirmTimerRef.current = setTimeout(() => {
      setRampConfirmedMsg('');
      rampConfirmTimerRef.current = null;
    }, 6000);
  }, []);

  useEffect(() => {
    const mine = myRampRequestRef.current;
    if (!mine) return;
    const driver = registeredDrivers.find((d) => d.id === mine.driverId);
    if (!driver || driver.status !== 'active') {
      myRampRequestRef.current = null;
      setRampPendingMine(false);
    } else if (!driver.rampRequested) {
      myRampRequestRef.current = null;
      setRampPendingMine(false);
      if (Number(driver.rampsAssisted || 0) > mine.assisted) showRampConfirmed(driver.unitCode);
    }
  }, [registeredDrivers, showRampConfirmed]);

  // Temporary Demo Mode state
  const [demoBuses, setDemoBuses] = useState([]);
  const [demoHotspots, setDemoHotspots] = useState(() => INITIAL_HOTSPOTS);

  // Prefs de la app que ocupa la página (solo afectan a la barra del navegador y, en /admin, al body)
  const pagePrefs =
    world === 'gov'
      ? adminPrefs
      : soloApp === 'driver' || (device.isMobile && mobilePhoneTab === 'driver')
      ? driverPrefs
      : passengerPrefs;
  const activeThemeObj =
    pagePrefs.colorTheme === 'custom'
      ? {
          metaLight: buildCustomTheme(pagePrefs.customColor, false)['--brand-solid-strong'],
          metaDark: buildCustomTheme(pagePrefs.customColor, true)['--ivory'],
        }
      : CULIACAN_THEMES.find((t) => t.id === pagePrefs.colorTheme) || CULIACAN_THEMES[0];

  // Deduplicated alert prepend to avoid React key collisions when SSE arrives concurrently with HTTP response
  const prependUniqueAlert = useCallback((alert) => {
    if (!alert) return;
    setAlerts((prev) => [alert, ...prev.filter((a) => a.id !== alert.id)]);
  }, []);

  // Track background visibility to pause passenger SSE stream while tab is hidden (0 B/min in background)
  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const onVis = () => setTabHidden(document.visibilityState === 'hidden');
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  // Apply remapped route geometries into shared ROUTES catalog and trigger clean map redraws
  const syncRouteOverrides = useCallback((nextList) => {
    const cleanList = Array.isArray(nextList) ? nextList : [];
    routeOverridesRef.current = cleanList;
    applyRouteOverrides(cleanList);
    setRouteOverrides(cleanList);
    setRoutesVersion((v) => v + 1);
  }, []);

  // Admin panel: personal operator data comes only from the authenticated /api/drivers
  const govUserRef = useRef(null);
  const govRefreshTimerRef = useRef(null);
  const refreshGovDrivers = useCallback(async () => {
    if (!govUserRef.current) return;
    try {
      const { drivers } = await api.getDriversFull();
      (drivers || []).forEach(rememberPrivateDriver);
      setRegisteredDrivers((prev) => prev.map(withFreshPrivateFields));
    } catch {}
  }, []);
  const scheduleGovDriversRefresh = useCallback(() => {
    if (govRefreshTimerRef.current) return;
    govRefreshTimerRef.current = setTimeout(() => {
      govRefreshTimerRef.current = null;
      refreshGovDrivers();
    }, 600);
  }, [refreshGovDrivers]);

  // Apply backend full snapshot helper
  const applyBackendState = useCallback(
    (data) => {
      const dbDrivers = data.drivers || [];
      setRegisteredDrivers((prev) => {
        const prevById = new globalThis.Map(prev.map((d) => [d.id, d]));
        return dbDrivers.map((d) => mergeDriver(prevById.get(d.id), d));
      });
      setRealHotspots(data.hotspots || []);
      setAlerts(data.alerts || []);
      setRealDetours(data.routeDetours || []);
      if (!data.savedAt) {
        saveSnapshot({
          drivers: dbDrivers,
          hotspots: data.hotspots || [],
          alerts: data.alerts || [],
          routeOverrides: data.routeOverrides || [],
          routeDetours: data.routeDetours || [],
        });
      }
      syncRouteOverrides(data.routeOverrides || []);

      setMyDriverId((savedId) => {
        if (!savedId) return null;
        const exists = dbDrivers.some((d) => d.id === savedId);
        // La copia sin conexión puede ser anterior al registro: solo el servidor puede desvincular
        if (!exists && !data.savedAt) {
          try {
            window.localStorage.removeItem('enlace_culiacan_device_driver_id');
          } catch {}
          return null;
        }
        return savedId;
      });
    },
    [syncRouteOverrides]
  );

  // Apply ~100-byte GPS delta frame ('event: loc') in place without re-downloading full state
  const applyDriverLocDelta = useCallback((loc) => {
    if (!loc || typeof loc.id !== 'number') return;
    setRegisteredDrivers((prev) =>
      prev.map((d) =>
        d.id === loc.id
          ? {
              ...d,
              ...(loc.lat !== null && loc.lat !== undefined ? { lat: loc.lat } : {}),
              ...(loc.lng !== null && loc.lng !== undefined ? { lng: loc.lng } : {}),
              ...(loc.hd !== undefined ? { heading: loc.hd } : {}),
              ...(loc.sp !== undefined ? { speedKmh: loc.sp } : {}),
              ...(loc.dir ? { direction: loc.dir } : {}),
              ...(loc.sig ? { signalStatus: loc.sig } : {}),
              ...(loc.off !== undefined ? { offRoute: Boolean(loc.off) } : {}),
              ...(loc.at ? { lastGpsAt: loc.at } : {}),
              ...(loc.ms ? { lastGpsMs: loc.ms } : {}),
            }
          : d
      )
    );
  }, []);

  // Apply ~350-byte structural mutation patch ('event: patch') in place
  const applyStatePatch = useCallback(
    (patch) => {
      if (!patch || typeof patch !== 'object') return;
      if (patch.driver) {
        const drv = patch.driver;
        setRegisteredDrivers((prev) => {
          const exists = prev.some((d) => d.id === drv.id);
          return exists ? prev.map((d) => (d.id === drv.id ? mergeDriver(d, drv) : d)) : [drv, ...prev];
        });
        if (govUserRef.current && !drv.phone) scheduleGovDriversRefresh();
      }
      if (typeof patch.deletedDriverId === 'number') {
        const delId = patch.deletedDriverId;
        setRegisteredDrivers((prev) => prev.filter((d) => d.id !== delId));
        setMyDriverId((savedId) => {
          if (savedId === delId) {
            try {
              window.localStorage.removeItem('enlace_culiacan_device_driver_id');
            } catch {}
            setDriverAuth(null);
            return null;
          }
          return savedId;
        });
      }
      if (patch.hotspot) {
        const hs = patch.hotspot;
        setRealHotspots((prev) => {
          const exists = prev.some((h) => h.id === hs.id);
          return exists ? prev.map((h) => (h.id === hs.id ? hs : h)) : [hs, ...prev];
        });
      }
      if (patch.deletedHotspotId) {
        setRealHotspots((prev) => prev.filter((h) => h.id !== patch.deletedHotspotId));
      }
      if (patch.routeOverride) {
        const ov = patch.routeOverride;
        const prev = routeOverridesRef.current;
        const next = [ov, ...prev.filter((item) => item.routeId !== ov.routeId)];
        syncRouteOverrides(next);
      }
      if (patch.deletedRouteOverrideId) {
        const next = routeOverridesRef.current.filter(
          (item) => item.routeId !== patch.deletedRouteOverrideId
        );
        syncRouteOverrides(next);
      }
      if (patch.routeDetour) {
        const det = patch.routeDetour;
        setRealDetours((prev) => [det, ...prev.filter((item) => item.id !== det.id)]);
      }
      if (typeof patch.deletedRouteDetourId === 'number') {
        const delId = patch.deletedRouteDetourId;
        setRealDetours((prev) => prev.filter((item) => item.id !== delId));
      }
      if (patch.alert) {
        prependUniqueAlert(patch.alert);
      }
    },
    [prependUniqueAlert, syncRouteOverrides, scheduleGovDriversRefresh]
  );

  // Hydrate initial state & institutional session once on mount
  useEffect(() => {
    let active = true;

    api
      .getState()
      .then((data) => {
        if (!active) return;
        setDbConnected(true);
        applyBackendState(data);
      })
      .catch(() => {
        if (!active) return;
        setDbConnected(false);
        // Sin señal: se muestra lo último que se alcanzó a guardar en este teléfono
        const snapshot = loadSnapshot();
        if (snapshot) applyBackendState(snapshot);
      });

    api
      .getGovSession()
      .then((res) => {
        if (active && res.authenticated) setGovUser(res.user);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [applyBackendState]);

  // Load this device's own full operator profile with its token; without a valid token, unlink it
  useEffect(() => {
    if (!myDriverId) return undefined;
    const auth = getDriverAuth();
    if (!auth || auth.id !== myDriverId) {
      setMyDriverId(null);
      try {
        window.localStorage.removeItem('enlace_culiacan_device_driver_id');
      } catch {}
      setDriverAuth(null);
      return undefined;
    }
    let active = true;
    api
      .getDriverProfile(myDriverId)
      .then(({ driver }) => {
        if (!active || !driver) return;
        rememberPrivateDriver(driver);
        setRegisteredDrivers((prev) => prev.map(withFreshPrivateFields));
      })
      .catch((err) => {
        if (!active) return;
        if (err.status === 401 || err.status === 404) {
          setMyDriverId(null);
          try {
            window.localStorage.removeItem('enlace_culiacan_device_driver_id');
          } catch {}
          setDriverAuth(null);
        }
      });
    return () => {
      active = false;
    };
  }, [myDriverId]);

  // Admin session: fetch personal operator data; on logout, drop it (except this device's own operator)
  useEffect(() => {
    govUserRef.current = govUser;
    if (govUser) {
      refreshGovDrivers();
    } else {
      const ownAuth = getDriverAuth();
      for (const id of Array.from(privateDriverCache.keys())) {
        if (!ownAuth || ownAuth.id !== id) privateDriverCache.delete(id);
      }
      setRegisteredDrivers((prev) =>
        prev.map((d) => (ownAuth && ownAuth.id === d.id ? d : stripPrivateDriverFields(d)))
      );
    }
  }, [govUser, refreshGovDrivers]);

  const linkedDriverForSse = useMemo(
    () => registeredDrivers.find((d) => d.id === myDriverId) || null,
    [registeredDrivers, myDriverId]
  );
  const isDriverActiveOnDevice = linkedDriverForSse?.status === 'active';

  // La ubicación de quien pide rampa no viaja en el estado público: el chofer la pide con su token
  const rampPending = Boolean(linkedDriverForSse?.rampRequested);
  const hasRampCoords = Boolean(linkedDriverForSse?.rampCoords);
  useEffect(() => {
    if (!myDriverId || !rampPending || hasRampCoords) return undefined;
    let active = true;
    api
      .getDriverProfile(myDriverId)
      .then(({ driver }) => {
        if (!active || !driver?.rampCoords) return;
        setRegisteredDrivers((prev) =>
          prev.map((d) =>
            d.id === driver.id && d.rampRequested ? { ...d, rampCoords: driver.rampCoords } : d
          )
        );
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [myDriverId, rampPending, hasRampCoords, linkedDriverForSse?.rampStopName]);
  // Con un aviso de llegada pedido, el pasajero debe recibir posiciones aunque guarde el teléfono
  const pauseSseInBackground = tabHidden && !isDriverActiveOnDevice && !passengerAlertsOn;

  const sseSubConfig = useMemo(() => {
    const scope = world === 'gov' ? 'all' : 'filtered';
    const routeSet = new Set();
    if (selectedRouteId && selectedRouteId !== 'all') routeSet.add(selectedRouteId);
    if (linkedDriverForSse?.routeId) routeSet.add(linkedDriverForSse.routeId);
    return {
      scope,
      routes: Array.from(routeSet),
      driverId: myDriverId || null,
    };
  }, [world, selectedRouteId, linkedDriverForSse?.routeId, myDriverId]);

  const initialSseSubRef = useRef(sseSubConfig);
  initialSseSubRef.current = sseSubConfig;

  // Subscribe to Real-Time Delta SSE stream (automatically pauses in background tabs when not driving)
  useEffect(() => {
    if (pauseSseInBackground) return undefined;
    let active = true;
    const sub = initialSseSubRef.current;

    const unsubscribe = api.subscribeEvents({
      cid: sseClientIdRef.current,
      scope: sub.scope,
      routes: sub.routes,
      driverId: sub.driverId,
      onState: (data) => {
        if (active) applyBackendState(data);
      },
      onLoc: (loc) => {
        if (active) applyDriverLocDelta(loc);
      },
      onPatch: (patch) => {
        if (active) applyStatePatch(patch);
      },
      onStatusChange: (connected) => {
        if (active) setDbConnected(connected);
      },
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [pauseSseInBackground, applyBackendState, applyDriverLocDelta, applyStatePatch]);

  // Dynamically update server-side route filter without reconnecting EventSource
  const subKey = `${sseSubConfig.scope}:${sseSubConfig.routes.join(',')}:${sseSubConfig.driverId || ''}`;
  useEffect(() => {
    if (pauseSseInBackground) return;
    api
      .updateEventsSubscription(sseClientIdRef.current, sseSubConfig)
      .then((res) => {
        if (Array.isArray(res?.locs)) {
          res.locs.forEach((loc) => applyDriverLocDelta(loc));
        }
      })
      .catch(() => {});
  }, [subKey, pauseSseInBackground]); // eslint-disable-line react-hooks/exhaustive-deps

  // Request real browser Geolocation permission for Pasajero & Operador ONLY
  // and immediately start silent background download of Culiacán map tiles at that exact moment.
  const startRealGeolocation = useCallback((recenter = false) => {
    // Background offline map pre-download (ONLY for Pasajero & Operador; Admin does not use it)
    prefetchCuliacanMapInBackground({ onProgress: setOfflineMapState });

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocationPermission('unavailable');
      setPassengerLocation(null);
      return;
    }

    let triedLowAccuracyFallback = false;
    let pendingRecenter = Boolean(recenter);

    const onSuccess = (pos) => {
      const lat = Number(pos.coords.latitude.toFixed(5));
      const lng = Number(pos.coords.longitude.toFixed(5));
      const acc =
        typeof pos.coords.accuracy === 'number' && Number.isFinite(pos.coords.accuracy)
          ? Math.round(pos.coords.accuracy)
          : null;
      setLocationAccuracyM(acc);

      if (getDistanceKm([24.8068, -107.396], [lat, lng]) <= 45) {
        setPassengerLocation([lat, lng]);
        setLocationPermission('granted');
        if (pendingRecenter) {
          pendingRecenter = false;
          setLocationRecenterTick((n) => n + 1);
        }
        // Once real GPS locks in Culiacán, silently cache street-level tiles around the user's zone
        prefetchUserZoneTiles([lat, lng]);
      } else {
        setPassengerLocation(null);
        setLocationPermission('outside');
      }
    };

    const startWatch = (highAccuracy) => {
      if (geoWatchIdRef.current !== null) {
        navigator.geolocation.clearWatch(geoWatchIdRef.current);
        geoWatchIdRef.current = null;
      }
      geoWatchIdRef.current = navigator.geolocation.watchPosition(
        onSuccess,
        (err) => {
          if (err && err.code === 1) {
            setLocationPermission('denied');
            setPassengerLocation(null);
            return;
          }
          if (highAccuracy && !triedLowAccuracyFallback && err && (err.code === 2 || err.code === 3)) {
            triedLowAccuracyFallback = true;
            startWatch(false);
            return;
          }
          setLocationPermission((prev) => (prev === 'granted' ? prev : 'unavailable'));
        },
        {
          enableHighAccuracy: highAccuracy,
          timeout: highAccuracy ? 15000 : 12000,
          maximumAge: 10000,
        }
      );
    };

    setLocationPermission((prev) => (prev === 'granted' ? prev : 'requesting'));
    // Immediately triggers native location permission prompt & keeps GPS fixed to real user position
    startWatch(true);
  }, []);

  useEffect(() => {
    if (world !== 'apps') return undefined;
    startRealGeolocation(false);
    return () => {
      if (
        geoWatchIdRef.current !== null &&
        typeof navigator !== 'undefined' &&
        navigator.geolocation
      ) {
        navigator.geolocation.clearWatch(geoWatchIdRef.current);
        geoWatchIdRef.current = null;
      }
    };
  }, [world, startRealGeolocation]);

  const handleRequestRealLocation = useCallback(() => {
    if (locationPermission === 'granted' && passengerLocation && geoWatchIdRef.current !== null) {
      // GPS watcher is already live — just smoothly pan to the user's blue pin without restarting GPS
      setLocationRecenterTick((n) => n + 1);
      return;
    }
    startRealGeolocation(true);
  }, [locationPermission, passengerLocation, startRealGeolocation]);

  // Build real active units directly from SQLite drivers whose shift is active
  const realActiveBuses = useMemo(
    () =>
      registeredDrivers
        .filter((d) => d.status === 'active')
        .map((d) => realDriverToBus(d)),
    [registeredDrivers]
  );

  // Populate or clear temporary Demo buses strictly when demoMode toggles
  useEffect(() => {
    if (demoMode) {
      setDemoBuses(
        createInitialBuses().map((b) => ({
          ...b,
          isReal: false,
          isSimulated: true,
        }))
      );
      setDemoHotspots(INITIAL_HOTSPOTS);
    } else {
      setDemoBuses([]);
    }
  }, [demoMode]);

  // Desvíos de ejemplo del Modo DEMO (se pueden desactivar o borrar, pero solo en este navegador)
  useEffect(() => {
    if (!demoMode) {
      setDemoDetours([]);
      return;
    }
    const route = ROUTES.find((r) => r.id === DEFAULT_ROUTE_ID);
    setDemoDetours([buildSampleDetour(route)].filter(Boolean));
  }, [demoMode]);

  // Animate simulated buses ONLY when temporary Demo Mode is explicitly ON
  useEffect(() => {
    if (!demoMode) return undefined;

    const timer = setInterval(() => {
      setDemoBuses((prevBuses) => {
        if (prevBuses.length === 0) return prevBuses;
        const grouped = {};
        prevBuses.forEach((b) => {
          if (!grouped[b.routeId]) grouped[b.routeId] = [];
          grouped[b.routeId].push(b);
        });

        return prevBuses.map((bus) => {
          const siblings = grouped[bus.routeId];
          const idx = siblings.findIndex((s) => s.id === bus.id);

          let nextProgress = (bus.progress + bus.speed) % 1;
          let status = 'normal';
          let occupancy = bus.occupancy;

          const circularDiff = (a, b) => {
            const d = (((a - b) % 1) + 1) % 1;
            return d > 0.5 ? d - 1 : d;
          };

          if (!optimizedMode) {
            if (idx === 1 && siblings[0]) {
              const delta = circularDiff(siblings[0].progress, bus.progress);
              nextProgress = (((bus.progress + delta * 0.14) % 1) + 1) % 1;
              if (Math.abs(circularDiff(nextProgress, siblings[0].progress)) < 0.08) status = 'bunching';
            }
            if (idx === 0 && siblings[1] && Math.abs(circularDiff(bus.progress, siblings[1].progress)) < 0.08) {
              status = 'bunching';
            }
            occupancy = 89;
          } else {
            const targetProgress = (siblings[0].progress + idx * (1 / siblings.length)) % 1;
            if (idx > 0) {
              const delta = circularDiff(targetProgress, nextProgress);
              nextProgress = (((nextProgress + delta * 0.08) % 1) + 1) % 1;
            }
            occupancy = 54;
          }

          return { ...bus, progress: nextProgress, status, occupancy };
        });
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [demoMode, optimizedMode]);

  // Unified live fleet
  const buses = useMemo(
    () => (demoMode ? [...realActiveBuses, ...demoBuses] : realActiveBuses),
    [demoMode, realActiveBuses, demoBuses]
  );

  // Desvíos con su estado según la hora (la lista cambia solo cuando algún estado cambia)
  const detourSignature = [...realDetours, ...demoDetours]
    .map((d) => `${d.id}:${d.version}:${detourStatus(d, detourNow)}`)
    .join('|');
  const detours = useMemo(
    () => [...realDetours, ...demoDetours].map((d) => ({ ...d, status: detourStatus(d, Date.now()) })),
    [realDetours, demoDetours, detourSignature] // eslint-disable-line react-hooks/exhaustive-deps
  );
  // La app real del Chofer solo ve datos reales: los ejemplos del Modo DEMO del panel no se le mezclan
  const driverDetours = useMemo(() => detours.filter((d) => !isDemoDetour(d)), [detours]);

  // Unified hotspots
  const hotspots = useMemo(
    () => (demoMode ? [...realHotspots, ...demoHotspots] : realHotspots),
    [demoMode, realHotspots, demoHotspots]
  );

  const officialStops = useMemo(
    () => hotspots.filter((h) => h.status === 'approved'),
    [hotspots]
  );

  // En /admin la página entera es la app, así que el ámbito va en body (cubre también el login)
  useEffect(() => {
    if (world !== 'gov') return undefined;
    const { className, 'data-theme': theme } = appScope(adminPrefs);
    const classes = className.split(' ');
    document.body.classList.add(...classes);
    document.body.dataset.theme = theme;
    document.body.dataset.app = 'admin';
    return () => {
      document.body.classList.remove(...classes);
      delete document.body.dataset.theme;
      delete document.body.dataset.app;
    };
  }, [world, adminPrefs.colorTheme, adminPrefs.highContrast, adminPrefs.largeText]);

  useEffect(() => {
    try {
      window.localStorage.setItem(ADMIN_DARK_KEY, String(adminDark));
      window.localStorage.setItem(PASSENGER_DARK_KEY, String(passengerDark));
    } catch {}
  }, [adminDark, passengerDark]);

  useEffect(() => {
    const shellDark =
      !pagePrefs.highContrast &&
      ((world === 'gov' && adminDark) ||
        (world === 'apps' && device.isMobile && mobilePhoneTab === 'passenger' && passengerDark));
    document.body.classList.toggle('shell-dark', shellDark);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute(
        'content',
        shellDark ? activeThemeObj.metaDark : activeThemeObj.metaLight
      );
    }
  }, [
    pagePrefs.highContrast,
    world,
    adminDark,
    passengerDark,
    device.isMobile,
    mobilePhoneTab,
    activeThemeObj,
  ]);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setGovLoginOpen(false);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const openGovLogin = useCallback((promptMsg = '') => {
    setGovAuthPrompt(promptMsg);
    setLoginError('');
    setGovLoginOpen(true);
  }, []);

  const handleGovLoginSubmit = async (e) => {
    e.preventDefault();
    setLoginError('');
    setLoginBusy(true);
    try {
      const { user } = await api.loginGov(loginUser, loginPass);
      setGovUser(user);
      setGovLoginOpen(false);
      setLoginPass('');
      setGovAuthPrompt('');
    } catch (err) {
      setLoginError(err.message || 'Credenciales incorrectas.');
    } finally {
      setLoginBusy(false);
    }
  };

  const handleGovLogout = async () => {
    await api.logoutGov().catch(() => {});
    setGovUser(null);
  };

  // Wrapper for admin endpoints requiring Panel de Administración session
  const runProtectedGovAction = async (fn, promptMsg) => {
    if (!govUser) {
      openGovLogin(promptMsg || 'Inicie sesión en el Panel de Administración para realizar esta acción.');
      return false;
    }
    try {
      await fn();
      return true;
    } catch (err) {
      if (err.status === 401 || err.code === 'AUTH_REQUIRED') {
        setGovUser(null);
        openGovLogin('Su sesión del Panel de Administración expiró. Ingrese nuevamente para continuar.');
        return false;
      }
      throw err;
    }
  };

  const myDriver = registeredDrivers.find((d) => d.id === myDriverId) || null;

  const lastSnapshotRef = useRef(0);
  useEffect(() => {
    if (!dbConnected || Date.now() - lastSnapshotRef.current < 10000) return;
    lastSnapshotRef.current = Date.now();
    saveSnapshot({ drivers: registeredDrivers });
  }, [registeredDrivers, dbConnected]);

  // Cola del chofer: se reenvía al recuperar la señal
  useEffect(() => {
    flushDriverQueue();
    const timer = setInterval(flushDriverQueue, 15000);
    window.addEventListener('online', flushDriverQueue);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', flushDriverQueue);
    };
  }, [dbConnected]);

  // Aviso de conexión: espera unos segundos para no parpadear con cortes breves
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    if (dbConnected) {
      setOffline(false);
      return undefined;
    }
    const timer = setTimeout(() => setOffline(true), 3500);
    return () => clearTimeout(timer);
  }, [dbConnected]);
  useEffect(() => {
    const down = () => setDbConnected(false);
    const up = () => {
      api
        .getState()
        .then((data) => {
          setDbConnected(true);
          applyBackendState(data);
        })
        .catch(() => {});
    };
    window.addEventListener('offline', down);
    window.addEventListener('online', up);
    return () => {
      window.removeEventListener('offline', down);
      window.removeEventListener('online', up);
    };
  }, [applyBackendState]);
  const offlineBanner = offline && !(soloApp === 'driver' && driverDemo) && (
    <div
      className={`offline-banner${
        (world === 'gov' ? adminPrefs : soloApp === 'driver' ? driverPrefs : soloApp === 'passenger' ? passengerPrefs : null)?.highContrast
          ? ' high-contrast'
          : ''
      }`}
      role="alert"
    >
      <WifiOff size={15} aria-hidden="true" />
      Sin conexión · los datos pueden estar desactualizados. Reintentando…
    </div>
  );

  // Preserve passenger's current location when switching routes!
  const handlePassengerRouteChange = (routeId) => {
    setSelectedRouteId(routeId);
  };

  const handleRegisterDriver = async (formPayload, registroToken = '') => {
    const route = ROUTES.find((r) => r.id === formPayload.routeId);
    if (!route) {
      throw new Error('Seleccione una ruta oficial válida antes de completar el registro.');
    }
    const startCoords = route.stops?.[0]?.coords || route.waypoints[0];
    const payload = {
      ...formPayload,
      routeId: route.id,
      routeCode: route.code,
      routeName: route.name,
      status: 'offline',
      lat: startCoords[0],
      lng: startCoords[1],
    };

    const { driver, alert } = await api.registerDriver(payload, registroToken);
    rememberPrivateDriver(driver);
    setDbConnected(true);
    setRegisteredDrivers((prev) => [driver, ...prev.filter((d) => d.id !== driver.id)]);
    setMyDriverId(driver.id);
    try {
      window.localStorage.setItem('enlace_culiacan_device_driver_id', String(driver.id));
    } catch {}

    if (alert) prependUniqueAlert(alert);
    if (driverPrefs.voiceEnabled) {
      speakText(`Registro completado para ${driver.fullName}. El Centro de Movilidad debe aprobarlo antes de iniciar ruta.`);
    }
    return driver;
  };

  // Devuelve { needsCode, ... } si falta el código enviado al celular registrado
  const handleRecoverDriver = async (identifier, phoneLast4 = '') => {
    const res = await api.recoverDriver(identifier, phoneLast4);
    return res.needsCode ? res : linkRecoveredDriver(res.driver);
  };

  const handleConfirmRecovery = async (recoveryId, code) =>
    linkRecoveredDriver((await api.confirmRecovery(recoveryId, code)).driver);

  const linkRecoveredDriver = (driver) => {
    rememberPrivateDriver(driver);
    setDbConnected(true);
    setRegisteredDrivers((prev) => {
      const exists = prev.some((d) => d.id === driver.id);
      return exists ? prev.map((d) => (d.id === driver.id ? mergeDriver(d, driver) : d)) : [driver, ...prev];
    });
    setMyDriverId(driver.id);
    try {
      window.localStorage.setItem('enlace_culiacan_device_driver_id', String(driver.id));
    } catch {}
    if (driverPrefs.voiceEnabled) {
      speakText(`Bienvenido de nuevo, ${driver.fullName}. Unidad ${driver.unitCode} vinculada.`);
    }
    return driver;
  };

  const handleUpdateDriverProfile = async (driverId, formPayload) => {
    const route = ROUTES.find((r) => r.id === formPayload.routeId);
    if (!route) {
      throw new Error('Seleccione una ruta oficial válida antes de guardar los cambios.');
    }
    const { driver, alert } = await api.updateDriverProfile(driverId, {
      ...formPayload,
      routeId: route.id,
      routeCode: route.code,
      routeName: route.name,
    });
    setRegisteredDrivers((prev) => prev.map((d) => (d.id === driverId ? mergeDriver(d, driver) : d)));
    if (alert) prependUniqueAlert(alert);
    return driver;
  };

  // Aire acondicionado: cambio inmediato en pantalla y se confirma con el servidor
  const handleSetDriverAc = async (driverId, hasAc) => {
    setRegisteredDrivers((prev) => prev.map((d) => (d.id === driverId ? { ...d, hasAc } : d)));
    try {
      const { driver } = await api.setDriverAc(driverId, hasAc);
      setRegisteredDrivers((prev) => prev.map((d) => (d.id === driverId ? mergeDriver(d, driver) : d)));
    } catch (err) {
      setRegisteredDrivers((prev) => prev.map((d) => (d.id === driverId ? { ...d, hasAc: !hasAc } : d)));
      throw err;
    }
  };

  const handleUnlinkDeviceDriver = () => {
    setMyDriverId(null);
    try {
      window.localStorage.removeItem('enlace_culiacan_device_driver_id');
    } catch {}
    const auth = getDriverAuth();
    if (auth) privateDriverCache.delete(auth.id);
    setDriverAuth(null);
  };

  const handleStartDriverRoute = async (driver, chosenRouteId, initialCoords = null, direction = 'Ida') => {
    const route = ROUTES.find((r) => r.id === chosenRouteId) || ROUTES[0];
    const fallbackCoords = route.stops?.[0]?.coords || route.waypoints[0];
    const coords = initialCoords || fallbackCoords;

    const { driver: updated, alert } = await api.toggleDriverStatus(driver.id, 'active', {
      routeId: route.id,
      routeCode: route.code,
      routeName: route.name,
      direction,
      lat: coords[0],
      lng: coords[1],
    });
    setRegisteredDrivers((prev) => prev.map((d) => (d.id === driver.id ? mergeDriver(d, updated) : d)));
    setActiveBusId(`bus-db-${driver.id}`);
    if (alert) prependUniqueAlert(alert);
  };

  const unlinkIfRevoked = useCallback((driverId) => {
    setMyDriverId((savedId) => {
      if (savedId !== driverId) return savedId;
      try {
        window.localStorage.removeItem('enlace_culiacan_device_driver_id');
      } catch {}
      setDriverAuth(null);
      return null;
    });
  }, []);

  const handleUpdateDriverLocation = useCallback(async (driverId, lat, lng, meta = null) => {
    const before = registeredDriversRef.current.find((d) => d.id === driverId);
    setRegisteredDrivers((prev) =>
      prev.map((d) =>
        d.id === driverId
          ? {
              ...d,
              lat,
              lng,
              ...(meta?.direction ? { direction: meta.direction } : {}),
              ...(typeof meta?.speedKmh === 'number' ? { speedKmh: meta.speedKmh } : {}),
            }
          : d
      )
    );
    try {
      const res = await api.updateDriverLocation(driverId, lat, lng, meta, true);
      if (res?.driver) {
        setRegisteredDrivers((prev) =>
          prev.map((d) => (d.id === driverId ? mergeDriver(d, res.driver) : d))
        );
      } else if (res?.ok) {
        setRegisteredDrivers((prev) =>
          prev.map((d) =>
            d.id === driverId
              ? {
                  ...d,
                  ...(res.hd !== null && res.hd !== undefined ? { heading: res.hd } : {}),
                  ...(res.off !== undefined ? { offRoute: Boolean(res.off) } : {}),
                  ...(res.sig ? { signalStatus: res.sig } : {}),
                }
              : d
          )
        );
      }
    } catch (err) {
      // Otro teléfono recuperó este perfil o el token ya no vale: se desvincula para que el chofer lo note
      if (err?.status === 401 && err.code === 'DRIVER_AUTH_REQUIRED') unlinkIfRevoked(driverId);
      // El servidor la rechazó: la unidad vuelve a su última posición aceptada (sin red queda en cola y sí vale)
      if (err?.status && before) {
        setRegisteredDrivers((prev) =>
          prev.map((d) =>
            d.id === driverId && d.lat === lat && d.lng === lng
              ? { ...d, lat: before.lat, lng: before.lng, direction: before.direction, speedKmh: before.speedKmh }
              : d
          )
        );
      }
    }
  }, [unlinkIfRevoked]);

  const handleHeartbeatDriver = useCallback((driverId) => {
    api.heartbeatDriver(driverId).catch((err) => {
      if (err?.status === 401 && err.code === 'DRIVER_AUTH_REQUIRED') unlinkIfRevoked(driverId);
    });
  }, [unlinkIfRevoked]);

  const handleToggleDriverEmergency = async (driverId, active, note) => {
    const { driver: updated, alert } = await api.toggleDriverEmergency(driverId, active, note);
    setRegisteredDrivers((prev) => prev.map((d) => (d.id === driverId ? mergeDriver(d, updated) : d)));
    if (alert) prependUniqueAlert(alert);
  };

  const handleStopDriverRoute = async (driver) => {
    const { driver: updated, alert, summary } = await api.toggleDriverStatus(driver.id, 'offline');
    setRegisteredDrivers((prev) => prev.map((d) => (d.id === driver.id ? mergeDriver(d, updated) : d)));
    if (alert) prependUniqueAlert(alert);
    return summary || null;
  };

  // El motivo del rechazo se muestra en el panel; antes se descartaba en silencio
  const showActionError = (err) => {
    setActionError(err?.message || 'No fue posible completar la acción.');
    clearTimeout(actionErrorTimerRef.current);
    actionErrorTimerRef.current = setTimeout(() => setActionError(''), 8000);
  };

  const handleDriverApproval = async (driverId, approval) => {
    try {
      await runProtectedGovAction(async () => {
        const { driver, alert } = await api.setDriverApproval(driverId, approval);
        setRegisteredDrivers((prev) => prev.map((d) => (d.id === driverId ? mergeDriver(d, driver) : d)));
        if (alert) prependUniqueAlert(alert);
      }, 'Inicie sesión para aprobar operadores.');
    } catch (err) {
      showActionError(err);
    }
  };

  const handleDeleteDriver = async (driverId) => {
    try {
      await runProtectedGovAction(async () => {
        await api.deleteDriver(driverId);
        setRegisteredDrivers((prev) => prev.filter((d) => d.id !== driverId));
        if (myDriverId === driverId) {
          setMyDriverId(null);
          try {
            window.localStorage.removeItem('enlace_culiacan_device_driver_id');
          } catch {}
          setDriverAuth(null);
        }
      }, 'Inicie sesión institucional para dar de baja un operador del padrón.');
    } catch (err) {
      showActionError(err);
    }
  };

  const handleToggleDriverStatus = async (driver) => {
    try {
      await runProtectedGovAction(async () => {
        const nextStatus = driver.status === 'active' ? 'offline' : 'active';
        const route = ROUTES.find((r) => r.id === driver.routeId) || ROUTES[0];
        const fallback = route.stops?.[0]?.coords || route.waypoints[0];
        const extra = {
          source: 'gov',
          ...(nextStatus === 'active' && (driver.lat === null || driver.lng === null)
            ? { lat: fallback[0], lng: fallback[1] }
            : {}),
        };
        const { driver: updated, alert } = await api.toggleDriverStatus(driver.id, nextStatus, extra);
        setRegisteredDrivers((prev) => prev.map((d) => (d.id === driver.id ? mergeDriver(d, updated) : d)));
        if (alert) prependUniqueAlert(alert);
      }, 'Inicie sesión institucional para pausar o activar operadores.');
    } catch (err) {
      showActionError(err);
    }
  };

  const pushAlert = (alertObj, persistToDb = true, driverId = null) => {
    prependUniqueAlert(alertObj);
    // Los reportes del chofer se intentan siempre: sin señal quedan en cola
    if (persistToDb && (dbConnected || driverId)) {
      return api
        .createAlert(
          {
            type: alertObj.type,
            badge: alertObj.badge,
            title: alertObj.title,
            detail: alertObj.detail,
          },
          driverId
        )
        .then((res) => {
          if (res?.alert) {
            setAlerts((prev) => [
              res.alert,
              ...prev.filter((a) => a.id !== alertObj.id && a.id !== res.alert.id),
            ]);
          }
          return null;
        })
        .catch((err) => err);
    }
    return Promise.resolve(null);
  };

  const handleRequestRamp = async (busId, stopName) => {
    const bus = buses.find((b) => b.id === busId);
    if (!bus) return;
    setActiveBusId(busId);
    setRampConfirmedMsg('');

    if (bus.isReal && bus.driverDbId) {
      const prevDriverSnap = registeredDrivers.find((d) => d.id === bus.driverDbId) || null;
      setRegisteredDrivers((prev) =>
        prev.map((d) =>
          d.id === bus.driverDbId
            ? {
                ...d,
                rampRequested: true,
                rampStopName: stopName,
                rampCoords: passengerLocation,
              }
            : d
        )
      );
      try {
        const res = await api.updateDriverRamp(bus.driverDbId, true, stopName, passengerLocation);
        myRampRequestRef.current = {
          driverId: bus.driverDbId,
          assisted: Number(prevDriverSnap?.rampsAssisted || 0),
        };
        setRampPendingMine(true);
        if (res?.driver) {
          setRegisteredDrivers((prev) =>
            prev.map((d) => (d.id === bus.driverDbId ? mergeDriver(d, res.driver) : d))
          );
        }
      } catch (err) {
        if (prevDriverSnap) {
          setRegisteredDrivers((prev) =>
            prev.map((d) => (d.id === bus.driverDbId ? prevDriverSnap : d))
          );
        }
        throw err;
      }
    } else if (demoMode) {
      setDemoBuses((prev) =>
        prev.map((b) =>
          b.id === busId ? { ...b, rampRequested: true, rampStopName: stopName } : b
        )
      );
    }

    pushAlert(
      {
        id: `ramp-${Date.now()}`,
        type: 'accessibility',
        badge: '♿ Rampa',
        title: `Solicitud de rampa en ${stopName}`,
        detail: `Enviada a ${bus.unitCode} (${bus.routeName})`,
        time: getTimeStr(),
      },
      Boolean(bus.isReal)
    );
  };

  const handleConfirmRamp = async (busId) => {
    const bus = buses.find((b) => b.id === busId);
    if (!bus) return;

    if (bus.isReal && bus.driverDbId) {
      // Solo se da por confirmada cuando el servidor la acepta: si falla, la solicitud sigue en pantalla
      const res = await api.updateDriverRamp(bus.driverDbId, false, null);
      if (res?.driver) {
        setRegisteredDrivers((prev) =>
          prev.map((d) => (d.id === bus.driverDbId ? mergeDriver({ ...d, rampCoords: null }, res.driver) : d))
        );
      }
    } else if (demoMode) {
      setDemoBuses((prev) =>
        prev.map((b) => (b.id === busId ? { ...b, rampRequested: false } : b))
      );
    }

    showRampConfirmed(bus.unitCode);

    pushAlert(
      {
        id: `ramp-ok-${Date.now()}`,
        type: 'accessibility',
        badge: '♿ Confirmado',
        title: `${bus.unitCode} confirmó asistencia de rampa`,
        detail: `Operador preparado para abordaje accesible en ${bus.routeName}`,
        time: getTimeStr(),
      },
      Boolean(bus.isReal),
      bus.driverDbId || null
    );
  };

  const handleDriverAlert = ({ unitCode, routeName, type, label }) => {
    const alertObj = {
      id: `drv-${Date.now()}`,
      type,
      badge: unitCode,
      title: `${label} · ${routeName}`,
      detail: `Reportado por operador (${unitCode})`,
      time: getTimeStr(),
    };
    // Devuelve el error (o null) para que el chofer sepa si se envió, quedó en cola o fue rechazado
    return pushAlert(alertObj, true, myDriverId);
  };

  const handleReportWaiting = async ({ routeId, stopName, coords }) => {
    setShowHeatmap(true);
    const route = ROUTES.find((r) => r.id === routeId);
    const { hotspot, alert } = await api.reportWaiting({
      routeId,
      routeName: route?.name || '',
      stopName,
      coords,
      peakHour: 'En vivo',
    });
    setRealHotspots((prev) => {
      const exists = prev.some((h) => h.id === hotspot.id);
      if (exists) return prev.map((h) => (h.id === hotspot.id ? hotspot : h));
      return [hotspot, ...prev];
    });
    if (alert) prependUniqueAlert(alert);
  };

  const handleCreateOfficialStop = async ({ name, routeIds, coords }) => {
    const cleanIds = Array.isArray(routeIds) && routeIds.length > 0 ? routeIds : ['all'];
    const isAll = cleanIds.includes('all');
    const matchedNames = isAll
      ? 'Todas las rutas'
      : cleanIds
          .map((rid) => ROUTES.find((r) => r.id === rid)?.name)
          .filter(Boolean)
          .slice(0, 5)
          .join(', ') + (cleanIds.length > 5 ? ` (+${cleanIds.length - 5} más)` : '');

    return runProtectedGovAction(async () => {
      const { hotspot, alert } = await api.createOfficialStop({
        name,
        routeIds: cleanIds,
        routeSummary: matchedNames || 'Red Oficial Culiacán',
        coords,
      });
      setRealHotspots((prev) => [hotspot, ...prev.filter((h) => h.id !== hotspot.id)]);
      if (alert) prependUniqueAlert(alert);
    }, 'Inicie sesión institucional para publicar paradas oficiales.');
  };

  const handleUpdateOfficialStop = async (stopId, payload) => {
    const isDemoHs = demoHotspots.some((h) => h.id === stopId);
    if (isDemoHs && demoMode) {
      setDemoHotspots((prev) =>
        prev.map((h) =>
          h.id === stopId
            ? { ...h, name: payload.name, routeIds: payload.routeIds }
            : h
        )
      );
      return true;
    }

    return runProtectedGovAction(async () => {
      const { hotspot, alert } = await api.updateOfficialStop(stopId, payload);
      setRealHotspots((prev) => prev.map((h) => (h.id === stopId ? hotspot : h)));
      if (alert) prependUniqueAlert(alert);
    }, 'Inicie sesión institucional para editar paradas oficiales.');
  };

  const handleDownloadExport = async (filename) => {
    try {
      await runProtectedGovAction(async () => {
        await api.downloadExport(filename);
      }, 'Inicie sesión institucional para descargar reportes oficiales.');
    } catch (err) {
      showActionError(err);
    }
  };

  const handleApproveHotspot = async (hotspotId) => {
    const isDemoHs = demoHotspots.some((h) => h.id === hotspotId);
    if (isDemoHs && demoMode) {
      setDemoHotspots((prev) =>
        prev.map((h) => (h.id === hotspotId ? { ...h, status: 'approved' } : h))
      );
      return;
    }

    try {
      await runProtectedGovAction(async () => {
        const { hotspot, alert } = await api.approveHotspot(hotspotId);
        setRealHotspots((prev) => prev.map((h) => (h.id === hotspotId ? hotspot : h)));
        if (alert) prependUniqueAlert(alert);
      }, 'Inicie sesión institucional para aprobar paradas oficiales.');
    } catch (err) {
      showActionError(err);
    }
  };

  const handleRejectHotspot = async (hotspotId) => {
    const isDemoHs = demoHotspots.some((h) => h.id === hotspotId);
    if (isDemoHs && demoMode) {
      setDemoHotspots((prev) => prev.filter((h) => h.id !== hotspotId));
      return;
    }

    try {
      await runProtectedGovAction(async () => {
        const { alert } = await api.rejectHotspot(hotspotId);
        setRealHotspots((prev) => prev.filter((h) => h.id !== hotspotId));
        if (alert) prependUniqueAlert(alert);
      }, 'Inicie sesión institucional para denegar o eliminar paradas.');
    } catch (err) {
      showActionError(err);
    }
  };

  const handleSaveRouteGeometry = async (routeId, payload) => {
    return runProtectedGovAction(async () => {
      const { routeOverride, alert } = await api.saveRouteGeometry(routeId, payload);
      if (routeOverride) {
        const next = [
          routeOverride,
          ...routeOverridesRef.current.filter((item) => item.routeId !== routeOverride.routeId),
        ];
        syncRouteOverrides(next);
      }
      if (alert) prependUniqueAlert(alert);
    }, 'Inicie sesión institucional para guardar el trazo remapeado.');
  };

  const handleResetRouteGeometry = async (routeId) => {
    return runProtectedGovAction(async () => {
      const { alert } = await api.resetRouteGeometry(routeId);
      const next = routeOverridesRef.current.filter((item) => item.routeId !== routeId);
      syncRouteOverrides(next);
      if (alert) prependUniqueAlert(alert);
    }, 'Inicie sesión institucional para restaurar el trazo oficial de la ruta.');
  };

  // Desvíos de ruta (panel de administración). Los de ejemplo del Modo DEMO solo cambian en este navegador.
  const handleCreateDetour = async (routeId, payload) =>
    runProtectedGovAction(async () => {
      const { routeDetour, alert } = await api.createRouteDetour(routeId, payload);
      setRealDetours((prev) => [routeDetour, ...prev.filter((item) => item.id !== routeDetour.id)]);
      if (alert) prependUniqueAlert(alert);
    }, 'Inicie sesión institucional para publicar un desvío de ruta.');

  const handleSuggestDetour = async (payload, signal) => {
    if (!govUser) {
      openGovLogin('Inicie sesión institucional para sugerir una ruta alterna.');
      return null;
    }
    try {
      return await api.suggestRouteDetour(payload, signal);
    } catch (err) {
      if (err.status === 401 || err.code === 'AUTH_REQUIRED') {
        setGovUser(null);
        openGovLogin('Su sesión del Panel de Administración expiró. Ingrese nuevamente para continuar.');
        return null;
      }
      throw err;
    }
  };

  const handleUpdateDetour = async (detour, changes) => {
    if (isDemoDetour(detour)) {
      setDemoDetours((prev) =>
        prev.map((d) => {
          if (d.id !== detour.id) return d;
          const { startsAt, endsAt, ...rest } = changes;
          return {
            ...d,
            ...rest,
            ...(startsAt !== undefined ? { startsAtMs: startsAt } : {}),
            ...(endsAt !== undefined ? { endsAtMs: endsAt } : {}),
            version: d.version + 1,
          };
        })
      );
      return true;
    }
    return runProtectedGovAction(async () => {
      const { routeDetour, alert } = await api.updateRouteDetour(detour.id, changes);
      setRealDetours((prev) => prev.map((item) => (item.id === routeDetour.id ? routeDetour : item)));
      if (alert) prependUniqueAlert(alert);
    }, 'Inicie sesión institucional para cambiar un desvío de ruta.');
  };

  const handleDeleteDetour = async (detour) => {
    if (isDemoDetour(detour)) {
      setDemoDetours((prev) => prev.filter((d) => d.id !== detour.id));
      return true;
    }
    return runProtectedGovAction(async () => {
      const { alert } = await api.deleteRouteDetour(detour.id);
      setRealDetours((prev) => prev.filter((item) => item.id !== detour.id));
      if (alert) prependUniqueAlert(alert);
    }, 'Inicie sesión institucional para eliminar un desvío de ruta.');
  };

  return (
    <div className={`layout-${device.type}`}>
      {/* Reglas del color personalizado de cada app (solo si lo tiene elegido) */}
      {[passengerPrefs, driverPrefs, adminPrefs]
        .filter((p) => p.colorTheme === 'custom')
        .map((p) => (
          <style key={p.app}>{customThemeCss(p.app, p.customColor)}</style>
        ))}

      {/* WORLD 1: TWO REALISTIC SMARTPHONES */}
      {world === 'apps' && (
        <main
          className={`studio-stage${soloApp && device.isMobile ? ' studio-solo' : ''}`}
          aria-label="Apps en vivo de Pasajero y Chofer"
        >
          {offlineBanner}
          {device.isMobile && !soloApp && (
            <div className="studio-topbar">
              <div className="drawer-tabs" style={{ width: '100%' }}>
                <button
                  type="button"
                  className={`drawer-tab ${mobilePhoneTab === 'passenger' ? 'active' : ''}`}
                  onClick={() => setMobilePhoneTab('passenger')}
                >
                  Pasajero
                </button>
                <button
                  type="button"
                  className={`drawer-tab ${mobilePhoneTab === 'driver' ? 'active' : ''}`}
                  onClick={() => setMobilePhoneTab('driver')}
                >
                  Chofer
                </button>
              </div>
            </div>
          )}

          <div className="phones-grid">
            <Suspense fallback={<div className="gov-loading-stage" role="status">Cargando...</div>}>
            {showPassenger && (
              <div className="phone-column">
                {!device.isMobile && (
                  <div className="phone-role-label">
                    <User size={14} /> App del Pasajero
                  </div>
                )}
                <PassengerApp
                  buses={buses}
                  officialStops={officialStops}
                  routesVersion={routesVersion}
                  detours={detours}
                  selectedRouteId={selectedRouteId}
                  onSelectRoute={handlePassengerRouteChange}
                  passengerLocation={passengerLocation}
                  locationPermission={locationPermission}
                  locationAccuracyM={locationAccuracyM}
                  locationRecenterTick={locationRecenterTick}
                  onRequestLocation={handleRequestRealLocation}
                  optimizedMode={optimizedMode}
                  offlineMapState={offlineMapState}
                  onRequestRamp={handleRequestRamp}
                  onReportWaiting={handleReportWaiting}
                  rampConfirmedMsg={rampConfirmedMsg}
                  rampPending={rampPendingMine}
                  voiceEnabled={passengerPrefs.voiceEnabled}
                  darkMode={passengerDark}
                  onToggleDarkMode={() => setPassengerDark((v) => !v)}
                  colorTheme={passengerPrefs.colorTheme}
                  onSelectColorTheme={passengerPrefs.setColorTheme}
                  settings={passengerPrefs}
                  onAlertsActive={setPassengerAlertsOn}
                />
              </div>
            )}

            {showDriver && (
              <div className="phone-column">
                {!device.isMobile && (
                  <div className="phone-role-label">
                    <Bus size={14} /> App del Chofer
                  </div>
                )}
                <DriverStation
                  demo={driverDemo}
                  onToggleDemo={() => withThemeFade(() => setDriverDemo((v) => !v))}
                  demoLocked={!driverDemo && isDriverActiveOnDevice}
                  buses={realActiveBuses}
                  officialStops={officialStops}
                  routesVersion={routesVersion}
                  detours={driverDetours}
                  myDriver={myDriver}
                  onRegisterDriver={handleRegisterDriver}
                  onRecoverDriver={handleRecoverDriver}
                  onConfirmRecovery={handleConfirmRecovery}
                  onUpdateDriverProfile={handleUpdateDriverProfile}
                  onSetDriverAc={handleSetDriverAc}
                  onUnlinkDeviceDriver={handleUnlinkDeviceDriver}
                  onStartRoute={handleStartDriverRoute}
                  onStopRoute={handleStopDriverRoute}
                  onUpdateDriverLocation={handleUpdateDriverLocation}
                  onHeartbeatDriver={handleHeartbeatDriver}
                  onToggleEmergency={handleToggleDriverEmergency}
                  passengerLocation={passengerLocation}
                  optimizedMode={optimizedMode}
                  demoMode={false}
                  onDriverAlert={handleDriverAlert}
                  onConfirmRamp={handleConfirmRamp}
                  voiceEnabled={driverPrefs.voiceEnabled}
                  settings={driverPrefs}
                />
              </div>
            )}
            </Suspense>
          </div>
        </main>
      )}

      {world === 'gov' && offlineBanner}
      {world === 'gov' && actionError && (
        <div className={`offline-banner action-error${adminPrefs.highContrast ? ' high-contrast' : ''}`} role="alert">
          {actionError}
          <button type="button" onClick={() => setActionError('')} aria-label="Cerrar aviso">
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      )}

      {/* WORLD 2: FULL-BLEED GOVERNMENT CONTROL CENTER (LAZY LOADED) */}
      {world === 'gov' && (
        <Suspense
          fallback={
            <div className="gov-loading-stage" role="status">
              Cargando Panel de Administración...
            </div>
          }
        >
          <GovDashboard
            buses={buses}
            registeredDrivers={registeredDrivers}
            dbConnected={dbConnected}
            demoMode={demoMode}
            onToggleDemoMode={() => setDemoMode((v) => !v)}
            govUser={govUser}
            onOpenGovLogin={openGovLogin}
            onLogoutGov={handleGovLogout}
            onDownloadExport={handleDownloadExport}
            onDriverApproval={handleDriverApproval}
            onDeleteDriver={handleDeleteDriver}
            onToggleDriverStatus={handleToggleDriverStatus}
            selectedRouteId={govRouteFilter}
            onSelectRoute={setGovRouteFilter}
            optimizedMode={optimizedMode}
            showHeatmap={showHeatmap}
            onToggleHeatmap={() => setShowHeatmap((v) => !v)}
            hotspots={hotspots}
            officialStops={officialStops}
            onCreateOfficialStop={handleCreateOfficialStop}
            onUpdateOfficialStop={handleUpdateOfficialStop}
            onApproveHotspot={handleApproveHotspot}
            onRejectHotspot={handleRejectHotspot}
            routesVersion={routesVersion}
            routeOverrides={routeOverrides}
            detours={detours}
            onCreateDetour={handleCreateDetour}
            onSuggestDetour={handleSuggestDetour}
            onUpdateDetour={handleUpdateDetour}
            onDeleteDetour={handleDeleteDetour}
            onSaveRouteGeometry={handleSaveRouteGeometry}
            onResetRouteGeometry={handleResetRouteGeometry}
            alerts={alerts}
            activeBusId={activeBusId}
            onSelectBus={setActiveBusId}
            darkMode={adminDark}
            onToggleDarkMode={() => setAdminDark((v) => !v)}
            colorTheme={adminPrefs.colorTheme}
            onSelectColorTheme={adminPrefs.setColorTheme}
            onToggleOptimizedMode={() => setOptimizedMode((v) => !v)}
            settings={adminPrefs}
            device={device}
          />
        </Suspense>
      )}

      {/* Admin Panel Login Modal */}
      {loginPresence.mounted && (
        <div
          className={`gov-modal-backdrop${loginPresence.closing ? ' is-closing' : ''}`}
          role="dialog"
          aria-modal="true"
          aria-label="Acceso al Panel de Administración"
          onClick={(e) => {
            if (e.target === e.currentTarget) setGovLoginOpen(false);
          }}
        >
          <div className="gov-modal-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="gov-modal-icon">
                  <Lock size={16} />
                </span>
                <div>
                  <div style={{ fontWeight: 800, fontSize: 'calc(0.95rem * var(--text-scale, 1))', color: 'var(--terra-900)' }}>
                    Panel de Administración
                  </div>
                  <div style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', color: 'var(--ink-muted)' }}>
                    Acceso administrativo · Enlace Culiacán
                  </div>
                </div>
              </div>
              <button
                type="button"
                className="btn-soft"
                style={{ padding: '5px 7px' }}
                onClick={() => setGovLoginOpen(false)}
                aria-label="Cerrar ventana de acceso"
              >
                <X size={15} />
              </button>
            </div>

            {govAuthPrompt && (
              <div
                style={{
                  background: 'var(--terra-50)',
                  border: '1px solid var(--terra-200)',
                  color: 'var(--ink-soft)',
                  borderRadius: 10,
                  padding: '8px 10px',
                  fontSize: 'calc(0.75rem * var(--text-scale, 1))',
                  marginBottom: 10,
                }}
              >
                {govAuthPrompt}
              </div>
            )}

            <form onSubmit={handleGovLoginSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="form-field">
                <label htmlFor="gov-login-user">Correo institucional</label>
                <input
                  id="gov-login-user"
                  type="email"
                  required
                  autoFocus
                  placeholder="Ej. nombre@culiacan.gob.mx"
                  value={loginUser}
                  onChange={(e) => setLoginUser(e.target.value)}
                />
              </div>

              <div className="form-field">
                <label htmlFor="gov-login-pass">Contraseña</label>
                <input
                  id="gov-login-pass"
                  type="password"
                  required
                  value={loginPass}
                  onChange={(e) => setLoginPass(e.target.value)}
                />
              </div>

              {loginError && (
                <div className="form-error-msg" role="alert">
                  {loginError}
                </div>
              )}

              <button
                type="button"
                className="btn-soft"
                style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', padding: '7px 10px' }}
                onClick={() => {
                  setLoginUser('movilidad@culiacan.gob.mx');
                  setLoginPass('EnlaceCLN2026');
                  setLoginError('');
                }}
              >
                <ShieldCheck size={14} /> Completar credenciales de evaluación
              </button>

              <button
                type="submit"
                className="btn-terra"
                disabled={loginBusy}
                style={{ padding: '11px 14px' }}
              >
                {loginBusy ? 'Verificando...' : 'Iniciar sesión'}
              </button>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}
