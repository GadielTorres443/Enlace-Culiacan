import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  Flame,
  PanelRightClose,
  PanelRightOpen,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Accessibility,
  Layers,
  Search,
  X,
  ShieldCheck,
  Trash2,
  MapPin,
  ChevronDown,
  Route,
  MoreVertical,
  FlaskConical,
  Users,
  PlusCircle,
  Pencil,
  Download,
  Printer,
  Lock,
  LogOut,
  Siren,
  WifiOff,
  Waypoints,
  Construction,
  Moon,
  Sun,
  Snowflake,
} from 'lucide-react';
import CityMap from './CityMap';
import ReportsPanel from './ReportsPanel';
import RouteRemapDrawer from './RouteRemapDrawer';
import RouteDetourDrawer from './RouteDetourDrawer';
import SettingsPanel from './SettingsPanel';
import SettingsSection from './SettingsSection';
import usePresence from '../hooks/usePresence';
import {
  ROUTES,
  findRoutesNearPoint,
  getOriginalRouteGeometry,
  normalizeText,
} from '../data/culiacanRoutes';
import { api } from '../utils/api';
import {
  buildEditableDraftFromPolyline,
  computePathKm,
  findInsertIndexForPoint,
  flattenSegments,
} from '../utils/routeEditorMath';
import { CULIACAN_THEMES, DEFAULT_THEME_ID } from '../data/culiacanThemes';

// Los avisos locales aún sin guardar no traen fecha: son de hoy
const alertDate = (al) =>
  (al.createdAt ? new Date(al.createdAt.replace(' ', 'T')) : new Date()).toLocaleDateString('es-MX', {
    day: 'numeric',
    month: 'short',
  });

const CHECK_LABEL = { verified: 'validada', unavailable: 'pendiente de revisión', unchecked: 'sin validar' };

// Estado de verificación del operador (solo lo ve la administración)
function DriverVerification({ drv }) {
  const simulated = drv.docsCheckMode === 'simulado';
  const tag = (ok, text) => <span className={`pill-badge ${ok ? 'ok' : 'warn'}`}>{text}</span>;
  return (
    <div className="drv-verify" aria-label="Verificación del operador">
      {tag(drv.emailVerified, drv.emailVerified ? 'Correo verificado' : 'Correo sin verificar')}
      {tag(drv.phoneVerified, drv.phoneVerified ? 'Teléfono verificado' : 'Teléfono sin verificar')}
      {tag(drv.licenseCheck === 'verified', `Licencia ${CHECK_LABEL[drv.licenseCheck] || CHECK_LABEL.unchecked}`)}
      {tag(drv.ineCheck === 'verified', `INE ${CHECK_LABEL[drv.ineCheck] || CHECK_LABEL.unchecked}${drv.ineLast4 ? ` · …${drv.ineLast4}` : ''}`)}
      {simulated && <span className="pill-badge danger">Validación simulada, no oficial</span>}
      {drv.email && <span className="drv-verify-mail">{drv.email}</span>}
    </div>
  );
}

const NO_ITEMS = [];

export default function GovDashboard({
  buses,
  registeredDrivers = [],
  dbConnected = false,
  demoMode = false,
  onToggleDemoMode,
  govUser = null,
  onDriverApproval,
  onOpenGovLogin,
  onLogoutGov,
  onDownloadExport,
  onDeleteDriver,
  onToggleDriverStatus,
  selectedRouteId,
  onSelectRoute,
  optimizedMode,
  showHeatmap,
  onToggleHeatmap,
  hotspots,
  officialStops = [],
  onCreateOfficialStop,
  onUpdateOfficialStop,
  onApproveHotspot,
  onRejectHotspot,
  routesVersion = 0,
  routeOverrides = [],
  detours = [],
  onCreateDetour,
  onSuggestDetour,
  onUpdateDetour,
  onDeleteDetour,
  onSaveRouteGeometry,
  onResetRouteGeometry,
  alerts,
  activeBusId,
  onSelectBus,
  darkMode = false,
  onToggleDarkMode,
  colorTheme = DEFAULT_THEME_ID,
  onSelectColorTheme,
  onToggleOptimizedMode,
  settings,
  device,
}) {
  const pendingDrivers = registeredDrivers.filter((d) => d.approval === 'pending');
  const [drawerOpen, setDrawerOpen] = useState(!device.isMobile);
  const [drawerTab, setDrawerTab] = useState('drivers'); // drivers | stops | alerts
  const [mapStyle, setMapStyle] = useState('urban');
  const [routeMenuOpen, setRouteMenuOpen] = useState(false);
  const routeMenuPresence = usePresence(routeMenuOpen);
  const [routeSearch, setRouteSearch] = useState('');
  const [govMenuOpen, setGovMenuOpen] = useState(false);
  const govMenuPresence = usePresence(govMenuOpen);

  // Stop placement (new multi-route zone stop)
  const [placingStop, setPlacingStop] = useState(false);
  const [pendingStopCoords, setPendingStopCoords] = useState(null);
  const [zoneRadiusKm, setZoneRadiusKm] = useState(0.35);
  const [newStopName, setNewStopName] = useState('');
  const [selectedStopRouteIds, setSelectedStopRouteIds] = useState([]);
  const [savingStop, setSavingStop] = useState(false);
  const [stopError, setStopError] = useState('');

  // Edit existing official stop
  const [editingStopId, setEditingStopId] = useState(null);
  const [editStopName, setEditStopName] = useState('');
  const [editStopRouteIds, setEditStopRouteIds] = useState([]);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editStopError, setEditStopError] = useState('');

  // Search & filters inside drawer tabs
  const [stopSearch, setStopSearch] = useState('');
  const [driverSearch, setDriverSearch] = useState('');
  const [driverFilter, setDriverFilter] = useState('all'); // all | active | offline

  // Inline delete confirmations (zero accidental deletions)
  const [confirmDeleteStopId, setConfirmDeleteStopId] = useState(null);
  const [confirmDeleteDriverId, setConfirmDeleteDriverId] = useState(null);

  // Interactive Route Remapper state
  const [remapMode, setRemapMode] = useState(false);
  const [remapRouteId, setRemapRouteId] = useState(null);
  const [remapShowRouteList, setRemapShowRouteList] = useState(true);
  const [remapSearch, setRemapSearch] = useState('');
  const [remapDirection, setRemapDirection] = useState('ida'); // 'ida' | 'vuelta'
  const [remapTool, setRemapTool] = useState('move'); // 'move' | 'add' | 'delete'
  const [snapToStreets, setSnapToStreets] = useState(true);
  const [remapDraft, setRemapDraft] = useState({
    ida: { anchors: [], segments: [] },
    vuelta: { anchors: [], segments: [] },
  });
  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);
  const [remapDirty, setRemapDirty] = useState(false);
  const [snappingBusy, setSnappingBusy] = useState(false);
  const [savingRemap, setSavingRemap] = useState(false);
  const [resettingRemap, setResettingRemap] = useState(false);
  const [remapError, setRemapError] = useState('');
  const [remapSuccess, setRemapSuccess] = useState('');
  const [confirmExitRemap, setConfirmExitRemap] = useState(false);
  const [confirmResetRemap, setConfirmResetRemap] = useState(false);

  // Desvíos de ruta (tramo cerrado + trayecto alterno)
  const [detourMode, setDetourMode] = useState(false);
  const [detourEditor, setDetourEditor] = useState(null);
  const editorMode = remapMode || detourMode;

  const routeMenuRef = useRef(null);
  const govMenuRef = useRef(null);
  const remapDraftRef = useRef(remapDraft);
  remapDraftRef.current = remapDraft;
  const remapDirRef = useRef(remapDirection);
  remapDirRef.current = remapDirection;
  const snapToStreetsRef = useRef(snapToStreets);
  snapToStreetsRef.current = snapToStreets;
  const snapSeqRef = useRef(0);
  const snapAbortRef = useRef(null);
  const remapSuccessTimerRef = useRef(null);

  // Auto-detect all official routes converging near the clicked point
  const nearbyZoneRoutes = useMemo(() => {
    if (!pendingStopCoords) return [];
    return findRoutesNearPoint(pendingStopCoords, zoneRadiusKm);
  }, [pendingStopCoords, zoneRadiusKm]);

  useEffect(() => {
    if (!pendingStopCoords) {
      setSelectedStopRouteIds([]);
      return;
    }
    const detectedIds = nearbyZoneRoutes.map((item) => item.route.id);
    setSelectedStopRouteIds(detectedIds.length > 0 ? detectedIds : ['all']);
  }, [pendingStopCoords, nearbyZoneRoutes]);

  useEffect(() => {
    setDrawerOpen(!device.isMobile);
  }, [device.isMobile]);

  // Cancel placement or edit mode if user switches tabs or closes drawer
  useEffect(() => {
    if (drawerTab !== 'stops' || !drawerOpen) {
      setPlacingStop(false);
      setPendingStopCoords(null);
      setStopError('');
      setEditingStopId(null);
      setConfirmDeleteStopId(null);
    }
    if (drawerTab !== 'drivers' || !drawerOpen) {
      setConfirmDeleteDriverId(null);
    }
  }, [drawerTab, drawerOpen]);

  useEffect(() => {
    const handleOutside = (e) => {
      if (routeMenuRef.current && !routeMenuRef.current.contains(e.target)) {
        setRouteMenuOpen(false);
      }
      if (govMenuRef.current && !govMenuRef.current.contains(e.target)) {
        setGovMenuOpen(false);
      }
    };
    const handleKey = (e) => {
      if (e.key === 'Escape') {
        setRouteMenuOpen(false);
        setGovMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, []);

  // Alphabetical routes (ROUTES is already A-Z sorted) filtered accent-insensitively
  const filteredRoutes = useMemo(() => {
    const q = normalizeText(routeSearch.trim());
    if (!q) return ROUTES;
    return ROUTES.filter(
      (r) =>
        normalizeText(r.name).includes(q) ||
        normalizeText(r.code).includes(q) ||
        normalizeText(r.officialName).includes(q)
    );
  }, [routeSearch]);

  const filteredHotspots = useMemo(() => {
    const q = normalizeText(stopSearch.trim());
    if (!q) return hotspots;
    return hotspots.filter((hs) => normalizeText(hs.name).includes(q));
  }, [hotspots, stopSearch]);

  const filteredDrivers = useMemo(() => {
    const q = normalizeText(driverSearch.trim());
    return registeredDrivers.filter((drv) => {
      if (driverFilter === 'active' && drv.status !== 'active') return false;
      if (driverFilter === 'offline' && drv.status === 'active') return false;
      if (!q) return true;
      return (
        normalizeText(drv.fullName).includes(q) ||
        normalizeText(drv.unitCode).includes(q) ||
        normalizeText(drv.plate).includes(q) ||
        normalizeText(drv.routeName).includes(q) ||
        normalizeText(drv.routeCode).includes(q) ||
        normalizeText(drv.concessionaire).includes(q)
      );
    });
  }, [registeredDrivers, driverSearch, driverFilter]);

  const selectedRouteObj =
    selectedRouteId === 'all' ? null : ROUTES.find((r) => r.id === selectedRouteId);

  const visibleFleet = useMemo(() => {
    if (selectedRouteId === 'all') return buses;
    return buses.filter((b) => b.routeId === selectedRouteId);
  }, [buses, selectedRouteId]);

  const bunchingCount = visibleFleet.filter((b) => b.status === 'bunching').length;
  const accessibleCount = visibleFleet.filter((b) => b.accessible).length;
  const emergencyCount = visibleFleet.filter((b) => b.emergencyActive).length;
  const avgWait = optimizedMode ? 6 : 22;

  const toggleStopRouteId = (rid) => {
    setSelectedStopRouteIds((prev) => {
      const cleaned = prev.filter((id) => id !== 'all');
      if (cleaned.includes(rid)) {
        return cleaned.filter((id) => id !== rid);
      }
      return [...cleaned, rid];
    });
  };

  const toggleEditStopRouteId = (rid) => {
    setEditStopRouteIds((prev) => {
      const cleaned = prev.filter((id) => id !== 'all');
      if (cleaned.includes(rid)) {
        return cleaned.filter((id) => id !== rid);
      }
      return [...cleaned, rid];
    });
  };

  const handleSaveOfficialStop = async (e) => {
    e.preventDefault();
    if (!pendingStopCoords || !newStopName.trim() || !onCreateOfficialStop) return;
    if (selectedStopRouteIds.length === 0) return;
    setStopError('');
    setSavingStop(true);
    try {
      const ok = await onCreateOfficialStop({
        name: newStopName.trim(),
        routeIds: selectedStopRouteIds,
        coords: pendingStopCoords,
      });
      if (ok !== false) {
        setPlacingStop(false);
        setPendingStopCoords(null);
        setNewStopName('');
        setSelectedStopRouteIds([]);
      }
    } catch (err) {
      setStopError(err.message || 'No fue posible publicar la parada oficial.');
    } finally {
      setSavingStop(false);
    }
  };

  const startEditingStop = (hs) => {
    setConfirmDeleteStopId(null);
    setPlacingStop(false);
    setPendingStopCoords(null);
    setEditStopError('');
    setEditingStopId(hs.id);
    setEditStopName(hs.name);
    const ids =
      Array.isArray(hs.routeIds) && hs.routeIds.length > 0
        ? hs.routeIds
        : [hs.routeId || 'all'];
    setEditStopRouteIds(ids);
  };

  const handleSaveEditStop = async (e, stopId) => {
    e.preventDefault();
    if (!editStopName.trim() || !onUpdateOfficialStop) return;
    setEditStopError('');
    setSavingEdit(true);
    try {
      const ok = await onUpdateOfficialStop(stopId, {
        name: editStopName.trim(),
        routeIds: editStopRouteIds.length > 0 ? editStopRouteIds : ['all'],
      });
      if (ok !== false) {
        setEditingStopId(null);
      }
    } catch (err) {
      setEditStopError(err.message || 'No fue posible actualizar la parada.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDownloadExport = (filename) => {
    setGovMenuOpen(false);
    if (onDownloadExport) {
      onDownloadExport(filename);
    }
  };

  useEffect(() => {
    return () => {
      if (snapAbortRef.current) snapAbortRef.current.abort();
      if (remapSuccessTimerRef.current) clearTimeout(remapSuccessTimerRef.current);
    };
  }, []);

  const overrideIdSet = useMemo(
    () => new Set((routeOverrides || []).map((ov) => ov.routeId)),
    [routeOverrides]
  );

  const loadRouteIntoEditor = useCallback((routeId) => {
    const route = ROUTES.find((r) => r.id === routeId);
    if (!route) return;
    if (snapAbortRef.current) snapAbortRef.current.abort();
    snapSeqRef.current += 1;

    const idaSrc = Array.isArray(route.ida) && route.ida.length >= 2 ? route.ida : route.waypoints || [];
    const vueltaSrc = Array.isArray(route.vuelta) && route.vuelta.length >= 2 ? route.vuelta : [];
    const nextDraft = {
      ida: buildEditableDraftFromPolyline(idaSrc),
      vuelta: buildEditableDraftFromPolyline(vueltaSrc),
    };
    setRemapRouteId(route.id);
    setRemapDraft(nextDraft);
    setRemapDirection('ida');
    setRemapShowRouteList(false);
    setRemapTool('move');
    setUndoStack([]);
    setRedoStack([]);
    setRemapDirty(false);
    setSnappingBusy(false);
    setRemapError('');
    setRemapSuccess('');
    setConfirmExitRemap(false);
    setConfirmResetRemap(false);
    if (onSelectRoute) onSelectRoute(route.id);
  }, [onSelectRoute]);

  const openRemapMode = () => {
    setPlacingStop(false);
    setPendingStopCoords(null);
    setGovMenuOpen(false);
    setRouteMenuOpen(false);
    setDrawerOpen(true);
    setRemapMode(true);
    setRemapError('');
    setRemapSuccess('');
    setConfirmExitRemap(false);
    setConfirmResetRemap(false);
    if (selectedRouteId && selectedRouteId !== 'all') {
      loadRouteIntoEditor(selectedRouteId);
    } else {
      setRemapRouteId(null);
      setRemapShowRouteList(true);
      setRemapSearch('');
    }
  };

  const openDetourMode = () => {
    setPlacingStop(false);
    setPendingStopCoords(null);
    setGovMenuOpen(false);
    setRouteMenuOpen(false);
    setDrawerOpen(true);
    setDetourMode(true);
  };

  const closeRemapModeNow = () => {
    if (snapAbortRef.current) snapAbortRef.current.abort();
    snapSeqRef.current += 1;
    setRemapMode(false);
    setRemapRouteId(null);
    setRemapDraft({ ida: { anchors: [], segments: [] }, vuelta: { anchors: [], segments: [] } });
    setUndoStack([]);
    setRedoStack([]);
    setRemapDirty(false);
    setSnappingBusy(false);
    setConfirmExitRemap(false);
    setConfirmResetRemap(false);
    setRemapError('');
    setRemapSuccess('');
  };

  const handleRequestExitRemap = () => {
    if (remapDirty && remapRouteId) {
      setConfirmExitRemap(true);
      return;
    }
    closeRemapModeNow();
  };

  const commitDraftEdit = useCallback((nextDraft) => {
    setUndoStack((prev) => [...prev.slice(-29), remapDraftRef.current]);
    setRedoStack([]);
    setRemapDraft(nextDraft);
    setRemapDirty(true);
    setRemapError('');
    setRemapSuccess('');
    setConfirmExitRemap(false);
    setConfirmResetRemap(false);
  }, []);

  const snapUpdatedSegmentPairs = useCallback(
    async (dir, pairs) => {
      if (!snapToStreetsRef.current || !Array.isArray(pairs) || pairs.length === 0) return;
      if (snapAbortRef.current) snapAbortRef.current.abort();
      const ctrl = new AbortController();
      snapAbortRef.current = ctrl;
      const mySeq = ++snapSeqRef.current;
      setSnappingBusy(true);

      try {
        const results = await Promise.all(
          pairs.map(async ({ segIdx, from, to }) => {
            try {
              const res = await api.snapRouteSegment([from, to], ctrl.signal);
              if (res && Array.isArray(res.coords) && res.coords.length >= 2) {
                return { segIdx, coords: res.coords };
              }
            } catch {}
            return null;
          })
        );
        if (ctrl.signal.aborted || snapSeqRef.current !== mySeq) return;
        const valid = results.filter(Boolean);
        if (valid.length > 0) {
          setRemapDraft((prev) => {
            const side = prev[dir];
            if (!side) return prev;
            const nextSegments = [...side.segments];
            for (const { segIdx, coords } of valid) {
              if (segIdx >= 0 && segIdx < nextSegments.length) {
                nextSegments[segIdx] = coords;
              }
            }
            return { ...prev, [dir]: { ...side, segments: nextSegments } };
          });
        }
      } finally {
        if (snapSeqRef.current === mySeq) {
          setSnappingBusy(false);
        }
      }
    },
    []
  );

  const handleDragAnchor = useCallback(
    (idx, newCoords) => {
      const dir = remapDirRef.current;
      const prev = remapDraftRef.current;
      const side = prev[dir];
      if (!side || idx < 0 || idx >= side.anchors.length) return;

      const nextAnchors = side.anchors.map((pt, i) => (i === idx ? newCoords : pt));
      const nextSegments = [...side.segments];
      const snapPairs = [];

      if (idx > 0) {
        const from = nextAnchors[idx - 1];
        nextSegments[idx - 1] = [from, newCoords];
        snapPairs.push({ segIdx: idx - 1, from, to: newCoords });
      }
      if (idx < nextAnchors.length - 1) {
        const to = nextAnchors[idx + 1];
        nextSegments[idx] = [newCoords, to];
        snapPairs.push({ segIdx: idx, from: newCoords, to });
      }

      commitDraftEdit({ ...prev, [dir]: { anchors: nextAnchors, segments: nextSegments } });
      snapUpdatedSegmentPairs(dir, snapPairs);
    },
    [commitDraftEdit, snapUpdatedSegmentPairs]
  );

  const handleInsertAtSegment = useCallback(
    (segIdx, newCoords) => {
      const dir = remapDirRef.current;
      const prev = remapDraftRef.current;
      const side = prev[dir];
      if (!side || segIdx < 0 || segIdx >= side.segments.length) return;

      const prevA = side.anchors[segIdx];
      const nextA = side.anchors[segIdx + 1];
      const nextAnchors = [
        ...side.anchors.slice(0, segIdx + 1),
        newCoords,
        ...side.anchors.slice(segIdx + 1),
      ];
      const nextSegments = [
        ...side.segments.slice(0, segIdx),
        [prevA, newCoords],
        [newCoords, nextA],
        ...side.segments.slice(segIdx + 1),
      ];

      commitDraftEdit({ ...prev, [dir]: { anchors: nextAnchors, segments: nextSegments } });
      snapUpdatedSegmentPairs(dir, [
        { segIdx, from: prevA, to: newCoords },
        { segIdx: segIdx + 1, from: newCoords, to: nextA },
      ]);
    },
    [commitDraftEdit, snapUpdatedSegmentPairs]
  );

  const handleDeleteAnchor = useCallback(
    (idx) => {
      const dir = remapDirRef.current;
      const prev = remapDraftRef.current;
      const side = prev[dir];
      if (!side || side.anchors.length <= 2 || idx < 0 || idx >= side.anchors.length) return;

      const nextAnchors = side.anchors.filter((_, i) => i !== idx);
      let nextSegments = [];
      const snapPairs = [];

      if (idx === 0) {
        nextSegments = side.segments.slice(1);
      } else if (idx === side.anchors.length - 1) {
        nextSegments = side.segments.slice(0, -1);
      } else {
        const from = side.anchors[idx - 1];
        const to = side.anchors[idx + 1];
        nextSegments = [
          ...side.segments.slice(0, idx - 1),
          [from, to],
          ...side.segments.slice(idx + 1),
        ];
        snapPairs.push({ segIdx: idx - 1, from, to });
      }

      commitDraftEdit({ ...prev, [dir]: { anchors: nextAnchors, segments: nextSegments } });
      snapUpdatedSegmentPairs(dir, snapPairs);
    },
    [commitDraftEdit, snapUpdatedSegmentPairs]
  );

  const handleMapClickAddAnchor = useCallback(
    (coords) => {
      const dir = remapDirRef.current;
      const side = remapDraftRef.current[dir];
      if (!side || side.anchors.length < 2) return;
      const insertAt = findInsertIndexForPoint(coords, side.anchors, side.segments);
      handleInsertAtSegment(Math.max(0, insertAt - 1), coords);
    },
    [handleInsertAtSegment]
  );

  const handleUndoRemap = () => {
    if (undoStack.length === 0) return;
    if (snapAbortRef.current) snapAbortRef.current.abort();
    snapSeqRef.current += 1;
    setSnappingBusy(false);
    const previous = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setRedoStack((prev) => [...prev.slice(-29), remapDraft]);
    setRemapDraft(previous);
    setRemapDirty(true);
    setRemapSuccess('');
    setRemapError('');
  };

  const handleRedoRemap = () => {
    if (redoStack.length === 0) return;
    if (snapAbortRef.current) snapAbortRef.current.abort();
    snapSeqRef.current += 1;
    setSnappingBusy(false);
    const next = redoStack[redoStack.length - 1];
    setRedoStack((prev) => prev.slice(0, -1));
    setUndoStack((prev) => [...prev.slice(-29), remapDraft]);
    setRemapDraft(next);
    setRemapDirty(true);
    setRemapSuccess('');
    setRemapError('');
  };

  const handleSaveRemap = async () => {
    if (!remapRouteId || !onSaveRouteGeometry || savingRemap || snappingBusy) return;
    const ida = flattenSegments(remapDraft.ida.segments);
    const vuelta =
      remapDraft.vuelta.segments.length > 0 ? flattenSegments(remapDraft.vuelta.segments) : [];
    if (ida.length < 2) {
      setRemapError('El sentido Ida necesita al menos 2 coordenadas válidas.');
      return;
    }

    setRemapError('');
    setRemapSuccess('');
    setSavingRemap(true);
    try {
      const ok = await onSaveRouteGeometry(remapRouteId, { ida, vuelta });
      if (ok !== false) {
        setRemapDirty(false);
        setConfirmExitRemap(false);
        setRemapSuccess('Ruta actualizada y guardada.');
        if (remapSuccessTimerRef.current) clearTimeout(remapSuccessTimerRef.current);
        remapSuccessTimerRef.current = setTimeout(() => {
          setRemapSuccess('');
          remapSuccessTimerRef.current = null;
        }, 4500);
      }
    } catch (err) {
      setRemapError(err.message || 'No fue posible guardar la ruta.');
    } finally {
      setSavingRemap(false);
    }
  };

  const handleConfirmResetRemap = async () => {
    if (!remapRouteId || resettingRemap) return;
    setConfirmResetRemap(false);
    setRemapError('');
    setRemapSuccess('');

    // If only edited locally (not yet saved in SQLite), just reload original GTFS cleanly
    if (!overrideIdSet.has(remapRouteId)) {
      const orig = getOriginalRouteGeometry(remapRouteId);
      if (orig) {
        setRemapDraft({
          ida: buildEditableDraftFromPolyline(orig.ida || orig.waypoints || []),
          vuelta: buildEditableDraftFromPolyline(orig.vuelta || []),
        });
        setUndoStack([]);
        setRedoStack([]);
        setRemapDirty(false);
        setRemapSuccess('Trazo original GTFS restaurado.');
      }
      return;
    }

    if (!onResetRouteGeometry) return;
    setResettingRemap(true);
    try {
      const ok = await onResetRouteGeometry(remapRouteId);
      if (ok !== false) {
        const orig = getOriginalRouteGeometry(remapRouteId);
        if (orig) {
          setRemapDraft({
            ida: buildEditableDraftFromPolyline(orig.ida || orig.waypoints || []),
            vuelta: buildEditableDraftFromPolyline(orig.vuelta || []),
          });
        }
        setUndoStack([]);
        setRedoStack([]);
        setRemapDirty(false);
        setRemapSuccess('Trazo oficial original restaurado.');
      }
    } catch (err) {
      setRemapError(err.message || 'No fue posible restaurar la ruta original.');
    } finally {
      setResettingRemap(false);
    }
  };

  const remapSelectedRoute = useMemo(
    () => (remapRouteId ? ROUTES.find((r) => r.id === remapRouteId) || null : null),
    [remapRouteId, routesVersion]
  );

  const remapIdaKm = useMemo(
    () => computePathKm(flattenSegments(remapDraft.ida.segments)),
    [remapDraft.ida.segments]
  );

  const remapVueltaKm = useMemo(
    () => computePathKm(flattenSegments(remapDraft.vuelta.segments)),
    [remapDraft.vuelta.segments]
  );

  const activeRouteEditor = useMemo(() => {
    if (!remapMode || !remapSelectedRoute) return null;
    const activeSide = remapDraft[remapDirection] || { anchors: [], segments: [] };
    if (!activeSide.anchors || activeSide.anchors.length < 2) return null;
    const otherSide = remapDraft[remapDirection === 'ida' ? 'vuelta' : 'ida'];
    const inactivePolyline =
      otherSide?.segments?.length > 0 ? flattenSegments(otherSide.segments) : [];
    const orig = getOriginalRouteGeometry(remapSelectedRoute.id);
    const originalPolyline = orig
      ? (remapDirection === 'ida' ? orig.ida : orig.vuelta) || []
      : [];

    return {
      routeId: remapSelectedRoute.id,
      color: remapSelectedRoute.color,
      activeDirection: remapDirection,
      activeAnchors: activeSide.anchors,
      activeSegments: activeSide.segments,
      inactivePolyline,
      originalPolyline,
      tool: remapTool,
      drawerOpen,
      onDragAnchor: handleDragAnchor,
      onInsertAtSegment: handleInsertAtSegment,
      onDeleteAnchor: handleDeleteAnchor,
      onMapClickAdd: handleMapClickAddAnchor,
    };
  }, [
    remapMode,
    remapSelectedRoute,
    remapDraft,
    remapDirection,
    remapTool,
    drawerOpen,
    handleDragAnchor,
    handleInsertAtSegment,
    handleDeleteAnchor,
    handleMapClickAddAnchor,
  ]);

  // En el remapeo, las unidades, paradas y zonas de ejemplo estorban para ver el trazo
  const hideExamples = editorMode && demoMode;

  // El zoom del mapa va justo debajo de los controles, ocupen las filas que ocupen
  const canvasRef = useRef(null);
  const topControlsRef = useRef(null);
  useEffect(() => {
    const controls = topControlsRef.current;
    if (!controls || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => {
      canvasRef.current?.style.setProperty('--gov-controls-bottom', `${controls.offsetTop + controls.offsetHeight}px`);
    });
    observer.observe(controls);
    return () => observer.disconnect();
  }, []);

  return (
    <section
      ref={canvasRef}
      className={`gov-canvas ${drawerOpen ? '' : 'drawer-closed'} ${editorMode ? 'remap-active' : ''} ${
        darkMode ? 'admin-dark' : ''
      }`}
      aria-label="Panel de Administración de Movilidad de Culiacán"
    >
      {/* Full-bleed Map of Culiacán: ALL active units + official Government stops + Live Route Remap Editor */}
      <CityMap
        buses={hideExamples ? NO_ITEMS : buses}
        selectedRouteId={selectedRouteId}
        onSelectRoute={
          placingStop
            ? null
            : remapMode
            ? (rid) => {
                if (!remapDirty && rid && rid !== 'all') {
                  loadRouteIntoEditor(rid);
                }
              }
            : onSelectRoute
        }
        passengerLocation={null}
        radiusKm={null}
        onMapClickLocation={placingStop ? (coords) => setPendingStopCoords(coords) : null}
        showHeatmap={showHeatmap && !editorMode}
        hotspots={editorMode ? NO_ITEMS : hotspots}
        officialStops={
          hideExamples
            ? NO_ITEMS
            : pendingStopCoords
            ? [
                ...officialStops,
                {
                  id: 'pending-stop',
                  name: newStopName.trim() || 'Nueva parada oficial',
                  routeIds: selectedStopRouteIds,
                  coords: pendingStopCoords,
                  status: 'approved',
                  isPending: true,
                  zoneRadiusMeters: Math.round(zoneRadiusKm * 1000),
                },
              ]
            : officialStops
        }
        activeBusId={activeBusId}
        onSelectBus={onSelectBus}
        mapStyle={mapStyle}
        routesVersion={routesVersion}
        routeEditor={activeRouteEditor}
        detours={detours}
        detourEditor={detourEditor}
        highlightDirection={detourEditor?.direction || null}
        className="gov-map-full"
      />

      {/* Top-Left Clean Floating Controls: Alphabetical Route Menu + Map Layer Switcher */}
      <div className="gov-top-controls" ref={topControlsRef}>
        <div className="gov-route-menu-wrap" ref={routeMenuRef}>
          <button
            type="button"
            className="gov-route-trigger"
            onClick={() => setRouteMenuOpen((v) => !v)}
            aria-expanded={routeMenuOpen}
            aria-haspopup="listbox"
          >
            {selectedRouteObj ? (
              <span className="dot" style={{ background: selectedRouteObj.color, width: 10, height: 10 }} />
            ) : (
              <Route size={15} color="var(--accent-text, var(--terra-800))" />
            )}
            <span className="gov-route-trigger-label">
              {selectedRouteObj
                ? selectedRouteObj.name
                : `Todas las rutas (${ROUTES.length})`}
            </span>
            {selectedRouteObj && <span className="route-label-code">{selectedRouteObj.code}</span>}
            <ChevronDown size={15} color="var(--ink-muted)" />
          </button>

          {selectedRouteObj && (
            <button
              type="button"
              className="gov-route-clear-btn"
              onClick={() => {
                onSelectRoute('all');
                setRouteMenuOpen(false);
              }}
              aria-label="Ver todas las rutas"
              title="Mostrar todas las rutas"
            >
              <X size={14} />
            </button>
          )}

          {routeMenuPresence.mounted && (
            <div className={`gov-route-dropdown${routeMenuPresence.closing ? ' is-closing' : ''}`} role="listbox" aria-label="Seleccionar una ruta específica">
              <div className="gov-route-search-box">
                <Search size={14} color="var(--ink-muted)" />
                <input
                  type="text"
                  autoFocus
                  value={routeSearch}
                  onChange={(e) => setRouteSearch(e.target.value)}
                  placeholder="Buscar ruta (A–Z o clave)..."
                  aria-label="Filtrar rutas"
                />
                {routeSearch && (
                  <button
                    type="button"
                    onClick={() => setRouteSearch('')}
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

              <div className="gov-route-list">
                <button
                  type="button"
                  role="option"
                  aria-selected={selectedRouteId === 'all'}
                  className={`gov-route-option ${selectedRouteId === 'all' ? 'active' : ''}`}
                  onClick={() => {
                    onSelectRoute('all');
                    setRouteMenuOpen(false);
                  }}
                >
                  <span style={{ fontWeight: 800 }}>Todas las rutas ({ROUTES.length})</span>
                  <span style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', opacity: 0.8 }}>{buses.length} unidades</span>
                </button>

                {filteredRoutes.length === 0 ? (
                  <div
                    style={{
                      padding: '12px 10px',
                      fontSize: 'calc(0.75rem * var(--text-scale, 1))',
                      color: 'var(--ink-muted)',
                      textAlign: 'center',
                    }}
                  >
                    No se encontraron rutas con "{routeSearch}".
                  </div>
                ) : (
                  filteredRoutes.map((route) => {
                    const unitCount = buses.filter((b) => b.routeId === route.id).length;
                    const active = selectedRouteId === route.id;
                    return (
                      <button
                        key={route.id}
                        type="button"
                        role="option"
                        aria-selected={active}
                        className={`gov-route-option ${active ? 'active' : ''}`}
                        onClick={() => {
                          onSelectRoute(route.id);
                          setRouteMenuOpen(false);
                        }}
                      >
                        <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                          <span className="dot" style={{ background: route.color }} />
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            <strong>{route.name}</strong> <span style={{ opacity: 0.72 }}>({route.code})</span>
                          </span>
                        </span>
                        <span style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', opacity: 0.78, whiteSpace: 'nowrap' }}>
                          {unitCount} unid.
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>

        {/* Map Layer Switcher */}
        <div className="gov-layer-pill" role="group" aria-label="Tipo de mapa">
          <Layers size={14} color="var(--accent-text, var(--terra-800))" style={{ marginLeft: 4 }} />
          {[
            { id: 'urban', label: 'Urbano' },
            { id: 'osm', label: 'Calles' },
            { id: 'satellite', label: 'Satélite' },
          ].map((layer) => (
            <button
              key={layer.id}
              type="button"
              className={`route-chip ${mapStyle === layer.id ? 'active' : ''}`}
              style={{ padding: '5px 10px', fontSize: 'calc(0.75rem * var(--text-scale, 1))' }}
              onClick={() => setMapStyle(layer.id)}
            >
              {layer.label}
            </button>
          ))}
        </div>

        {selectedRouteObj && !device.isMobile && (
          <div className="gov-route-meta-pill">
            {selectedRouteObj.schedule} · {selectedRouteObj.kmIda} km
          </div>
        )}

        {/* Strategic Route Remapper Trigger Button */}
        <button
          type="button"
          className={`gov-remap-trigger ${remapMode ? 'active' : ''}`}
          onClick={() => (remapMode ? handleRequestExitRemap() : openRemapMode())}
          aria-pressed={remapMode}
          disabled={detourMode}
          title="Abrir editor visual para remapear el trazo de rutas por calles y avenidas"
        >
          <Waypoints size={15} />
          <span>{remapMode ? 'Editando ruta' : 'Remapear ruta'}</span>
        </button>
        <button
          type="button"
          className={`gov-remap-trigger ${detourMode ? 'active' : ''}`}
          onClick={() => (detourMode ? setDetourMode(false) : openDetourMode())}
          aria-pressed={detourMode}
          disabled={remapMode}
          title="Agregar un desvío cuando un tramo de ruta esté cerrado por una obra o un evento"
        >
          <Construction size={15} />
          <span>Desvíos{detours.filter((d) => d.status === 'active').length > 0 ? ` (${detours.filter((d) => d.status === 'active').length})` : ''}</span>
        </button>
        {demoMode && !editorMode && (
          <div className="gov-demo-strip" role="status">
            <FlaskConical size={15} aria-hidden="true" />
            MODO DEMO · cifras y unidades de ejemplo, no son datos reales
          </div>
        )}
      </div>

      {/* Slim Map Guidance Banner during Active Route Remap */}
      {remapMode && remapSelectedRoute && (
        <div className="gov-remap-banner" role="status">
          <Waypoints size={14} style={{ flexShrink: 0 }} />
          <span>
            {remapTool === 'move'
              ? `Editando ${remapSelectedRoute.name} (${remapDirection === 'ida' ? 'Ida' : 'Vuelta'}) · Arrastra los puntos a la nueva calle o haz clic en +`
              : remapTool === 'add'
              ? `Haz clic en cualquier calle o avenida para desviar ${remapSelectedRoute.name}`
              : `Toca un punto numerado en el mapa para quitarlo de ${remapSelectedRoute.name}`}
          </span>
        </div>
      )}

      {/* Bottom-Left Floating Impact Metrics (hidden cleanly during active remap to maximize map room) */}
      {!editorMode && (
      <div className="floating-kpi-dock" aria-label="Indicadores en vivo">
        {demoMode ? (
          <>
            <div className="glass-metric">
              <div className="glass-metric-label">Espera promedio <span className="demo-tag">Ejemplo</span></div>
              <div className="glass-metric-val tabular">{avgWait} min</div>
              <div className={`glass-metric-sub ${optimizedMode ? 'good' : 'bad'}`}>
                <Clock size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                {optimizedMode ? '−68% en hora pico' : 'Sin sincronización'}
              </div>
            </div>

            <div className="glass-metric">
              <div className="glass-metric-label">Empalmes activos <span className="demo-tag">Ejemplo</span></div>
              <div className="glass-metric-val tabular">{bunchingCount}</div>
              <div className={`glass-metric-sub ${bunchingCount === 0 ? 'good' : 'bad'}`}>
                <AlertTriangle size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                {bunchingCount === 0 ? 'Intervalos regulados' : 'Unidades pegadas'}
              </div>
            </div>

            <div className="glass-metric">
              <div className="glass-metric-label">Unidades en ruta <span className="demo-tag">Ejemplo</span></div>
              <div className="glass-metric-val tabular">{visibleFleet.length}</div>
              <div className="glass-metric-sub good">
                <Accessibility size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                {accessibleCount} con rampa ♿
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="glass-metric">
              <div className="glass-metric-label">Unidades en ruta</div>
              <div className="glass-metric-val tabular">{visibleFleet.length}</div>
              <div className={`glass-metric-sub ${emergencyCount > 0 ? 'bad' : 'good'}`}>
                {emergencyCount > 0
                  ? `${emergencyCount} alerta SOS activa`
                  : 'Transmisión GPS en vivo'}
              </div>
            </div>

            <div className="glass-metric">
              <div className="glass-metric-label">Con rampa ♿</div>
              <div className="glass-metric-val tabular">{accessibleCount}</div>
              <div className="glass-metric-sub good">
                <Accessibility size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                Accesibles en servicio
              </div>
            </div>

            <div className="glass-metric">
              <div className="glass-metric-label">Padrón oficial</div>
              <div className="glass-metric-val tabular">
                {registeredDrivers.filter((d) => (d.approval || 'approved') === 'approved').length}
              </div>
              <div className="glass-metric-sub good">
                <Users size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                Operadores registrados
              </div>
            </div>
          </>
        )}
      </div>
      )}

      {/* Reopen Floating Inspector Button */}
      {!drawerOpen && (
        <button
          type="button"
          className="drawer-reopen-btn"
          onClick={() => setDrawerOpen(true)}
          aria-label="Abrir panel de paradas y alertas"
          title="Abrir panel de control"
        >
          <PanelRightOpen size={20} />
          <span className="drawer-reopen-label">Panel</span>
        </button>
      )}

      {/* Floating Right Inspector Drawer */}
      <aside
        className={`gov-drawer ${drawerOpen ? '' : 'closed'} ${editorMode ? 'remap-active' : ''}`}
        aria-label={detourMode ? 'Desvíos de ruta' : remapMode ? 'Editor para remapear rutas' : 'Panel de decisiones'}
      >
        {detourMode ? (
          <RouteDetourDrawer
            detours={detours}
            demoMode={demoMode}
            onExit={() => setDetourMode(false)}
            onEditorChange={setDetourEditor}
            onSelectRoute={onSelectRoute}
            onCreate={onCreateDetour}
            onSuggest={onSuggestDetour}
            onUpdate={onUpdateDetour}
            onDelete={onDeleteDetour}
          />
        ) : remapMode ? (
          <RouteRemapDrawer
            selectedRoute={remapSelectedRoute}
            showRouteList={remapShowRouteList}
            onToggleRouteList={setRemapShowRouteList}
            searchQuery={remapSearch}
            onSearchChange={setRemapSearch}
            onPickRoute={loadRouteIntoEditor}
            overrideIds={overrideIdSet}
            activeDirection={remapDirection}
            onChangeDirection={(dir) => {
              if (snapAbortRef.current) snapAbortRef.current.abort();
              snapSeqRef.current += 1;
              setSnappingBusy(false);
              setRemapDirection(dir);
            }}
            idaKm={remapIdaKm}
            vueltaKm={remapVueltaKm}
            hasVuelta={remapDraft.vuelta.anchors.length >= 2}
            activeTool={remapTool}
            onChangeTool={setRemapTool}
            snapToStreets={snapToStreets}
            onToggleSnap={() => setSnapToStreets((v) => !v)}
            snappingBusy={snappingBusy}
            canUndo={undoStack.length > 0}
            canRedo={redoStack.length > 0}
            onUndo={handleUndoRemap}
            onRedo={handleRedoRemap}
            isDirty={remapDirty}
            confirmExit={confirmExitRemap}
            onRequestExit={handleRequestExitRemap}
            onConfirmExit={closeRemapModeNow}
            onCancelExit={() => setConfirmExitRemap(false)}
            confirmReset={confirmResetRemap}
            onRequestReset={() => setConfirmResetRemap(true)}
            onConfirmReset={handleConfirmResetRemap}
            onCancelReset={() => setConfirmResetRemap(false)}
            resetting={resettingRemap}
            saving={savingRemap}
            onSave={handleSaveRemap}
            errorMsg={remapError}
            successMsg={remapSuccess}
            anchorCount={(remapDraft[remapDirection]?.anchors || []).length}
          />
        ) : (
        <>
        <div className="drawer-head">
          <div className="drawer-head-stack" ref={govMenuRef}>
            {/* Row 1: Single-line Title + Compact Icon Actions */}
            <div className="drawer-head-row">
              <div className="drawer-head-title" title="Panel de Administración">
                Panel de Administración
              </div>

              <div className="drawer-head-actions">
                {/* Ajustes del panel: apariencia, accesibilidad y presentación */}
                <SettingsPanel
                  settings={settings}
                  darkMode={darkMode}
                  onToggleDarkMode={onToggleDarkMode}
                  onOpen={() => setGovMenuOpen(false)}
                  style={{
                    padding: '6px 7px',
                    background: demoMode ? 'var(--warn-soft)' : undefined,
                    color: demoMode ? 'var(--warn)' : undefined,
                  }}
                >
                  <SettingsSection id="demo" title="Modo DEMO y escenarios" summary={demoMode ? (optimizedMode ? 'Activado · Con Enlace Culiacán' : 'Activado · Sin Control') : 'Apagado'} icon={<FlaskConical size={16} />}>
                  <div className="gov-demo-toggle-row">
                    <div style={{ minWidth: 0 }}>
                      <strong style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 'calc(0.8rem * var(--text-scale, 1))', color: 'var(--ink)' }}>
                        <FlaskConical size={15} color="var(--accent-text, var(--terra-800))" /> Modo DEMO
                      </strong>
                      <small style={{ display: 'block', fontSize: 'calc(0.75rem * var(--text-scale, 1))', color: 'var(--ink-muted)', marginTop: 2, lineHeight: 1.3 }}>
                        Simula unidades en las 47 rutas
                      </small>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={demoMode}
                      aria-label="Activar o desactivar Modo DEMO de presentación"
                      className={`toggle-switch ${demoMode ? 'on' : ''}`}
                      onClick={onToggleDemoMode}
                    >
                      <span className="toggle-thumb" />
                    </button>
                  </div>
                  {demoMode && (
                    <button
                      type="button"
                      className={`scenario-chip ${optimizedMode ? 'good' : 'bad'}`}
                      style={{ justifyContent: 'center', flexShrink: 0 }}
                      onClick={onToggleOptimizedMode}
                      title="Comparar escenario Sin Control vs Con Enlace Culiacán (Modo DEMO)"
                    >
                      <span className="status-dot" />
                      {optimizedMode ? 'Con Enlace Culiacán' : 'Sin Control'}
                    </button>
                  )}
                  </SettingsSection>
                </SettingsPanel>

                {govUser && (
                  <button
                    type="button"
                    className="btn-soft"
                    style={{ padding: '6px 7px' }}
                    onClick={() => setGovMenuOpen((v) => !v)}
                    aria-expanded={govMenuOpen}
                    aria-label="Exportación y sesión"
                    title="Reportes oficiales y sesión"
                  >
                    <MoreVertical size={16} />
                  </button>
                )}

                <button
                  type="button"
                  className="btn-soft"
                  style={{ padding: '6px 8px' }}
                  onClick={() => setDrawerOpen(false)}
                  aria-label="Ocultar panel para ver mapa completo"
                >
                  <PanelRightClose size={16} />
                </button>
              </div>
            </div>

            {/* Row 2: Subtitle + Institutional Session Trigger */}
            <div className="drawer-head-subrow">
              <div className="drawer-head-subtitle">
                {demoMode ? 'Modo DEMO · 47 rutas simuladas' : `Operación real · ${ROUTES.length} rutas`}
              </div>

              {govUser && (
              <button
                type="button"
                className="btn-soft drawer-auth-btn"
                style={{
                  background: 'var(--ok-soft)',
                  color: 'var(--ok)',
                  borderColor: 'var(--ok)',
                }}
                onClick={() => setGovMenuOpen((v) => !v)}
                aria-expanded={govMenuOpen}
                title="Exportar reportes y cerrar sesión"
              >
                <ShieldCheck size={13} />
                <span className="drawer-auth-name">{govUser.username}</span>
                <ChevronDown size={13} aria-hidden="true" />
              </button>
              )}
            </div>

            {govUser && govMenuPresence.mounted && (
              <div className={`gov-submenu${govMenuPresence.closing ? ' is-closing' : ''}`} role="menu">
                <div className="gov-submenu-heading">Exportar Reportes Oficiales</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2, marginBottom: 8 }}>
                  <button
                    type="button"
                    role="menuitem"
                    className="driver-submenu-item"
                    onClick={() => handleDownloadExport('drivers.csv')}
                  >
                    <Download size={14} /> Padrón de operadores (CSV)
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="driver-submenu-item"
                    onClick={() => handleDownloadExport('stops.csv')}
                  >
                    <Download size={14} /> Paradas oficiales (CSV)
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="driver-submenu-item"
                    onClick={() => handleDownloadExport('stops.geojson')}
                  >
                    <Download size={14} /> Paradas oficiales (GeoJSON)
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="driver-submenu-item"
                    onClick={() => handleDownloadExport('alerts.csv')}
                  >
                    <Download size={14} /> Bitácora de alertas (CSV)
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="driver-submenu-item"
                    onClick={() => {
                      setGovMenuOpen(false);
                      window.print();
                    }}
                  >
                    <Printer size={14} /> Imprimir resumen (PDF)
                  </button>
                </div>

                {govUser && (
                  <div style={{ borderTop: '1px solid var(--glass-border)', paddingTop: 6, marginBottom: 6 }}>
                    <button
                      type="button"
                      role="menuitem"
                      className="driver-submenu-item"
                      style={{ color: 'var(--danger)' }}
                      onClick={() => {
                        setGovMenuOpen(false);
                        if (onLogoutGov) onLogoutGov();
                      }}
                    >
                      <LogOut size={14} /> Cerrar sesión institucional
                    </button>
                  </div>
                )}

              </div>
            )}
          </div>

          {govUser && (
          <div className="drawer-tabs drawer-tabs-4" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={drawerTab === 'stops'}
              className={`drawer-tab ${drawerTab === 'stops' ? 'active' : ''}`}
              onClick={() => setDrawerTab('stops')}
            >
              Paradas ({hotspots.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={drawerTab === 'drivers'}
              className={`drawer-tab ${drawerTab === 'drivers' ? 'active' : ''}`}
              onClick={() => setDrawerTab('drivers')}
            >
              Choferes ({registeredDrivers.length})
              {pendingDrivers.length > 0 && (
                <span className="tab-badge" aria-label={`${pendingDrivers.length} por aprobar`}>
                  {pendingDrivers.length}
                </span>
              )}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={drawerTab === 'alerts'}
              className={`drawer-tab ${drawerTab === 'alerts' ? 'active' : ''}`}
              onClick={() => setDrawerTab('alerts')}
            >
              Alertas ({alerts.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={drawerTab === 'reports'}
              className={`drawer-tab ${drawerTab === 'reports' ? 'active' : ''}`}
              onClick={() => setDrawerTab('reports')}
            >
              Reportes
            </button>
          </div>
          )}
        </div>

        <div className="drawer-body">
          {!govUser && (
            <div className="hotspot-card gov-locked-card">
              <Lock size={22} aria-hidden="true" />
              <strong>Acceso restringido</strong>
              <span>Inicie sesión para ver paradas, choferes y alertas, y para exportar reportes.</span>
              <button type="button" className="btn-terra" onClick={() => onOpenGovLogin && onOpenGovLogin()}>
                Iniciar sesión
              </button>
            </div>
          )}
          {/* ===================== TAB 1: PARADAS ===================== */}
          {govUser && drawerTab === 'stops' && (
            <>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className={placingStop ? 'btn-terra' : 'btn-soft'}
                  style={{ flex: 1, padding: '9px 10px', fontSize: 'calc(0.75rem * var(--text-scale, 1))' }}
                  onClick={() => {
                    const next = !placingStop;
                    setEditingStopId(null);
                    setPlacingStop(next);
                    setPendingStopCoords(null);
                    setNewStopName('');
                    setSelectedStopRouteIds([]);
                    setStopError('');
                  }}
                >
                  <PlusCircle size={14} />
                  {placingStop ? 'Cancelar asignación' : 'Asignar parada por zona'}
                </button>
                <button
                  type="button"
                  className={showHeatmap ? 'btn-terra' : 'btn-soft'}
                  style={{ padding: '9px 10px', fontSize: 'calc(0.75rem * var(--text-scale, 1))' }}
                  onClick={onToggleHeatmap}
                  title="Mostrar u ocultar mapa de calor ciudadano"
                >
                  <Flame size={14} />
                </button>
              </div>

              {hotspots.length > 0 && (
                <div className="drawer-search-bar">
                  <Search size={13} color="var(--ink-muted)" />
                  <input
                    type="text"
                    value={stopSearch}
                    onChange={(e) => setStopSearch(e.target.value)}
                    placeholder="Buscar parada oficial o propuesta..."
                    aria-label="Filtrar paradas"
                  />
                  {stopSearch && (
                    <button
                      type="button"
                      onClick={() => setStopSearch('')}
                      aria-label="Limpiar búsqueda de paradas"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>
              )}

              {placingStop && (
                <form className="hotspot-card" onSubmit={handleSaveOfficialStop} style={{ borderColor: '#157347', background: 'var(--ok-soft)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', fontWeight: 800, color: 'var(--ok)' }}>
                      Parada Oficial por Zona
                    </span>
                    <div style={{ display: 'inline-flex', gap: 4 }}>
                      {[0.35, 0.6].map((rKm) => (
                        <button
                          key={rKm}
                          type="button"
                          onClick={() => setZoneRadiusKm(rKm)}
                          style={{
                            border: '1px solid var(--ok)',
                            background: zoneRadiusKm === rKm ? 'var(--ok)' : 'var(--white)',
                            color: zoneRadiusKm === rKm ? 'var(--white)' : 'var(--ok)',
                            borderRadius: 999,
                            padding: '2px 7px',
                            fontSize: 'calc(0.75rem * var(--text-scale, 1))',
                            fontWeight: 800,
                            fontFamily: 'inherit',
                            cursor: 'pointer',
                          }}
                        >
                          {Math.round(rKm * 1000)} m
                        </button>
                      ))}
                    </div>
                  </div>

                  <div style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', color: 'var(--ink-soft)' }}>
                    {pendingStopCoords
                      ? `Punto seleccionado (${pendingStopCoords[0]}, ${pendingStopCoords[1]})`
                      : 'Haga clic en cualquier crucero o zona del mapa para detectar automáticamente las rutas que se juntan ahí.'}
                  </div>

                  {pendingStopCoords && (
                    <div className="zone-routes-box">
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                        <span style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', fontWeight: 800, color: 'var(--terra-900)' }}>
                          {nearbyZoneRoutes.length > 0
                            ? `${nearbyZoneRoutes.length} rutas convergen en ${Math.round(zoneRadiusKm * 1000)} m:`
                            : `Sin rutas en ${Math.round(zoneRadiusKm * 1000)} m (pruebe 600 m)`}
                        </span>
                        {nearbyZoneRoutes.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedStopRouteIds(nearbyZoneRoutes.map((x) => x.route.id))
                            }
                            style={{
                              border: 'none',
                              background: 'transparent',
                              color: 'var(--ok)',
                              fontSize: 'calc(0.75rem * var(--text-scale, 1))',
                              fontWeight: 800,
                              cursor: 'pointer',
                              padding: 0,
                              fontFamily: 'inherit',
                            }}
                          >
                            Marcar todas
                          </button>
                        )}
                      </div>

                      {nearbyZoneRoutes.length > 0 && (
                        <div className="zone-route-chips">
                          {nearbyZoneRoutes.map(({ route, distMeters }) => {
                            const checked = selectedStopRouteIds.includes(route.id);
                            return (
                              <button
                                key={route.id}
                                type="button"
                                className={`zone-route-chip ${checked ? 'selected' : ''}`}
                                onClick={() => toggleStopRouteId(route.id)}
                                title={`${route.officialName} (a ${distMeters} m)`}
                              >
                                <span className="dot" style={{ background: route.color }} />
                                <span>{route.name}</span>
                                <small>{distMeters}m</small>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  <input
                    type="text"
                    required
                    placeholder="Nombre oficial de la parada (ej. Crucero Catedral / Obregón)"
                    value={newStopName}
                    onChange={(e) => setNewStopName(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '8px 10px',
                      borderRadius: 10,
                      border: '1px solid var(--glass-border)',
                      background: 'var(--white)',
                      color: 'var(--ink)',
                      fontFamily: 'inherit',
                      fontSize: 'calc(0.75rem * var(--text-scale, 1))',
                      fontWeight: 600,
                    }}
                  />

                  {stopError && (
                    <div className="form-error-msg" role="alert">
                      {stopError}
                    </div>
                  )}

                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="btn-soft"
                      style={{ padding: '7px 10px', fontSize: 'calc(0.75rem * var(--text-scale, 1))' }}
                      onClick={() => {
                        setPlacingStop(false);
                        setPendingStopCoords(null);
                      }}
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      className="btn-terra"
                      disabled={
                        !pendingStopCoords ||
                        !newStopName.trim() ||
                        selectedStopRouteIds.length === 0 ||
                        savingStop
                      }
                      style={{
                        flex: 1,
                        padding: '7px 10px',
                        fontSize: 'calc(0.75rem * var(--text-scale, 1))',
                        opacity:
                          !pendingStopCoords ||
                          !newStopName.trim() ||
                          selectedStopRouteIds.length === 0
                            ? 0.55
                            : 1,
                      }}
                    >
                      {savingStop
                        ? 'Guardando...'
                        : `Publicar (${
                            selectedStopRouteIds.includes('all')
                              ? 'General'
                              : `${selectedStopRouteIds.length} rutas`
                          })`}
                    </button>
                  </div>
                </form>
              )}

              {filteredHotspots.length === 0 ? (
                <div className="hotspot-card" style={{ fontSize: 'calc(0.8rem * var(--text-scale, 1))', color: 'var(--ink-muted)' }}>
                  {hotspots.length === 0
                    ? 'Aún no hay paradas oficiales ni propuestas registradas. Use Asignar parada por zona para detectar automáticamente las rutas que confluyen en un punto del mapa.'
                    : `Sin paradas coincidentes con "${stopSearch}".`}
                </div>
              ) : (
                filteredHotspots.map((hs) => {
                  const ids =
                    Array.isArray(hs.routeIds) && hs.routeIds.length > 0
                      ? hs.routeIds
                      : [hs.routeId || 'all'];
                  const isAll = ids.includes('all');
                  const assignedRoutes = isAll
                    ? []
                    : ids.map((rid) => ROUTES.find((r) => r.id === rid)).filter(Boolean);
                  const isEditing = editingStopId === hs.id;
                  const isConfirmingDel = confirmDeleteStopId === hs.id;

                  if (isEditing) {
                    const nearbyForEdit = findRoutesNearPoint(hs.coords, 0.6).map((x) => x.route);
                    const existingAssigned = editStopRouteIds
                      .filter((rid) => rid !== 'all')
                      .map((rid) => ROUTES.find((r) => r.id === rid))
                      .filter(Boolean);
                    const editRouteChoices = [
                      ...nearbyForEdit,
                      ...existingAssigned.filter(
                        (r) => !nearbyForEdit.some((n) => n.id === r.id)
                      ),
                    ];
                    const isAllSelected = editStopRouteIds.includes('all');
                    return (
                      <form
                        key={hs.id}
                        className="hotspot-card"
                        onSubmit={(e) => handleSaveEditStop(e, hs.id)}
                        style={{ borderColor: 'var(--terra-800)', background: 'var(--terra-50)' }}
                      >
                        <div style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', fontWeight: 800, color: 'var(--terra-900)' }}>
                          Editar parada oficial
                        </div>
                        <input
                          type="text"
                          required
                          value={editStopName}
                          onChange={(e) => setEditStopName(e.target.value)}
                          style={{
                            width: '100%',
                            padding: '7px 9px',
                            borderRadius: 9,
                            border: '1px solid var(--glass-border)',
                            background: 'var(--white)',
                            color: 'var(--ink)',
                            fontFamily: 'inherit',
                            fontSize: 'calc(0.75rem * var(--text-scale, 1))',
                            fontWeight: 600,
                          }}
                        />
                        <div className="zone-route-chips">
                          <button
                            type="button"
                            className={`zone-route-chip ${isAllSelected ? 'selected' : ''}`}
                            onClick={() => setEditStopRouteIds(['all'])}
                          >
                            <span>Todas</span>
                          </button>
                          {editRouteChoices.map((route) => {
                            const checked = !isAllSelected && editStopRouteIds.includes(route.id);
                            return (
                              <button
                                key={route.id}
                                type="button"
                                className={`zone-route-chip ${checked ? 'selected' : ''}`}
                                onClick={() => toggleEditStopRouteId(route.id)}
                              >
                                <span className="dot" style={{ background: route.color }} />
                                <span>{route.name}</span>
                              </button>
                            );
                          })}
                        </div>
                        {editStopError && (
                          <div className="form-error-msg" role="alert">
                            {editStopError}
                          </div>
                        )}
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button
                            type="button"
                            className="btn-soft"
                            style={{ padding: '6px 9px', fontSize: 'calc(0.75rem * var(--text-scale, 1))' }}
                            onClick={() => setEditingStopId(null)}
                          >
                            Cancelar
                          </button>
                          <button
                            type="submit"
                            className="btn-terra"
                            disabled={
                              savingEdit || !editStopName.trim() || editStopRouteIds.length === 0
                            }
                            style={{
                              flex: 1,
                              padding: '6px 9px',
                              fontSize: 'calc(0.75rem * var(--text-scale, 1))',
                              opacity:
                                !editStopName.trim() || editStopRouteIds.length === 0 ? 0.55 : 1,
                            }}
                          >
                            {savingEdit ? 'Guardando...' : 'Guardar cambios'}
                          </button>
                        </div>
                      </form>
                    );
                  }

                  return (
                    <div key={hs.id} className="hotspot-card">
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                        <strong style={{ fontSize: 'calc(0.84rem * var(--text-scale, 1))', lineHeight: 1.25 }}>{hs.name}</strong>
                        {hs.status === 'approved' ? (
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            <span className="pill-badge ok">
                              <CheckCircle2 size={12} /> Oficial
                            </span>
                            <button
                              type="button"
                              className="btn-soft"
                              style={{ padding: '4px 6px' }}
                              aria-label={`Editar parada oficial ${hs.name}`}
                              title="Editar parada"
                              onClick={() => startEditingStop(hs)}
                            >
                              <Pencil size={12} />
                            </button>
                            <button
                              type="button"
                              className="btn-soft"
                              style={{ padding: '4px 6px', color: 'var(--danger)' }}
                              aria-label={`Eliminar parada oficial ${hs.name}`}
                              title="Eliminar parada"
                              onClick={() => setConfirmDeleteStopId(hs.id)}
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        ) : (
                          <span className="pill-badge warn">{hs.waitingCount} pers.</span>
                        )}
                      </div>

                      {isConfirmingDel && (
                        <div className="inline-confirm-bar" role="alert">
                          <span>¿Eliminar esta parada?</span>
                          <div style={{ display: 'inline-flex', gap: 4 }}>
                            <button
                              type="button"
                              className="btn-soft"
                              style={{ padding: '4px 8px', fontSize: 'calc(0.75rem * var(--text-scale, 1))' }}
                              onClick={() => setConfirmDeleteStopId(null)}
                            >
                              No
                            </button>
                            <button
                              type="button"
                              className="btn-terra"
                              style={{ padding: '4px 8px', fontSize: 'calc(0.75rem * var(--text-scale, 1))', background: 'var(--danger)' }}
                              onClick={() => {
                                setConfirmDeleteStopId(null);
                                if (onRejectHotspot) onRejectHotspot(hs.id);
                              }}
                            >
                              Sí, eliminar
                            </button>
                          </div>
                        </div>
                      )}

                      {assignedRoutes.length > 1 ? (
                        <div className="zone-route-chips">
                          {assignedRoutes.slice(0, 6).map((r) => (
                            <span key={r.id} className="zone-route-tag">
                              <span className="dot" style={{ background: r.color, width: 6, height: 6 }} />
                              {r.name}
                            </span>
                          ))}
                          {assignedRoutes.length > 6 && (
                            <span className="zone-route-tag">+{assignedRoutes.length - 6} más</span>
                          )}
                        </div>
                      ) : (
                        <div style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', color: 'var(--ink-muted)' }}>
                          {assignedRoutes[0]
                            ? `${assignedRoutes[0].name} (${assignedRoutes[0].code})`
                            : 'Todas las rutas'}{' '}
                          · {hs.peakHour}
                        </div>
                      )}
                      {hs.status !== 'approved' && (
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button
                            type="button"
                            className="btn-soft"
                            style={{ flex: 1, padding: '7px 10px', fontSize: 'calc(0.75rem * var(--text-scale, 1))' }}
                            onClick={() => onApproveHotspot(hs.id)}
                          >
                            Aprobar oficial
                          </button>
                          <button
                            type="button"
                            className="btn-soft"
                            style={{
                              padding: '7px 11px',
                              fontSize: 'calc(0.75rem * var(--text-scale, 1))',
                              background: 'var(--danger-soft)',
                              color: 'var(--danger)',
                              borderColor: 'rgba(185, 28, 28, 0.25)',
                            }}
                            onClick={() => onRejectHotspot && onRejectHotspot(hs.id)}
                          >
                            Denegar
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </>
          )}

          {/* ===================== TAB 2: CHOFERES ===================== */}
          {govUser && drawerTab === 'drivers' && (
            <>
              {pendingDrivers.map((d) => (
                <div key={`pending-${d.id}`} className="hotspot-card approval-card">
                  <span className="pill-badge warn">Por aprobar</span>
                  <strong>
                    {d.unitCode} · {d.fullName || d.firstName}
                  </strong>
                  <small>
                    {d.routeName} · Placas {d.plate}
                    {d.licenseNumber ? ` · Lic. ${d.licenseNumber}` : ''}
                    {d.phone ? ` · Tel. ${d.phone}` : ''}
                  </small>
                  <div>
                    <button type="button" className="btn-terra" onClick={() => onDriverApproval(d.id, 'approved')}>
                      Aprobar
                    </button>
                    <button type="button" className="btn-soft" onClick={() => onDriverApproval(d.id, 'rejected')}>
                      Rechazar
                    </button>
                  </div>
                </div>
              ))}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '8px 10px',
                  borderRadius: 11,
                  background: dbConnected ? 'var(--ok-soft)' : 'var(--warn-soft)',
                  color: dbConnected ? 'var(--ok)' : 'var(--warn)',
                  fontSize: 'calc(0.75rem * var(--text-scale, 1))',
                  fontWeight: 700,
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <ShieldCheck size={14} />
                  {dbConnected ? 'Tiempo real sincronizado' : 'Reconectando...'}
                </span>
                <span>{registeredDrivers.length} operadores</span>
              </div>

              {registeredDrivers.length > 0 && (
                <>
                  <div className="drawer-search-bar">
                    <Search size={13} color="var(--ink-muted)" />
                    <input
                      type="text"
                      value={driverSearch}
                      onChange={(e) => setDriverSearch(e.target.value)}
                      placeholder="Buscar operador, unidad, placa o ruta..."
                      aria-label="Filtrar operadores registrados"
                    />
                    {driverSearch && (
                      <button
                        type="button"
                        onClick={() => setDriverSearch('')}
                        aria-label="Limpiar búsqueda de operadores"
                      >
                        <X size={12} />
                      </button>
                    )}
                  </div>

                  <div className="driver-filter-row" role="group" aria-label="Filtrar por estado">
                    {[
                      { id: 'all', label: `Todos (${registeredDrivers.length})` },
                      {
                        id: 'active',
                        label: `Activos (${registeredDrivers.filter((d) => d.status === 'active').length})`,
                      },
                      {
                        id: 'offline',
                        label: `Pausa (${registeredDrivers.filter((d) => d.status !== 'active').length})`,
                      },
                    ].map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        className={`driver-filter-chip ${driverFilter === f.id ? 'active' : ''}`}
                        onClick={() => setDriverFilter(f.id)}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </>
              )}

              {filteredDrivers.length === 0 ? (
                <div className="hotspot-card" style={{ fontSize: 'calc(0.8rem * var(--text-scale, 1))', color: 'var(--ink-muted)' }}>
                  {registeredDrivers.length === 0
                    ? 'No hay operadores registrados actualmente. Puede dar de alta un operador desde la App del Chofer.'
                    : 'No hay operadores que coincidan con el filtro aplicado.'}
                </div>
              ) : (
                filteredDrivers.map((drv) => {
                  const confirmingDel = confirmDeleteDriverId === drv.id;
                  return (
                    <div
                      key={drv.id}
                      className="hotspot-card"
                      style={
                        drv.emergencyActive
                          ? { borderColor: 'var(--danger)', background: 'var(--danger-soft)' }
                          : undefined
                      }
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                        <strong style={{ fontSize: 'calc(0.84rem * var(--text-scale, 1))' }}>
                          {drv.unitCode} · {drv.fullName || drv.firstName}
                        </strong>
                        <span
                          className={`pill-badge ${
                            drv.emergencyActive
                              ? 'danger'
                              : drv.status === 'active'
                              ? 'ok'
                              : 'warn'
                          }`}
                        >
                          {drv.emergencyActive
                            ? 'SOS'
                            : drv.status === 'active'
                            ? 'Activo'
                            : 'Pausa'}
                        </span>
                      </div>

                      {/* Real Telemetry Status Chips */}
                      {(drv.emergencyActive ||
                        (drv.status === 'active' &&
                          (drv.offRoute || drv.signalStatus === 'stale'))) && (
                        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                          {drv.emergencyActive && (
                            <span className="pill-badge danger">
                              <Siren size={11} /> Auxilio Vial
                            </span>
                          )}
                          {drv.offRoute && drv.status === 'active' && (
                            <span className="pill-badge warn">
                              <AlertTriangle size={11} /> Fuera de ruta
                            </span>
                          )}
                          {drv.signalStatus === 'stale' && drv.status === 'active' && (
                            <span className="pill-badge warn">
                              <WifiOff size={11} /> Sin señal GPS
                            </span>
                          )}
                        </div>
                      )}

                      <div style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', color: 'var(--ink-muted)', lineHeight: 1.4 }}>
                        <strong>
                          {drv.routeName} ({drv.routeCode})
                        </strong>
                        {drv.status === 'active' && drv.direction ? ` · Sentido ${drv.direction}` : ''}
                        <br />
                        {drv.licenseNumber
                          ? `Lic. ${drv.licenseNumber} · Placas ${drv.plate} · ${drv.phone}`
                          : `Placas ${drv.plate}`}
                        <br />
                        {drv.concessionaire} {drv.accessible ? '· ♿ Con rampa' : ''} {drv.hasAc ? '· ❄ Con aire' : ''}
                      </div>
                      {drv.licenseNumber && <DriverVerification drv={drv} />}

                      {confirmingDel ? (
                        <div className="inline-confirm-bar" role="alert">
                          <span>¿Dar de baja operador?</span>
                          <div style={{ display: 'inline-flex', gap: 4 }}>
                            <button
                              type="button"
                              className="btn-soft"
                              style={{ padding: '4px 8px', fontSize: 'calc(0.75rem * var(--text-scale, 1))' }}
                              onClick={() => setConfirmDeleteDriverId(null)}
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              className="btn-terra"
                              style={{ padding: '4px 8px', fontSize: 'calc(0.75rem * var(--text-scale, 1))', background: 'var(--danger)' }}
                              onClick={() => {
                                setConfirmDeleteDriverId(null);
                                if (onDeleteDriver) onDeleteDriver(drv.id);
                              }}
                            >
                              Confirmar
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button
                            type="button"
                            className="btn-soft"
                            style={{ flex: 1, padding: '6px 8px', fontSize: 'calc(0.75rem * var(--text-scale, 1))' }}
                            onClick={() => {
                              onSelectRoute(drv.routeId);
                              onSelectBus(`bus-db-${drv.id}`);
                              if (device.isMobile) setDrawerOpen(false);
                            }}
                          >
                            <MapPin size={13} /> Ver ruta
                          </button>
                          <button
                            type="button"
                            className="btn-soft"
                            style={{ padding: '6px 9px', fontSize: 'calc(0.75rem * var(--text-scale, 1))' }}
                            onClick={() => onToggleDriverStatus && onToggleDriverStatus(drv)}
                          >
                            {drv.status === 'active' ? 'Pausar' : 'Activar'}
                          </button>
                          <button
                            type="button"
                            className="btn-soft"
                            style={{ padding: '6px 8px', color: 'var(--danger)' }}
                            aria-label={`Eliminar registro de ${drv.fullName || drv.unitCode}`}
                            onClick={() => setConfirmDeleteDriverId(drv.id)}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </>
          )}

          {/* ===================== TAB 3: ALERTAS ===================== */}
          {govUser && drawerTab === 'reports' && <ReportsPanel demoMode={demoMode} />}

          {govUser && drawerTab === 'alerts' && (
            <>
              {alerts.length === 0 ? (
                <div className="hotspot-card" style={{ fontSize: 'calc(0.8rem * var(--text-scale, 1))', color: 'var(--ink-muted)' }}>
                  Sin avisos ni incidencias registradas hasta el momento.
                </div>
              ) : (
                alerts.map((al) => (
                  <div key={al.id} className="hotspot-card">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span
                        className={`pill-badge ${
                          al.type === 'accessibility'
                            ? 'access'
                            : al.type === 'danger'
                            ? 'danger'
                            : 'warn'
                        }`}
                      >
                        {al.badge}
                      </span>
                      <span style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', color: 'var(--ink-muted)' }}>
                        {al.verified === false ? 'Sin verificar · ' : ''}
                        {demoMode && !al.dbId ? 'Ejemplo · ' : ''}
                        {alertDate(al)} · {al.time}
                      </span>
                    </div>
                    <div style={{ fontSize: 'calc(0.83rem * var(--text-scale, 1))', fontWeight: 700 }}>{al.title}</div>
                    <div style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', color: 'var(--ink-muted)' }}>{al.detail}</div>
                  </div>
                ))
              )}
            </>
          )}
        </div>
        </>
        )}
      </aside>
    </section>
  );
}
