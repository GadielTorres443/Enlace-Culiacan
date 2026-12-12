import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Volume2,
  Accessibility,
  MapPin,
  CheckCircle2,
  Wifi,
  BatteryCharging,
  Layers,
  Crosshair,
  Clock,
  Search,
  ChevronDown,
  X,
  Star,
  Navigation,
  Bell,
  BellRing,
  Compass,
  ArrowUpDown,
  Footprints,
  ArrowRight,
  Flag,
  Repeat,
  MoreVertical,
  Moon,
  Sun,
  Snowflake,
} from 'lucide-react';
import CityMap from './CityMap';
import DraggableSheet from './DraggableSheet';
import SettingsPanel from './SettingsPanel';
import usePresence from '../hooks/usePresence';
import { appScope } from '../hooks/useAppPrefs';
import {
  ROUTES,
  getBusCoords,
  getDistanceKm,
  computeRouteEta,
  findRoutesNearPoint,
  searchDestinations,
  planTripOptions,
  normalizeText,
} from '../data/culiacanRoutes';
import { speakText, playProximityChime } from '../utils/accessibility';
import { requestNotificationPermission, showSystemNotification, notificationStatus } from '../utils/platform';
import NotifyArrivalButton, { distanceToRouteKm } from './NotifyArrivalButton';
import ArrivalSettings, { loadArrivalPrefs, saveArrivalPrefs } from './ArrivalSettings';
import { api } from '../utils/api';
import { CULIACAN_THEMES, DEFAULT_THEME_ID } from '../data/culiacanThemes';

const PASSENGER_RADIUS_KM = 2;
// Nombre con el que se comparte un punto del pasajero (nunca incluye coordenadas)
const SHARED_POINT_LABEL = 'Punto del pasajero';
const SHEET_MID_HEIGHT = 292;
const FAVORITES_KEY = 'enlace_culiacan_favorite_routes';
const RECENT_DESTS_KEY = 'enlace_culiacan_recent_dests';

function loadJsonArray(key) {
  try {
    const raw = window.localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

import { isArriving, kmText, minutesWord, positionAge } from '../utils/format';

export default function PassengerApp({
  buses,
  officialStops = [],
  routesVersion = 0,
  selectedRouteId,
  onSelectRoute,
  passengerLocation = null,
  locationPermission = 'requesting',
  locationAccuracyM = null,
  locationRecenterTick = 0,
  onRequestLocation,
  optimizedMode,
  offlineMapState = null,
  onRequestRamp,
  onReportWaiting,
  rampConfirmedMsg,
  rampPending = false,
  voiceEnabled,
  darkMode = false,
  onToggleDarkMode,
  colorTheme = DEFAULT_THEME_ID,
  onSelectColorTheme,
  settings,
}) {
  const isAllRoutesMode = !selectedRouteId || selectedRouteId === 'all';
  const activeRoute = isAllRoutesMode
    ? null
    : ROUTES.find((r) => r.id === selectedRouteId) || null;
  const activeRouteKey = activeRoute ? activeRoute.id : 'all';
  const hasRealGps = Array.isArray(passengerLocation) && passengerLocation.length === 2;
  const [onlyAccessible, setOnlyAccessible] = useState(false);
  const [waitingSent, setWaitingSent] = useState(false);
  const [waitingBusy, setWaitingBusy] = useState(false);
  const [rampSending, setRampSending] = useState(false);
  const [waitingError, setWaitingError] = useState('');
  const waitingSentTimerRef = useRef(null);
  const waitingErrorTimerRef = useRef(null);
  const [mapStyle, setMapStyle] = useState('urban'); // urban | satellite
  const [sheetHeight, setSheetHeight] = useState(SHEET_MID_HEIGHT);

  // Searchable A-Z route picker + Nearby + Upgraded "¿A dónde vas?" Trip Planner
  const [routePickerOpen, setRoutePickerOpen] = useState(false);
  const pickerPresence = usePresence(routePickerOpen);
  const [pickerTab, setPickerTab] = useState('routes'); // routes | nearby | destination
  const [routeQuery, setRouteQuery] = useState('');
  const [favoriteRouteIds, setFavoriteRouteIds] = useState(() => loadJsonArray(FAVORITES_KEY));
  const [recentDests, setRecentDests] = useState(() => loadJsonArray(RECENT_DESTS_KEY));

  // Origin / Destination Planner state
  const [customOrigin, setCustomOrigin] = useState(null); // null -> passengerLocation
  const [editingOrigin, setEditingOrigin] = useState(false);
  const [originQuery, setOriginQuery] = useState('');
  const [remoteOriginPlaces, setRemoteOriginPlaces] = useState([]);

  const [destQuery, setDestQuery] = useState('');
  const [selectedDest, setSelectedDest] = useState(null);
  const [remoteDestPlaces, setRemoteDestPlaces] = useState([]);
  const [geocodingDest, setGeocodingDest] = useState(false);
  const [forceOnlineDestSearch, setForceOnlineDestSearch] = useState(false);
  const [skippedOnlineDest, setSkippedOnlineDest] = useState(false);
  const [pickingDestOnMap, setPickingDestOnMap] = useState(false);

  // Active chosen itinerary rendered on map & bottom sheet + interactive step focus
  const [activeTrip, setActiveTrip] = useState(null);
  const [loadingTripDetails, setLoadingTripDetails] = useState(false);
  const [focusStepCoords, setFocusStepCoords] = useState(null);
  const tripDetailsAbortRef = useRef(null);

  // Arrival-of-bus alert ("Avísame <= 3 min") + Alight-stop alert ("Avísame antes de bajar")
  const [arrivalPrefs, setArrivalPrefs] = useState(loadArrivalPrefs);
  const updateArrivalPrefs = (next) => {
    setArrivalPrefs(next);
    saveArrivalPrefs(next);
  };
  // El aviso solo existe si la persona lo confirma para la ruta que tiene elegida
  const [alertRouteId, setAlertRouteId] = useState(null);
  const proximityAlertOn = Boolean(activeRoute) && alertRouteId === activeRoute.id;
  useEffect(() => {
    setAlertRouteId(null);
  }, [activeRouteKey]);
  // El permiso de notificaciones se pide al tocar el botón, no al abrir la app
  const toggleProximityAlert = async () => {
    const next = !proximityAlertOn;
    setAlertRouteId(next ? activeRoute.id : null);
    if (next && !arrivalPrefs.system && notificationStatus() === 'default') {
      if ((await requestNotificationPermission()) === 'granted') {
        updateArrivalPrefs({ ...arrivalPrefs, system: true });
      }
    }
  };
  const [proximityTriggeredMsg, setProximityTriggeredMsg] = useState('');
  const lastAlertBusKeyRef = useRef('');

  const [alightAlertOn, setAlightAlertOn] = useState(false);
  const [alightTriggeredMsg, setAlightTriggeredMsg] = useState('');
  const lastAlightTripKeyRef = useRef('');

  const routePickerRef = useRef(null);

  useEffect(() => {
    const handleOutside = (e) => {
      if (routePickerRef.current && !routePickerRef.current.contains(e.target)) {
        setRoutePickerOpen(false);
      }
    };
    const handleKey = (e) => {
      if (e.key === 'Escape') {
        setRoutePickerOpen(false);
        setPickingDestOnMap(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(FAVORITES_KEY, JSON.stringify(favoriteRouteIds));
    } catch {}
  }, [favoriteRouteIds]);

  useEffect(() => {
    try {
      window.localStorage.setItem(RECENT_DESTS_KEY, JSON.stringify(recentDests));
    } catch {}
  }, [recentDests]);

  // Reset manual online override whenever query text changes
  useEffect(() => {
    setForceOnlineDestSearch(false);
  }, [destQuery]);

  // Local-first debounced Culiacán geocoder for Destination search (skips network when offline catalog already matches)
  useEffect(() => {
    const q = destQuery.trim();
    if (!routePickerOpen || pickerTab !== 'destination' || selectedDest || q.length < 3) {
      setRemoteDestPlaces([]);
      setGeocodingDest(false);
      setSkippedOnlineDest(false);
      return undefined;
    }

    const nq = normalizeText(q);
    const localHits = searchDestinations(q, officialStops);
    const hasExactOrPrefixLocal = localHits.some((m) => normalizeText(m.name).startsWith(nq));
    const shouldSkipNetwork = !forceOnlineDestSearch && hasExactOrPrefixLocal;

    if (shouldSkipNetwork) {
      setRemoteDestPlaces([]);
      setGeocodingDest(false);
      setSkippedOnlineDest(true);
      return undefined;
    }

    setSkippedOnlineDest(false);
    const controller = new AbortController();
    setGeocodingDest(true);
    const timer = setTimeout(() => {
      api
        .geocodePlaces(q, controller.signal)
        .then((res) => {
          setRemoteDestPlaces(Array.isArray(res?.results) ? res.results : []);
        })
        .catch(() => {
          if (!controller.signal.aborted) setRemoteDestPlaces([]);
        })
        .finally(() => {
          if (!controller.signal.aborted) setGeocodingDest(false);
        });
    }, 480);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [destQuery, routePickerOpen, pickerTab, selectedDest, officialStops, forceOnlineDestSearch]);

  // Local-first debounced Culiacán geocoder for Custom Origin search
  useEffect(() => {
    const q = originQuery.trim();
    if (!routePickerOpen || pickerTab !== 'destination' || !editingOrigin || q.length < 3) {
      setRemoteOriginPlaces([]);
      return undefined;
    }

    const nq = normalizeText(q);
    const localHits = searchDestinations(q, officialStops);
    if (localHits.some((m) => normalizeText(m.name).startsWith(nq))) {
      setRemoteOriginPlaces([]);
      return undefined;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      api
        .geocodePlaces(q, controller.signal)
        .then((res) => {
          setRemoteOriginPlaces(Array.isArray(res?.results) ? res.results : []);
        })
        .catch(() => {
          if (!controller.signal.aborted) setRemoteOriginPlaces([]);
        });
    }, 480);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [originQuery, routePickerOpen, pickerTab, editingOrigin, officialStops]);

  const toggleFavorite = (e, routeId) => {
    e.stopPropagation();
    setFavoriteRouteIds((prev) =>
      prev.includes(routeId)
        ? prev.filter((id) => id !== routeId)
        : [routeId, ...prev].slice(0, 6)
    );
  };

  const rememberRecentDest = (dest) => {
    if (!dest?.name || !Array.isArray(dest.coords)) return;
    setRecentDests((prev) => {
      const clean = prev.filter((d) => normalizeText(d.name) !== normalizeText(dest.name));
      return [
        {
          id: dest.id || `rec-${Date.now()}`,
          name: dest.name,
          zone: dest.zone || 'Culiacán',
          coords: dest.coords,
          kind: dest.kind || 'Reciente',
        },
        ...clean,
      ].slice(0, 5);
    });
  };

  const filteredRoutes = useMemo(() => {
    const q = normalizeText(routeQuery.trim());
    if (!q) return ROUTES;
    return ROUTES.filter(
      (r) =>
        normalizeText(r.name).includes(q) ||
        normalizeText(r.code).includes(q) ||
        normalizeText(r.officialName).includes(q)
    );
  }, [routeQuery, routesVersion]);

  const favoriteRoutes = useMemo(
    () =>
      favoriteRouteIds
        .map((id) => ROUTES.find((r) => r.id === id))
        .filter(Boolean),
    [favoriteRouteIds, routesVersion]
  );

  const remappedRoutes = useMemo(() => ROUTES.filter((r) => r.isRemapped), [routesVersion]);

  // Routes passing near the passenger's real fixed GPS position (<= 350 m, fallback 650 m)
  const nearbyRoutesData = useMemo(() => {
    if (!hasRealGps) return { radiusMeters: 350, items: [] };
    const close = findRoutesNearPoint(passengerLocation, 0.35);
    if (close.length > 0) return { radiusMeters: 350, items: close };
    const wider = findRoutesNearPoint(passengerLocation, 0.65);
    return { radiusMeters: 650, items: wider };
  }, [hasRealGps, passengerLocation, routesVersion]);

  // Mapa inicial limpio: solo las rutas más cercanas se destacan (sin GPS, todas atenuadas)
  const focusRouteIds = useMemo(() => {
    if (!hasRealGps) return [];
    const near = nearbyRoutesData.items.length
      ? nearbyRoutesData.items
      : findRoutesNearPoint(passengerLocation, 2);
    return near.slice(0, 4).map((item) => item.route.id);
  }, [hasRealGps, passengerLocation, nearbyRoutesData]);

  // Merge instant local matches + live Culiacán geocoder matches (deduplicated)
  const destinationMatches = useMemo(() => {
    const local = searchDestinations(destQuery, officialStops);
    if (remoteDestPlaces.length === 0) return local;
    const merged = [...local];
    for (const remote of remoteDestPlaces) {
      const dup = merged.some(
        (m) =>
          normalizeText(m.name) === normalizeText(remote.name) ||
          (m.coords && remote.coords && getDistanceKm(m.coords, remote.coords) < 0.08)
      );
      if (!dup) merged.push(remote);
    }
    return merged.slice(0, 14);
  }, [destQuery, officialStops, remoteDestPlaces]);

  const originMatches = useMemo(() => {
    const local = searchDestinations(originQuery, officialStops);
    if (remoteOriginPlaces.length === 0) return local;
    const merged = [...local];
    for (const remote of remoteOriginPlaces) {
      const dup = merged.some(
        (m) =>
          normalizeText(m.name) === normalizeText(remote.name) ||
          (m.coords && remote.coords && getDistanceKm(m.coords, remote.coords) < 0.08)
      );
      if (!dup) merged.push(remote);
    }
    return merged.slice(0, 10);
  }, [originQuery, officialStops, remoteOriginPlaces]);

  const plannerOriginCoords = customOrigin?.coords || (hasRealGps ? passengerLocation : null);

  // Compute Direct + 1/2-Transfer itineraries whenever origin & destination are both available
  const tripPlanResult = useMemo(() => {
    if (!selectedDest?.coords || !plannerOriginCoords) return null;
    return planTripOptions(plannerOriginCoords, selectedDest.coords, {
      buses,
      officialStops,
      onlyAccessible,
      optimizedMode,
    });
  }, [plannerOriginCoords, selectedDest, buses, officialStops, onlyAccessible, optimizedMode, routesVersion]);

  const allNearbyCount = hasRealGps
    ? buses.filter(
        (b) => getDistanceKm(passengerLocation, getBusCoords(b)) <= PASSENGER_RADIUS_KM
      ).length
    : 0;

  const allRouteBuses = activeRoute
    ? buses
        .filter((b) => b.routeId === activeRoute.id)
        .filter((b) => (!onlyAccessible ? true : b.accessible))
        .map((b) => {
          if (!hasRealGps) {
            return { ...b, distKm: 999, streetDistKm: null, eta: null, approaching: true };
          }
          const metrics = computeRouteEta(b, passengerLocation, activeRoute, optimizedMode);
          return { ...b, ...metrics };
        })
        .sort((a, b) => a.distKm - b.distKm)
    : [];

  const routeBuses = hasRealGps
    ? allRouteBuses.filter((b) => b.distKm <= PASSENGER_RADIUS_KM)
    : [];
  const nextBus = routeBuses[0] || null;
  const followingBus = hasRealGps ? allRouteBuses[1] || null : allRouteBuses[0] || null;
  const closestOutsideBus = hasRealGps && !nextBus ? allRouteBuses[0] || null : null;

  // Reset proximity notification tracking when route changes or alert turned off
  useEffect(() => {
    lastAlertBusKeyRef.current = '';
    setProximityTriggeredMsg('');
  }, [activeRouteKey, proximityAlertOn]);

  const routeDistanceKm =
    activeRoute && hasRealGps ? distanceToRouteKm(passengerLocation, activeRoute) : null;

  // Monitor arriving unit when proximity alert is enabled (<= 3 min or <= 0.5 km)
  useEffect(() => {
    if (!proximityAlertOn || !activeRoute || !hasRealGps) return;
    // La unidad que viene en camino y llega primero; las que ya pasaron no avisan
    const candidate = allRouteBuses
      .filter((b) => b.approaching && b.eta !== null)
      .sort((a, b) => a.eta - b.eta)[0];
    if (!candidate) return;
    if (candidate.eta <= arrivalPrefs.minutes || (candidate.streetDistKm != null && candidate.streetDistKm <= 0.5)) {
      const key = `${activeRoute.id}:${candidate.id}`;
      if (lastAlertBusKeyRef.current !== key) {
        lastAlertBusKeyRef.current = key;
        const title = `Tu camión llega en ${candidate.eta} min`;
        const detail = `${candidate.unitCode} · ${activeRoute.name} · a ${kmText(candidate.streetDistKm)}`;
        setProximityTriggeredMsg(`${title} (${detail})`);
        if (arrivalPrefs.system) showSystemNotification(title, detail, 'llegada');
        if (arrivalPrefs.sound) {
          playProximityChime();
          speakText(
            `Atención: la unidad ${candidate.unitCode} de la ruta ${activeRoute.name} está por llegar en ${candidate.eta} ${minutesWord(candidate.eta)}.`,
            true
          );
        }
      }
    }
  }, [proximityAlertOn, allRouteBuses, activeRoute, hasRealGps, arrivalPrefs]);

  // Reset alight alert only when a brand-new trip is selected or cleared (NEVER on async street/name enrichment)
  useEffect(() => {
    lastAlightTripKeyRef.current = '';
    setAlightTriggeredMsg('');
    if (!activeTrip?.tripUid) setAlightAlertOn(false);
  }, [activeTrip?.tripUid]);

  // Monitor "Avísame antes de bajar" (<= 350 m from ANY transfer drop-off OR final alighting point)
  useEffect(() => {
    if (!alightAlertOn || !activeTrip || !hasRealGps) return;
    const legs = Array.isArray(activeTrip.legs) && activeTrip.legs.length > 0
      ? activeTrip.legs
      : activeTrip.alightCoords
      ? [{ alightCoords: activeTrip.alightCoords, alightName: activeTrip.alightName }]
      : [];

    for (let i = 0; i < legs.length; i++) {
      const leg = legs[i];
      if (!leg?.alightCoords) continue;
      const distKm = getDistanceKm(passengerLocation, leg.alightCoords);
      if (distKm <= 0.35) {
        const isTransferDrop = i < legs.length - 1;
        const nextRouteName = isTransferDrop ? legs[i + 1]?.route?.name : '';
        const key = `${activeTrip.tripUid || activeTrip.id}:leg-${i}`;
        if (lastAlightTripKeyRef.current !== key) {
          lastAlightTripKeyRef.current = key;
          const distM = Math.round(distKm * 1000);
          const msg = isTransferDrop
            ? `¡Baja para transbordar a ${nextRouteName}! Estás a ${distM} m de ${leg.alightName}.`
            : `¡Prepárate para bajar! Estás a ${distM} m de ${leg.alightName}.`;
          setAlightTriggeredMsg(msg);
          if (arrivalPrefs.system) showSystemNotification('Tu parada está cerca', msg, 'bajada');
          if (arrivalPrefs.sound) playProximityChime();
          speakText(
            isTransferDrop
              ? `Atención: prepárate para bajar en ${leg.alightName}, a ${distM} metros, y transbordar a la ruta ${nextRouteName}.`
              : `Atención: prepárate para bajar en ${leg.alightName}, a ${distM} metros.`,
            true
          );
        }
        break;
      }
    }
  }, [alightAlertOn, activeTrip, passengerLocation, hasRealGps]);

  // Map click is ONLY active when explicitly picking a destination in "¿A dónde vas?"
  // (NEVER moves the passenger's real fixed GPS location!)
  const handlePickDestOnMap = (coords) => {
    if (!pickingDestOnMap) return;
    setPickingDestOnMap(false);
    const picked = {
      id: `map-dest-${Date.now()}`,
      name: `Punto en mapa (${coords[0].toFixed(4)}, ${coords[1].toFixed(4)})`,
      zone: 'Destino elegido en el mapa',
      coords,
      kind: 'Mapa',
    };
    setSelectedDest(picked);
    setDestQuery(picked.name);
    setEditingOrigin(false);
    setPickerTab('destination');
    setRoutePickerOpen(true);
  };

  const handleSpeak = () => {
    if (activeTrip) {
      const legs = activeTrip.legs || [];
      const walks = activeTrip.walks || [];
      const parts = [
        `Guía de viaje hacia ${activeTrip.destName}, tiempo total aproximado ${activeTrip.totalMinutes} ${minutesWord(activeTrip.totalMinutes)}.`,
      ];
      if (walks[0]?.meters > 15) {
        parts.push(
          `Primero camina ${walks[0].meters} metros${
            walks[0].streetSummary ? ` por ${walks[0].streetSummary}` : ''
          } hasta ${legs[0]?.boardName || activeTrip.boardName}.`
        );
      }
      legs.forEach((leg, idx) => {
        parts.push(
          `Sube a la ruta ${leg.route.name}, sentido ${leg.legLabel}, viaja ${leg.rideKm} kilómetros y baja en ${leg.alightName}.`
        );
        if (idx < legs.length - 1) {
          const xw = walks[idx + 1];
          parts.push(
            `Ahí realiza transbordo caminando ${xw?.meters || 0} metros hacia la ruta ${
              legs[idx + 1].route.name
            }.`
          );
        }
      });
      const finalWalk = walks[walks.length - 1];
      if (finalWalk?.meters > 15) {
        parts.push(
          `Por último camina ${finalWalk.meters} metros${
            finalWalk.streetSummary ? ` por ${finalWalk.streetSummary}` : ''
          } para llegar a ${activeTrip.destName}.`
        );
      }
      speakText(parts.join(' '));
      return;
    }
    if (!activeRoute) {
      speakText(
        `Mostrando las ${ROUTES.length} rutas oficiales de Culiacán en el mapa. Selecciona una ruta o elige un destino en ¿A dónde vas? para consultar unidades en vivo.`
      );
      return;
    }
    if (nextBus) {
      speakText(
        `Ruta ${activeRoute.name}, unidad ${nextBus.unitCode}, a ${isArriving(nextBus.streetDistKm) ? 'menos de 50 metros' : `${nextBus.streetDistKm.toFixed(1)} kilómetros`} de recorrido, ${nextBus.approaching ? 'acercándose' : 'en retorno'}, llegará en ${
          nextBus.eta
        } ${minutesWord(
          nextBus.eta
        )}. ${nextBus.accessible ? 'Cuenta con rampa de accesibilidad.' : 'Unidad estándar.'}${nextBus.hasAc ? ' Con aire acondicionado.' : ''}`
      );
      return;
    }
    if (closestOutsideBus) {
      speakText(
        `No hay unidades de la ruta ${activeRoute.name} en un radio de ${PASSENGER_RADIUS_KM} kilómetros. La unidad más cercana, ${closestOutsideBus.unitCode}, está a ${isArriving(closestOutsideBus.streetDistKm) ? 'menos de 50 metros' : `${closestOutsideBus.streetDistKm.toFixed(1)} kilómetros`} y llegará en aproximadamente ${closestOutsideBus.eta} ${minutesWord(closestOutsideBus.eta)}.`
      );
      return;
    }
    speakText(
      `No hay unidades activas de la ruta ${activeRoute.name} en un radio de ${PASSENGER_RADIUS_KM} kilómetros.`
    );
  };

  const rampTargetBus =
    routeBuses.find((b) => b.accessible) ||
    allRouteBuses.find((b) => b.accessible) ||
    null;

  const activeLocationLabel = hasRealGps
    ? `Mi ubicación GPS (${Number(passengerLocation[0]).toFixed(4)}, ${Number(
        passengerLocation[1]
      ).toFixed(4)})`
    : 'Ubicación GPS sin permiso';

  const gpsSummaryText =
    locationPermission === 'granted' && hasRealGps
      ? `Ubicación GPS fija${locationAccuracyM ? ` · ±${locationAccuracyM} m` : ''}`
      : locationPermission === 'requesting'
      ? 'Solicitando permiso GPS...'
      : locationPermission === 'denied'
      ? 'Permiso de ubicación bloqueado'
      : locationPermission === 'outside'
      ? 'GPS fuera de Culiacán'
      : 'GPS no disponible';

  const showTempWaitingError = (msg, ms = 4000) => {
    setWaitingError(msg);
    if (waitingErrorTimerRef.current) clearTimeout(waitingErrorTimerRef.current);
    waitingErrorTimerRef.current = setTimeout(() => {
      setWaitingError('');
      waitingErrorTimerRef.current = null;
    }, ms);
  };

  // En las unidades simuladas no hay respuesta del servidor: basta su propia marca
  const rampWaiting =
    rampPending || Boolean(rampTargetBus && !rampTargetBus.isReal && rampTargetBus.rampRequested);

  const handleRampRequest = async () => {
    if (!rampTargetBus) return;
    if (!hasRealGps) {
      showTempWaitingError(
        'Activa tu permiso de ubicación GPS para enviar tu posición exacta al chofer.'
      );
      if (onRequestLocation) onRequestLocation();
      return;
    }
    if (rampSending) return;
    setRampSending(true);
    try {
      // Solo se envía una etiqueta: las coordenadas viajan aparte y únicamente las ve el chofer
      await onRequestRamp(rampTargetBus.id, SHARED_POINT_LABEL);
      if (voiceEnabled) {
        speakText(`Solicitud de rampa enviada a la unidad ${rampTargetBus.unitCode}.`);
      }
    } catch (err) {
      showTempWaitingError(err.message || 'No fue posible enviar la solicitud de rampa.');
    } finally {
      setRampSending(false);
    }
  };

  const handleWaiting = async () => {
    if (waitingBusy) return;
    setWaitingError('');
    if (!hasRealGps) {
      showTempWaitingError(
        'Activa el permiso de ubicación GPS para reportar espera en tu ubicación real.'
      );
      if (onRequestLocation) onRequestLocation();
      return;
    }
    setWaitingBusy(true);
    try {
      const targetRouteId =
        activeRoute?.id || nearbyRoutesData.items[0]?.route?.id || 'all';
      await onReportWaiting({
        routeId: targetRouteId,
        stopName: SHARED_POINT_LABEL,
        coords: passengerLocation,
      });
      setWaitingSent(true);
      if (voiceEnabled) {
        speakText(`Ubicación de espera registrada en ${activeLocationLabel}.`);
      }
      if (waitingSentTimerRef.current) clearTimeout(waitingSentTimerRef.current);
      waitingSentTimerRef.current = setTimeout(() => {
        setWaitingSent(false);
        waitingSentTimerRef.current = null;
      }, 3000);
    } catch (err) {
      showTempWaitingError(err.message || 'No fue posible registrar el punto en este momento.', 3500);
    } finally {
      setWaitingBusy(false);
    }
  };

  const chooseRouteFromPicker = (routeId) => {
    if (routeId === 'all') {
      clearActiveTrip();
    }
    onSelectRoute(routeId);
    setRoutePickerOpen(false);
    setRouteQuery('');
  };

  const openDestinationPlanner = () => {
    setPickingDestOnMap(false);
    setPickerTab('destination');
    setRoutePickerOpen(true);
  };

  useEffect(() => {
    return () => {
      if (tripDetailsAbortRef.current) tripDetailsAbortRef.current.abort();
      if (waitingSentTimerRef.current) clearTimeout(waitingSentTimerRef.current);
      if (waitingErrorTimerRef.current) clearTimeout(waitingErrorTimerRef.current);
    };
  }, []);

  const handleSelectTripOption = (opt) => {
    if (!opt || !selectedDest) return;
    if (tripDetailsAbortRef.current) tripDetailsAbortRef.current.abort();

    rememberRecentDest(selectedDest);
    const tripUid = `${opt.id}:${Date.now()}`;
    const tripInstance = {
      ...opt,
      tripUid,
      destName: selectedDest.name,
      originName: customOrigin ? customOrigin.name : activeLocationLabel,
      originCustom: Boolean(customOrigin),
    };
    setActiveTrip(tripInstance);
    setFocusStepCoords(null);
    onSelectRoute(opt.route.id);
    setRoutePickerOpen(false);
    if (voiceEnabled) {
      speakText(
        `Viaje planeado hacia ${selectedDest.name} con ruta ${opt.route.name}, tiempo estimado ${opt.totalMinutes} ${minutesWord(opt.totalMinutes)}.`
      );
    }

    // Enrich walking polylines along real Culiacán streets (OSRM) + real street/intersection names
    const walkReqs = (tripInstance.walks || []).map((w) => ({
      key: w.key,
      from: w.fromCoords,
      to: w.toCoords,
    }));
    const pointReqs = [];
    (tripInstance.legs || []).forEach((leg, idx) => {
      if (String(leg.boardName || '').startsWith('Corredor ')) {
        pointReqs.push({ key: `board-${idx}`, coords: leg.boardCoords });
      }
      if (String(leg.alightName || '').startsWith('Corredor ')) {
        pointReqs.push({ key: `alight-${idx}`, coords: leg.alightCoords });
      }
    });
    if (String(tripInstance.destName || '').startsWith('Punto en mapa (') && tripInstance.destCoords) {
      pointReqs.push({ key: 'dest', coords: tripInstance.destCoords });
    }

    if (walkReqs.length === 0 && pointReqs.length === 0) return;
    const ctrl = new AbortController();
    tripDetailsAbortRef.current = ctrl;
    setLoadingTripDetails(true);

    api
      .getTripDetails(walkReqs, pointReqs, ctrl.signal)
      .then((res) => {
        if (ctrl.signal.aborted) return;
        const walkMap = new Map((res?.walks || []).map((w) => [w.key, w]));
        const labelMap = new Map(
          (res?.pointLabels || []).filter((p) => p.label).map((p) => [p.key, p.label])
        );

        setActiveTrip((prev) => {
          if (!prev || prev.tripUid !== tripInstance.tripUid) return prev;
          const updatedWalks = (prev.walks || []).map((w) => {
            const enriched = walkMap.get(w.key);
            if (!enriched) return w;
            return {
              ...w,
              coords:
                Array.isArray(enriched.coords) && enriched.coords.length >= 2
                  ? enriched.coords
                  : w.coords,
              meters: Number.isFinite(enriched.distanceMeters) ? enriched.distanceMeters : w.meters,
              minutes: Number.isFinite(enriched.durationMinutes)
                ? enriched.durationMinutes
                : w.minutes,
              streetSummary: enriched.streetSummary || w.streetSummary || '',
            };
          });

          const updatedLegs = (prev.legs || []).map((leg, idx) => {
            const nextBoard = labelMap.get(`board-${idx}`) || leg.boardName;
            const nextAlight = labelMap.get(`alight-${idx}`) || leg.alightName;
            return { ...leg, boardName: nextBoard, alightName: nextAlight };
          });

          const totalWalkMeters = updatedWalks.reduce((s, w) => s + (w.meters || 0), 0);
          const walkMinutes = updatedWalks.reduce(
            (s, w) => s + ((w.meters || 0) > 15 ? Math.max(1, w.minutes || 0) : 0),
            0
          );
          const deltaWalkMin = walkMinutes - (prev.walkMinutes || walkMinutes);
          const lastLeg = updatedLegs[updatedLegs.length - 1];
          const resolvedDestName = labelMap.get('dest') || prev.destName;

          return {
            ...prev,
            destName: resolvedDestName,
            walks: updatedWalks,
            legs: updatedLegs,
            boardName: updatedLegs[0]?.boardName || prev.boardName,
            transferName: updatedLegs[1] ? updatedLegs[0]?.alightName : prev.transferName,
            alightName: lastLeg?.alightName || prev.alightName,
            originWalkMeters: updatedWalks[0]?.meters ?? prev.originWalkMeters,
            destWalkMeters:
              updatedWalks[updatedWalks.length - 1]?.meters ?? prev.destWalkMeters,
            totalWalkMeters,
            walkMinutes,
            totalMinutes: Math.max(2, (prev.totalMinutes || 10) + deltaWalkMin),
          };
        });
      })
      .catch(() => {})
      .finally(() => {
        if (!ctrl.signal.aborted) setLoadingTripDetails(false);
      });
  };

  const focusCornerOnMap = (coords, routeIdToFocus = null) => {
    if (routeIdToFocus) onSelectRoute(routeIdToFocus);
    if (Array.isArray(coords) && coords.length === 2) {
      // Fresh array reference guarantees pan effect triggers even on repeated click
      setFocusStepCoords([coords[0], coords[1]]);
    }
  };

  const handleSwapOriginDest = () => {
    if (!selectedDest) return;
    if (!customOrigin && !hasRealGps) return;
    const prevOrigin = customOrigin || {
      id: 'orig-current',
      name: 'Mi ubicación actual (GPS)',
      zone: 'Ubicación GPS',
      coords: passengerLocation,
      kind: 'Origen',
    };
    setCustomOrigin(selectedDest);
    setSelectedDest(prevOrigin);
    setDestQuery(prevOrigin.name);
    setEditingOrigin(false);
  };

  const clearActiveTrip = () => {
    if (tripDetailsAbortRef.current) tripDetailsAbortRef.current.abort();
    setLoadingTripDetails(false);
    setFocusStepCoords(null);
    setActiveTrip(null);
    setAlightAlertOn(false);
    setAlightTriggeredMsg('');
  };

  // Show destination pin preview on map even before user picks a specific itinerary
  const mapTripPlan = useMemo(() => {
    if (activeTrip) return activeTrip;
    if (selectedDest?.coords && routePickerOpen && pickerTab === 'destination') {
      return {
        id: `preview-${selectedDest.id}`,
        type: 'preview',
        destCoords: selectedDest.coords,
        destName: selectedDest.name,
      };
    }
    return null;
  }, [activeTrip, selectedDest, routePickerOpen, pickerTab]);

  const peekSummary = (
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
          {activeTrip
            ? `Viaje a ${activeTrip.destName}`
            : isAllRoutesMode
            ? `Red completa · ${ROUTES.length} rutas oficiales`
            : nextBus
            ? `${nextBus.unitCode} · ${isArriving(nextBus.streetDistKm) ? 'Llegando' : `a ${kmText(nextBus.streetDistKm)}`}`
            : closestOutsideBus
            ? `Sin unidad en 2 km · Más cercana: ${kmText(closestOutsideBus.streetDistKm)}`
            : hasRealGps
            ? `Sin unidades en 2 km · ${activeRoute.name}`
            : `${activeRoute.name} · ${allRouteBuses.length} en ruta`}
        </div>
        <div
          style={{
            fontSize: 'calc(0.75rem * var(--text-scale, 1))',
            color: 'var(--ink-muted)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {activeTrip
            ? activeTrip.legs?.length > 1
              ? activeTrip.legs.map((l) => l.route.name).join(' → ')
              : `${activeTrip.route.name} · Baja en ${activeTrip.alightName}`
            : isAllRoutesMode
            ? 'Selecciona una ruta o toca una línea en el mapa'
            : hasRealGps
            ? `GPS activo · ${allNearbyCount} ${allNearbyCount === 1 ? 'unidad' : 'unidades'} en 2 km`
            : gpsSummaryText}
        </div>
      </div>
      {(activeTrip || nextBus || closestOutsideBus) && (
        <span
          className="tabular"
          style={{
            background: activeTrip || nextBus ? 'var(--terra-800)' : 'var(--terra-100)',
            color: activeTrip || nextBus ? 'var(--on-accent, #ffffff)' : 'var(--terra-900)',
            borderRadius: 12,
            padding: '6px 11px',
            fontWeight: 800,
            fontSize: 'calc(0.84rem * var(--text-scale, 1))',
            whiteSpace: 'nowrap',
          }}
        >
          {activeTrip ? `~${activeTrip.totalMinutes} min` : `${(nextBus || closestOutsideBus).eta} min`}
        </span>
      )}
    </div>
  );

  return (
    <div
      {...appScope(settings)}
      className={`smartphone ${appScope(settings).className} ${darkMode ? 'passenger-dark' : ''}`}
      aria-label="Celular App del Pasajero"
    >
      {/* Hardware Status Bar */}
      <div className="phone-status-bar">
        <span className="tabular">9:41</span>
        <div className="phone-notch" aria-hidden="true" />
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <Wifi size={12} />
          <BatteryCharging size={13} />
        </span>
      </div>

      {/* Full-Height Interactive Map + Draggable Bottom Sheet */}
      <div className="phone-screen-body">
        <CityMap
          buses={isAllRoutesMode ? [] : buses}
          officialStops={officialStops}
          routesVersion={routesVersion}
          selectedRouteId={activeRouteKey}
          focusRouteIds={focusRouteIds}
          passengerLocation={hasRealGps ? passengerLocation : null}
          recenterTick={locationRecenterTick}
          radiusKm={isAllRoutesMode || !hasRealGps ? 0 : PASSENGER_RADIUS_KM}
          tripPlan={mapTripPlan}
          focusStepCoords={focusStepCoords}
          onSelectRoute={pickingDestOnMap ? null : onSelectRoute}
          onMapClickLocation={pickingDestOnMap ? handlePickDestOnMap : null}
          activeBusId={nextBus?.id || null}
          mapStyle={mapStyle}
          bottomInset={sheetHeight}
          mini
          className="phone-full-map"
        />

        {/* Map-Tap Destination Picking Banner */}
        {pickingDestOnMap && (
          <div className="dest-map-pick-banner" role="status">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Flag size={14} /> Toque el mapa para elegir su destino
            </span>
            <button
              type="button"
              onClick={() => setPickingDestOnMap(false)}
              className="dest-map-pick-cancel"
            >
              Cancelar
            </button>
          </div>
        )}

        {/* Floating Searchable A-Z Route Picker + Nearby + Destination Planner + Voice Button */}
        <div
          ref={routePickerRef}
          style={{
            position: 'absolute',
            top: 10,
            left: 10,
            right: 10,
            zIndex: 750,
            display: 'flex',
            gap: 6,
          }}
        >
          <div style={{ flex: 1, minWidth: 0 }}>
            <button
              type="button"
              className="passenger-route-trigger"
              onClick={() => {
                setRoutePickerOpen((v) => !v);
              }}
              aria-expanded={routePickerOpen}
              aria-haspopup="listbox"
              aria-label="Buscar ruta, rutas cercanas o destino"
            >
              {activeRoute ? (
                <>
                  <span className="dot" style={{ background: activeRoute.color, width: 9, height: 9 }} />
                  <span className="passenger-route-label">
                    {activeRoute.name}{' '}
                    <span style={{ opacity: 0.72, fontWeight: 600 }}>({activeRoute.code})</span>
                  </span>
                </>
              ) : (
                <>
                  <Compass size={14} color="var(--terra-900)" style={{ flexShrink: 0 }} />
                  <span className="passenger-route-label">
                    Seleccionar ruta{' '}
                    <span style={{ opacity: 0.68, fontWeight: 600 }}>({ROUTES.length})</span>
                  </span>
                </>
              )}
              <ChevronDown size={15} color="var(--ink-muted)" style={{ flexShrink: 0 }} />
            </button>
          </div>

          <button
            type="button"
            className="passenger-voice-btn"
            onClick={handleSpeak}
            aria-label="Escuchar tiempo de llegada o guía de viaje en voz alta"
            title="Escuchar en voz alta"
          >
            <Volume2 size={17} />
          </button>

          <SettingsPanel
            settings={settings}
            darkMode={darkMode}
            onToggleDarkMode={onToggleDarkMode}
            className="passenger-menu-btn"
          >
            <ArrivalSettings prefs={arrivalPrefs} onChange={updateArrivalPrefs} />
          </SettingsPanel>

          {pickerPresence.mounted && (
            <div
              className={`passenger-route-dropdown ${
                pickerTab === 'destination' ? 'planner-tall' : ''
              }${pickerPresence.closing ? ' is-closing' : ''}`}
              role="dialog"
              aria-label="Buscador de rutas y destinos"
            >
              {/* 3-Mode Picker Tabs */}
              <div className="picker-mode-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={pickerTab === 'routes'}
                  className={`picker-mode-tab ${pickerTab === 'routes' ? 'active' : ''}`}
                  onClick={() => setPickerTab('routes')}
                >
                  Rutas A–Z
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={pickerTab === 'nearby'}
                  className={`picker-mode-tab ${pickerTab === 'nearby' ? 'active' : ''}`}
                  onClick={() => setPickerTab('nearby')}
                >
                  Cerca ({nearbyRoutesData.items.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={pickerTab === 'destination'}
                  className={`picker-mode-tab ${pickerTab === 'destination' ? 'active' : ''}`}
                  onClick={() => setPickerTab('destination')}
                >
                  ¿A dónde vas?
                </button>
              </div>

              {/* TAB 1: Alphabetical A-Z Routes + Favorites */}
              {pickerTab === 'routes' && (
                <>
                  <div className="gov-route-search-box">
                    <Search size={14} color="var(--ink-muted)" />
                    <input
                      type="text"
                      autoFocus
                      value={routeQuery}
                      onChange={(e) => setRouteQuery(e.target.value)}
                      placeholder="Buscar ruta (A–Z o clave)..."
                      aria-label="Escribir nombre o clave de ruta"
                    />
                    {routeQuery && (
                      <button
                        type="button"
                        onClick={() => setRouteQuery('')}
                        aria-label="Limpiar búsqueda"
                        style={{
                          border: 'none',
                          background: 'transparent',
                          cursor: 'pointer',
                          padding: 0,
                          display: 'flex',
                          color: 'var(--ink-muted)',
                        }}
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>

                  <div className="passenger-route-list">
                    {!routeQuery.trim() && (
                      <div className={`gov-route-option-row ${isAllRoutesMode ? 'active' : ''}`}>
                        <button
                          type="button"
                          role="option"
                          aria-selected={isAllRoutesMode}
                          className="gov-route-option-main"
                          onClick={() => chooseRouteFromPicker('all')}
                        >
                          <span style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0, flex: 1 }}>
                            <Compass size={13} style={{ flexShrink: 0 }} />
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              <strong>Seleccionar ruta</strong>{' '}
                              <span style={{ opacity: 0.75 }}>(Todas · {ROUTES.length} en mapa)</span>
                            </span>
                          </span>
                        </button>
                      </div>
                    )}

                    {!routeQuery.trim() && favoriteRoutes.length > 0 && (
                      <div className="picker-section-block">
                        <div className="picker-section-label">
                          <Star size={11} fill="#d97706" color="#d97706" /> Favoritas
                        </div>
                        {favoriteRoutes.map((r) => {
                          const active = activeRoute?.id === r.id;
                          const activeUnits = buses.filter((b) => b.routeId === r.id).length;
                          return (
                            <div
                              key={`fav-${r.id}`}
                              className={`gov-route-option-row ${active ? 'active' : ''}`}
                            >
                              <button
                                type="button"
                                role="option"
                                aria-selected={active}
                                className="gov-route-option-main"
                                onClick={() => chooseRouteFromPicker(r.id)}
                              >
                                <span style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0, flex: 1 }}>
                                  <span className="dot" style={{ background: r.color }} />
                                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    <strong>{r.name}</strong> <span style={{ opacity: 0.72 }}>({r.code})</span>
                                  </span>
                                </span>
                                {r.isRemapped && (
                                  <span className="pill-badge access" style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', padding: '2px 6px', flexShrink: 0 }}>
                                    Actualizada
                                  </span>
                                )}
                                {activeUnits > 0 && (
                                  <span style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', fontWeight: 800, opacity: 0.85 }}>
                                    {activeUnits}
                                  </span>
                                )}
                              </button>
                              <button
                                type="button"
                                className="fav-star-btn on"
                                aria-label={`Quitar ${r.name} de favoritas`}
                                onClick={(e) => toggleFavorite(e, r.id)}
                              >
                                <Star size={13} fill="currentColor" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {filteredRoutes.length === 0 ? (
                      <div
                        style={{
                          padding: '12px 10px',
                          fontSize: 'calc(0.75rem * var(--text-scale, 1))',
                          color: 'var(--ink-muted)',
                          textAlign: 'center',
                        }}
                      >
                        No se encontraron rutas con "{routeQuery}".
                      </div>
                    ) : (
                      filteredRoutes.map((r) => {
                        const active = activeRoute?.id === r.id;
                        const isFav = favoriteRouteIds.includes(r.id);
                        const activeUnits = buses.filter((b) => b.routeId === r.id).length;
                        return (
                          <div
                            key={r.id}
                            className={`gov-route-option-row ${active ? 'active' : ''}`}
                          >
                            <button
                              type="button"
                              role="option"
                              aria-selected={active}
                              className="gov-route-option-main"
                              onClick={() => chooseRouteFromPicker(r.id)}
                            >
                              <span style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0, flex: 1 }}>
                                <span className="dot" style={{ background: r.color }} />
                                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                  <strong>{r.name}</strong> <span style={{ opacity: 0.72 }}>({r.code})</span>
                                </span>
                              </span>
                              {r.isRemapped && (
                                <span className="pill-badge access" style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', padding: '2px 6px', flexShrink: 0 }}>
                                  Actualizada
                                </span>
                              )}
                              {activeUnits > 0 && (
                                <span style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', fontWeight: 800, opacity: 0.85 }}>
                                  {activeUnits}
                                </span>
                              )}
                            </button>
                            <button
                              type="button"
                              className={`fav-star-btn ${isFav ? 'on' : ''}`}
                              aria-label={isFav ? `Quitar ${r.name} de favoritas` : `Guardar ${r.name} en favoritas`}
                              onClick={(e) => toggleFavorite(e, r.id)}
                            >
                              <Star size={13} fill={isFav ? 'currentColor' : 'none'} />
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </>
              )}

              {/* TAB 2: Routes passing near user's current location */}
              {pickerTab === 'nearby' && (
                <div className="passenger-route-list">
                  <div className="picker-section-label" style={{ padding: '6px 8px 4px' }}>
                    <Compass size={12} /> Rutas a menos de {nearbyRoutesData.radiusMeters} m de tu ubicación
                  </div>
                  {!hasRealGps ? (
                    <div style={{ padding: '14px 10px', fontSize: 'calc(0.75rem * var(--text-scale, 1))', color: 'var(--ink-muted)', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'center' }}>
                      <span>
                        Activa el permiso de ubicación GPS para detectar las rutas que pasan cerca de ti.
                      </span>
                      <button
                        type="button"
                        className="btn-terra"
                        style={{ padding: '7px 12px', fontSize: 'calc(0.75rem * var(--text-scale, 1))' }}
                        onClick={() => onRequestLocation && onRequestLocation()}
                      >
                        <Crosshair size={13} /> Activar mi ubicación
                      </button>
                    </div>
                  ) : nearbyRoutesData.items.length === 0 ? (
                    <div style={{ padding: '14px 10px', fontSize: 'calc(0.75rem * var(--text-scale, 1))', color: 'var(--ink-muted)', textAlign: 'center' }}>
                      No se detectaron rutas a menos de 650 m de tu ubicación actual.
                    </div>
                  ) : (
                    nearbyRoutesData.items.map(({ route, distMeters }) => {
                      const active = activeRoute?.id === route.id;
                      const activeUnits = buses.filter((b) => b.routeId === route.id).length;
                      return (
                        <button
                          key={route.id}
                          type="button"
                          className={`gov-route-option ${active ? 'active' : ''}`}
                          onClick={() => chooseRouteFromPicker(route.id)}
                        >
                          <span style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                            <span className="dot" style={{ background: route.color }} />
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              <strong>{route.name}</strong> <span style={{ opacity: 0.72 }}>({route.code})</span>
                            </span>
                            {route.isRemapped && (
                              <span className="pill-badge access" style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', padding: '2px 5px', flexShrink: 0 }}>
                                Actualizada
                              </span>
                            )}
                          </span>
                          <span style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', fontWeight: 800, whiteSpace: 'nowrap', opacity: 0.85 }}>
                            a {distMeters} m {activeUnits > 0 ? `· ${activeUnits} en ruta` : ''}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              )}

              {/* TAB 3: UPGRADED "¿A DÓNDE VAS?" PLANNER (DIRECT + 1-TRANSFER + GEOCODER + MAP PICK) */}
              {pickerTab === 'destination' && (
                <>
                  {/* Editable Origin Bar + Swap Button */}
                  <div className="planner-origin-bar">
                    <span className="planner-dot-origin" aria-hidden="true" />
                    {editingOrigin ? (
                      <input
                        type="text"
                        autoFocus
                        value={originQuery}
                        onChange={(e) => setOriginQuery(e.target.value)}
                        placeholder="Buscar punto de salida en Culiacán..."
                        aria-label="Buscar lugar de origen"
                        className="planner-inline-input"
                      />
                    ) : (
                      <button
                        type="button"
                        className="planner-origin-btn"
                        onClick={() => {
                          setEditingOrigin(true);
                          setOriginQuery('');
                        }}
                        title="Cambiar punto de partida"
                      >
                        <small>Desde:</small>{' '}
                        <strong>
                          {customOrigin
                            ? customOrigin.name
                            : hasRealGps
                            ? 'Mi ubicación actual (GPS)'
                            : 'Elegir punto de salida...'}
                        </strong>
                      </button>
                    )}

                    {editingOrigin ? (
                      <button
                        type="button"
                        className="planner-mini-action"
                        onClick={() => setEditingOrigin(false)}
                        aria-label="Cancelar cambio de origen"
                      >
                        <X size={12} />
                      </button>
                    ) : (
                      <div style={{ display: 'inline-flex', gap: 3 }}>
                        {customOrigin && (
                          <button
                            type="button"
                            className="planner-mini-action"
                            onClick={() => setCustomOrigin(null)}
                            title="Volver a mi ubicación actual"
                            aria-label="Usar mi ubicación actual como origen"
                          >
                            <Crosshair size={12} />
                          </button>
                        )}
                        {selectedDest && (customOrigin || hasRealGps) && (
                          <button
                            type="button"
                            className="planner-mini-action"
                            onClick={handleSwapOriginDest}
                            title="Intercambiar origen y destino"
                            aria-label="Intercambiar origen y destino"
                          >
                            <ArrowUpDown size={12} />
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Destination Search Box + "En mapa" Button */}
                  <div className="gov-route-search-box" style={{ gap: 6 }}>
                    <Navigation size={14} color="var(--terra-900)" style={{ flexShrink: 0 }} />
                    <input
                      type="text"
                      autoFocus={!editingOrigin}
                      value={destQuery}
                      onFocus={() => setEditingOrigin(false)}
                      onChange={(e) => {
                        setDestQuery(e.target.value);
                        setSelectedDest(null);
                      }}
                      placeholder="Ej. Explanada, CU, Las Quintas, Obregón..."
                      aria-label="Escribir colonia, plaza, calle o destino en Culiacán"
                    />
                    {(destQuery || selectedDest) && (
                      <button
                        type="button"
                        onClick={() => {
                          setDestQuery('');
                          setSelectedDest(null);
                          setRemoteDestPlaces([]);
                        }}
                        aria-label="Limpiar destino"
                        style={{
                          border: 'none',
                          background: 'transparent',
                          cursor: 'pointer',
                          padding: 0,
                          display: 'flex',
                          color: 'var(--ink-muted)',
                        }}
                      >
                        <X size={13} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="planner-map-pick-btn"
                      onClick={() => {
                        setRoutePickerOpen(false);
                        setPickingDestOnMap(true);
                      }}
                      title="Elegir destino tocando directamente en el mapa"
                    >
                      <MapPin size={11} /> Mapa
                    </button>
                  </div>

                  <div className="passenger-route-list">
                    {/* Origin suggestions when user is editing custom origin */}
                    {editingOrigin ? (
                      <>
                        <button
                          type="button"
                          className="gov-route-option"
                          onClick={() => {
                            setCustomOrigin(null);
                            setEditingOrigin(false);
                          }}
                        >
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--access)', fontWeight: 700 }}>
                            <Crosshair size={13} /> Usar mi ubicación actual
                          </span>
                        </button>
                        {originMatches.map((orig) => (
                          <button
                            key={orig.id}
                            type="button"
                            className="gov-route-option"
                            onClick={() => {
                              setCustomOrigin(orig);
                              setEditingOrigin(false);
                            }}
                          >
                            <span style={{ minWidth: 0 }}>
                              <strong style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {orig.name}
                              </strong>
                              <small style={{ color: 'var(--ink-muted)', fontSize: 'calc(0.75rem * var(--text-scale, 1))' }}>{orig.zone}</small>
                            </span>
                            <span className="planner-kind-tag">{orig.kind || 'Lugar'}</span>
                          </button>
                        ))}
                      </>
                    ) : !selectedDest ? (
                      <>
                        {/* Recent Destinations Chips */}
                        {!destQuery.trim() && recentDests.length > 0 && (
                          <div className="picker-section-block" style={{ padding: '4px 6px 8px' }}>
                            <div className="picker-section-label" style={{ padding: '2px 2px 5px' }}>
                              <Clock size={11} /> Recientes
                            </div>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                              {recentDests.map((rec) => (
                                <button
                                  key={rec.id}
                                  type="button"
                                  className="recent-dest-chip"
                                  onClick={() => {
                                    setSelectedDest(rec);
                                    setDestQuery(rec.name);
                                  }}
                                >
                                  <MapPin size={10} /> {rec.name}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {geocodingDest && (
                          <div style={{ padding: '5px 8px', fontSize: 'calc(0.75rem * var(--text-scale, 1))', color: 'var(--ink-muted)', fontWeight: 600 }}>
                            Buscando calles y lugares en Culiacán...
                          </div>
                        )}

                        {destinationMatches.length === 0 ? (
                          <div style={{ padding: '14px 10px', fontSize: 'calc(0.75rem * var(--text-scale, 1))', color: 'var(--ink-muted)', textAlign: 'center', lineHeight: 1.4 }}>
                            Sin coincidencias para "{destQuery}". Pruebe otra colonia/calle o use el botón <strong>Mapa</strong> para señalar el punto exacto.
                          </div>
                        ) : (
                          <>
                            {destinationMatches.map((dest) => (
                              <button
                                key={dest.id}
                                type="button"
                                className="gov-route-option"
                                onClick={() => {
                                  setSelectedDest(dest);
                                  setDestQuery(dest.name);
                                }}
                              >
                                <span style={{ minWidth: 0, flex: 1 }}>
                                  <strong style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    {dest.name}
                                  </strong>
                                  <small style={{ color: 'var(--ink-muted)', fontSize: 'calc(0.75rem * var(--text-scale, 1))', display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    {dest.zone}
                                  </small>
                                </span>
                                <span className="planner-kind-tag">{dest.kind || 'Lugar'}</span>
                              </button>
                            ))}
                            {skippedOnlineDest && destQuery.trim().length >= 3 && (
                              <button
                                type="button"
                                className="btn-soft"
                                style={{ width: '100%', marginTop: 4, padding: '6px 10px', fontSize: 'calc(0.75rem * var(--text-scale, 1))' }}
                                onClick={() => setForceOnlineDestSearch(true)}
                              >
                                <Search size={12} /> Buscar más calles y direcciones en línea
                              </button>
                            )}
                          </>
                        )}
                      </>
                    ) : !plannerOriginCoords ? (
                      <div className="planner-info-box">
                        <Crosshair size={15} style={{ flexShrink: 0 }} />
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          <strong>Falta tu punto de salida</strong>
                          <div style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))' }}>
                            Activa el permiso de ubicación GPS o toca <strong>«Desde:»</strong> arriba para escribir desde dónde sales.
                          </div>
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              className="btn-terra"
                              style={{ padding: '6px 10px', fontSize: 'calc(0.75rem * var(--text-scale, 1))' }}
                              onClick={() => onRequestLocation && onRequestLocation()}
                            >
                              <Crosshair size={12} /> Activar GPS
                            </button>
                            <button
                              type="button"
                              className="btn-soft"
                              style={{ padding: '6px 10px', fontSize: 'calc(0.75rem * var(--text-scale, 1))' }}
                              onClick={() => {
                                setEditingOrigin(true);
                                setOriginQuery('');
                              }}
                            >
                              Elegir origen
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : tripPlanResult?.tooClose ? (
                      <div className="planner-info-box ok">
                        <Footprints size={16} style={{ flexShrink: 0 }} />
                        <div>
                          <strong>Te conviene ir caminando</strong>
                          <div style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', marginTop: 2 }}>
                            {selectedDest.name} está a solo <strong>{tripPlanResult.walkMeters} m</strong> (~{tripPlanResult.walkMinutes} min a pie).
                          </div>
                        </div>
                      </div>
                    ) : !tripPlanResult || tripPlanResult.options.length === 0 ? (
                      <div className="planner-info-box">
                        <Navigation size={15} style={{ flexShrink: 0 }} />
                        <div>
                          <strong>
                            {tripPlanResult?.outsideCuliacan
                              ? 'Punto fuera del área de Culiacán'
                              : 'No se pudo trazar el recorrido'}
                          </strong>
                          <div style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', marginTop: 2 }}>
                            {tripPlanResult?.outsideCuliacan
                              ? 'El origen o destino seleccionado está fuera de la zona urbana de Culiacán.'
                              : 'Seleccione un origen y destino válidos dentro de Culiacán.'}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="picker-section-label" style={{ padding: '4px 8px' }}>
                          Cómo llegar a {selectedDest.name} ({tripPlanResult.directDistKm} km):
                        </div>

                        {tripPlanResult.options.map((opt) => {
                          const routeChain = (opt.legs || [opt])
                            .map((l) => l.route.name)
                            .join(' → ');
                          const xfers = opt.transfersCount || 0;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              className={`trip-option-card ${activeTrip?.id === opt.id ? 'selected' : ''}`}
                              onClick={() => handleSelectTripOption(opt)}
                            >
                              <div className="trip-option-top">
                                <div className="trip-option-routes">
                                  {(opt.legs || [{ route: opt.route }]).map((l, i) => (
                                    <span
                                      key={`${opt.id}-dot-${i}`}
                                      className="dot"
                                      style={{ background: l.route.color }}
                                    />
                                  ))}
                                  <strong className="trip-route-title">
                                    {xfers === 0
                                      ? `${opt.route.name} (${opt.route.code})`
                                      : routeChain}
                                  </strong>
                                </div>
                                <span className="trip-total-min tabular">~{opt.totalMinutes} min</span>
                              </div>

                              <div className="trip-option-badges">
                                <span className={`trip-tag ${xfers > 0 ? 'xfer' : 'direct'}`}>
                                  {xfers === 0 ? (
                                    `Directo · ${opt.legLabel}`
                                  ) : (
                                    <>
                                      <Repeat size={10} /> {xfers} {xfers === 1 ? 'transbordo' : 'transbordos'}
                                    </>
                                  )}
                                </span>

                                {opt.nextBusEta !== null ? (
                                  <span className="trip-tag live">
                                    En {opt.nextBusEta} min {opt.hasAccessibleBus ? '· ♿' : ''}
                                  </span>
                                ) : (
                                  <span className="trip-tag muted">
                                    {opt.rideKm} km en bus
                                  </span>
                                )}

                                <span className="trip-tag muted">
                                  <Footprints size={10} /> {opt.totalWalkMeters} m
                                </span>
                              </div>

                              <div className="trip-option-steps">
                                {xfers === 0
                                  ? `Camina ${opt.originWalkMeters} m → Sube en ${opt.boardName} → Baja en ${opt.alightName}`
                                  : `Camina ${opt.originWalkMeters} m → ${routeChain} → Baja en ${opt.alightName}`}
                              </div>
                            </button>
                          );
                        })}
                      </>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {/* Floating 2 km Radius Badge + Real GPS Button */}
        <div
          style={{
            position: 'absolute',
            top: 62,
            left: 10,
            zIndex: 550,
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
          }}
        >
          <button
            type="button"
            onClick={() => onRequestLocation && onRequestLocation()}
            title={
              hasRealGps
                ? 'Centrar mapa en tu ubicación GPS fija'
                : 'Solicitar permiso de ubicación GPS del navegador'
            }
            style={{
              border: `1px solid ${hasRealGps ? 'var(--access)' : 'var(--terra-700)'}`,
              background: 'var(--glass)',
              color: hasRealGps ? 'var(--access)' : 'var(--terra-900)',
              backdropFilter: 'blur(10px)',
              borderRadius: 999,
              padding: '5px 10px',
              fontSize: 'calc(0.75rem * var(--text-scale, 1))',
              fontWeight: 800,
              fontFamily: 'inherit',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
              boxShadow: 'var(--shadow-xs)',
            }}
          >
            <Crosshair size={13} />
            {isAllRoutesMode
              ? `Red completa · ${ROUTES.length} rutas`
              : hasRealGps
              ? `Radio ${PASSENGER_RADIUS_KM} km · ${routeBuses.length} cerca`
              : locationPermission === 'requesting'
              ? 'Ubicando GPS...'
              : 'Activar ubicación'}
          </button>
        </div>

        {/* Floating Map Layer Toggle (Calles / Satélite) */}
        <button
          type="button"
          onClick={() => setMapStyle((s) => (s === 'urban' ? 'satellite' : 'urban'))}
          aria-label="Cambiar estilo de mapa"
          title="Cambiar entre vista de calles y vista satelital"
          style={{
            position: 'absolute',
            top: 62,
            right: 10,
            zIndex: 550,
            border: '1px solid var(--glass-border)',
            background: mapStyle === 'satellite' ? 'var(--terra-800)' : 'var(--glass)',
            color: mapStyle === 'satellite' ? 'var(--on-accent, #ffffff)' : 'var(--ink)',
            backdropFilter: 'blur(10px)',
            borderRadius: 999,
            padding: '5px 10px',
            fontSize: 'calc(0.75rem * var(--text-scale, 1))',
            fontWeight: 700,
            fontFamily: 'inherit',
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            boxShadow: 'var(--shadow-xs)',
          }}
        >
          <Layers size={13} />
          {mapStyle === 'satellite' ? 'Calles' : 'Satélite'}
        </button>

        {/* Aviso visible aunque el panel inferior esté recogido */}
        {(proximityTriggeredMsg || alightTriggeredMsg) && (
          <div className="arrival-toast" role="alert">
            <BellRing size={18} aria-hidden="true" />
            <span>{alightTriggeredMsg || proximityTriggeredMsg}</span>
            <button
              type="button"
              onClick={() => {
                setProximityTriggeredMsg('');
                setAlightTriggeredMsg('');
              }}
              aria-label="Cerrar aviso"
            >
              <X size={16} />
            </button>
          </div>
        )}

        {/* Draggable Bottom Sheet */}
        <DraggableSheet
          collapsedHeight={104}
          expandedHeight={438}
          peekSummary={peekSummary}
          midHeight={SHEET_MID_HEIGHT}
          onHeightChange={setSheetHeight}
          resetScrollKey={activeRouteKey}
        >
          {/* Prominent "¿A dónde vas?" Direct Trigger OR Complete Turn-by-Turn Active Trip Card */}
          {activeTrip ? (
            <div className="active-trip-card" aria-live="polite">
              <div className="active-trip-head">
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', fontWeight: 800, color: 'var(--terra-900)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    {activeTrip.transfersCount === 0
                      ? 'Guía directa · Puerta a puerta'
                      : `Guía completa · ${activeTrip.transfersCount} ${
                          activeTrip.transfersCount === 1 ? 'transbordo' : 'transbordos'
                        }`}
                    {loadingTripDetails ? ' · Trazando calles...' : ''}
                  </div>
                  <div style={{ fontWeight: 800, fontSize: 'calc(0.86rem * var(--text-scale, 1))', color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {activeTrip.destName}
                  </div>
                  <div style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', color: 'var(--ink-muted)', marginTop: 1 }} className="tabular">
                    {activeTrip.rideKm} km en bus · {activeTrip.totalWalkMeters} m caminando · Toca un paso para verlo
                  </div>
                </div>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                  <span className="pill-badge ok tabular">~{activeTrip.totalMinutes} min</span>
                  <button
                    type="button"
                    className="planner-mini-action"
                    onClick={clearActiveTrip}
                    aria-label="Cerrar guía de viaje"
                    title="Cerrar viaje"
                  >
                    <X size={13} />
                  </button>
                </div>
              </div>

              {/* Complete Turn-by-Turn Interactive Timeline (Walk -> Board -> Ride -> [Transfer] -> Alight -> Walk -> Arrive) */}
              <div className="trip-timeline">
                {/* Step 0: Initial Walk to Boarding Corner */}
                {activeTrip.walks?.[0] && (
                  <button
                    type="button"
                    className="trip-timeline-step walk"
                    onClick={() => focusCornerOnMap(activeTrip.walks[0].toCoords)}
                  >
                    <span className="trip-step-num walk">🚶</span>
                    <span className="trip-step-copy">
                      {activeTrip.walks[0].meters <= 15 ? (
                        <>
                          <strong>Ya estás en el punto de abordaje</strong>{' '}
                          ({activeTrip.legs?.[0]?.boardName || activeTrip.boardName})
                        </>
                      ) : (
                        <>
                          <strong>
                            Camina {activeTrip.walks[0].meters} m (
                            {Math.max(1, activeTrip.walks[0].minutes || 1)} min)
                          </strong>
                          {activeTrip.walks[0].streetSummary
                            ? ` por ${activeTrip.walks[0].streetSummary}`
                            : ''}{' '}
                          hacia{' '}
                          <strong>{activeTrip.legs?.[0]?.boardName || activeTrip.boardName}</strong>
                        </>
                      )}
                    </span>
                  </button>
                )}

                {/* Bus Legs + Transfers */}
                {(activeTrip.legs || []).map((leg, idx) => {
                  const isLast = idx === (activeTrip.legs?.length || 1) - 1;
                  const xferWalk = !isLast ? activeTrip.walks?.[idx + 1] : null;
                  const nextLeg = !isLast ? activeTrip.legs?.[idx + 1] : null;

                  return (
                    <React.Fragment key={`tl-leg-${idx}`}>
                      <button
                        type="button"
                        className="trip-timeline-step bus"
                        onClick={() => focusCornerOnMap(leg.boardCoords, leg.route.id)}
                      >
                        <span
                          className="trip-step-num"
                          style={{ background: leg.route.color }}
                        >
                          {idx + 1}
                        </span>
                        <span className="trip-step-copy">
                          <strong>
                            Sube a {leg.route.name} ({leg.route.code})
                          </strong>{' '}
                          <span className="trip-step-meta">
                            · {leg.legLabel} · {leg.rideKm} km (~{leg.rideMinutes} min)
                            {leg.nextBusEta !== null ? ` · En ${leg.nextBusEta} min` : ''}
                          </span>
                          <small>Aborda en: {leg.boardName}</small>
                        </span>
                      </button>

                      {!isLast && nextLeg ? (
                        <button
                          type="button"
                          className="trip-timeline-step xfer"
                          onClick={() => focusCornerOnMap(leg.alightCoords, nextLeg.route.id)}
                        >
                          <span className="trip-step-num xfer">⇄</span>
                          <span className="trip-step-copy">
                            <strong>Baja en {leg.alightName}</strong> y transborda a{' '}
                            <strong>{nextLeg.route.name}</strong>
                            <small>
                              {(xferWalk?.meters ?? 0) <= 15
                                ? 'Transbordo en la misma esquina'
                                : `Camina ${xferWalk.meters} m (${Math.max(
                                    1,
                                    xferWalk.minutes || 1
                                  )} min)${
                                    xferWalk.streetSummary ? ` por ${xferWalk.streetSummary}` : ''
                                  }`}
                            </small>
                          </span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="trip-timeline-step alight"
                          onClick={() => focusCornerOnMap(leg.alightCoords)}
                        >
                          <span className="trip-step-num end">B</span>
                          <span className="trip-step-copy">
                            <strong>Baja en {leg.alightName}</strong>
                            <small>Punto de descenso más cercano a tu destino</small>
                          </span>
                        </button>
                      )}
                    </React.Fragment>
                  );
                })}

                {/* Final Walk to Exact Destination */}
                {activeTrip.walks && activeTrip.walks.length > 0 && (() => {
                  const lastWalk = activeTrip.walks[activeTrip.walks.length - 1];
                  return (
                    <button
                      type="button"
                      className="trip-timeline-step arrive"
                      onClick={() => focusCornerOnMap(activeTrip.destCoords)}
                    >
                      <span className="trip-step-num dest">★</span>
                      <span className="trip-step-copy">
                        {lastWalk.meters <= 15 ? (
                          <>
                            <strong>Llegas directo</strong> a <strong>{activeTrip.destName}</strong>{' '}
                            (a pocos pasos)
                          </>
                        ) : (
                          <>
                            <strong>
                              Camina {lastWalk.meters} m ({Math.max(1, lastWalk.minutes || 1)} min)
                            </strong>
                            {lastWalk.streetSummary ? ` por ${lastWalk.streetSummary}` : ''} hasta{' '}
                            <strong>{activeTrip.destName}</strong>
                          </>
                        )}
                      </span>
                    </button>
                  );
                })()}
              </div>

              {alightTriggeredMsg && (
                <div className="alight-alert-banner" role="status">
                  <BellRing size={14} style={{ flexShrink: 0 }} />
                  {alightTriggeredMsg}
                </div>
              )}

              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className={alightAlertOn ? 'btn-terra' : 'btn-soft'}
                  style={{ flex: 1, padding: '7px 10px', fontSize: 'calc(0.75rem * var(--text-scale, 1))' }}
                  onClick={() => setAlightAlertOn((v) => !v)}
                  aria-pressed={alightAlertOn}
                >
                  {alightAlertOn ? <BellRing size={13} /> : <Bell size={13} />}
                  {alightAlertOn ? 'Aviso de bajada activo' : 'Avísame antes de bajar'}
                </button>
                <button
                  type="button"
                  className="btn-soft"
                  style={{ padding: '7px 10px', fontSize: 'calc(0.75rem * var(--text-scale, 1))' }}
                  onClick={openDestinationPlanner}
                >
                  Cambiar
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="where-to-quick-bar"
              onClick={openDestinationPlanner}
              aria-label="Abrir planificador de viaje ¿A dónde vas?"
            >
              <span className="where-to-icon">
                <Navigation size={14} />
              </span>
              <span className="where-to-text">
                <strong>¿A dónde vas?</strong>
                <small>Busca plaza, colonia, calle o toca el mapa</small>
              </span>
              <ArrowRight size={15} color="var(--terra-900)" style={{ flexShrink: 0 }} />
            </button>
          )}

          {!isAllRoutesMode && (
            <NotifyArrivalButton
              distanceKm={routeDistanceKm}
              permission={locationPermission}
              active={proximityAlertOn}
              noUnits={allRouteBuses.length === 0}
              onToggle={toggleProximityAlert}
              onRequestLocation={() => onRequestLocation && onRequestLocation()}
            />
          )}

          {/* Fixed Real GPS Location Status Bar */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              padding: '7px 10px',
              borderRadius: 12,
              background: hasRealGps ? 'var(--white)' : 'var(--terra-50)',
              border: `1px solid ${hasRealGps ? 'var(--glass-border)' : 'var(--terra-200)'}`,
            }}
          >
            <Crosshair
              size={15}
              color={hasRealGps ? 'var(--access)' : 'var(--accent-text, var(--terra-800))'}
              style={{ flexShrink: 0 }}
            />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div
                style={{
                  fontSize: 'calc(0.75rem * var(--text-scale, 1))',
                  fontWeight: 800,
                  color: 'var(--ink)',
                }}
              >
                {gpsSummaryText}
              </div>
              {!hasRealGps && locationPermission === 'denied' && (
                <div style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', color: 'var(--ink-muted)', lineHeight: 1.3 }}>
                  Permite la ubicación en tu navegador para fijar tu posición y radio de 2 km.
                </div>
              )}
              {!hasRealGps && locationPermission === 'outside' && (
                <div style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', color: 'var(--ink-muted)', lineHeight: 1.3 }}>
                  Tu GPS actual está fuera de Culiacán · Mostrando red oficial.
                </div>
              )}
              {offlineMapState?.status === 'downloading' && (
                <div style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', color: 'var(--ink-muted)', lineHeight: 1.3 }}>
                  Descargando mapa local de Culiacán ({offlineMapState.percent}%)...
                </div>
              )}
              {offlineMapState?.status === 'ready' && (
                <div style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', color: 'var(--ok)', fontWeight: 700, lineHeight: 1.3 }}>
                  Mapa local de Culiacán guardado
                </div>
              )}
            </div>
            {hasRealGps && (
            <button
              type="button"
              className={hasRealGps ? 'btn-soft' : 'btn-terra'}
              style={
                hasRealGps
                  ? {
                      padding: '5px 9px',
                      fontSize: 'calc(0.75rem * var(--text-scale, 1))',
                      fontWeight: 700,
                      whiteSpace: 'nowrap',
                      flexShrink: 0,
                    }
                  : { padding: '5px 9px', fontSize: 'calc(0.75rem * var(--text-scale, 1))', whiteSpace: 'nowrap', flexShrink: 0 }
              }
              onClick={() => onRequestLocation && onRequestLocation()}
              title={hasRealGps ? 'Centrar mapa en mi ubicación GPS' : 'Permitir acceso a ubicación GPS'}
            >
              {hasRealGps ? 'Centrar' : 'Activar GPS'}
            </button>
            )}
          </div>

          {isAllRoutesMode ? (
            <>
              {/* Network Overview Card (All 47 Routes visible, NO bus pins) */}
              <div
                className="hotspot-card"
                aria-live="polite"
                style={{
                  background: 'var(--terra-50)',
                  borderColor: 'var(--terra-200)',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                  <span style={{ fontWeight: 800, fontSize: 'calc(0.84rem * var(--text-scale, 1))', color: 'var(--terra-900)' }}>
                    Red completa de Culiacán ({ROUTES.length} rutas)
                  </span>
                </div>
                <span style={{ color: 'var(--ink-soft)', fontSize: 'calc(0.75rem * var(--text-scale, 1))', lineHeight: 1.4 }}>
                  Toca cualquier línea en el mapa o selecciona una ruta para ver camiones en vivo, tiempos de llegada y solicitar rampa.
                </span>

                {nearbyRoutesData.items.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    <span
                      style={{
                        fontSize: 'calc(0.75rem * var(--text-scale, 1))',
                        fontWeight: 800,
                        color: 'var(--ink-muted)',
                        textTransform: 'uppercase',
                        letterSpacing: '0.04em',
                      }}
                    >
                      Rutas cerca de tu ubicación:
                    </span>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                      {nearbyRoutesData.items.slice(0, 4).map(({ route: nr }) => (
                        <button
                          key={nr.id}
                          type="button"
                          className="btn-soft"
                          style={{
                            padding: '5px 9px',
                            fontSize: 'calc(0.75rem * var(--text-scale, 1))',
                            borderRadius: 999,
                            gap: 5,
                          }}
                          onClick={() => onSelectRoute(nr.id)}
                        >
                          <span className="dot" style={{ background: nr.color, width: 7, height: 7 }} />
                          {nr.name}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {remappedRoutes.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                    <span
                      style={{
                        fontSize: 'calc(0.75rem * var(--text-scale, 1))',
                        fontWeight: 800,
                        color: 'var(--access)',
                        textTransform: 'uppercase',
                        letterSpacing: '0.04em',
                      }}
                    >
                      Rutas con trazo actualizado:
                    </span>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                      {remappedRoutes.slice(0, 6).map((rr) => (
                        <button
                          key={`upd-${rr.id}`}
                          type="button"
                          className="btn-soft"
                          style={{
                            padding: '5px 9px',
                            fontSize: 'calc(0.75rem * var(--text-scale, 1))',
                            borderRadius: 999,
                            gap: 5,
                            borderColor: 'var(--access)',
                          }}
                          onClick={() => onSelectRoute(rr.id)}
                        >
                          <span className="dot" style={{ background: rr.color, width: 7, height: 7 }} />
                          {rr.name} ({rr.code})
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {waitingError && (
                <div className="form-error-msg" role="alert">
                  {waitingError}
                </div>
              )}

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 'auto' }}>
                <button
                  type="button"
                  className="btn-terra"
                  style={{ width: '100%' }}
                  onClick={() => {
                    setPickerTab('routes');
                    setRoutePickerOpen(true);
                  }}
                >
                  <Search size={16} /> Seleccionar ruta (A–Z)
                </button>

                <button type="button" className="btn-soft" style={{ width: '100%' }} onClick={handleWaiting}>
                  {waitingSent ? (
                    <>
                      <CheckCircle2 size={16} color="var(--ok)" /> Parada registrada en Mapa de Calor
                    </>
                  ) : (
                    <>
                      <MapPin size={16} /> Estoy esperando aquí (+Demanda)
                    </>
                  )}
                </button>
              </div>
            </>
          ) : (
            <>

          {/* Hero Next Bus ETA within 2 km OR Clear Nearest-Outside-Radius Notice */}
          {nextBus ? (
            <div className="eta-hero" aria-live="polite">
              <div>
                <div style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', opacity: 0.85, fontWeight: 700, letterSpacing: '0.04em' }}>
                  PRÓXIMO EN {PASSENGER_RADIUS_KM} KM · {nextBus.unitCode}
                </div>
                <div style={{ fontSize: 'calc(0.96rem * var(--text-scale, 1))', fontWeight: 800, marginTop: 2 }}>
                  {activeRoute.name} ({activeRoute.code})
                </div>
                <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
                  <span
                    className="tabular"
                    style={{
                      background: 'rgba(255,255,255,0.22)',
                      padding: '3px 8px',
                      borderRadius: 999,
                      fontSize: 'calc(0.75rem * var(--text-scale, 1))',
                      fontWeight: 700,
                    }}
                  >
                    {nextBus.approaching && isArriving(nextBus.streetDistKm) ? 'Llegando' : `a ${kmText(nextBus.streetDistKm)} · ${nextBus.approaching ? 'Acercándose' : 'En retorno'}`}
                  </span>
                  {positionAge(nextBus.lastGpsMs) && (
                    <span className="position-age">Posición {positionAge(nextBus.lastGpsMs)}</span>
                  )}
                  {nextBus.accessible && (
                    <span
                      style={{
                        background: 'rgba(255,255,255,0.2)',
                        padding: '3px 8px',
                        borderRadius: 999,
                        fontSize: 'calc(0.75rem * var(--text-scale, 1))',
                        fontWeight: 700,
                      }}
                    >
                      ♿ Rampa
                    </span>
                  )}
                  {nextBus.hasAc && (
                    <span
                      style={{
                        background: 'rgba(255,255,255,0.2)',
                        padding: '3px 8px',
                        borderRadius: 999,
                        fontSize: 'calc(0.75rem * var(--text-scale, 1))',
                        fontWeight: 700,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                      }}
                    >
                      <Snowflake size={11} aria-hidden="true" /> Con aire
                    </span>
                  )}
                  {activeRoute?.isRemapped && (
                    <span
                      style={{
                        background: 'rgba(255,255,255,0.2)',
                        padding: '3px 8px',
                        borderRadius: 999,
                        fontSize: 'calc(0.75rem * var(--text-scale, 1))',
                        fontWeight: 700,
                      }}
                    >
                      Trazo actualizado · {activeRoute.kmIda} km
                    </span>
                  )}
                  {nextBus.isSimulated && (
                    <span
                      style={{
                        background: 'rgba(255,255,255,0.16)',
                        padding: '3px 8px',
                        borderRadius: 999,
                        fontSize: 'calc(0.75rem * var(--text-scale, 1))',
                        fontWeight: 700,
                      }}
                    >
                      {nextBus.occupancy}% lleno
                    </span>
                  )}
                </div>
              </div>

              <div style={{ textAlign: 'right' }}>
                <div className="eta-big-time tabular">{nextBus.eta}</div>
                <div style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', fontWeight: 700, opacity: 0.88 }}>{minutesWord(nextBus.eta)}</div>
              </div>
            </div>
          ) : (
            <div
              className="hotspot-card"
              aria-live="polite"
              style={{
                background: 'var(--terra-50)',
                borderColor: 'var(--terra-200)',
                gap: 6,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                <span style={{ fontWeight: 800, fontSize: 'calc(0.82rem * var(--text-scale, 1))', color: 'var(--terra-900)' }}>
                  {!hasRealGps
                    ? allRouteBuses.length > 0
                      ? `${allRouteBuses.length} ${
                          allRouteBuses.length === 1 ? 'unidad activa' : 'unidades activas'
                        } en ${activeRoute.name}`
                      : `Sin unidades activas en ${activeRoute.name}`
                    : `No hay unidades en un radio de ${PASSENGER_RADIUS_KM} km`}
                </span>
                {activeRoute?.isRemapped && (
                  <span className="pill-badge access" style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', flexShrink: 0 }}>
                    Trazo actualizado
                  </span>
                )}
              </div>
              {!hasRealGps ? (
                <span style={{ color: 'var(--ink-muted)', fontSize: 'calc(0.75rem * var(--text-scale, 1))', lineHeight: 1.35 }}>
                  Activa tu permiso de ubicación GPS para calcular la distancia real, el radio de {PASSENGER_RADIUS_KM} km y los minutos exactos de llegada.
                </span>
              ) : closestOutsideBus ? (
                <div
                  style={{
                    fontSize: 'calc(0.75rem * var(--text-scale, 1))',
                    color: 'var(--ink)',
                    lineHeight: 1.4,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <span className="tabular">
                    La unidad más cercana (<strong>{closestOutsideBus.unitCode}</strong>) está a{' '}
                    <strong>{kmText(closestOutsideBus.streetDistKm)}</strong> y llegará en{' '}
                    <strong>{closestOutsideBus.eta} min</strong> aproximadamente.
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span className="pill-badge warn">
                      <Clock size={11} /> {closestOutsideBus.eta} min · {kmText(closestOutsideBus.streetDistKm)}
                    </span>
                    {closestOutsideBus.accessible && (
                      <span className="pill-badge access">♿ Con rampa</span>
                    )}
                    {closestOutsideBus.hasAc && (
                      <span className="pill-badge access">
                        <Snowflake size={11} aria-hidden="true" /> Con aire
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                <span style={{ color: 'var(--ink-muted)', fontSize: 'calc(0.75rem * var(--text-scale, 1))', lineHeight: 1.35 }}>
                  Sin unidades activas en {activeRoute.name} ({activeRoute.code}).
                  {activeRoute.schedule ? ` Horario oficial: ${activeRoute.schedule}.` : ''}
                </span>
              )}
            </div>
          )}

          {/* Confirmation Banner when Driver Confirms Ramp */}
          {rampConfirmedMsg && (
            <div
              style={{
                background: 'var(--ok-soft)',
                color: 'var(--ok)',
                borderRadius: 12,
                padding: '9px 12px',
                fontSize: 'calc(0.75rem * var(--text-scale, 1))',
                fontWeight: 700,
                display: 'flex',
                alignItems: 'center',
                gap: 7,
              }}
              role="status"
            >
              <CheckCircle2 size={16} style={{ flexShrink: 0 }} />
              {rampConfirmedMsg}
            </div>
          )}

          {/* Secondary Upcoming Bus + Accessible Filter */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '8px 11px',
              borderRadius: 12,
              background: 'var(--terra-50)',
              border: '1px solid var(--glass-border)',
              fontSize: 'calc(0.75rem * var(--text-scale, 1))',
            }}
          >
            <span style={{ color: 'var(--ink-soft)', fontWeight: 600 }} className="tabular">
              Siguiente:{' '}
              <strong>
                {followingBus
                  ? followingBus.streetDistKm !== null
                    ? `${followingBus.unitCode} · a ${kmText(followingBus.streetDistKm)}`
                    : `${followingBus.unitCode} · en ruta`
                  : 'Sin unidad en ruta'}
              </strong>
            </span>
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                fontWeight: 700,
                color: 'var(--access)',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={onlyAccessible}
                onChange={(e) => setOnlyAccessible(e.target.checked)}
                style={{ accentColor: '#0a58ca' }}
              />
              Solo ♿
            </label>
          </div>

          {waitingError && (
            <div className="form-error-msg" role="alert">
              {waitingError}
            </div>
          )}

          {/* Two Primary Actions */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 'auto' }}>
            <button
              type="button"
              className="btn-access"
              onClick={handleRampRequest}
              disabled={!rampTargetBus || rampSending || rampWaiting}
              aria-live="polite"
              style={!rampTargetBus && !rampWaiting ? { opacity: 0.55, cursor: 'not-allowed' } : undefined}
            >
              {rampWaiting ? <Clock size={18} /> : <Accessibility size={18} />}
              {rampSending
                ? 'Enviando solicitud…'
                : rampWaiting
                ? 'Enviada · esperando al chofer'
                : !rampTargetBus && allRouteBuses.length > 0
                ? 'Sin unidades con rampa en esta ruta'
                : 'Solicitar rampa al chofer'}
            </button>

            <button type="button" className="btn-soft" style={{ width: '100%' }} onClick={handleWaiting}>
              {waitingSent ? (
                <>
                  <CheckCircle2 size={16} color="var(--ok)" /> Parada registrada en Mapa de Calor
                </>
              ) : (
                <>
                  <MapPin size={16} /> Estoy esperando aquí (+Demanda)
                </>
              )}
            </button>
          </div>
            </>
          )}
        </DraggableSheet>
      </div>
    </div>
  );
}
