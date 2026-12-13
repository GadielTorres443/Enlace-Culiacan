import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Accessibility,
  AlertTriangle,
  Users,
  GitBranch,
  CheckCircle2,
  Wifi,
  BatteryCharging,
  Radio,
  Layers,
  UserPlus,
  Play,
  Power,
  ShieldCheck,
  MoreVertical,
  X,
  Siren,
  ArrowLeftRight,
  KeyRound,
  Pencil,
  LogOut,
  Crosshair,
  Clock,
  Gauge,
  MapPin,
  FlaskConical,
  Snowflake,
} from 'lucide-react';
import CityMap from './CityMap';
import DraggableSheet from './DraggableSheet';
import DriverRegistration from './DriverRegistration';
import { AcSwitch, RampSwitch } from './SwitchCard';
import useFormErrors from '../hooks/useFormErrors';
import { api } from '../utils/api';
import { getLastAc, rememberAc } from '../utils/acPref';
import RouteSearchSelect from './RouteSearchSelect';
import AppSelect from './AppSelect';
import usePresence from '../hooks/usePresence';
import SettingsPanel from './SettingsPanel';
import SettingsSection from './SettingsSection';
import { appScope } from '../hooks/useAppPrefs';
import {
  ROUTES,
  DEFAULT_ROUTE_ID,
  getBusCoords,
  getDistanceKm,
  stopMatchesRoute,
} from '../data/culiacanRoutes';
import { speakText, playProximityChime } from '../utils/accessibility';
import DetourNotice from './DetourNotice';
import { activeDetours, detourKey } from '../utils/detours';

const CONCESSIONAIRES = [
  'Alianza de Camiones Urbanos de Culiacán',
  'Autotransportes Urbanos de Culiacán',
  'Transportes Unidos de Sinaloa',
  'Liga de Comunidades y Transportistas CLN',
];

function isNightHourNow() {
  const h = new Date().getHours();
  return h >= 19 || h < 6;
}

function splitLegacyName(fullName = '') {
  const tokens = String(fullName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return { firstName: '', paternalSurname: '', maternalSurname: '' };
  if (tokens.length === 1) return { firstName: tokens[0], paternalSurname: '', maternalSurname: '' };
  if (tokens.length === 2) {
    return { firstName: tokens[0], paternalSurname: tokens[1], maternalSurname: '' };
  }
  return {
    firstName: tokens.slice(0, -2).join(' '),
    paternalSurname: tokens[tokens.length - 2],
    maternalSurname: tokens[tokens.length - 1],
  };
}

// Clean empty form — zero fake/pre-filled random values (no default Bugambilias route)
function makeEmptyForm(routeId = '') {
  return {
    firstName: '',
    paternalSurname: '',
    maternalSurname: '',
    phone: '',
    licenseNumber: '',
    unitCode: '',
    plate: '',
    concessionaire: CONCESSIONAIRES[0],
    routeId,
    accessible: false,
    // Por defecto, la última opción de aire acondicionado que eligió el chofer
    hasAc: getLastAc(),
  };
}

function formatShiftTimer(totalSec) {
  const sec = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function formatSummaryDuration(totalSec) {
  const mins = Math.max(1, Math.round(totalSec / 60));
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const rem = mins % 60;
  return rem > 0 ? `${h} h ${rem} min` : `${h} h`;
}

import { kmText } from '../utils/format';
import { watchPosition, vibrate } from '../utils/platform';
import { discardRejectedSos, onQueueChange, queueSize, rejectedSos } from '../utils/offlineStore';
import RecoverCode, { loadRecovery, saveRecovery } from './RecoverCode';

export default function DriverApp({
  buses,
  officialStops = [],
  routesVersion = 0,
  detours = [],
  myDriver,
  onRegisterDriver,
  onRecoverDriver,
  onConfirmRecovery,
  onUpdateDriverProfile,
  onSetDriverAc,
  onUnlinkDeviceDriver,
  onStartRoute,
  onStopRoute,
  onUpdateDriverLocation,
  onHeartbeatDriver,
  onToggleEmergency,
  passengerLocation,
  optimizedMode,
  demoMode,
  onDriverAlert,
  onConfirmRamp,
  voiceEnabled,
  settings,
  demo = false,
  onToggleDemo,
  demoLocked = false,
}) {
  const [lastFeedback, setLastFeedback] = useState(null);
  const [mapStyle, setMapStyle] = useState('urban');
  const [sheetCollapsed, setSheetCollapsed] = useState(false);
  const [gpsSourceLabel, setGpsSourceLabel] = useState('GPS');
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [pendingSends, setPendingSends] = useState(queueSize);
  const [lostSos, setLostSos] = useState(rejectedSos);
  useEffect(
    () =>
      onQueueChange((size) => {
        setPendingSends(size);
        setLostSos(rejectedSos());
      }),
    []
  );
  const nightMode = settings.darkMode;
  const setNightMode = settings.setDarkMode;

  // Two-tap safe confirmations (prevent accidental taps while driving)
  const [sosConfirmStep, setSosConfirmStep] = useState(false);
  const [stopConfirmStep, setStopConfirmStep] = useState(false);
  const [recentReports, setRecentReports] = useState({});

  // Auth / Onboarding mode: 'register' | 'recover' | 'edit'
  const [menuOpen, setMenuOpen] = useState(false);
  const menuPresence = usePresence(menuOpen);
  const [formOverlayMode, setFormOverlayMode] = useState(null); // null | 'register' | 'edit'
  const [onboardingTab, setOnboardingTab] = useState(() => (loadRecovery() ? 'recover' : 'register')); // 'register' | 'recover'
  const menuRef = useRef(null);

  // Registration / Edit form state
  const [form, setForm] = useState(() => makeEmptyForm());
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

  // Registro verificado (correo, SMS, licencia e INE): la configuración la define el servidor
  const [regConfig, setRegConfig] = useState(null); // null = cargando
  const [regConfigError, setRegConfigError] = useState('');
  const [regConfigTry, setRegConfigTry] = useState(0);
  useEffect(() => {
    if (demo) return undefined;
    let cancelled = false;
    setRegConfigError('');
    api
      .registroConfig()
      .then((cfg) => !cancelled && setRegConfig(cfg))
      .catch((e) => !cancelled && setRegConfigError(e.message || 'No se pudo consultar el servidor.'));
    return () => {
      cancelled = true;
    };
  }, [demo, regConfigTry]);
  const verifiedFlow = !demo && Boolean(regConfig?.required);

  // Account recovery form state ("Ya estoy registrado")
  const [recoverIdentifier, setRecoverIdentifier] = useState('');
  const [recoverPhoneLast4, setRecoverPhoneLast4] = useState('');
  const [recovering, setRecovering] = useState(false);
  const [recoverError, setRecoverError] = useState('');
  const [recovery, setRecoveryState] = useState(loadRecovery); // código pendiente de confirmar
  const setRecovery = (value) => {
    saveRecovery(value);
    setRecoveryState(value);
  };

  // Standby route, direction & end-of-shift summary
  const [standbyRouteId, setStandbyRouteId] = useState(
    myDriver?.routeId || DEFAULT_ROUTE_ID
  );
  const [direction, setDirection] = useState(myDriver?.direction || 'Ida');
  const [togglingShift, setTogglingShift] = useState(false);
  const [shiftError, setShiftError] = useState('');
  const [shiftSummary, setShiftSummary] = useState(null);
  const [shiftClosedRemotely, setShiftClosedRemotely] = useState(false);
  const stoppingRef = useRef(false); // el chofer pidió cerrar su turno
  const lastFixRef = useRef(0); // última lectura real del GPS, aunque no se haya enviado
  const [elapsedSec, setElapsedSec] = useState(0);

  // Safe timer & callback refs (prevents racing timeouts & GPS watcher teardowns)
  const onUpdateLocationRef = useRef(onUpdateDriverLocation);
  const onHeartbeatRef = useRef(onHeartbeatDriver);
  const directionRef = useRef(direction);
  const formErrors = useFormErrors();
  const [showDriverData, setShowDriverData] = useState(false);
  const lastSentGpsRef = useRef({ lat: null, lng: null, ts: 0 });
  const feedbackTimerRef = useRef(null);
  const sosTimerRef = useRef(null);
  const stopTimerRef = useRef(null);
  const reportTimersRef = useRef({});
  const prevRampRequestedRef = useRef(false);
  const prevDriverIdRef = useRef(myDriver?.id || null);

  const showFeedback = useCallback((msg, durationMs = 2400) => {
    setLastFeedback(msg);
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = setTimeout(() => {
      setLastFeedback(null);
      feedbackTimerRef.current = null;
    }, durationMs);
  }, []);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
      if (sosTimerRef.current) clearTimeout(sosTimerRef.current);
      if (stopTimerRef.current) clearTimeout(stopTimerRef.current);
      Object.values(reportTimersRef.current).forEach((t) => clearTimeout(t));
    };
  }, []);

  useEffect(() => {
    onUpdateLocationRef.current = onUpdateDriverLocation;
  }, [onUpdateDriverLocation]);

  useEffect(() => {
    onHeartbeatRef.current = onHeartbeatDriver;
  }, [onHeartbeatDriver]);

  useEffect(() => {
    directionRef.current = direction;
  }, [direction]);

  // Reset standby state cleanly when switching to a different operator profile
  useEffect(() => {
    if (myDriver?.id !== prevDriverIdRef.current) {
      prevDriverIdRef.current = myDriver?.id || null;
      if (myDriver?.routeId) setStandbyRouteId(myDriver.routeId);
      if (myDriver?.direction) setDirection(myDriver.direction);
      setShiftSummary(null);
      setShiftClosedRemotely(false);
      setShiftError('');
      setSosConfirmStep(false);
      setStopConfirmStep(false);
    }
  }, [myDriver?.id, myDriver?.routeId, myDriver?.direction]);

  useEffect(() => {
    const closeMenu = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setMenuOpen(false);
      }
    };
    const closeOnEscape = (e) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', closeMenu);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('mousedown', closeMenu);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, []);

  // El valor guardado en el servidor es la última elección del chofer: sirve de predeterminado
  useEffect(() => {
    if (typeof myDriver?.hasAc === 'boolean') rememberAc(myDriver.hasAc);
  }, [myDriver?.id, myDriver?.hasAc]);

  const [acBusy, setAcBusy] = useState(false);
  const handleToggleAc = async (value) => {
    if (!myDriver || !onSetDriverAc || acBusy) return;
    rememberAc(value);
    setAcBusy(true);
    try {
      await onSetDriverAc(myDriver.id, value);
      showFeedback(value ? 'Aire acondicionado: Sí' : 'Aire acondicionado: No', 1800);
    } catch (err) {
      rememberAc(!value);
      showFeedback(err.message || 'No se pudo guardar. Intente de nuevo.', 3000);
    } finally {
      setAcBusy(false);
    }
  };

  const currentBus = myDriver
    ? buses.find((b) => b.driverDbId === myDriver.id)
    : null;
  const isOnShift = Boolean(myDriver && myDriver.status === 'active' && currentBus);
  const showFormScreen = !myDriver || formOverlayMode !== null;
  const isEditingProfile = formOverlayMode === 'edit' && Boolean(myDriver);
  // Teléfono y licencia verificados: solo el Centro de Movilidad los cambia
  const phoneLocked = isEditingProfile && Boolean(myDriver?.phoneVerified);
  const licenseLocked = isEditingProfile && myDriver?.licenseCheck && myDriver.licenseCheck !== 'unchecked';
  const canCancelForm = Boolean(myDriver);

  const route =
    ROUTES.find((r) => r.id === (currentBus?.routeId || myDriver?.routeId)) || ROUTES[0];

  // El turno se cerró sin que el chofer lo pidiera: el servidor (15 min sin señal) o el Centro de Movilidad
  const prevShiftRef = useRef({ id: null, status: null });
  useEffect(() => {
    const prev = prevShiftRef.current;
    prevShiftRef.current = { id: myDriver?.id ?? null, status: myDriver?.status ?? null };
    if (!myDriver || prev.id !== myDriver.id) return;
    const stoppedByDriver = stoppingRef.current;
    stoppingRef.current = false;
    if (myDriver.status === 'active') setShiftClosedRemotely(false);
    else if (prev.status === 'active' && !stoppedByDriver) {
      setShiftClosedRemotely(true);
      playProximityChime();
      speakText('Atención: su turno se cerró y ya no se transmite su ubicación.', voiceEnabled);
    }
  }, [myDriver?.id, myDriver?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  // Live ticking shift clock while actively on route
  useEffect(() => {
    if (!isOnShift) {
      setElapsedSec(0);
      return undefined;
    }
    const baseMs = currentBus?.shiftStartedMs || Date.now();
    const tick = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - baseMs) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [isOnShift, currentBus?.shiftStartedMs]);

  // Audible + Haptic + Voice Alert immediately when a passenger requests a wheelchair ramp!
  useEffect(() => {
    const requested = Boolean(currentBus?.rampRequested);
    if (requested && !prevRampRequestedRef.current) {
      playProximityChime();
      const stopLabel = currentBus?.rampStopName || route.stops[1]?.name || 'próxima parada';
      speakText(
        `Atención operador: solicitud de rampa de accesibilidad en ${stopLabel}.`,
        true
      );
    }
    prevRampRequestedRef.current = requested;
  }, [currentBus?.rampRequested, currentBus?.rampStopName, route.stops]);

  // Desvíos de la ruta: aviso al iniciar la jornada y, si algo cambia mientras está en ruta, en tiempo real
  const routeDetours = useMemo(() => activeDetours(detours, route.id), [detours, route.id]);
  const standbyDetours = useMemo(() => activeDetours(detours, standbyRouteId), [detours, standbyRouteId]);
  const [detourAcks, setDetourAcks] = useState(() => new Set());
  const prevDetoursRef = useRef(null);
  const unackedDetours = routeDetours.filter((d) => !detourAcks.has(detourKey(d)));
  const routeDetourKeys = routeDetours.map(detourKey).join('|');
  const handleAckDetours = () =>
    setDetourAcks((prev) => new Set([...prev, ...routeDetours.map(detourKey)]));

  useEffect(() => {
    if (!isOnShift) {
      prevDetoursRef.current = null;
      setDetourAcks(new Set());
      return;
    }
    const prev = prevDetoursRef.current; // null = la jornada acaba de empezar
    const current = new Map(routeDetours.map((d) => [d.id, detourKey(d)]));
    prevDetoursRef.current = current;
    const fresh = routeDetours.filter((d) => prev === null || prev.get(d.id) !== current.get(d.id));
    const ended = prev ? [...prev.keys()].filter((id) => !current.has(id)) : [];
    if (fresh.length > 0) {
      playProximityChime();
      speakText(
        prev === null
          ? 'Atención: esta ruta se actualizó. Hay un desvío vigente. Revise el mapa.'
          : 'Atención: la ruta se actualizó. Hay un desvío nuevo o modificado. Revise el mapa.',
        voiceEnabled
      );
    }
    if (ended.length > 0) {
      showFeedback('El desvío terminó: la ruta vuelve a su trazo normal', 6000);
      speakText('El desvío terminó. La ruta vuelve a su trazo normal.', voiceEnabled);
    }
  }, [isOnShift, routeDetourKeys]); // eslint-disable-line react-hooks/exhaustive-deps

  // Compute nearest upcoming stop on active route (official stops + GTFS stops)
  const nextStopInfo = useMemo(() => {
    if (!currentBus) return null;
    const busCoords = getBusCoords(currentBus);
    const routeOffStops = officialStops
      .filter((s) => stopMatchesRoute(s, currentBus.routeId))
      .map((s) => ({ name: s.name, coords: s.coords, isOfficial: true }));
    const allStops = [
      ...routeOffStops,
      ...(route.stops || []).map((s) => ({ name: s.name, coords: s.coords, isOfficial: false })),
    ];
    if (allStops.length === 0) return null;

    let best = null;
    let bestKm = Infinity;
    for (const st of allStops) {
      const d = getDistanceKm(busCoords, st.coords);
      if (d < bestKm) {
        bestKm = d;
        best = st;
      }
    }
    if (!best) return null;
    const distLabel =
      bestKm < 1 ? `${Math.round(bestKm * 1000)} m` : `${bestKm.toFixed(1)} km`;
    return { ...best, distKm: bestKm, distLabel };
  }, [currentBus, officialStops, route.stops, routesVersion]);

  // Screen Wake Lock API while driver is actively on shift
  useEffect(() => {
    if (!isOnShift || typeof navigator === 'undefined' || !('wakeLock' in navigator)) {
      setWakeLockActive(false);
      return undefined;
    }
    let sentinel = null;
    let disposed = false;

    const acquire = async () => {
      try {
        sentinel = await navigator.wakeLock.request('screen');
        if (!disposed) setWakeLockActive(true);
        sentinel.addEventListener('release', () => {
          if (!disposed) setWakeLockActive(false);
        });
      } catch {
        if (!disposed) setWakeLockActive(false);
      }
    };

    acquire();
    const onVisChange = () => {
      if (document.visibilityState === 'visible' && !disposed) {
        acquire();
      }
    };
    document.addEventListener('visibilitychange', onVisChange);

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisChange);
      if (sentinel) sentinel.release().catch(() => {});
      setWakeLockActive(false);
    };
  }, [isOnShift]);

  // Smart low-data device GPS watcher while driver is actively on shift:
  // Filters redundant stationary/red-light ticks (~90% mobile data & battery savings!)
  useEffect(() => {
    if (!isOnShift || !myDriver?.id) {
      lastSentGpsRef.current = { lat: null, lng: null, ts: 0 };
      return undefined;
    }
    // En DEMO la posición es simulada: no se lee el GPS del teléfono
    if (demo) {
      setGpsSourceLabel('GPS simulado');
      return undefined;
    }
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsSourceLabel('Manual');
      return undefined;
    }

    const onPos = (pos) => {
      lastFixRef.current = Date.now();
      const lat = Number(pos.coords.latitude.toFixed(5));
      const lng = Number(pos.coords.longitude.toFixed(5));
      const speedKmh =
        typeof pos.coords.speed === 'number' &&
        Number.isFinite(pos.coords.speed) &&
        pos.coords.speed >= 0
          ? Number((pos.coords.speed * 3.6).toFixed(1))
          : null;
      const heading =
        typeof pos.coords.heading === 'number' && Number.isFinite(pos.coords.heading)
          ? Number(pos.coords.heading.toFixed(1))
          : null;

      if (getDistanceKm([24.8068, -107.396], [lat, lng]) <= 45) {
        const now = Date.now();
        const prev = lastSentGpsRef.current;
        const isFirstFix = prev.ts === 0 || prev.lat === null || prev.lng === null;
        const movedMeters = isFirstFix
          ? Infinity
          : getDistanceKm([prev.lat, prev.lng], [lat, lng]) * 1000;
        const elapsedMs = now - prev.ts;
        const isStopped = speedKmh !== null && speedKmh < 3 && movedMeters < 15;
        const minMoveM = 30;
        const minIntervalMs = isStopped ? 45000 : 15000;

        if (isFirstFix || movedMeters >= minMoveM || elapsedMs >= minIntervalMs) {
          lastSentGpsRef.current = { lat, lng, ts: now };
          if (onUpdateLocationRef.current) {
            onUpdateLocationRef.current(myDriver.id, lat, lng, {
              speedKmh,
              heading,
              direction: directionRef.current,
            });
          }
        }
        setGpsSourceLabel('GPS real');
      } else {
        setGpsSourceLabel('Toca mapa');
      }
    };

    // Se reinicia solo si deja de dar lecturas y avisa si se pierde la señal
    let lost = false;
    return watchPosition(onPos, (status) => {
      if (status === 'denied') setGpsSourceLabel('Toca mapa');
      if (status === 'lost' && !lost) {
        lost = true;
        setGpsSourceLabel('Sin GPS');
        showFeedback('Se perdió la señal GPS · Reintentando', 6000);
        vibrate([300, 120, 300]);
      }
      if (status === 'ok') lost = false;
    });
  }, [isOnShift, myDriver?.id]);

  // Conditional keep-alive heartbeat: only sends if no GPS telemetry was sent in the last 55s
  useEffect(() => {
    if (!isOnShift || !myDriver?.id) return undefined;
    const timer = setInterval(() => {
      // El latido da por reciente la posición: sin lecturas del GPS dejaría el camión «en vivo» en un punto viejo
      if (!demo && Date.now() - lastFixRef.current > 90000) return;
      if (Date.now() - lastSentGpsRef.current.ts >= 55000) {
        if (onHeartbeatRef.current) onHeartbeatRef.current(myDriver.id);
      }
    }, 60000);
    return () => clearInterval(timer);
  }, [isOnShift, myDriver?.id]);

  const handleOpenNewRegister = () => {
    setMenuOpen(false);
    setForm(makeEmptyForm());
    setFormError('');
    setOnboardingTab('register');
    setFormOverlayMode('register');
  };

  const handleOpenEditProfile = () => {
    if (!myDriver) return;
    setMenuOpen(false);
    const parsed = splitLegacyName(myDriver.fullName);
    setForm({
      firstName: myDriver.firstName || parsed.firstName,
      paternalSurname: myDriver.paternalSurname || parsed.paternalSurname,
      maternalSurname: myDriver.maternalSurname || parsed.maternalSurname,
      phone: myDriver.phone || '',
      licenseNumber: myDriver.licenseNumber || '',
      unitCode: myDriver.unitCode || '',
      plate: myDriver.plate || '',
      concessionaire: myDriver.concessionaire || CONCESSIONAIRES[0],
      routeId: myDriver.routeId || DEFAULT_ROUTE_ID,
      accessible: Boolean(myDriver.accessible),
      hasAc: Boolean(myDriver.hasAc),
    });
    setFormError('');
    setFormOverlayMode('edit');
  };

  const handleSwitchOperator = () => {
    setMenuOpen(false);
    setShiftSummary(null);
    setFormOverlayMode(null);
    setOnboardingTab('recover');
    setRecoverError('');
    if (onUnlinkDeviceDriver) onUnlinkDeviceDriver();
  };

  const handleCancelForm = () => {
    setFormError('');
    setRecoverError('');
    setFormOverlayMode(null);
  };

  const handleRegisterOrEditSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    const firstName = form.firstName.trim().replace(/\s+/g, ' ');
    const paternalSurname = form.paternalSurname.trim().replace(/\s+/g, ' ');
    const maternalSurname = form.maternalSurname.trim().replace(/\s+/g, ' ');
    if (!formErrors.check(e.currentTarget)) return;
    if (!phoneLocked && form.phone.replace(/\D/g, '').length < 7) {
      formErrors.fail('drv-phone', 'El teléfono debe tener al menos 7 dígitos.');
      return;
    }
    if (!form.routeId) {
      formErrors.fail('drv-route', 'Seleccione la ruta oficial asignada.');
      return;
    }
    const payload = {
      ...form,
      firstName,
      paternalSurname,
      maternalSurname,
      fullName: `${firstName} ${paternalSurname} ${maternalSurname}`.trim(),
    };
    setSubmitting(true);
    try {
      rememberAc(form.hasAc);
      if (isEditingProfile && myDriver && onUpdateDriverProfile) {
        await onUpdateDriverProfile(myDriver.id, payload);
        setStandbyRouteId(payload.routeId);
        setFormOverlayMode(null);
      } else {
        await onRegisterDriver(payload);
        setForm(makeEmptyForm());
        setFormOverlayMode(null);
      }
    } catch (err) {
      setFormError(err.message || 'No fue posible guardar los datos del operador.');
    } finally {
      setSubmitting(false);
    }
  };

  const finishRecovery = () => {
    setRecovery(null);
    setRecoverIdentifier('');
    setRecoverPhoneLast4('');
    setFormOverlayMode(null);
  };

  const requestRecovery = async (identifier, phoneLast4) => {
    const res = await onRecoverDriver(identifier, phoneLast4);
    if (!res?.needsCode) {
      finishRecovery();
      return;
    }
    setRecovery({
      identifier,
      phoneLast4,
      recoveryId: res.recoveryId,
      sentTo: res.sentTo,
      expiresAt: Date.now() + res.expiresInSec * 1000,
      resendAt: Date.now() + res.resendInSec * 1000,
    });
  };

  const handleRecoverSubmit = async (e) => {
    e.preventDefault();
    setRecoverError('');
    if (!formErrors.check(e.currentTarget)) return;
    if (recoverPhoneLast4.trim().length !== 4) {
      formErrors.fail('drv-recover-phone', 'Escriba los 4 dígitos.');
      return;
    }
    if (!onRecoverDriver) {
      setRecoverError('Función de recuperación no disponible. Recargue la página.');
      return;
    }
    setRecovering(true);
    try {
      await requestRecovery(recoverIdentifier.trim(), recoverPhoneLast4.trim());
    } catch (err) {
      setRecoverError(err.message || 'No se pudo recuperar el perfil del operador.');
    } finally {
      setRecovering(false);
    }
  };

  // El operador de demostración no tiene campo de aprobación: siempre puede iniciar
  const awaitingApproval = Boolean(myDriver?.approval && myDriver.approval !== 'approved');

  const handleStartClick = async () => {
    if (!myDriver) return;
    if (!standbyRouteId) {
      setShiftError('Seleccione una ruta oficial antes de iniciar su jornada.');
      return;
    }
    setShiftError('');
    setShiftSummary(null);
    setTogglingShift(true);
    try {
      let initialCoords = null;
      if (!demo && typeof navigator !== 'undefined' && navigator.geolocation) {
        initialCoords = await new Promise((resolve) => {
          navigator.geolocation.getCurrentPosition(
            (pos) => {
              const lat = Number(pos.coords.latitude.toFixed(5));
              const lng = Number(pos.coords.longitude.toFixed(5));
              if (getDistanceKm([24.8068, -107.396], [lat, lng]) <= 45) {
                resolve([lat, lng]);
              } else {
                resolve(null);
              }
            },
            () => resolve(null),
            { enableHighAccuracy: true, maximumAge: 15000, timeout: 4500 }
          );
        });
      }
      // Fall back to already-locked device GPS if instant getCurrentPosition timed out indoors
      if (!initialCoords && Array.isArray(passengerLocation) && passengerLocation.length === 2) {
        initialCoords = passengerLocation;
      }
      await onStartRoute(myDriver, standbyRouteId, initialCoords, direction);
      if (voiceEnabled) {
        const r = ROUTES.find((item) => item.id === standbyRouteId);
        speakText(
          `Ruta iniciada en sentido ${direction}. Transmitiendo ubicación en ${r?.name || myDriver.routeName}.`
        );
      }
    } catch (err) {
      setShiftError(err.message || 'No se pudo iniciar la ruta. Verifique su conexión.');
    } finally {
      setTogglingShift(false);
    }
  };

  // Safe 2-tap shutdown (prevents accidental tap cutting GPS while driving)
  const handleStopClick = async () => {
    if (!myDriver) return;
    if (!stopConfirmStep) {
      setStopConfirmStep(true);
      if (stopTimerRef.current) clearTimeout(stopTimerRef.current);
      stopTimerRef.current = setTimeout(() => {
        setStopConfirmStep(false);
        stopTimerRef.current = null;
      }, 4500);
      return;
    }

    if (stopTimerRef.current) clearTimeout(stopTimerRef.current);
    setStopConfirmStep(false);
    setShiftError('');
    setSosConfirmStep(false);
    setTogglingShift(true);
    stoppingRef.current = true;
    try {
      const summary = await onStopRoute(myDriver);
      if (summary) setShiftSummary(summary);
      if (voiceEnabled) {
        speakText('Jornada finalizada. La transmisión de ubicación ha sido detenida.');
      }
    } catch (err) {
      stoppingRef.current = false;
      showFeedback(err.message || 'Error al finalizar turno', 3000);
    } finally {
      setTogglingShift(false);
    }
  };

  const handleToggleDirectionLive = () => {
    const nextDir = direction === 'Ida' ? 'Vuelta' : 'Ida';
    setDirection(nextDir);
    if (currentBus && myDriver?.id && onUpdateDriverLocation) {
      const coords = getBusCoords(currentBus);
      lastSentGpsRef.current = { lat: coords[0], lng: coords[1], ts: Date.now() };
      onUpdateDriverLocation(myDriver.id, coords[0], coords[1], { direction: nextDir });
      showFeedback(`Sentido: ${nextDir}`, 2000);
    }
  };

  const handleRecenterRealGps = () => {
    if (!myDriver?.id) return;
    if (demo) {
      showFeedback('GPS simulado en modo DEMO');
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      showFeedback('Toque el mapa para mover la unidad');
      return;
    }
    showFeedback('Actualizando GPS...', 1800);
    const applyPos = (pos) => {
      const lat = Number(pos.coords.latitude.toFixed(5));
      const lng = Number(pos.coords.longitude.toFixed(5));
      if (getDistanceKm([24.8068, -107.396], [lat, lng]) <= 45) {
        lastSentGpsRef.current = { lat, lng, ts: Date.now() };
        onUpdateDriverLocation(myDriver.id, lat, lng, { direction });
        setGpsSourceLabel('GPS real');
        showFeedback('GPS actualizado');
      } else {
        showFeedback('Fuera de Culiacán · Toque el mapa');
      }
    };
    navigator.geolocation.getCurrentPosition(
      applyPos,
      (err) => {
        if (err && (err.code === 2 || err.code === 3)) {
          navigator.geolocation.getCurrentPosition(
            applyPos,
            () => showFeedback('Toque el mapa para ubicar la unidad'),
            { enableHighAccuracy: false, maximumAge: 15000, timeout: 8000 }
          );
          return;
        }
        showFeedback('Toque el mapa para ubicar la unidad');
      },
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 6000 }
    );
  };

  const handleSosAction = async () => {
    if (!myDriver || !onToggleEmergency) return;
    const isActive = Boolean(currentBus?.emergencyActive);
    if (!isActive && !sosConfirmStep) {
      setSosConfirmStep(true);
      if (sosTimerRef.current) clearTimeout(sosTimerRef.current);
      sosTimerRef.current = setTimeout(() => {
        setSosConfirmStep(false);
        sosTimerRef.current = null;
      }, 5000);
      return;
    }
    if (sosTimerRef.current) clearTimeout(sosTimerRef.current);
    setSosConfirmStep(false);
    try {
      await onToggleEmergency(myDriver.id, !isActive, 'Auxilio vial / Emergencia en ruta');
      showFeedback(
        !isActive
          ? demo
            ? 'SOS simulado · no se envió nada'
            : 'Alerta SOS enviada al Panel de Administración'
          : 'Alerta SOS finalizada',
        3200
      );
      if (voiceEnabled) {
        speakText(
          !isActive
            ? 'Alerta de auxilio vial enviada al Panel de Administración con sus coordenadas.'
            : 'Alerta de auxilio vial cerrada.'
        );
      }
    } catch (err) {
      showFeedback(err.message || 'Error al enviar alerta', 3000);
    }
  };

  const sameRouteBuses = currentBus
    ? buses.filter((b) => b.routeId === currentBus.routeId)
    : [];
  const otherBuses = currentBus
    ? sameRouteBuses.filter((b) => b.id !== currentBus.id)
    : [];
  const hasPeersOnRoute = otherBuses.length > 0;

  const nearestPeerKm =
    currentBus && hasPeersOnRoute
      ? otherBuses.reduce(
          (acc, b) => Math.min(acc, getDistanceKm(getBusCoords(currentBus), getBusCoords(b))),
          999
        )
      : null;

  const isBunching =
    hasPeersOnRoute &&
    (demoMode ? !optimizedMode || nearestPeerKm < 0.7 : nearestPeerKm < 0.6);
  const minsToPeer =
    nearestPeerKm !== null ? Math.max(1, Math.round((nearestPeerKm / 24) * 60)) : null;

  const aheadPos = isBunching ? 58 : 82;
  const myPos = 50;
  const behindPos = 18;

  // Cooldown-protected quick reports (4s per report type to prevent road-bump duplicates)
  const sendReport = async (key, type, label) => {
    if (!currentBus || recentReports[key]) return;
    setRecentReports((prev) => ({ ...prev, [key]: true }));
    if (reportTimersRef.current[key]) clearTimeout(reportTimersRef.current[key]);
    reportTimersRef.current[key] = setTimeout(() => {
      setRecentReports((prev) => ({ ...prev, [key]: false }));
      delete reportTimersRef.current[key];
    }, 4000);

    const err = await onDriverAlert({
      busId: currentBus.id,
      unitCode: currentBus.unitCode,
      routeName: currentBus.routeName,
      type,
      label,
    });
    // Solo se dice "Enviado" si el servidor lo recibió
    if (err?.queued) showFeedback(`En cola: ${label}. Se enviará al volver la señal`, 3200);
    else if (err) showFeedback(err.message || `No se pudo enviar: ${label}`, 3200);
    else showFeedback(`Enviado: ${label}`, 2600);
    if (voiceEnabled) {
      speakText(
        err?.queued
          ? `Sin señal. El aviso de ${label} quedó en cola.`
          : err
          ? `No se pudo enviar el aviso de ${label}.`
          : `Aviso enviado al Panel de Administración: ${label}`
      );
    }
  };

  const [rampBusy, setRampBusy] = useState(false);
  const handleConfirmRamp = async () => {
    setRampBusy(true);
    try {
      await onConfirmRamp(currentBus.id);
      speakText('Asistencia de rampa confirmada. El pasajero ha sido notificado.', voiceEnabled);
    } catch (err) {
      showFeedback(err.message || 'No se pudo confirmar. Intente de nuevo.', 3500);
    } finally {
      setRampBusy(false);
    }
  };

  // Un SOS que no se pudo entregar se muestra en cualquier pantalla hasta que el chofer lo descarte
  const lostSosBanner = !demo && lostSos && (
    <div className="ramp-alert-box lost-sos" role="alert">
      <strong>Su SOS no llegó al Centro de Movilidad</strong>
      <span>Este teléfono ya no está autorizado para esa unidad. Si sigue en peligro llame al 911.</span>
      <div>
        <a className="btn-terra" href="tel:911">Llamar al 911</a>
        <button type="button" className="btn-soft" onClick={discardRejectedSos}>Descartar</button>
      </div>
    </div>
  );

  const peekSummary = currentBus ? (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
      <div style={{ minWidth: 0 }}>
        <div
          style={{
            fontWeight: 800,
            fontSize: 'calc(0.86rem * var(--text-scale, 1))',
            color: 'var(--terra-900)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {currentBus.emergencyActive
            ? '🚨 AUXILIO VIAL ACTIVO'
            : currentBus.rampRequested
            ? '♿ RAMPA SOLICITADA'
            : unackedDetours.length > 0
            ? '🚧 RUTA ACTUALIZADA: DESVÍO'
            : `${currentBus.unitCode} · ${currentBus.routeName}`}
        </div>
        <div style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', color: 'var(--ink-muted)' }} className="tabular">
          {formatShiftTimer(elapsedSec)} · Sentido {direction}
          {nextStopInfo ? ` · ${nextStopInfo.distLabel}` : ''}
        </div>
      </div>
      <span
        className={`pill-badge ${
          currentBus.emergencyActive || isBunching || unackedDetours.length > 0
            ? 'danger'
            : currentBus.rampRequested
            ? 'access'
            : currentBus.offRoute
            ? 'warn'
            : 'ok'
        }`}
      >
        {currentBus.emergencyActive
          ? 'SOS'
          : currentBus.rampRequested
          ? '♿ Rampa'
          : unackedDetours.length > 0
          ? '🚧 Aviso'
          : currentBus.offRoute
          ? 'Desvío'
          : isBunching
          ? '⚠️ Empalme'
          : 'En ruta'}
      </span>
    </div>
  ) : null;

  const settingsButton = (className) => (
    <SettingsPanel
      settings={settings}
      darkMode={nightMode}
      onToggleDarkMode={() => setNightMode((v) => !v)}
      className={className}
    >
      <SettingsSection id="demo" title="Modo DEMO" summary={demo ? 'Activado · sin enviar datos' : 'Apagado'} icon={<FlaskConical size={16} />}>
      <div className="gov-demo-toggle-row">
        <div style={{ minWidth: 0 }}>
          <strong style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 'calc(0.8rem * var(--text-scale, 1))', color: 'var(--ink)' }}>
            <FlaskConical size={15} color="var(--accent-text, var(--terra-800))" /> Modo DEMO
          </strong>
          <small style={{ display: 'block', fontSize: 'calc(0.75rem * var(--text-scale, 1))', color: 'var(--ink-muted)', marginTop: 2, lineHeight: 1.3 }}>
            {demoLocked ? 'Finalice su jornada para usarlo' : 'Pruebe la app sin enviar datos'}
          </small>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={demo}
          aria-label="Activar o desactivar Modo DEMO del chofer"
          className={`toggle-switch ${demo ? 'on' : ''}`}
          disabled={demoLocked}
          onClick={onToggleDemo}
        >
          <span className="toggle-thumb" />
        </button>
      </div>
      </SettingsSection>
    </SettingsPanel>
  );

  return (
    <div
      {...appScope(settings)}
      className={`smartphone ${appScope(settings).className} ${nightMode ? 'driver-night' : ''}`}
      aria-label="Celular App del Chofer"
    >
      {/* Dark Terracotta Status Bar */}
      <div
        className="phone-status-bar"
        style={{ background: 'var(--terra-950)', color: 'var(--on-accent, #ffffff)' }}
      >
        <span className="tabular">9:41</span>
        <div className="phone-notch" aria-hidden="true" />
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <Wifi size={12} />
          <BatteryCharging size={13} />
        </span>
      </div>

      {demo && (
        <div className="driver-demo-bar" role="status">
          <span>
            <FlaskConical size={13} /> Modo DEMO · nada se envía
          </span>
          <button type="button" className="demo-exit-chip" onClick={onToggleDemo}>
            Salir
          </button>
        </div>
      )}

      {/* ================================================================
          STATE 1: REGISTRATION, ACCOUNT RECOVERY ("YA ESTOY REGISTRADO") OR EDIT
         ================================================================ */}
      {showFormScreen && (
        <div className="driver-register-screen">
          <div className="driver-register-header">
            <div>
              <div style={{ fontWeight: 800, fontSize: 'calc(0.95rem * var(--text-scale, 1))', color: 'var(--terra-900)' }}>
                {isEditingProfile
                  ? 'Editar Datos del Operador'
                  : onboardingTab === 'recover'
                  ? 'Acceso de Operador'
                  : 'Registro de Operador'}
              </div>
              <div style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', color: 'var(--ink-muted)', marginTop: 2 }}>
                {isEditingProfile
                  ? 'Actualice unidad, placas, teléfono o rampa'
                  : onboardingTab === 'recover'
                  ? 'Recupere su perfil registrado en este dispositivo'
                  : 'Registro oficial vinculado a este dispositivo'}
              </div>
            </div>

            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              {canCancelForm && (
                <button
                  type="button"
                  className="btn-soft"
                  style={{ padding: '6px 10px', fontSize: 'calc(0.75rem * var(--text-scale, 1))' }}
                  onClick={handleCancelForm}
                  aria-label="Cancelar y volver al perfil actual"
                >
                  <X size={14} /> Cancelar
                </button>
              )}
              {settingsButton('btn-soft app-settings-btn')}
            </div>
          </div>

          {lostSosBanner && <div style={{ padding: '10px 14px' }}>{lostSosBanner}</div>}
          {/* 2-Tab Switcher: Nuevo registro | Ya estoy registrado (hidden when editing) */}
          {!isEditingProfile && (
            <div className="driver-auth-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={onboardingTab === 'register'}
                className={`driver-auth-tab ${onboardingTab === 'register' ? 'active' : ''}`}
                onClick={() => {
                  setOnboardingTab('register');
                  setRecoverError('');
                }}
              >
                <UserPlus size={13} /> Nuevo registro
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={onboardingTab === 'recover'}
                className={`driver-auth-tab ${onboardingTab === 'recover' ? 'active' : ''}`}
                onClick={() => {
                  setOnboardingTab('recover');
                  setFormError('');
                }}
              >
                <KeyRound size={13} /> Ya estoy registrado
              </button>
            </div>
          )}

          {/* RECOVER EXISTING PROFILE FORM */}
          {!isEditingProfile && onboardingTab === 'recover' && recovery && !demo ? (
            <RecoverCode
              recovery={recovery}
              onConfirm={async (code) => {
                await onConfirmRecovery(recovery.recoveryId, code);
                finishRecovery();
              }}
              onResend={() => requestRecovery(recovery.identifier, recovery.phoneLast4)}
              onBack={() => setRecovery(null)}
            />
          ) : !isEditingProfile && onboardingTab === 'recover' ? (
            <form className="driver-form" onSubmit={handleRecoverSubmit} {...formErrors.formProps}>
              <div
                style={{
                  background: 'var(--terra-50)',
                  border: '1px solid var(--glass-border)',
                  borderRadius: 12,
                  padding: '10px 12px',
                  fontSize: 'calc(0.75rem * var(--text-scale, 1))',
                  color: 'var(--ink-soft)',
                  lineHeight: 1.45,
                }}
              >
                Si ya se dio de alta anteriormente, cambió de celular o inicia relevo de turno, ingrese su <strong>licencia estatal</strong> o <strong>número económico</strong> para vincular su perfil sin registrarse de nuevo.
              </div>

              <div className="form-field">
                <label htmlFor="drv-recover-id">Licencia estatal o número económico</label>
                <input
                  id="drv-recover-id"
                  {...formErrors.inputProps('drv-recover-id')}
                  type="text"
                  required
                  autoFocus
                  placeholder="Ej. SIN-502911 o CLN-757"
                  value={recoverIdentifier}
                  onChange={(e) => setRecoverIdentifier(e.target.value.toUpperCase())}
                />
{formErrors.errorFor('drv-recover-id')}
              </div>

              <div className="form-field">
                <label htmlFor="drv-recover-phone">Últimos 4 dígitos de su teléfono (verificación)</label>
                <input
                  id="drv-recover-phone"
                  {...formErrors.inputProps('drv-recover-phone')}
                  type="tel"
                  required
                  maxLength={4}
                  placeholder="Ej. 4567"
                  value={recoverPhoneLast4}
                  onChange={(e) => setRecoverPhoneLast4(e.target.value.replace(/\D/g, '').slice(0, 4))}
                />
{formErrors.errorFor('drv-recover-phone')}
              </div>

              {recoverError && (
                <div className="form-error-msg" role="alert">
                  {recoverError}
                </div>
              )}

              <div style={{ display: 'flex', gap: 8, marginTop: 'auto' }}>
                {canCancelForm && (
                  <button
                    type="button"
                    className="btn-soft"
                    onClick={handleCancelForm}
                    style={{ padding: '12px 14px' }}
                  >
                    Cancelar
                  </button>
                )}
                <button
                  type="submit"
                  className="btn-terra"
                  disabled={recovering}
                  style={{ flex: 1, padding: '12px 14px' }}
                >
                  <KeyRound size={16} />
                  {recovering ? 'Buscando perfil...' : 'Vincular mi perfil'}
                </button>
              </div>
            </form>
          ) : !isEditingProfile && !demo && !regConfig ? (
            <div className="reg-loading" role="status" aria-live="polite">
              {regConfigError ? (
                <>
                  <div className="form-error-msg" role="alert">{regConfigError}</div>
                  <button type="button" className="btn-soft" onClick={() => setRegConfigTry((n) => n + 1)}>Reintentar</button>
                </>
              ) : (
                <span className="reg-skeleton" aria-label="Cargando registro" />
              )}
            </div>
          ) : !isEditingProfile && verifiedFlow ? (
            <DriverRegistration
              config={regConfig}
              concessionaires={CONCESSIONAIRES}
              canCancel={canCancelForm}
              onCancel={handleCancelForm}
              onRegister={async (payload, registroToken) => {
                await onRegisterDriver(payload, registroToken);
                setFormOverlayMode(null);
              }}
            />
          ) : (
            /* NEW REGISTRATION (SIN VERIFICACIÓN) OR EDIT PROFILE FORM */
            <form className="driver-form" onSubmit={handleRegisterOrEditSubmit} {...formErrors.formProps}>
              <div className="form-field">
                <label htmlFor="drv-first-name">Nombre(s)</label>
                <input
                  id="drv-first-name"
                  {...formErrors.inputProps('drv-first-name')}
                  type="text"
                  required
                  autoComplete="given-name"
                  placeholder="Ej. Carlos Antonio"
                  value={form.firstName}
                  onChange={(e) => setForm({ ...form, firstName: e.target.value })}
                />
{formErrors.errorFor('drv-first-name')}
              </div>

              <div className="form-row-2">
                <div className="form-field">
                  <label htmlFor="drv-paternal">Apellido paterno</label>
                  <input
                    id="drv-paternal"
                    {...formErrors.inputProps('drv-paternal')}
                    type="text"
                    required
                    autoComplete="family-name"
                    placeholder="Ej. Mendoza"
                    value={form.paternalSurname}
                    onChange={(e) => setForm({ ...form, paternalSurname: e.target.value })}
                  />
{formErrors.errorFor('drv-paternal')}
                </div>
                <div className="form-field">
                  <label htmlFor="drv-maternal">Apellido materno</label>
                  <input
                    id="drv-maternal"
                    {...formErrors.inputProps('drv-maternal')}
                    type="text"
                    required
                    autoComplete="additional-name"
                    placeholder="Ej. Félix"
                    value={form.maternalSurname}
                    onChange={(e) => setForm({ ...form, maternalSurname: e.target.value })}
                  />
{formErrors.errorFor('drv-maternal')}
                </div>
              </div>

              <div className="form-row-2">
                <div className="form-field">
                  <label htmlFor="drv-phone">Teléfono de contacto</label>
                  <input
                    id="drv-phone"
                    {...formErrors.inputProps('drv-phone')}
                    type="tel"
                    required
                    disabled={phoneLocked}
                    placeholder="667-123-4567"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                  />
{formErrors.errorFor('drv-phone')}
                </div>
                <div className="form-field">
                  <label htmlFor="drv-license">Licencia estatal</label>
                  <input
                    id="drv-license"
                    {...formErrors.inputProps('drv-license')}
                    type="text"
                    required
                    disabled={licenseLocked}
                    placeholder="Ej. SIN-502911"
                    value={form.licenseNumber}
                    onChange={(e) =>
                      setForm({ ...form, licenseNumber: e.target.value.toUpperCase() })
                    }
                  />
{formErrors.errorFor('drv-license')}
                </div>
              </div>

              <div className="form-row-2">
                <div className="form-field">
                  <label htmlFor="drv-unit">Número económico</label>
                  <input
                    id="drv-unit"
                    {...formErrors.inputProps('drv-unit')}
                    type="text"
                    required
                    placeholder="Ej. CLN-701"
                    value={form.unitCode}
                    onChange={(e) =>
                      setForm({ ...form, unitCode: e.target.value.toUpperCase() })
                    }
                  />
{formErrors.errorFor('drv-unit')}
                </div>
                <div className="form-field">
                  <label htmlFor="drv-plate">Placas de circulación</label>
                  <input
                    id="drv-plate"
                    {...formErrors.inputProps('drv-plate')}
                    type="text"
                    required
                    placeholder="Ej. A-4821-B"
                    value={form.plate}
                    onChange={(e) =>
                      setForm({ ...form, plate: e.target.value.toUpperCase() })
                    }
                  />
{formErrors.errorFor('drv-plate')}
                </div>
              </div>

              <div className="form-field">
                <label htmlFor="drv-route">Ruta oficial asignada (A–Z)</label>
                <RouteSearchSelect
                  id="drv-route"
                  value={form.routeId}
                  onChange={(rid) => {
                    formErrors.clear('drv-route');
                    setForm({ ...form, routeId: rid });
                  }}
                  ariaLabel="Buscar y asignar ruta oficial al operador"
                  {...formErrors.inputProps('drv-route')}
                />
                {formErrors.errorFor('drv-route')}
              </div>

              <div className="form-field">
                <label id="drv-conc-label" htmlFor="drv-conc">Concesionario o alianza</label>
                <AppSelect
                  id="drv-conc"
                  labelId="drv-conc-label"
                  value={form.concessionaire}
                  options={CONCESSIONAIRES}
                  onChange={(concessionaire) => setForm({ ...form, concessionaire })}
                />
              </div>

              <RampSwitch id="drv-ramp" value={Boolean(form.accessible)} onChange={(accessible) => setForm({ ...form, accessible })} />

              <AcSwitch value={Boolean(form.hasAc)} onChange={(hasAc) => setForm({ ...form, hasAc })} id="drv-ac" />

              {(phoneLocked || licenseLocked) && (
                <div className="reg-hint reg-locked-note" role="note">
                  Teléfono y licencia están verificados. Para cambiarlos comuníquese con el Centro de Movilidad.
                </div>
              )}

              {formError && (
                <div className="form-error-msg" role="alert">
                  {formError}
                </div>
              )}

              <div style={{ display: 'flex', gap: 8, marginTop: 'auto' }}>
                {canCancelForm && (
                  <button
                    type="button"
                    className="btn-soft"
                    onClick={handleCancelForm}
                    style={{ padding: '12px 14px' }}
                  >
                    Cancelar
                  </button>
                )}
                <button
                  type="submit"
                  className="btn-terra"
                  disabled={submitting}
                  style={{ flex: 1, padding: '12px 14px' }}
                >
                  {isEditingProfile ? <CheckCircle2 size={16} /> : <UserPlus size={16} />}
                  {submitting
                    ? 'Guardando...'
                    : isEditingProfile
                    ? 'Guardar cambios'
                    : 'Completar registro'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* ================================================================
          STATE 2: REGISTERED & STANDBY (SHIFT SUMMARY + EDIT/SWITCH SUB-MENU)
         ================================================================ */}
      {!showFormScreen && myDriver && !isOnShift && (
        <div className="driver-standby-screen">
          <div className="driver-standby-scroll">
          <div className="driver-standby-hero">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', position: 'relative' }}>
              <span className="driver-status-chip">
                {demo ? <FlaskConical size={12} /> : <ShieldCheck size={12} />}
                {demo
                  ? 'Demostración'
                  : awaitingApproval
                  ? myDriver.approval === 'rejected'
                    ? 'Registro rechazado'
                    : 'Por aprobar'
                  : 'Operador verificado'}
              </span>

              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }} ref={menuRef}>
                {settingsButton('driver-menu-trigger')}
                <button
                  type="button"
                  className="driver-menu-trigger"
                  onClick={() => setMenuOpen((v) => !v)}
                  aria-expanded={menuOpen}
                  aria-label="Opciones del operador"
                  title="Opciones"
                >
                  <MoreVertical size={16} />
                </button>

                {menuPresence.mounted && (
                  <div className={`driver-submenu${menuPresence.closing ? ' is-closing' : ''}`} role="menu">
                    <button
                      type="button"
                      role="menuitem"
                      className="driver-submenu-item"
                      onClick={handleOpenEditProfile}
                    >
                      <Pencil size={14} /> Editar datos / unidad
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="driver-submenu-item"
                      onClick={handleOpenNewRegister}
                    >
                      <UserPlus size={14} /> Registrar nuevo operador
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="driver-submenu-item"
                      style={{ color: 'var(--danger)' }}
                      onClick={handleSwitchOperator}
                    >
                      <LogOut size={14} /> Cambiar de operador
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="driver-standby-id">
              <div style={{ minWidth: 0 }}>
                <div className="driver-standby-name">{myDriver.fullName}</div>
                <div className="driver-standby-unit">Unidad {myDriver.unitCode} · Fuera de turno</div>
              </div>
              <button
                type="button"
                className="driver-data-toggle"
                onClick={() => setShowDriverData((v) => !v)}
                aria-expanded={showDriverData}
                aria-controls="driver-saved-data"
              >
                {showDriverData ? 'Ocultar' : 'Ver datos'}
              </button>
            </div>

            {showDriverData && (
              <div className="driver-saved-chips" id="driver-saved-data">
                <span>Placas {myDriver.plate}</span>
                <span>Lic. {myDriver.licenseNumber}</span>
                {myDriver.accessible && <span>♿ Con rampa</span>}
                {myDriver.hasAc && (
                  <span className="chip-ac">
                    <Snowflake size={11} aria-hidden="true" /> Con aire
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="driver-standby-body">
            {lostSosBanner}
            {shiftClosedRemotely && (
              <div className="form-error-msg shift-closed-msg" role="alert">
                <span>
                  <strong>Su turno se cerró.</strong> Pasaron más de 15 minutos sin señal o lo cerró el Centro de Movilidad.{awaitingApproval ? '' : ' Inicie la ruta para volver a transmitir.'}
                </span>
                <button type="button" onClick={() => setShiftClosedRemotely(false)} aria-label="Cerrar aviso">
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
            )}
            {/* End-of-Shift Summary Banner */}
            {shiftSummary && (
              <div className="shift-summary-card" role="status">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', color: 'var(--ok)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <CheckCircle2 size={14} /> Resumen de jornada finalizada
                  </strong>
                  <button
                    type="button"
                    onClick={() => setShiftSummary(null)}
                    aria-label="Cerrar resumen de jornada"
                    style={{
                      border: 'none',
                      background: 'transparent',
                      color: 'var(--ink-muted)',
                      cursor: 'pointer',
                      padding: 2,
                      display: 'inline-flex',
                    }}
                  >
                    <X size={14} />
                  </button>
                </div>
                <div className="shift-summary-grid tabular">
                  <div>
                    <small>Duración</small>
                    <strong>{formatSummaryDuration(shiftSummary.durationSec)}</strong>
                  </div>
                  <div>
                    <small>Recorrido</small>
                    <strong>{shiftSummary.distanceKm.toFixed(1)} km</strong>
                  </div>
                  <div>
                    <small>Rampas ♿</small>
                    <strong>{shiftSummary.rampsAssisted}</strong>
                  </div>
                </div>
              </div>
            )}

            <div className="standby-info-box">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 6 }}>
                <span style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', fontWeight: 700, color: 'var(--ink-muted)' }}>
                  RUTA ASIGNADA PARA LA JORNADA (A–Z)
                </span>
                {ROUTES.find((r) => r.id === standbyRouteId)?.isRemapped && (
                  <span className="pill-badge access" style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', flexShrink: 0 }}>
                    Trazo actualizado
                  </span>
                )}
              </div>
              <RouteSearchSelect
                id="standby-route"
                value={standbyRouteId}
                onChange={setStandbyRouteId}
                ariaLabel="Seleccionar ruta para iniciar turno"
              />

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 10, gap: 8 }}>
                <span style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', fontWeight: 700, color: 'var(--ink-soft)' }}>
                  Sentido de recorrido:
                </span>
                <div className="direction-toggle" role="group" aria-label="Sentido de la ruta">
                  {['Ida', 'Vuelta'].map((dir) => (
                    <button
                      key={dir}
                      type="button"
                      className={`direction-pill ${direction === dir ? 'active' : ''}`}
                      onClick={() => setDirection(dir)}
                    >
                      {dir}
                    </button>
                  ))}
                </div>
              </div>

              <div style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', color: 'var(--ink-muted)', marginTop: 8 }}>
                {myDriver.concessionaire}
              </div>
            </div>

            <DetourNotice
              detours={standbyDetours}
              heading="Esta ruta se actualizó con un desvío"
            />

            <AcSwitch
              compact
              id="standby-ac"
              value={Boolean(myDriver.hasAc)}
              disabled={acBusy}
              onChange={handleToggleAc}
            />

            <div style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', color: 'var(--ink-muted)', textAlign: 'center' }}>
              {demo
                ? 'Modo DEMO: la ubicación es simulada y no se transmite.'
                : 'Su ubicación GPS se transmitirá únicamente mientras la ruta permanezca activa.'}
            </div>
          </div>
          </div>

          {/* «Iniciar Ruta» fijo abajo, con el motivo del bloqueo encima */}
          <div className="start-route-dock">
            {awaitingApproval && (
              <div className="approval-notice" role="status">
                {myDriver.approval === 'rejected'
                  ? 'El Centro de Movilidad rechazó este registro. Comuníquese con ellos.'
                  : 'Registro pendiente de aprobación. Podrá iniciar ruta cuando el Centro de Movilidad lo apruebe.'}
              </div>
            )}
            {shiftError && (
              <div className="form-error-msg" role="alert" style={{ textAlign: 'center' }}>
                {shiftError}
              </div>
            )}
            <button
              type="button"
              className="start-route-big-btn"
              onClick={handleStartClick}
              disabled={togglingShift || awaitingApproval}
            >
              <Play size={22} fill="currentColor" aria-hidden="true" />
              <span>{togglingShift ? 'Conectando...' : 'Iniciar Ruta'}</span>
            </button>
          </div>
        </div>
      )}

      {/* ================================================================
          STATE 3: ACTIVE ON ROUTE (ZERO-OVERLAP TOP BAR + LIVE TELEMETRY)
         ================================================================ */}
      {!showFormScreen && myDriver && isOnShift && currentBus && (
        <div className="phone-screen-body">
          <CityMap
            buses={buses}
            officialStops={officialStops}
            routesVersion={routesVersion}
            detours={detours}
            selectedRouteId={currentBus.routeId}
            activeBusId={currentBus.id}
            passengerLocation={
              currentBus.rampRequested ? currentBus.rampCoords : null
            }
            onMapClickLocation={(coords) => {
              if (onUpdateDriverLocation && myDriver?.id) {
                lastSentGpsRef.current = { lat: coords[0], lng: coords[1], ts: Date.now() };
                onUpdateDriverLocation(myDriver.id, coords[0], coords[1], { direction });
                showFeedback('Ubicación actualizada', 1800);
              }
            }}
            mapStyle={mapStyle}
            bottomInset={sheetCollapsed ? 104 : 438}
            mini
            className="phone-full-map"
          />

          {/* Top Live Header: Driver's Own Route + Safe 2-Tap Power Off Button */}
          <div className="driver-map-top-row">
            <div className="driver-live-route-pill">
              <strong>{currentBus.unitCode} · {currentBus.routeCode}</strong>
              <span title={currentBus.routeName}>{currentBus.routeName}</span>
            </div>

            {settingsButton('driver-icon-pill')}

            <button
              type="button"
              onClick={handleStopClick}
              disabled={togglingShift}
              className={`driver-power-btn ${stopConfirmStep ? 'armed' : ''}`}
              title="Finalizar turno y detener transmisión GPS"
            >
              <Power size={13} />
              {stopConfirmStep ? '¿Finalizar?' : 'Apagar'}
            </button>
          </div>

          {/* Single-Row Responsive Secondary Map Controls (Zero Overlap Guaranteed) */}
          <div className="driver-map-sub-row">
            <div className="driver-sub-group">
              <div
                className={`driver-gps-badge ${currentBus.offRoute ? 'warn' : 'ok'}`}
                title={wakeLockActive ? 'Transmisión GPS activa · Pantalla encendida' : 'Estado de GPS'}
              >
                <Radio size={11} />
                <span>{currentBus.offRoute ? 'Desvío' : gpsSourceLabel}</span>
              </div>

              <button
                type="button"
                className="driver-mini-pill"
                onClick={handleToggleDirectionLive}
                title="Cambiar sentido Ida / Vuelta"
              >
                <ArrowLeftRight size={11} /> {direction}
              </button>
            </div>

            <div className="driver-sub-group">
              <button
                type="button"
                className="driver-icon-pill"
                onClick={handleRecenterRealGps}
                aria-label="Actualizar ubicación con GPS real"
                title="Actualizar con GPS real"
              >
                <Crosshair size={13} />
              </button>

              <button
                type="button"
                className={`driver-mini-pill ${mapStyle === 'satellite' ? 'sat-on' : ''}`}
                onClick={() => setMapStyle((s) => (s === 'urban' ? 'satellite' : 'urban'))}
                aria-label="Cambiar modo de mapa"
                title="Cambiar entre vista de calles y vista satelital"
              >
                <Layers size={11} />
                {mapStyle === 'satellite' ? 'Calles' : 'Satélite'}
              </button>
            </div>
          </div>

          {/* Draggable Cockpit Sheet */}
          <DraggableSheet
            collapsedHeight={104}
            expandedHeight={438}
            peekSummary={peekSummary}
            onCollapsedChange={setSheetCollapsed}
          >
            {/* Active SOS Emergency Banner */}
            {currentBus.emergencyActive && (
              <div className="sos-active-box" role="alert">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 800, fontSize: 'calc(0.82rem * var(--text-scale, 1))' }}>
                    <Siren size={17} /> AUXILIO VIAL ACTIVO
                  </span>
                  <button
                    type="button"
                    className="btn-soft"
                    style={{ padding: '4px 9px', fontSize: 'calc(0.75rem * var(--text-scale, 1))' }}
                    onClick={handleSosAction}
                  >
                    Finalizar SOS
                  </button>
                </div>
                <div style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))' }}>
                  {demo
                    ? 'SOS simulado: en el Modo DEMO no se envía nada.'
                    : 'El Panel de Administración recibe sus coordenadas GPS prioritarias en tiempo real.'}
                </div>
              </div>
            )}

            {/* Ruta actualizada: desvío vigente (al iniciar o en tiempo real) */}
            <DetourNotice
              detours={unackedDetours}
              heading="Ruta actualizada: desvío vigente"
              alert
              onAck={handleAckDetours}
            />

            {/* Off-Route Deviation Alert Banner */}
            {currentBus.offRoute && (
              <div className="offroute-alert-box" role="alert">
                <AlertTriangle size={16} style={{ flexShrink: 0 }} />
                <span>
                  <strong>Fuera del corredor oficial.</strong> Regrese al trazo de {currentBus.routeName} o reporte desvío vial.
                </span>
              </div>
            )}

            {/* Priority Accessibility Alert from Passenger Phone */}
            {currentBus.rampRequested && (
              <div className="ramp-alert-box" role="alert">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 800, fontSize: 'calc(0.84rem * var(--text-scale, 1))' }}>
                  <Accessibility size={20} />
                  RAMPA SOLICITADA EN PARADA
                </div>
                <div style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', fontWeight: 600 }}>
                  Un pasajero solicita abordaje accesible en {currentBus.rampStopName || route.stops[1]?.name || route.stops[0]?.name || 'próxima parada'}.
                </div>
                <button
                  type="button"
                  className="btn-access"
                  style={{ padding: '9px 12px', fontSize: 'calc(0.8rem * var(--text-scale, 1))' }}
                  disabled={rampBusy}
                  onClick={handleConfirmRamp}
                >
                  <CheckCircle2 size={16} /> Confirmar asistencia al pasajero
                </button>
              </div>
            )}

            {/* Live Driver Telemetry Strip: Shift Clock + Speed + Nearest Stop */}
            <div className="driver-telemetry-strip tabular">
              <div className="driver-tele-item">
                <small>
                  <Clock size={10} /> Turno
                </small>
                <strong>{formatShiftTimer(elapsedSec)}</strong>
              </div>
              <div className="driver-tele-item" title="Velocidad">
                <small>
                  <Gauge size={10} /> Vel.
                </small>
                <strong>
                  {typeof currentBus.speedKmh === 'number'
                    ? `${Math.round(currentBus.speedKmh)} km/h`
                    : '0 km/h'}
                </strong>
              </div>
              <div className="driver-tele-item driver-tele-stop">
                <small>
                  <MapPin size={10} /> {nextStopInfo?.isOfficial ? 'Parada Oficial' : 'Próx. parada'}
                </small>
                <strong title={nextStopInfo?.name || ''}>
                  {nextStopInfo ? `${nextStopInfo.distLabel} · ${nextStopInfo.name}` : 'En recorrido'}
                </strong>
              </div>
            </div>

            {/* Real Headway Separation Radar */}
            <div className={`headway-card ${isBunching ? 'bunching' : 'synced'}`}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', fontWeight: 800, letterSpacing: '0.04em', textTransform: 'uppercase' }}>
                  Radar de Separación
                </span>
                <span className={`pill-badge ${isBunching ? 'danger' : 'ok'}`}>
                  {!hasPeersOnRoute
                    ? 'En servicio'
                    : isBunching
                    ? '⚠️ Empalme'
                    : '✅ Ritmo Óptimo'}
                </span>
              </div>

              {hasPeersOnRoute ? (
                <>
                  <div className="headway-track" aria-hidden="true">
                    {otherBuses.length > 1 && (
                      <div
                        className="headway-bus-pin"
                        style={{ left: `${behindPos}%`, background: '#665856' }}
                        title="Otra unidad en ruta"
                      >
                        −
                      </div>
                    )}
                    <div
                      className="headway-bus-pin"
                      style={{
                        left: `${myPos}%`,
                        background: 'var(--terra-800)',
                        width: 28,
                        height: 28,
                      }}
                      title="Su unidad"
                    >
                      TÚ
                    </div>
                    <div
                      className="headway-bus-pin"
                      style={{
                        left: `${aheadPos}%`,
                        background: isBunching ? '#b91c1c' : '#157347',
                      }}
                      title="Unidad más cercana"
                    >
                      +
                    </div>
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: 'calc(0.75rem * var(--text-scale, 1))',
                      fontWeight: 700,
                    }}
                    className="tabular"
                  >
                    <span>En ruta: {sameRouteBuses.length} unid.</span>
                    <span style={{ color: isBunching ? 'var(--danger)' : 'var(--ok)' }}>
                      Más cercana: {kmText(nearestPeerKm)} ({minsToPeer} min)
                    </span>
                  </div>

                  <div style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', fontWeight: 600, marginTop: 6 }}>
                    {isBunching
                      ? 'Reduzca su velocidad 2 minutos para mantener el intervalo y equilibrar el pasaje.'
                      : 'Separación adecuada respecto a las unidades activas en esta ruta.'}
                  </div>
                </>
              ) : (
                <div style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', fontWeight: 600, marginTop: 7, lineHeight: 1.4 }}>
                  Única unidad activa en <strong>{currentBus.routeName} ({currentBus.routeCode})</strong> · Sentido <strong>{direction}</strong>. Su GPS ya es visible en tiempo real.
                </div>
              )}
            </div>

            {/* One-Tap Cockpit Reports (Cooldown-Protected) + Priority SOS */}
            <div className="cockpit-reports">
              {lostSosBanner}
              {/* El aviso ocupa el lugar del título: nada se mueve al aparecer */}
              <div
                className={`cockpit-title${lastFeedback ? (/^(Sin|Se perdió|Error|No |Fuera|En cola)/.test(lastFeedback) ? ' warn' : ' ok') : ''}`}
                role="status"
              >
                {lastFeedback || 'Reporte rápido (1 toque)'}
              </div>
              {!demo && pendingSends > 0 && (
                <div className="pending-sends" role="status">
                  {pendingSends} por enviar al volver la señal
                </div>
              )}

              <AcSwitch
                compact
                id="shift-ac"
                value={Boolean(myDriver.hasAc)}
                disabled={acBusy}
                onChange={handleToggleAc}
              />

              <div className="cockpit-grid cockpit-grid-4">
                <button
                  type="button"
                  className="cockpit-btn"
                  disabled={Boolean(recentReports.traffic)}
                  style={recentReports.traffic ? { opacity: 0.55 } : undefined}
                  onClick={() => sendReport('traffic', 'warning', 'Tráfico pesado')}
                >
                  <AlertTriangle size={18} color="#b45309" />
                  {recentReports.traffic ? 'Enviado' : 'Tráfico'}
                </button>
                <button
                  type="button"
                  className="cockpit-btn"
                  disabled={Boolean(recentReports.full)}
                  style={recentReports.full ? { opacity: 0.55 } : undefined}
                  onClick={() => sendReport('full', 'danger', 'Unidad llena')}
                >
                  <Users size={18} color="#b91c1c" />
                  {recentReports.full ? 'Enviado' : 'Llena'}
                </button>
                <button
                  type="button"
                  className="cockpit-btn"
                  disabled={Boolean(recentReports.detour)}
                  style={recentReports.detour ? { opacity: 0.55 } : undefined}
                  onClick={() => sendReport('detour', 'warning', 'Desvío vial')}
                >
                  <GitBranch size={18} color="var(--accent-text, var(--terra-800))" />
                  {recentReports.detour ? 'Enviado' : 'Desvío'}
                </button>
                <button
                  type="button"
                  className={`cockpit-btn cockpit-btn-sos ${
                    currentBus.emergencyActive || sosConfirmStep ? 'armed' : ''
                  }`}
                  onClick={handleSosAction}
                  title="Enviar alerta prioritaria de auxilio vial al Panel de Administración"
                >
                  <Siren size={18} />
                  {currentBus.emergencyActive
                    ? 'SOS ON'
                    : sosConfirmStep
                    ? '¿Enviar?'
                    : 'Auxilio'}
                </button>
              </div>

              <div
                style={{
                  fontSize: 'calc(0.75rem * var(--text-scale, 1))',
                  color: 'var(--ink-muted)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  paddingTop: 4,
                  gap: 6,
                }}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  Op: <strong>{myDriver.fullName}</strong> · {myDriver.plate}
                </span>
                <span style={{ whiteSpace: 'nowrap' }}>
                  {myDriver.accessible ? '♿ Rampa' : 'Estándar'}
                </span>
              </div>
            </div>
          </DraggableSheet>
        </div>
      )}
    </div>
  );
}
