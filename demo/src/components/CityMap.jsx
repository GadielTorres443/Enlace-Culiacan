import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import {
  CULIACAN_CENTER,
  ROUTES,
  getBusCoords,
  getDistanceKm,
  stopMatchesRoute,
} from '../data/culiacanRoutes';
import { getSegmentMidpoint } from '../utils/routeEditorMath';
import { prefersReducedMotion } from '../utils/motion';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const TILE_LAYERS = {
  urban: {
    label: 'Urbano',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Esri · Red Oficial 47 Rutas GTFS Sinaloa / Mapasin · Enlace Culiacán',
    maxZoom: 18,
  },
  osm: {
    label: 'Calles',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap · 47 Rutas GTFS Sinaloa / Mapasin · Enlace Culiacán',
    maxZoom: 19,
  },
  satellite: {
    label: 'Satélite',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Imagery &copy; Esri · 47 Rutas GTFS Sinaloa / Mapasin · Enlace Culiacán',
    maxZoom: 18,
  },
};

import { kmText, positionAge } from '../utils/format';

export default function CityMap({
  buses,
  selectedRouteId = 'all',
  focusRouteIds = null, // con 'all': solo estas rutas se destacan y el resto se atenúa
  onSelectRoute,
  showHeatmap = false,
  hotspots = [],
  officialStops = [],
  onSelectBus,
  activeBusId,
  passengerLocation = null,
  recenterTick = 0,
  radiusKm = null,
  tripPlan = null,
  focusStepCoords = null,
  onMapClickLocation = null,
  mini = false,
  bottomInset = 0,
  mapStyle = 'urban',
  routesVersion = 0,
  routeEditor = null,
  detours = [],
  detourEditor = null,
  highlightDirection = null,
  className = 'gov-map-full',
}) {
  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const tileLayerRef = useRef(null);
  const routeLayerRef = useRef(null);
  const editLayerRef = useRef(null);
  const detourLayerRef = useRef(null);
  const detourEditLayerRef = useRef(null);
  const busLayerRef = useRef(null);
  const hotspotLayerRef = useRef(null);
  const officialStopLayerRef = useRef(null);
  const passengerLayerRef = useRef(null);
  const tripLayerRef = useRef(null);
  const mapClickCbRef = useRef(onMapClickLocation);
  const selectRouteCbRef = useRef(onSelectRoute);
  const routeEditorCbRef = useRef(routeEditor);
  const detourEditorCbRef = useRef(detourEditor);
  const hasPassengerLocRef = useRef(Boolean(passengerLocation));
  const bottomInsetRef = useRef(bottomInset);
  const prevRouteIdRef = useRef(selectedRouteId);
  const prevTripIdRef = useRef(null);
  const prevEditRouteIdRef = useRef(null);
  const hasAutoCenteredGpsRef = useRef(false);
  const prevRecenterTickRef = useRef(recenterTick);
  const prevActiveBusKeyRef = useRef('');

  useEffect(() => {
    mapClickCbRef.current = onMapClickLocation;
  }, [onMapClickLocation]);

  useEffect(() => {
    selectRouteCbRef.current = onSelectRoute;
  }, [onSelectRoute]);

  useEffect(() => {
    routeEditorCbRef.current = routeEditor;
  }, [routeEditor]);

  useEffect(() => {
    detourEditorCbRef.current = detourEditor;
  }, [detourEditor]);

  useEffect(() => {
    hasPassengerLocRef.current = Boolean(passengerLocation);
  }, [passengerLocation]);

  useEffect(() => {
    // Al subir o bajar el panel, lo que estaba centrado sigue en el centro de la parte visible del mapa
    const shift = (bottomInset - bottomInsetRef.current) / 2;
    bottomInsetRef.current = bottomInset;
    if (mini && shift && mapRef.current) {
      mapRef.current.panBy([0, shift], { animate: !prefersReducedMotion(), duration: 0.28 });
    }
  }, [bottomInset, mini]);

  // Initialize Leaflet map
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: passengerLocation || CULIACAN_CENTER,
      zoom: 12,
      zoomControl: !mini,
      attributionControl: !mini,
      zoomAnimation: !prefersReducedMotion(),
      fadeAnimation: !prefersReducedMotion(),
      markerZoomAnimation: !prefersReducedMotion(),
      inertia: !prefersReducedMotion(),
    });

    if (!mini && map.zoomControl) {
      map.zoomControl.setPosition('topleft');
    }

    routeLayerRef.current = L.layerGroup().addTo(map);
    detourLayerRef.current = L.layerGroup().addTo(map);
    hotspotLayerRef.current = L.layerGroup().addTo(map);
    officialStopLayerRef.current = L.layerGroup().addTo(map);
    tripLayerRef.current = L.layerGroup().addTo(map);
    editLayerRef.current = L.layerGroup().addTo(map);
    detourEditLayerRef.current = L.layerGroup().addTo(map);
    passengerLayerRef.current = L.layerGroup().addTo(map);
    busLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    map.on('click', (e) => {
      const coords = [
        Number(e.latlng.lat.toFixed(5)),
        Number(e.latlng.lng.toFixed(5)),
      ];
      if (detourEditorCbRef.current?.onMapClick) {
        detourEditorCbRef.current.onMapClick(coords);
        return;
      }
      if (routeEditorCbRef.current?.onMapClickAdd && routeEditorCbRef.current.tool === 'add') {
        routeEditorCbRef.current.onMapClickAdd(coords);
        return;
      }
      if (mapClickCbRef.current) {
        mapClickCbRef.current(coords);
      }
    });

    const timer = setTimeout(() => {
      if (mapRef.current) mapRef.current.invalidateSize();
    }, 150);

    return () => {
      clearTimeout(timer);
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      routeLayerRef.current = null;
      editLayerRef.current = null;
      detourLayerRef.current = null;
      detourEditLayerRef.current = null;
      hotspotLayerRef.current = null;
      officialStopLayerRef.current = null;
      tripLayerRef.current = null;
      passengerLayerRef.current = null;
      busLayerRef.current = null;
    };
  }, [mini]);

  // Manage tile layer cleanly; Pasajero & Operador (mini=true) automatically use low-data tile buffering
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
      tileLayerRef.current = null;
    }
    const cfg = TILE_LAYERS[mapStyle] || TILE_LAYERS.urban;
    tileLayerRef.current = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: cfg.maxZoom,
      ...(mini
        ? {
            keepBuffer: 1,
            updateWhenIdle: true,
            updateWhenZooming: false,
            detectRetina: false,
          }
        : {}),
    }).addTo(map);
  }, [mapStyle, mini]);

  // Draw official GTFS routes (re-runs when selectedRouteId, mini, active editor target, or live routeOverrides version changes)
  const editingRouteId = routeEditor?.routeId || null;
  const focusKey = focusRouteIds ? focusRouteIds.join(',') : null;
  const highlightDir = highlightDirection === 'vuelta' ? 'vuelta' : 'ida';
  useEffect(() => {
    const layer = routeLayerRef.current;
    if (!layer || !mapRef.current) return;
    layer.clearLayers();
    const focus = focusKey === null ? null : new Set(focusKey.split(',').filter(Boolean));

    const showingAll = selectedRouteId === 'all';
    const visibleRoutes = (showingAll
      ? ROUTES
      : ROUTES.filter((r) => r.id === selectedRouteId)
    ).filter((r) => r.id !== editingRouteId);
    // Las rutas destacadas se dibujan al final para quedar encima
    if (showingAll && focus) visibleRoutes.sort((a, b) => focus.has(a.id) - focus.has(b.id));

    visibleRoutes.forEach((route) => {
      const idaCoords = route.ida || route.waypoints;
      const vueltaCoords = route.vuelta || [];
      const safeName = escapeHtml(route.officialName);
      const safeZone = escapeHtml(route.zone);
      const safeSched = escapeHtml(route.schedule);
      const updatedTag = route.isRemapped ? ' · Trazo actualizado' : '';

      if (!showingAll) {
        // El sentido elegido se resalta (línea llena con borde blanco); el otro va rayado
        const hasVuelta = vueltaCoords.length > 1;
        const mainIsVuelta = highlightDir === 'vuelta' && hasVuelta;
        const mainCoords = mainIsVuelta ? vueltaCoords : idaCoords;
        const otherCoords = mainIsVuelta ? idaCoords : hasVuelta ? vueltaCoords : [];
        const tip = (label) => `<strong>${safeName}</strong> (${label})${updatedTag}<br/>${safeZone} · ${safeSched}`;

        if (otherCoords.length > 1) {
          L.polyline(otherCoords, {
            color: route.color,
            weight: 3.4,
            opacity: 0.78,
            dashArray: '8 6',
          })
            .bindTooltip(tip(mainIsVuelta ? 'Ida' : 'Vuelta'), { sticky: true })
            .addTo(layer);
        }

        L.polyline(mainCoords, {
          color: '#ffffff',
          weight: 7.5,
          opacity: 0.82,
        }).addTo(layer);

        L.polyline(mainCoords, {
          color: route.color,
          weight: 4.5,
          opacity: 0.96,
        })
          .bindTooltip(tip(mainIsVuelta ? 'Vuelta' : 'Ida'), { sticky: true })
          .addTo(layer);

        route.stops.forEach((stop) => {
          L.circleMarker(stop.coords, {
            radius: mini ? 4.5 : 6.5,
            fillColor: '#ffffff',
            color: route.color,
            weight: 2.5,
            fillOpacity: 1,
          })
            .bindPopup(
              `<strong>${escapeHtml(stop.name)}</strong><br/>${safeName}<br/>${
                stop.accessible ? '♿ Parada accesible' : 'Parada por adecuar'
              }`
            )
            .addTo(layer);
        });
      } else {
        const isFocus = Boolean(focus && focus.has(route.id));
        const dimmed = Boolean(focus) && !isFocus;
        if (isFocus) {
          L.polyline(idaCoords, { color: '#ffffff', weight: 8, opacity: 0.92, interactive: false }).addTo(layer);
        }
        const line = L.polyline(idaCoords, {
          color: route.color,
          weight: isFocus ? 4.5 : dimmed ? 1.6 : route.isRemapped ? 3.2 : 2.3,
          opacity: isFocus ? 1 : dimmed ? 0.22 : route.isRemapped ? 0.9 : 0.65,
        })
          .bindTooltip(
            `<strong>${safeName}</strong>${updatedTag}<br/>${safeZone} · Clic para enfocar`,
            { sticky: true }
          )
          .addTo(layer);

        line.on('click', (ev) => {
          if (selectRouteCbRef.current) {
            L.DomEvent.stopPropagation(ev);
            selectRouteCbRef.current(route.id);
          }
        });
      }
    });

    if (mapRef.current && !editingRouteId) {
      if (!showingAll && visibleRoutes[0] && !hasPassengerLocRef.current) {
        const bounds = L.latLngBounds(visibleRoutes[0].waypoints);
        mapRef.current.fitBounds(bounds, {
          // Arriba van dos filas de controles; con el panel subido se reserva un mínimo de mapa
          paddingTopLeft: mini ? [20, 116] : [70, 70],
          paddingBottomRight: mini
            ? [20, Math.max(20, Math.min(bottomInsetRef.current + 20, mapRef.current.getSize().y - 236))]
            : [70, 70],
          maxZoom: 14,
        });
      } else if (showingAll && prevRouteIdRef.current !== 'all') {
        if (mini) {
          const map = mapRef.current;
          const targetPt = map.project(CULIACAN_CENTER, 12);
          const offsetCenter = map.unproject(
            [targetPt.x, targetPt.y + bottomInsetRef.current / 2 - 20],
            12
          );
          map.setView(offsetCenter, 12, { animate: !prefersReducedMotion() });
        } else {
          mapRef.current.setView(CULIACAN_CENTER, 12, { animate: !prefersReducedMotion() });
        }
      }
    }
    prevRouteIdRef.current = selectedRouteId;
  }, [selectedRouteId, mini, routesVersion, editingRouteId, focusKey, highlightDir]);

  // Desvíos en vigor: el tramo cerrado en rojo y, con una ruta elegida, el trayecto alterno (morado, rayado)
  useEffect(() => {
    const layer = detourLayerRef.current;
    if (!layer || !mapRef.current) return;
    layer.clearLayers();
    const showingAll = selectedRouteId === 'all';
    (detours || []).forEach((d) => {
      if (d.status !== 'active' || (!showingAll && d.routeId !== selectedRouteId)) return;
      if (!Array.isArray(d.closed) || d.closed.length < 2) return;
      const route = ROUTES.find((r) => r.id === d.routeId);
      const routeName = escapeHtml(route?.name || 'Ruta');
      const reason = escapeHtml(d.reason);
      const dirLabel = d.direction === 'vuelta' ? 'Vuelta' : 'Ida';

      L.polyline(d.closed, { color: '#ffffff', weight: showingAll ? 7 : 9, opacity: 0.95, interactive: false }).addTo(layer);
      L.polyline(d.closed, { color: '#dc2626', weight: showingAll ? 4 : 5.5, opacity: 1 })
        .bindTooltip(`<strong>⛔ Tramo cerrado · ${routeName}</strong> (${dirLabel})<br/>${reason}`, { sticky: true })
        .addTo(layer);
      if (showingAll) return;

      const mid = getSegmentMidpoint(d.closed);
      if (mid) {
        L.marker(mid, {
          icon: L.divIcon({ className: '', html: '<div class="detour-pin closed" aria-hidden="true">✕</div>', iconSize: [24, 24], iconAnchor: [12, 12] }),
          zIndexOffset: 700,
        })
          .bindTooltip(`<strong>Tramo cerrado</strong><br/>${reason}`, { direction: 'top', offset: [0, -10] })
          .addTo(layer);
      }
      if (Array.isArray(d.detour) && d.detour.length >= 2) {
        L.polyline(d.detour, { color: '#ffffff', weight: 8.5, opacity: 0.9, interactive: false }).addTo(layer);
        L.polyline(d.detour, { color: '#7c3aed', weight: 5, opacity: 1, dashArray: '10 7' })
          .bindTooltip(`<strong>↪ Desvío · ${routeName}</strong> (${dirLabel})<br/>Tome este trayecto mientras dure el cierre`, { sticky: true })
          .addTo(layer);
        const dMid = getSegmentMidpoint(d.detour);
        if (dMid) {
          L.marker(dMid, {
            icon: L.divIcon({ className: '', html: '<div class="detour-pin alt" aria-hidden="true">↪</div>', iconSize: [24, 24], iconAnchor: [12, 12] }),
            zIndexOffset: 700,
          })
            .bindTooltip('<strong>Desvío</strong><br/>Trayecto alterno', { direction: 'top', offset: [0, -10] })
            .addTo(layer);
        }
      }
    });
  }, [detours, selectedRouteId, routesVersion, mini]);

  // Editor de desvíos del administrador: tramo cerrado, puntos del trayecto alterno y su trazo por calles
  useEffect(() => {
    const layer = detourEditLayerRef.current;
    if (!layer || !mapRef.current) return;
    layer.clearLayers();
    if (!detourEditor) return;
    const { closed = [], closedAnchors = [], waypoints = [], detourPath = [], guide = [], altPaths = [], phase = 'closed' } = detourEditor;

    if (closed.length >= 2) {
      L.polyline(closed, { color: '#ffffff', weight: 9, opacity: 0.95, interactive: false }).addTo(layer);
      L.polyline(closed, { color: '#dc2626', weight: 5.5, opacity: 1, interactive: false }).addTo(layer);
    }
    altPaths.forEach((alt) => {
      if (alt.length >= 2) L.polyline(alt, { color: '#7c3aed', weight: 3.5, opacity: 0.4, dashArray: '4 8', interactive: false }).addTo(layer);
    });
    if (guide.length >= 2) {
      L.polyline(guide, { color: '#7c3aed', weight: 3, opacity: 0.55, dashArray: '2 8', interactive: false }).addTo(layer);
    }
    if (detourPath.length >= 2) {
      L.polyline(detourPath, { color: '#ffffff', weight: 8.5, opacity: 0.9, interactive: false }).addTo(layer);
      L.polyline(detourPath, { color: '#7c3aed', weight: 5, opacity: 1, dashArray: '10 7', interactive: false }).addTo(layer);
    }
    closedAnchors.forEach((pt, idx) => {
      L.marker(pt, {
        icon: L.divIcon({
          className: '',
          html: `<div class="remap-anchor-pin detour-anchor">${idx === 0 ? 'A' : 'B'}</div>`,
          iconSize: [26, 26],
          iconAnchor: [13, 13],
        }),
        interactive: false,
        zIndexOffset: 960,
      }).addTo(layer);
    });
    waypoints.forEach((pt, idx) => {
      const marker = L.marker(pt, {
        icon: L.divIcon({
          className: '',
          html: `<div class="remap-anchor-pin detour-waypoint">${idx + 1}</div>`,
          iconSize: [26, 26],
          iconAnchor: [13, 13],
        }),
        draggable: phase === 'detour',
        zIndexOffset: 940,
      })
        .bindTooltip(`Punto ${idx + 1} del desvío · Arrastra para mover (clic derecho para quitar)`, { direction: 'top', offset: [0, -12] })
        .addTo(layer);
      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        detourEditorCbRef.current?.onDragWaypoint?.(idx, [Number(pos.lat.toFixed(5)), Number(pos.lng.toFixed(5))]);
      });
      marker.on('contextmenu', (ev) => {
        L.DomEvent.stopPropagation(ev);
        L.DomEvent.preventDefault(ev);
        detourEditorCbRef.current?.onRemoveWaypoint?.(idx);
      });
    });
  }, [detourEditor, mini]);

  // Encuadra el mapa en lo que se está trabajando (tramo cerrado, propuesta o desvío en vista previa)
  const detourFocusKey = detourEditor?.focusKey || null;
  useEffect(() => {
    const map = mapRef.current;
    const pts = detourEditorCbRef.current?.focus;
    if (!map || !detourFocusKey || !Array.isArray(pts) || pts.length === 0) return;
    map.invalidateSize({ animate: false });
    const size = map.getSize();
    const wide = size.x > 700;
    map.fitBounds(L.latLngBounds(pts), {
      paddingTopLeft: [60, mini ? 140 : 135],
      paddingBottomRight: wide ? [Math.min(440, Math.round(size.x * 0.45)), 90] : [40, Math.min(330, Math.round(size.y * 0.5))],
      maxZoom: 17,
      animate: !prefersReducedMotion(),
    });
  }, [detourFocusKey, mini]);

  // Draw Passenger Live Blue GPS Marker + Radius Ring
  useEffect(() => {
    const layer = passengerLayerRef.current;
    if (!layer || !mapRef.current) return;
    layer.clearLayers();

    if (!passengerLocation) return;

    if (radiusKm && radiusKm > 0) {
      L.circle(passengerLocation, {
        radius: radiusKm * 1000,
        color: '#0e74f0',
        weight: 2,
        dashArray: '6 6',
        fillColor: '#0e74f0',
        fillOpacity: 0.06,
        interactive: false,
      }).addTo(layer);
    }

    const userIcon = L.divIcon({
      className: '',
      html: `<div class="passenger-gps-pin">
        <div class="passenger-gps-pulse"></div>
        <div class="passenger-gps-dot"></div>
      </div>`,
      iconSize: [22, 22],
      iconAnchor: [11, 11],
    });

    L.marker(passengerLocation, { icon: userIcon, zIndexOffset: 900 })
      .bindTooltip(
        `<strong>Tu ubicación actual (GPS)</strong>${
          radiusKm ? `<br/>Radio activo: ${radiusKm} km` : ''
        }`,
        { direction: 'top', offset: [0, -10] }
      )
      .addTo(layer);

    const explicitRecenter = recenterTick !== prevRecenterTickRef.current;
    const shouldCenterGps =
      mini && (explicitRecenter || (!hasAutoCenteredGpsRef.current && !prevTripIdRef.current));

    if (shouldCenterGps) {
      hasAutoCenteredGpsRef.current = true;
      prevRecenterTickRef.current = recenterTick;
      const map = mapRef.current;
      const targetPoint = map.project(passengerLocation, map.getZoom());
      const offsetLatLng = map.unproject(
        [targetPoint.x, targetPoint.y + bottomInset / 2 - 20],
        map.getZoom()
      );
      map.panTo(offsetLatLng, { animate: !prefersReducedMotion(), duration: 0.35 });
    }
  }, [passengerLocation, recenterTick, radiusKm, mini, bottomInset]);

  // Smoothly pan/zoom to a specific step corner when user clicks a step in the turn-by-turn guide
  useEffect(() => {
    if (!focusStepCoords || !Array.isArray(focusStepCoords) || !mapRef.current) return;
    const map = mapRef.current;
    const zoom = Math.max(map.getZoom(), 15);
    const targetPoint = map.project(focusStepCoords, zoom);
    const offsetLatLng = map.unproject(
      [targetPoint.x, targetPoint.y + bottomInsetRef.current / 2 - 24],
      zoom
    );
    map.setView(offsetLatLng, zoom, { animate: !prefersReducedMotion() });
  }, [focusStepCoords]);

  // Draw complete door-to-door "¿A dónde vas?" Trip Plan (supports 0, 1, or 2 transfers + real OSRM street walks)
  useEffect(() => {
    const layer = tripLayerRef.current;
    if (!layer || !mapRef.current) return;
    layer.clearLayers();

    if (!tripPlan) {
      prevTripIdRef.current = null;
      return;
    }

    const boundsPts = [];
    const safeDestName = escapeHtml(tripPlan.destName || 'Destino');

    // 1. Draw ALL walking segments (origin -> board, transfer walk(s), alight -> destination)
    const walks = Array.isArray(tripPlan.walks) ? tripPlan.walks : [];
    walks.forEach((w) => {
      const pts =
        Array.isArray(w.coords) && w.coords.length >= 2
          ? w.coords
          : w.fromCoords && w.toCoords
          ? [w.fromCoords, w.toCoords]
          : [];
      if (pts.length < 2) return;
      pts.forEach((p) => boundsPts.push(p));

      const color =
        w.kind === 'origin' ? '#0e74f0' : w.kind === 'transfer' ? '#d97706' : '#157347';
      const title =
        w.kind === 'origin'
          ? 'Caminata inicial'
          : w.kind === 'transfer'
          ? 'Caminata de transbordo'
          : 'Caminata final al destino';
      const streetPart = w.streetSummary ? `<br/>por ${escapeHtml(w.streetSummary)}` : '';

      L.polyline(pts, {
        color: '#ffffff',
        weight: 7,
        opacity: 0.72,
        lineCap: 'round',
      }).addTo(layer);

      L.polyline(pts, {
        color,
        weight: 4.2,
        dashArray: '2 8',
        lineCap: 'round',
        opacity: 0.96,
      })
        .bindTooltip(
          `<strong>🚶 ${title}</strong><br/>${w.meters || 0} m (~${w.minutes || 1} min)${streetPart}`,
          { sticky: true }
        )
        .addTo(layer);
    });

    if (tripPlan.originCustom && tripPlan.originCoords) {
      boundsPts.push(tripPlan.originCoords);
      const originIcon = L.divIcon({
        className: '',
        html: '<div class="trip-origin-pin">A</div>',
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      });
      L.marker(tripPlan.originCoords, { icon: originIcon, zIndexOffset: 760 })
        .bindTooltip(`<strong>Origen:</strong> ${escapeHtml(tripPlan.originName || 'Punto de partida')}`, {
          direction: 'top',
          offset: [0, -10],
        })
        .addTo(layer);
    }

    // 2. Draw ALL bus legs (1, 2, or 3 legs cleanly)
    const legs =
      Array.isArray(tripPlan.legs) && tripPlan.legs.length > 0
        ? tripPlan.legs
        : tripPlan.segmentCoords
        ? [
            {
              route: tripPlan.route,
              legLabel: tripPlan.legLabel || 'Directo',
              segmentCoords: tripPlan.segmentCoords,
              boardCoords: tripPlan.boardCoords,
              alightCoords: tripPlan.alightCoords,
              boardName: tripPlan.boardName,
              alightName: tripPlan.alightName,
              rideKm: tripPlan.rideKm,
              rideMinutes: tripPlan.rideMinutes,
            },
          ]
        : [];

    legs.forEach((leg, idx) => {
      const seg = leg.segmentCoords || [];
      if (seg.length > 1) {
        seg.forEach((p) => boundsPts.push(p));
        L.polyline(seg, { color: '#ffffff', weight: 9.5, opacity: 0.94 }).addTo(layer);
        L.polyline(seg, {
          color: leg.route?.color || '#822026',
          weight: 5.8,
          opacity: 1,
        })
          .bindTooltip(
            `<strong>🚌 Tramo ${idx + 1}: ${escapeHtml(leg.route?.name || 'Ruta')} (${escapeHtml(
              leg.route?.code || ''
            )})</strong><br/>Sentido ${escapeHtml(leg.legLabel || 'Ida')} · ${leg.rideKm} km (~${
              leg.rideMinutes
            } min)`,
            { sticky: true }
          )
          .addTo(layer);
      }

      // Boarding pin for First Leg
      if (idx === 0 && leg.boardCoords) {
        boundsPts.push(leg.boardCoords);
        const boardIcon = L.divIcon({
          className: '',
          html: '<div class="trip-board-pin">S</div>',
          iconSize: [24, 24],
          iconAnchor: [12, 12],
        });
        L.marker(leg.boardCoords, { icon: boardIcon, zIndexOffset: 820 })
          .bindTooltip(
            `<strong>Subir aquí · ${escapeHtml(leg.route?.name || '')}</strong><br/>${escapeHtml(
              leg.boardName || 'Punto de abordaje'
            )}`,
            { direction: 'top', offset: [0, -10] }
          )
          .addTo(layer);
      }

      // Transfer Pin between Leg idx and Leg idx + 1
      if (idx < legs.length - 1 && leg.alightCoords) {
        const nextLeg = legs[idx + 1];
        const xferWalk = walks[idx + 1];
        boundsPts.push(leg.alightCoords);
        const xferIcon = L.divIcon({
          className: '',
          html: '<div class="trip-transfer-pin">⇄</div>',
          iconSize: [26, 26],
          iconAnchor: [13, 13],
        });
        L.marker(leg.alightCoords, { icon: xferIcon, zIndexOffset: 840 })
          .bindTooltip(
            `<strong>Transbordo ${idx + 1}</strong> · ${escapeHtml(
              leg.alightName || 'Crucero'
            )}<br/>Baja de ${escapeHtml(leg.route?.name || '')} · Camina ${
              xferWalk?.meters ?? 0
            } m · Sube a ${escapeHtml(nextLeg?.route?.name || '')}`,
            { direction: 'top', offset: [0, -11] }
          )
          .addTo(layer);
      }

      // Final Alighting Pin on Last Leg
      if (idx === legs.length - 1 && leg.alightCoords) {
        boundsPts.push(leg.alightCoords);
        const finalWalk = walks[walks.length - 1];
        const alightIcon = L.divIcon({
          className: '',
          html: '<div class="trip-alight-pin">B</div>',
          iconSize: [24, 24],
          iconAnchor: [12, 12],
        });
        L.marker(leg.alightCoords, { icon: alightIcon, zIndexOffset: 820 })
          .bindTooltip(
            `<strong>Bajar aquí</strong><br/>${escapeHtml(
              leg.alightName || 'Punto de descenso'
            )} (${finalWalk?.meters ?? tripPlan.destWalkMeters ?? 0} m al destino)`,
            { direction: 'top', offset: [0, -10] }
          )
          .addTo(layer);
      }
    });

    // 3. Final Destination Pin
    if (tripPlan.destCoords) {
      boundsPts.push(tripPlan.destCoords);
      const destIcon = L.divIcon({
        className: '',
        html: '<div class="trip-dest-pin">★</div>',
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      });
      L.marker(tripPlan.destCoords, { icon: destIcon, zIndexOffset: 890 })
        .bindTooltip(`<strong>Destino:</strong> ${safeDestName}`, {
          direction: 'top',
          offset: [0, -12],
        })
        .addTo(layer);
    }

    const tripKey = `${tripPlan.id}:${tripPlan.destCoords?.[0]}:${tripPlan.destCoords?.[1]}`;
    if (prevTripIdRef.current !== tripKey && boundsPts.length > 0) {
      prevTripIdRef.current = tripKey;
      if (boundsPts.length === 1) {
        const map = mapRef.current;
        const zoom = Math.max(map.getZoom(), 14);
        const pt = map.project(boundsPts[0], zoom);
        const offsetCenter = map.unproject(
          [pt.x, pt.y + bottomInsetRef.current / 2 - 24],
          zoom
        );
        map.setView(offsetCenter, zoom, { animate: !prefersReducedMotion() });
      } else {
        const bounds = L.latLngBounds(boundsPts);
        mapRef.current.fitBounds(bounds, {
          paddingTopLeft: [24, 96],
          paddingBottomRight: [24, Math.min(bottomInsetRef.current + 18, 360)],
          maxZoom: 15,
        });
      }
    }
  }, [tripPlan]);

  // Interactive Admin Route Remapper layer (anchors, midpoints, street-snapped segments, ghost baseline)
  useEffect(() => {
    const layer = editLayerRef.current;
    const map = mapRef.current;
    if (!layer || !map) return;
    layer.clearLayers();

    if (!routeEditor || !routeEditor.routeId) {
      prevEditRouteIdRef.current = null;
      return;
    }

    const {
      routeId,
      color = '#822026',
      activeDirection = 'ida',
      activeAnchors = [],
      activeSegments = [],
      inactivePolyline = [],
      originalPolyline = [],
      tool = 'move',
      drawerOpen = true,
    } = routeEditor;

    // 1. Original official GTFS baseline as a faint reference dashed line
    if (Array.isArray(originalPolyline) && originalPolyline.length > 1) {
      L.polyline(originalPolyline, {
        color: '#64748b',
        weight: 3,
        dashArray: '5 7',
        opacity: 0.45,
        interactive: false,
      }).addTo(layer);
    }

    // 2. Opposite direction (Vuelta when editing Ida, or vice-versa)
    if (Array.isArray(inactivePolyline) && inactivePolyline.length > 1) {
      L.polyline(inactivePolyline, {
        color,
        weight: 2.8,
        dashArray: '6 6',
        opacity: 0.34,
        interactive: false,
      }).addTo(layer);
    }

    const allBoundsPts = [];

    // 3. Active editable street segments + midpoint "+" insert handles
    activeSegments.forEach((seg, segIdx) => {
      if (!Array.isArray(seg) || seg.length < 2) return;
      seg.forEach((pt) => allBoundsPts.push(pt));

      L.polyline(seg, {
        color: '#ffffff',
        weight: 8.5,
        opacity: 0.92,
        interactive: false,
      }).addTo(layer);

      const line = L.polyline(seg, {
        color,
        weight: 5,
        opacity: 1,
      }).addTo(layer);

      if (tool !== 'delete') {
        line.bindTooltip(
          `<strong>Tramo ${segIdx + 1} (${activeDirection === 'ida' ? 'Ida' : 'Vuelta'})</strong><br/>Clic para insertar un punto aquí`,
          { sticky: true }
        );
        line.on('click', (ev) => {
          L.DomEvent.stopPropagation(ev);
          const cb = routeEditorCbRef.current;
          if (cb?.onInsertAtSegment) {
            cb.onInsertAtSegment(segIdx, [
              Number(ev.latlng.lat.toFixed(5)),
              Number(ev.latlng.lng.toFixed(5)),
            ]);
          }
        });

        const mid = getSegmentMidpoint(seg);
        if (mid) {
          const midIcon = L.divIcon({
            className: '',
            html: '<div class="remap-mid-pin" title="Agregar punto aquí">+</div>',
            iconSize: [18, 18],
            iconAnchor: [9, 9],
          });
          const midMarker = L.marker(mid, {
            icon: midIcon,
            zIndexOffset: 880,
          })
            .bindTooltip('Clic para desviar este tramo por otra calle', {
              direction: 'top',
              offset: [0, -8],
            })
            .addTo(layer);

          midMarker.on('click', (ev) => {
            L.DomEvent.stopPropagation(ev);
            const cb = routeEditorCbRef.current;
            if (cb?.onInsertAtSegment) {
              cb.onInsertAtSegment(segIdx, mid);
            }
          });
        }
      }
    });

    // 4. Draggable numbered control anchors
    const totalAnchors = activeAnchors.length;
    activeAnchors.forEach((coords, idx) => {
      allBoundsPts.push(coords);
      const isStart = idx === 0;
      const isEnd = idx === totalAnchors - 1;
      const label = tool === 'delete' && totalAnchors > 2 ? '×' : isStart ? 'A' : isEnd ? 'B' : String(idx + 1);
      const kindCls = isStart ? ' start' : isEnd ? ' end' : '';
      const modeCls = tool === 'delete' ? ' delete-mode' : '';

      const anchorIcon = L.divIcon({
        className: '',
        html: `<div class="remap-anchor-pin${kindCls}${modeCls}" style="border-color:${
          tool === 'delete' ? '#b91c1c' : color
        };">${label}</div>`,
        iconSize: [26, 26],
        iconAnchor: [13, 13],
      });

      const tooltipText =
        tool === 'delete'
          ? totalAnchors > 2
            ? `Clic para quitar punto ${label}`
            : 'Se necesitan al menos 2 puntos'
          : isStart
          ? 'Inicio (A) · Arrastra para mover'
          : isEnd
          ? 'Fin (B) · Arrastra para mover'
          : `Punto ${idx + 1} · Arrastra para mover (clic derecho para quitar)`;

      const marker = L.marker(coords, {
        icon: anchorIcon,
        draggable: tool !== 'delete',
        zIndexOffset: isStart || isEnd ? 960 : 920,
      })
        .bindTooltip(tooltipText, { direction: 'top', offset: [0, -12] })
        .addTo(layer);

      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        const cb = routeEditorCbRef.current;
        if (cb?.onDragAnchor) {
          cb.onDragAnchor(idx, [Number(pos.lat.toFixed(5)), Number(pos.lng.toFixed(5))]);
        }
      });

      marker.on('click', (ev) => {
        L.DomEvent.stopPropagation(ev);
        const cb = routeEditorCbRef.current;
        if (tool === 'delete' && totalAnchors > 2 && cb?.onDeleteAnchor) {
          cb.onDeleteAnchor(idx);
        }
      });

      marker.on('contextmenu', (ev) => {
        L.DomEvent.stopPropagation(ev);
        L.DomEvent.preventDefault(ev);
        const cb = routeEditorCbRef.current;
        if (totalAnchors > 2 && cb?.onDeleteAnchor) {
          cb.onDeleteAnchor(idx);
        }
      });
    });

    // Frame the edited route once cleanly when first selected (never jumps while dragging nodes!)
    const editKey = `${routeId}:${activeDirection}`;
    if (prevEditRouteIdRef.current !== editKey && allBoundsPts.length > 0) {
      prevEditRouteIdRef.current = editKey;
      const rightPad = !mini && drawerOpen ? 410 : 56;
      map.fitBounds(L.latLngBounds(allBoundsPts), {
        paddingTopLeft: [56, 92],
        paddingBottomRight: [rightPad, 56],
        maxZoom: 15,
      });
    }
  }, [routeEditor, mini]);

  // Demand heatmap layer (only proposed unapproved demand hotspots)
  useEffect(() => {
    const layer = hotspotLayerRef.current;
    if (!layer || !mapRef.current) return;
    layer.clearLayers();
    if (!showHeatmap) return;

    hotspots
      .filter((hs) => hs.status !== 'approved')
      .forEach((hs) => {
        if (!stopMatchesRoute(hs, selectedRouteId)) return;
        const radius = Math.min(34, Math.max(15, hs.waitingCount * 0.52));

        L.circleMarker(hs.coords, {
          radius,
          fillColor: '#dc2626',
          color: '#7a1c24',
          weight: 2.5,
          fillOpacity: 0.42,
        })
          .bindPopup(
            `<strong>${escapeHtml(hs.name)}</strong><br/>` +
              `Demanda detectada: <strong>${hs.waitingCount} personas</strong><br/>` +
              `📍 Propuesta de Parada Estratégica`
          )
          .addTo(layer);
      });
  }, [showHeatmap, hotspots, selectedRouteId]);

  // Government-assigned Official Stops layer (supports single & multi-route hubs)
  useEffect(() => {
    const layer = officialStopLayerRef.current;
    if (!layer || !mapRef.current) return;
    layer.clearLayers();

    officialStops.forEach((stop) => {
      if (!stopMatchesRoute(stop, selectedRouteId)) {
        return;
      }

      const ids =
        Array.isArray(stop.routeIds) && stop.routeIds.length > 0
          ? stop.routeIds
          : [stop.routeId || 'all'];
      const isAll = ids.includes('all');
      const matchedRoutes = isAll
        ? []
        : ids.map((rid) => ROUTES.find((r) => r.id === rid)).filter(Boolean);

      const safeStopName = escapeHtml(stop.name);
      const routesLabel = isAll
        ? 'Todas las rutas'
        : matchedRoutes.length > 0
        ? matchedRoutes
            .map((r) => escapeHtml(`${r.code} ${r.name}`))
            .slice(0, 6)
            .join(', ') +
          (matchedRoutes.length > 6 ? ` (+${matchedRoutes.length - 6} más)` : '')
        : 'Red Oficial Culiacán';

      if (stop.isPending && stop.zoneRadiusMeters) {
        L.circle(stop.coords, {
          radius: stop.zoneRadiusMeters,
          color: '#157347',
          weight: 2,
          dashArray: '5 5',
          fillColor: '#157347',
          fillOpacity: 0.1,
          interactive: false,
        }).addTo(layer);
      }

      const badgeText = !isAll && matchedRoutes.length > 1 ? String(matchedRoutes.length) : 'P';
      const stopIcon = L.divIcon({
        className: '',
        html: `<div class="official-stop-pin" title="${safeStopName}">${badgeText}</div>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      });

      L.marker(stop.coords, { icon: stopIcon, zIndexOffset: 500 })
        .bindTooltip(
          `<strong>Parada Oficial</strong> · ${safeStopName}<br/><strong>Rutas (${
            isAll ? 'Todas' : matchedRoutes.length
          }):</strong> ${routesLabel}`,
          { direction: 'top', offset: [0, -10] }
        )
        .bindPopup(
          `<strong>Parada Oficial</strong><br/>${safeStopName}<br/><strong>Rutas asignadas:</strong> ${routesLabel}<br/><span style="color:#157347;font-weight:700;">Asignada por el Panel de Administración</span>`
        )
        .addTo(layer);
    });
  }, [officialStops, selectedRouteId]);

  // Live buses layer strictly filtered to <= radiusKm when active
  useEffect(() => {
    const layer = busLayerRef.current;
    if (!layer || !mapRef.current) return;
    layer.clearLayers();

    const showingAll = selectedRouteId === 'all';
    const candidateBuses = showingAll
      ? buses
      : buses.filter((b) => b.routeId === selectedRouteId);

    candidateBuses.forEach((bus) => {
      const route = ROUTES.find((r) => r.id === bus.routeId);
      if (!route) return;
      const coords = getBusCoords(bus);

      // Strictly enforce radiusKm around passengerLocation
      let distKm = null;
      if (passengerLocation && radiusKm && radiusKm > 0) {
        distKm = getDistanceKm(passengerLocation, coords);
        if (distKm > radiusKm) {
          return;
        }
      }

      const isActive = bus.id === activeBusId;
      const isEmergency = Boolean(bus.emergencyActive);
      const isStale = bus.signalStatus === 'stale';
      const isOffRoute = Boolean(bus.offRoute);
      const bg = isEmergency
        ? '#dc2626'
        : bus.rampRequested
        ? '#0a58ca'
        : bus.status === 'bunching'
        ? '#dc2626'
        : isOffRoute
        ? '#b45309'
        : route.color;

      const safeUnit = escapeHtml(bus.unitCode);
      const safeRouteName = escapeHtml(route.officialName);
      const safeDriver = escapeHtml(bus.driverName);
      const safeDir = bus.direction ? ` · ${escapeHtml(bus.direction)}` : '';
      const speedBadge =
        typeof bus.speedKmh === 'number' && bus.speedKmh > 0
          ? ` · ${Math.round(bus.speedKmh)} km/h`
          : '';
      const statusExtras = [
        isEmergency ? '<br/><strong style="color:#dc2626;">🚨 AUXILIO VIAL ACTIVO</strong>' : '',
        isOffRoute ? '<br/><strong style="color:#b45309;">⚠️ Fuera de trazo oficial</strong>' : '',
        isStale ? '<br/><span style="color:#64748b;">Sin señal GPS reciente</span>' : '',
        positionAge(bus.lastGpsMs) ? `<br/><span style="color:#64748b;">Última posición ${positionAge(bus.lastGpsMs)}</span>` : '',
      ].join('');
      const distLine =
        distKm !== null
          ? `<br/>Distancia al pasajero: <strong>${kmText(distKm)}</strong>`
          : '';
      const infoLine = bus.isSimulated
        ? `Ocupación: ${bus.occupancy}% ${bus.accessible ? '· ♿ Rampa' : ''}`
        : `Operador: ${safeDriver}${safeDir}${speedBadge}${bus.accessible ? ' · ♿ Rampa' : ''}${bus.hasAc ? ' · ❄ Aire' : ''}${statusExtras}`;

      if (showingAll && !isActive && !bus.rampRequested && !isEmergency && bus.isSimulated) {
        const dot = L.circleMarker(coords, {
          radius: bus.status === 'bunching' ? 6.5 : 5.5,
          fillColor: bg,
          color: '#ffffff',
          weight: 2,
          fillOpacity: 0.96,
        })
          .bindTooltip(
            `<strong>${safeUnit}</strong> · ${safeRouteName}<br/>${infoLine}${distLine}`
          )
          .addTo(layer);

        dot.on('click', (ev) => {
          L.DomEvent.stopPropagation(ev);
          if (onSelectBus) onSelectBus(bus.id);
          if (selectRouteCbRef.current) selectRouteCbRef.current(route.id);
        });
      } else {
        const dim = isEmergency ? 32 : isActive ? 30 : mini ? 24 : 28;
        const pinLabel = isEmergency
          ? 'SOS'
          : bus.accessible
          ? '♿'
          : escapeHtml(bus.unitCode.slice(-2));
        const pinClass = `fc-bus-pin${isEmergency ? ' fc-bus-sos' : ''}${isStale ? ' fc-bus-stale' : ''}`;
        const hasHeading = typeof bus.heading === 'number' && Number.isFinite(bus.heading);
        const headingHtml = hasHeading
          ? `<span class="fc-bus-heading-ring" style="transform:rotate(${Math.round(bus.heading)}deg);"><span class="fc-bus-heading" style="border-bottom-color:${bg};"></span></span>`
          : '';
        const icon = L.divIcon({
          className: '',
          html: `<div class="fc-bus-pin-wrap" style="width:${dim}px;height:${dim}px;">${headingHtml}<div class="${pinClass}" style="width:${dim}px;height:${dim}px;background:${bg};${
            isActive && !isEmergency ? 'box-shadow:0 0 0 5px rgba(130,32,38,0.35);' : ''
          }">${pinLabel}</div></div>`,
          iconSize: [dim, dim],
          iconAnchor: [dim / 2, dim / 2],
        });

        const marker = L.marker(coords, { icon, zIndexOffset: isEmergency ? 950 : 400 })
          .bindTooltip(
            `<strong>${safeUnit}</strong> · ${safeRouteName}<br/>${infoLine}${distLine}`
          )
          .addTo(layer);

        marker.on('click', (ev) => {
          L.DomEvent.stopPropagation(ev);
          if (onSelectBus) onSelectBus(bus.id);
          if (showingAll && selectRouteCbRef.current) selectRouteCbRef.current(route.id);
        });
      }

      if (mini && isActive && !passengerLocation && mapRef.current) {
        const busPosKey = `${bus.id}:${Number(coords[0]).toFixed(4)},${Number(coords[1]).toFixed(4)}`;
        if (prevActiveBusKeyRef.current !== busPosKey) {
          prevActiveBusKeyRef.current = busPosKey;
          const map = mapRef.current;
          const targetPoint = map.project(coords, map.getZoom());
          const offsetLatLng = map.unproject(
            [targetPoint.x, targetPoint.y + bottomInsetRef.current / 2 - 20],
            map.getZoom()
          );
          map.panTo(offsetLatLng, { animate: !prefersReducedMotion(), duration: 0.45 });
        }
      }
    });
  }, [
    buses,
    selectedRouteId,
    activeBusId,
    onSelectBus,
    passengerLocation,
    radiusKm,
    mini,
  ]);

  return (
    <div
      ref={mapContainerRef}
      className={`${className}${mapStyle === 'satellite' ? ' fc-map-satellite' : ''}`}
      role="region"
      aria-label="Mapa oficial de transporte público de Culiacán"
    />
  );
}
