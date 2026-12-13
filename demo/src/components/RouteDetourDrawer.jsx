import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  Construction,
  X,
  Plus,
  Search,
  Undo2,
  Eraser,
  Eye,
  Trash2,
  Save,
  ArrowLeft,
  CheckCircle2,
  AlertTriangle,
  ArrowLeftRight,
  FlaskConical,
  RefreshCw,
  Sparkles,
  Pencil,
} from 'lucide-react';
import { ROUTES, normalizeText, projectPointOnRoute } from '../data/culiacanRoutes';
import RouteLabel from './RouteLabel';
import { api } from '../utils/api';
import { prefersReducedMotion } from '../utils/motion';
import {
  STATUS_LABEL,
  extractRouteSegment,
  formatDetourWindow,
  isDemoDetour,
  localInputToMs,
  msToLocalInput,
  segmentKm,
} from '../utils/detours';

const MAX_WAYPOINTS = 23; // el servicio de trazo por calles admite 25 puntos con los dos extremos
const MAX_CLICK_OFF_ROUTE_KM = 0.12;
const SNAP_DEBOUNCE_MS = 300;
const STATUS_TONE = { active: 'danger', scheduled: 'warn', expired: '', off: '' };
const STATUS_ORDER = { active: 0, scheduled: 1, off: 2, expired: 3 };
const REASON_PRESETS = ['Obra en la vía pública', 'Evento en la calle', 'Bloqueo o manifestación'];
const small = { fontSize: 'calc(0.75rem * var(--text-scale, 1))' };

const dirLabel = (dir) => (dir === 'vuelta' ? 'Vuelta' : 'Ida');
const baseFor = (route, direction) => {
  if (!route) return [];
  const side = direction === 'vuelta' ? route.vuelta : route.ida;
  return Array.isArray(side) && side.length >= 2 ? side : direction === 'ida' ? route.waypoints || [] : [];
};
const kmText = (km) => `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;

function Spinner() {
  return <span className="detour-spinner" aria-hidden="true" />;
}

/**
 * Panel del administrador para los desvíos de ruta: lista (activar, editar, eliminar)
 * y asistente para crear uno: ruta -> tramo cerrado -> trayecto alterno (sugerido o trazado a mano) -> motivo y vigencia.
 */
export default function RouteDetourDrawer({
  detours,
  demoMode,
  onExit,
  onEditorChange,
  onSelectRoute,
  onCreate,
  onSuggest,
  onUpdate,
  onDelete,
}) {
  const [view, setView] = useState('list'); // list | new
  const [previewId, setPreviewId] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [notice, setNotice] = useState({ kind: '', text: '' });
  const [editId, setEditId] = useState(null);
  const [editReason, setEditReason] = useState('');
  const [editStarts, setEditStarts] = useState('');
  const [editEnds, setEditEnds] = useState('');
  const [editError, setEditError] = useState('');

  // Asistente
  const [routeId, setRouteId] = useState(null);
  const [routeSearch, setRouteSearch] = useState('');
  const [direction, setDirection] = useState('ida');
  const [clicked, setClicked] = useState([]); // hasta 2 puntos sobre el trazo
  const [waypoints, setWaypoints] = useState([]);
  const [detourPath, setDetourPath] = useState([]);
  const [snapping, setSnapping] = useState(false);
  const [snapOk, setSnapOk] = useState(true);
  const [retryTick, setRetryTick] = useState(0);
  const [overlapM, setOverlapM] = useState(0); // metros del desvío que aún recorren el tramo cerrado
  const [respectOneWay, setRespectOneWay] = useState(false);
  const [suggest, setSuggest] = useState({ status: 'idle', proposals: [], selected: 0, message: '' });
  const [reason, setReason] = useState('');
  const [startsLocal, setStartsLocal] = useState('');
  const [endsLocal, setEndsLocal] = useState('');
  const [publishNow, setPublishNow] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const route = routeId ? ROUTES.find((r) => r.id === routeId) || null : null;
  const base = useMemo(() => baseFor(route, direction), [route, direction]);
  const closed = useMemo(
    () => (clicked.length === 2 ? extractRouteSegment(base, clicked[0], clicked[1]) || [] : []),
    [clicked, base]
  );
  const phase = closed.length >= 2 ? 'detour' : 'closed';
  const closedKm = closed.length >= 2 ? segmentKm(closed) : 0;
  const hasVuelta = Boolean(route && route.vuelta && route.vuelta.length >= 2);
  const detourKm = detourPath.length >= 2 ? segmentKm(detourPath) : 0;
  const detourReady = detourPath.length >= 2 && waypoints.length > 0 && snapOk && overlapM === 0 && !snapping;

  // Los manejadores del mapa leen siempre el estado más reciente
  const live = useRef({});
  live.current = { base, clicked, phase, waypoints };
  const snapSeq = useRef(0);
  const snapAbort = useRef(null);
  const suggestAbort = useRef(null);
  const acceptedRef = useRef(null); // trazo de una propuesta ya aceptada: no se vuelve a calcular

  const cancelSuggest = useCallback(() => {
    if (suggestAbort.current) suggestAbort.current.abort();
    suggestAbort.current = null;
    setSuggest({ status: 'idle', proposals: [], selected: 0, message: '' });
  }, []);

  const resetPoints = useCallback(() => {
    if (snapAbort.current) snapAbort.current.abort();
    snapSeq.current += 1;
    acceptedRef.current = null;
    if (suggestAbort.current) suggestAbort.current.abort();
    suggestAbort.current = null;
    setSuggest({ status: 'idle', proposals: [], selected: 0, message: '' });
    setClicked([]);
    setWaypoints([]);
    setDetourPath([]);
    setSnapping(false);
    setFormError('');
  }, []);

  const resetWizard = useCallback(() => {
    resetPoints();
    setRouteId(null);
    setRouteSearch('');
    setDirection('ida');
    setReason('');
    setStartsLocal('');
    setEndsLocal('');
    setPublishNow(true);
  }, [resetPoints]);

  const handleMapClick = useCallback((coords) => {
    const { base: path, clicked: pts, phase: step, waypoints: wps } = live.current;
    if (path.length < 2) return;
    setFormError('');
    if (step === 'closed') {
      const proj = projectPointOnRoute(coords, path);
      if (proj.distToRouteKm > MAX_CLICK_OFF_ROUTE_KM) {
        setFormError('Toque sobre la línea de la ruta para marcar el tramo cerrado.');
        return;
      }
      const next = [...pts, proj.snappedCoords];
      if (next.length === 2 && !extractRouteSegment(path, next[0], next[1])) {
        setFormError('El tramo cerrado debe medir al menos 30 m. Marque otro punto final.');
        return;
      }
      setClicked(next);
      return;
    }
    if (wps.length >= MAX_WAYPOINTS) {
      setFormError(`El desvío admite hasta ${MAX_WAYPOINTS} puntos.`);
      return;
    }
    // Trazar a mano descarta las propuestas que estuvieran a la vista
    if (suggestAbort.current) suggestAbort.current.abort();
    suggestAbort.current = null;
    setSuggest((s) => (s.status === 'idle' ? s : { status: 'idle', proposals: [], selected: 0, message: '' }));
    setWaypoints([...wps, coords]);
  }, []);

  const handleDragWaypoint = useCallback((idx, coords) => {
    setWaypoints((prev) => prev.map((pt, i) => (i === idx ? coords : pt)));
  }, []);
  const handleRemoveWaypoint = useCallback((idx) => {
    setWaypoints((prev) => prev.filter((_, i) => i !== idx));
  }, []);

  // Trayecto alterno por calles reales; espera un instante tras el último cambio para no saturar el servicio
  useEffect(() => {
    if (closed.length < 2 || waypoints.length === 0) {
      setDetourPath([]);
      setSnapping(false);
      setSnapOk(true);
      setOverlapM(0);
      return undefined;
    }
    const stateKey = `${JSON.stringify(waypoints)}|${respectOneWay}|${retryTick}`;
    if (acceptedRef.current === stateKey) return undefined;
    acceptedRef.current = null;
    const start = closed[0];
    const end = closed[closed.length - 1];
    const points = [start, ...waypoints, end];
    if (snapAbort.current) snapAbort.current.abort();
    const ctrl = new AbortController();
    snapAbort.current = ctrl;
    const seq = ++snapSeq.current;
    setSnapping(true);
    const timer = setTimeout(() => {
      api
        .snapRouteSegment(points, ctrl.signal, respectOneWay ? 'car' : 'foot', closed)
        .then((res) =>
          Array.isArray(res?.coords) && res.coords.length >= 2
            ? {
                coords: res.coords,
                ok: res.snapped !== false,
                overlap: res.avoidsClosed === false ? Math.round((res.overlapKm || 0) * 1000) : 0,
              }
            : { coords: points, ok: false, overlap: 0 }
        )
        .catch(() => ({ coords: points, ok: false, overlap: 0 }))
        .then(({ coords, ok, overlap }) => {
          if (ctrl.signal.aborted || snapSeq.current !== seq) return;
          // Sin servicio de calles no se deja una recta: se avisa y se permite reintentar
          setDetourPath(ok ? [start, ...coords, end] : []);
          setSnapOk(ok);
          setOverlapM(ok ? overlap : 0);
          setSnapping(false);
        });
    }, SNAP_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [closed, waypoints, retryTick, respectOneWay]);

  useEffect(
    () => () => {
      if (snapAbort.current) snapAbort.current.abort();
      if (suggestAbort.current) suggestAbort.current.abort();
    },
    []
  );

  // Si cambia el modo de ruteo, las propuestas calculadas ya no aplican
  // Lleva el panel al paso que sigue (en pantallas chicas quedaba escondido abajo)
  const stepRef = useRef(null);
  const hasClosure = phase === 'detour';
  useEffect(() => {
    if (!hasClosure) return;
    stepRef.current?.scrollIntoView({ block: 'start', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }, [hasClosure, suggest.status]);

  const firstModeRender = useRef(true);
  useEffect(() => {
    if (firstModeRender.current) {
      firstModeRender.current = false;
      return;
    }
    cancelSuggest();
  }, [respectOneWay, cancelSuggest]);

  const runSuggest = async () => {
    if (closed.length < 2 || !route || !onSuggest) return;
    if (suggestAbort.current) suggestAbort.current.abort();
    const ctrl = new AbortController();
    suggestAbort.current = ctrl;
    setFormError('');
    setSuggest({ status: 'loading', proposals: [], selected: 0, message: '' });
    try {
      const res = await onSuggest(
        { routeId: route.id, direction, closed, profile: respectOneWay ? 'car' : 'foot' },
        ctrl.signal
      );
      if (ctrl.signal.aborted) return;
      if (!res) {
        setSuggest({ status: 'idle', proposals: [], selected: 0, message: '' });
        return;
      }
      if (res.unavailable) {
        setSuggest({ status: 'error', proposals: [], selected: 0, message: 'El servicio de calles no respondió. Intente de nuevo en unos segundos.' });
      } else if (!res.proposals?.length) {
        setSuggest({
          status: 'none',
          proposals: [],
          selected: 0,
          message: 'No se encontró una alternativa que evite el tramo cerrado. Toque el mapa para trazarla usted.',
        });
      } else {
        setSuggest({ status: 'ready', proposals: res.proposals, selected: 0, message: '' });
      }
    } catch (err) {
      if (ctrl.signal.aborted) return;
      setSuggest({ status: 'error', proposals: [], selected: 0, message: err.message || 'No se pudo sugerir una ruta alterna.' });
    }
  };

  const acceptProposal = () => {
    const p = suggest.proposals[suggest.selected];
    if (!p) return;
    acceptedRef.current = `${JSON.stringify(p.waypoints)}|${respectOneWay}|${retryTick}`;
    setWaypoints(p.waypoints);
    setDetourPath(p.coords);
    setSnapOk(true);
    setOverlapM(0);
    setSnapping(false);
    setSuggest({ status: 'idle', proposals: [], selected: 0, message: '' });
    setFormError('');
  };

  // Cada punto se pega al trazo ya ajustado a calles (así no queda flotando sobre una cuadra)
  const shownWaypoints = useMemo(() => {
    if (detourPath.length < 2) return waypoints;
    return waypoints.map((pt) => {
      const proj = projectPointOnRoute(pt, detourPath);
      return proj.distToRouteKm <= 0.12 ? proj.snappedCoords : pt;
    });
  }, [waypoints, detourPath]);

  const proposing = suggest.status === 'ready' && waypoints.length === 0;
  const proposalPath = useMemo(
    () => (proposing ? suggest.proposals[suggest.selected]?.coords || [] : []),
    [proposing, suggest.proposals, suggest.selected]
  );
  const otherProposals = useMemo(
    () => (proposing ? suggest.proposals.filter((_, i) => i !== suggest.selected).map((p) => p.coords) : []),
    [proposing, suggest.proposals, suggest.selected]
  );

  // Lo que el mapa dibuja: el asistente, o la vista previa de un desvío de la lista
  const previewDetour = useMemo(() => detours.find((d) => d.id === previewId) || null, [detours, previewId]);
  const editor = useMemo(() => {
    if (view === 'new' && route) {
      const shownPath = proposing ? proposalPath : detourPath;
      const focusKey =
        proposing
          ? `p${suggest.selected}:${suggest.proposals.length}`
          : closed.length >= 2
          ? `c${closed.length}:${closed[0][0]}:${closed[closed.length - 1][0]}`
          : `r${route.id}:${direction}`;
      return {
        routeId: route.id,
        phase,
        closed,
        closedAnchors: closed.length >= 2 ? [closed[0], closed[closed.length - 1]] : clicked,
        direction,
        waypoints: shownWaypoints,
        detourPath: shownPath,
        altPaths: otherProposals,
        guide: (snapping || !snapOk) && closed.length >= 2 && waypoints.length > 0 ? [closed[0], ...waypoints, closed[closed.length - 1]] : [],
        focus: proposing ? [...closed, ...proposalPath] : closed.length >= 2 ? closed : base,
        focusKey,
        onMapClick: handleMapClick,
        onDragWaypoint: handleDragWaypoint,
        onRemoveWaypoint: handleRemoveWaypoint,
      };
    }
    if (view === 'list' && previewDetour) {
      return {
        routeId: previewDetour.routeId,
        direction: previewDetour.direction,
        phase: 'preview',
        closed: previewDetour.closed,
        closedAnchors: [],
        waypoints: [],
        detourPath: previewDetour.detour,
        focus: [...previewDetour.closed, ...previewDetour.detour],
        focusKey: `v${previewDetour.id}:${previewDetour.version}`,
      };
    }
    return null;
  }, [view, route, direction, phase, closed, clicked, shownWaypoints, waypoints, snapping, snapOk, detourPath, proposing, proposalPath, otherProposals, suggest.selected, suggest.proposals.length, previewDetour, handleMapClick, handleDragWaypoint, handleRemoveWaypoint, base]);

  useEffect(() => {
    onEditorChange(editor);
  }, [editor]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onEditorChange(null), []); // eslint-disable-line react-hooks/exhaustive-deps

  const pickRoute = (id) => {
    resetPoints();
    setRouteId(id);
    setDirection('ida');
    onSelectRoute(id);
  };

  const changeDirection = (dir) => {
    if (dir === direction) return;
    resetPoints();
    setDirection(dir);
  };

  const startNew = () => {
    resetWizard();
    setPreviewId(null);
    setEditId(null);
    setNotice({ kind: '', text: '' });
    setView('new');
  };

  const leaveWizard = () => {
    resetWizard();
    setView('list');
  };

  const handleSave = async () => {
    const startsAt = localInputToMs(startsLocal);
    const endsAt = localInputToMs(endsLocal);
    const cleanReason = reason.replace(/\s+/g, ' ').trim();
    if (closed.length < 2) return setFormError('Marque en el mapa el inicio y el fin del tramo cerrado.');
    if (waypoints.length === 0 || detourPath.length < 2) return setFormError('Falta el desvío: pida una sugerencia o toque el mapa.');
    if (snapping) return setFormError('Espere a que termine de trazarse el desvío por calles.');
    if (overlapM > 0) return setFormError('El desvío todavía pasa por el tramo cerrado. Mueva o agregue puntos para rodearlo.');
    if (!snapOk) return setFormError('No se pudo trazar el desvío por calles. Pulse Reintentar.');
    if (cleanReason.length < 3) return setFormError('Escriba el motivo del desvío (por ejemplo, obra o evento).');
    if (startsAt && endsAt && endsAt <= startsAt) return setFormError('El fin debe ser posterior al inicio.');
    if (endsAt && endsAt <= Date.now()) return setFormError('La fecha de fin ya pasó.');
    setSaving(true);
    setFormError('');
    try {
      const ok = await onCreate(route.id, {
        direction,
        reason: cleanReason,
        closed,
        detour: detourPath,
        startsAt,
        endsAt,
        active: publishNow,
      });
      if (ok) {
        const when = startsAt && startsAt > Date.now() ? ' Entrará en vigor en la fecha de inicio.' : '';
        setNotice({
          kind: 'ok',
          text: publishNow
            ? `Desvío publicado en ${route.name}. Pasajeros y choferes lo ven al instante.${when}`
            : `Desvío guardado en ${route.name} sin publicar. Actívelo cuando se necesite.`,
        });
        leaveWizard();
      }
    } catch (err) {
      setFormError(err.message || 'No se pudo guardar el desvío. Intente de nuevo.');
    } finally {
      setSaving(false);
    }
  };

  const run = async (id, action, successText) => {
    setBusyId(id);
    setNotice({ kind: '', text: '' });
    try {
      const ok = await action();
      if (ok && successText) setNotice({ kind: 'ok', text: successText });
    } catch (err) {
      setNotice({ kind: 'error', text: err.message || 'No se pudo completar la acción.' });
    } finally {
      setBusyId(null);
      setConfirmDeleteId(null);
    }
  };

  const startEdit = (d) => {
    setEditId(d.id);
    setEditReason(d.reason);
    setEditStarts(msToLocalInput(d.startsAtMs));
    setEditEnds(msToLocalInput(d.endsAtMs));
    setEditError('');
    setConfirmDeleteId(null);
  };

  const saveEdit = async (d) => {
    const cleanReason = editReason.replace(/\s+/g, ' ').trim();
    const startsAt = localInputToMs(editStarts);
    const endsAt = localInputToMs(editEnds);
    if (cleanReason.length < 3) return setEditError('Escriba el motivo del desvío (mínimo 3 letras).');
    if (startsAt && endsAt && endsAt <= startsAt) return setEditError('El fin debe ser posterior al inicio.');
    if (endsAt && endsAt !== d.endsAtMs && endsAt <= Date.now()) return setEditError('La fecha de fin ya pasó.');
    setBusyId(d.id);
    setEditError('');
    try {
      const ok = await onUpdate(d, { reason: cleanReason, startsAt, endsAt });
      if (ok) {
        setEditId(null);
        setNotice({ kind: 'ok', text: 'Desvío actualizado. Los choferes reciben el aviso del cambio.' });
      }
    } catch (err) {
      setEditError(err.message || 'No se pudo guardar el cambio.');
    } finally {
      setBusyId(null);
    }
  };

  const q = normalizeText(routeSearch.trim());
  const filteredRoutes = q
    ? ROUTES.filter((r) => normalizeText(r.name).includes(q) || normalizeText(r.code).includes(q) || normalizeText(r.officialName).includes(q))
    : ROUTES;

  const sortedDetours = useMemo(
    () => [...detours].sort((a, b) => (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9)),
    [detours]
  );

  const closedTip =
    clicked.length === 0
      ? 'Toque sobre la línea de la ruta donde empieza el cierre (A).'
      : clicked.length === 1
      ? 'Toque ahora donde termina el cierre (B).'
      : `Tramo cerrado de ${closedKm.toFixed(2)} km marcado en rojo.`;

  const stepState = (n) => {
    const current = n === 1 ? phase === 'closed' : n === 2 ? phase === 'detour' && !detourReady : detourReady;
    const done = n === 1 ? phase === 'detour' : n === 2 ? detourReady : false;
    return current ? 'current' : done ? 'done' : '';
  };

  return (
    <div className="remap-drawer-shell">
      <div className="drawer-head remap-drawer-head">
        <div className="drawer-head-row">
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
            <span className="remap-head-icon">
              <Construction size={15} />
            </span>
            <div className="drawer-head-title" style={{ margin: 0 }}>
              {view === 'new' ? 'Nuevo desvío' : 'Desvíos de ruta'}
            </div>
          </div>
          {view === 'new' ? (
            <button type="button" className="btn-soft" style={{ padding: '5px 10px', ...small, flexShrink: 0 }} onClick={leaveWizard}>
              <ArrowLeft size={13} /> Volver
            </button>
          ) : (
            <button type="button" className="btn-soft" style={{ padding: '5px 10px', ...small, flexShrink: 0 }} onClick={onExit} aria-label="Salir de los desvíos de ruta">
              <X size={13} /> Salir
            </button>
          )}
        </div>
      </div>

      <div className="drawer-body remap-drawer-body">
        {view === 'list' && (
          <>
            <button type="button" className="btn-terra" style={{ width: '100%', padding: '10px 14px' }} onClick={startNew}>
              <Plus size={16} /> Agregar desvío a una ruta
            </button>

            {notice.text && (
              <div className={notice.kind === 'error' ? 'form-error-msg' : 'remap-success-msg'} role={notice.kind === 'error' ? 'alert' : 'status'} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {notice.kind === 'error' ? <AlertTriangle size={14} style={{ flexShrink: 0 }} /> : <CheckCircle2 size={15} style={{ flexShrink: 0 }} />}
                <span>{notice.text}</span>
              </div>
            )}

            <div className="remap-section-label">
              <Construction size={12} />
              {detours.length} {detours.length === 1 ? 'desvío' : 'desvíos'}
            </div>

            {detours.length === 0 ? (
              <div className="remap-tip-box">
                No hay desvíos. Cuando un tramo cierre por una obra o un evento, agregue aquí el trayecto alterno: los pasajeros verán el tramo en rojo y los choferes recibirán el aviso.
              </div>
            ) : (
              <div className="detour-list">
                {sortedDetours.map((d) => {
                  const r = ROUTES.find((item) => item.id === d.routeId);
                  const demo = isDemoDetour(d);
                  const busy = busyId === d.id;
                  const editing = editId === d.id;
                  return (
                    <div key={d.id} className={`detour-item${previewId === d.id ? ' previewing' : ''}`}>
                      <div className="detour-item-top">
                        {r ? <RouteLabel route={r} /> : <strong>{d.routeId}</strong>}
                        <span className={`pill-badge ${STATUS_TONE[d.status] || ''}`}>{STATUS_LABEL[d.status]}</span>
                      </div>
                      {editing ? (
                        <div className="detour-edit">
                          <div className="form-field">
                            <label htmlFor={`detour-edit-reason-${d.id}`}>Motivo</label>
                            <input id={`detour-edit-reason-${d.id}`} type="text" maxLength={200} value={editReason} onChange={(e) => setEditReason(e.target.value)} />
                          </div>
                          <div className="detour-dates">
                            <div className="form-field">
                              <label htmlFor={`detour-edit-starts-${d.id}`}>Inicio (opcional)</label>
                              <input id={`detour-edit-starts-${d.id}`} type="datetime-local" value={editStarts} onChange={(e) => setEditStarts(e.target.value)} />
                            </div>
                            <div className="form-field">
                              <label htmlFor={`detour-edit-ends-${d.id}`}>Fin (opcional)</label>
                              <input id={`detour-edit-ends-${d.id}`} type="datetime-local" value={editEnds} onChange={(e) => setEditEnds(e.target.value)} />
                            </div>
                          </div>
                          {editError && (
                            <div className="form-error-msg" role="alert" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <AlertTriangle size={14} style={{ flexShrink: 0 }} />
                              <span>{editError}</span>
                            </div>
                          )}
                          <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                            <button type="button" className="btn-soft" style={{ padding: '5px 10px', ...small }} onClick={() => setEditId(null)} disabled={busy}>
                              Cancelar
                            </button>
                            <button type="button" className="btn-terra" style={{ padding: '5px 12px', ...small }} onClick={() => saveEdit(d)} disabled={busy}>
                              <Save size={12} /> {busy ? 'Guardando...' : 'Guardar'}
                            </button>
                          </div>
                          <div className="detour-edit-hint">Para cambiar el trazo, cree un desvío nuevo y elimine este.</div>
                        </div>
                      ) : (
                        <>
                          <div className="detour-item-reason">{d.reason}</div>
                          <div className="detour-item-meta">
                            {dirLabel(d.direction)} · {formatDetourWindow(d)}
                            {demo && (
                              <span className="demo-tag" style={{ marginLeft: 6 }}>
                                <FlaskConical size={10} aria-hidden="true" /> Ejemplo
                              </span>
                            )}
                          </div>
                        </>
                      )}
                      <div className="detour-item-actions">
                        <label className="detour-switch-label">
                          <button
                            type="button"
                            role="switch"
                            aria-checked={d.active}
                            aria-label={`Desvío en ${r?.name || 'ruta'}: ${d.active ? 'activo' : 'desactivado'}`}
                            className={`toggle-switch ${d.active ? 'on' : ''}`}
                            disabled={busy}
                            onClick={() =>
                              run(d.id, () => onUpdate(d, { active: !d.active }), d.active ? 'Desvío desactivado: la ruta vuelve a su trazo normal.' : 'Desvío activado.')
                            }
                          >
                            <span className="toggle-thumb" />
                          </button>
                          <span>{d.active ? 'Activo' : 'Desactivado'}</span>
                        </label>
                        <button
                          type="button"
                          className="btn-soft"
                          style={{ padding: '5px 9px', ...small }}
                          aria-pressed={previewId === d.id}
                          aria-label={`Ver en mapa el desvío en ${r?.name || 'ruta'}`}
                          title="Ver en mapa"
                          onClick={() => {
                            const next = previewId === d.id ? null : d.id;
                            setPreviewId(next);
                            if (next) onSelectRoute(d.routeId);
                          }}
                        >
                          <Eye size={12} /> {previewId === d.id ? 'Ocultar' : 'Ver'}
                        </button>
                        {!editing && (
                          <button
                            type="button"
                            className="btn-soft"
                            style={{ padding: '5px 8px', ...small }}
                            onClick={() => startEdit(d)}
                            disabled={busy}
                            aria-label={`Editar motivo y fechas del desvío en ${r?.name || 'ruta'}`}
                            title="Editar motivo y fechas"
                          >
                            <Pencil size={13} />
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn-soft"
                          style={{ padding: '5px 8px', ...small, marginLeft: 'auto' }}
                          disabled={busy}
                          onClick={() => setConfirmDeleteId(confirmDeleteId === d.id ? null : d.id)}
                          aria-label={`Eliminar desvío en ${r?.name || 'ruta'}`}
                          title="Eliminar desvío"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                      {confirmDeleteId === d.id && (
                        <div className="inline-confirm-bar" role="alert">
                          <span>¿Eliminar este desvío?</span>
                          <div style={{ display: 'inline-flex', gap: 4 }}>
                            <button type="button" className="btn-soft" style={{ padding: '4px 8px', ...small }} onClick={() => setConfirmDeleteId(null)}>
                              No
                            </button>
                            <button
                              type="button"
                              className="btn-terra"
                              style={{ padding: '4px 8px', ...small, background: 'var(--danger)' }}
                              disabled={busy}
                              onClick={() => run(d.id, () => onDelete(d), 'Desvío eliminado.')}
                            >
                              {busy ? 'Eliminando...' : 'Sí, eliminar'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {view === 'new' && !route && (
          <>
            <div className="drawer-search-bar">
              <Search size={14} color="var(--accent-text, var(--terra-800))" />
              <input
                type="text"
                autoFocus
                value={routeSearch}
                onChange={(e) => setRouteSearch(e.target.value)}
                placeholder="Buscar ruta o clave"
                aria-label="Buscar la ruta que tiene el tramo cerrado"
              />
              {routeSearch && (
                <button type="button" onClick={() => setRouteSearch('')} aria-label="Limpiar búsqueda de ruta">
                  <X size={13} />
                </button>
              )}
            </div>
            <div className="remap-section-label">Ruta con el tramo cerrado</div>
            {filteredRoutes.length === 0 ? (
              <div className="remap-tip-box">No se encontraron rutas con "{routeSearch}".</div>
            ) : (
              <div className="remap-route-list" role="listbox" aria-label="Rutas oficiales">
                {filteredRoutes.map((r) => (
                  <button key={r.id} type="button" role="option" aria-selected={false} className="remap-route-item" onClick={() => pickRoute(r.id)}>
                    <RouteLabel route={r} detail={r.zone} />
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {view === 'new' && route && (
          <>
            <div className="remap-selected-card">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}>
                <span className="dot" style={{ background: route.color, width: 11, height: 11, flexShrink: 0 }} />
                <div className="remap-selected-name">
                  {route.code} · {route.name}
                </div>
              </div>
              <button type="button" className="btn-soft" style={{ padding: '5px 9px', ...small, flexShrink: 0 }} onClick={() => { resetPoints(); setRouteId(null); }}>
                <ArrowLeftRight size={12} /> Cambiar
              </button>
            </div>

            <div className="remap-dir-grid" role="group" aria-label="Sentido de la ruta con el tramo cerrado">
              <button type="button" className={`remap-dir-btn ${direction === 'ida' ? 'active' : ''}`} onClick={() => changeDirection('ida')} aria-pressed={direction === 'ida'}>
                <strong>Ida</strong>
              </button>
              <button
                type="button"
                className={`remap-dir-btn ${direction === 'vuelta' ? 'active' : ''}`}
                onClick={() => changeDirection('vuelta')}
                aria-pressed={direction === 'vuelta'}
                disabled={!hasVuelta}
                style={!hasVuelta ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}
              >
                <strong>Vuelta</strong>
              </button>
            </div>

            <ol className="detour-stepper" aria-label="Pasos para crear el desvío">
              {['Tramo cerrado', 'Desvío', 'Motivo y fechas'].map((label, i) => (
                <li key={label} className={stepState(i + 1)} aria-current={stepState(i + 1) === 'current' ? 'step' : undefined}>
                  <span className="detour-step-num">{stepState(i + 1) === 'done' ? '✓' : i + 1}</span>
                  {label}
                </li>
              ))}
            </ol>

            {/* Paso 1 */}
            <div ref={phase === 'closed' ? stepRef : undefined} className={`detour-step${phase === 'closed' ? ' current' : ' done'}`}>
              <div className="detour-step-title">
                1 · Tramo cerrado
                {clicked.length > 0 && (
                  <button type="button" className="btn-soft" style={{ padding: '3px 8px', ...small, marginLeft: 'auto' }} onClick={resetPoints}>
                    <Eraser size={12} /> Volver a marcar
                  </button>
                )}
              </div>
              <div className="remap-tip-box">{closedTip}</div>
            </div>

            {/* Paso 2 */}
            {phase === 'detour' && (
              <div ref={detourReady ? undefined : stepRef} className={`detour-step${detourReady ? ' done' : ' current'}`}>
                <div className="detour-step-title">2 · Desvío por otras calles</div>

                {waypoints.length === 0 && suggest.status !== 'ready' && (
                  <button
                    type="button"
                    className="btn-terra detour-suggest-btn"
                    onClick={runSuggest}
                    disabled={suggest.status === 'loading'}
                  >
                    {suggest.status === 'loading' ? <Spinner /> : <Sparkles size={15} />}
                    {suggest.status === 'loading' ? 'Buscando alternativas por calles...' : suggest.status === 'idle' ? 'Sugerir ruta alterna' : 'Volver a sugerir'}
                  </button>
                )}

                {suggest.message && (
                  <div className="remap-tip-box" role="status">
                    {suggest.message}
                  </div>
                )}

                {proposing && (
                  <div className="detour-props" role="radiogroup" aria-label="Alternativas sugeridas">
                    {suggest.proposals.map((p, i) => (
                      <button
                        key={i}
                        type="button"
                        role="radio"
                        aria-checked={suggest.selected === i}
                        className={`detour-prop${suggest.selected === i ? ' selected' : ''}`}
                        onClick={() => setSuggest((s) => ({ ...s, selected: i }))}
                      >
                        <strong>
                          Alternativa {i + 1}
                          {i === 0 ? ' · la más corta' : ''}
                        </strong>
                        <span>
                          {kmText(p.distanceKm)} · {p.extraKm > 0 ? `+${kmText(p.extraKm)} respecto al tramo` : 'sin rodeo extra'}
                        </span>
                      </button>
                    ))}
                    <div className="detour-props-actions">
                      <button type="button" className="btn-soft" style={{ padding: '6px 10px', ...small }} onClick={cancelSuggest}>
                        Descartar
                      </button>
                      <button type="button" className="btn-terra" style={{ padding: '6px 12px', ...small }} onClick={acceptProposal}>
                        <CheckCircle2 size={13} /> Usar alternativa {suggest.selected + 1}
                      </button>
                    </div>
                    <div className="detour-edit-hint">Al usarla puede arrastrar sus puntos para ajustarla.</div>
                  </div>
                )}

                {!proposing && (
                  <div className="remap-tip-box">
                    {waypoints.length === 0
                      ? 'O toque el mapa en cada calle por donde pasarán los camiones, desde A hasta B.'
                      : snapping
                      ? 'Trazando el desvío por calles...'
                      : !snapOk
                      ? 'No se pudo trazar el desvío por calles (el servicio de calles no respondió). La línea punteada es solo una guía.'
                      : overlapM > 0
                      ? `El trazo aún recorre unos ${overlapM} m del tramo cerrado (en rojo). Mueva o agregue puntos para rodearlo por otra calle.`
                      : `Desvío de ${kmText(detourKm)} con ${waypoints.length} ${waypoints.length === 1 ? 'punto' : 'puntos'}. Arrastre un punto para moverlo, toque el mapa para agregar más o clic derecho para quitarlo.`}
                  </div>
                )}

                {waypoints.length > 0 && (
                  <div className="detour-point-actions">
                    <button type="button" className="btn-soft" style={{ padding: '4px 9px', ...small }} onClick={() => setWaypoints((prev) => prev.slice(0, -1))}>
                      <Undo2 size={12} /> Quitar último
                    </button>
                    <button type="button" className="btn-soft" style={{ padding: '4px 9px', ...small }} onClick={() => { acceptedRef.current = null; setWaypoints([]); }}>
                      <Eraser size={12} /> Quitar todos
                    </button>
                    {!snapping && !snapOk && (
                      <button type="button" className="btn-soft" style={{ padding: '4px 9px', ...small }} onClick={() => setRetryTick((n) => n + 1)}>
                        <RefreshCw size={12} /> Reintentar trazado
                      </button>
                    )}
                    {snapping && <Spinner />}
                  </div>
                )}

                <label className="detour-oneway">
                  <input type="checkbox" checked={respectOneWay} onChange={(e) => setRespectOneWay(e.target.checked)} />
                  <span>Respetar el sentido de las calles (puede dar rodeos)</span>
                </label>
              </div>
            )}

            {/* Paso 3 */}
            {detourReady && (
              <div ref={stepRef} className="detour-step current">
                <div className="detour-step-title">3 · Motivo y vigencia</div>
                <div className="form-field">
                  <label htmlFor="detour-reason">Motivo (lo ven pasajeros y choferes)</label>
                  <input
                    id="detour-reason"
                    type="text"
                    maxLength={200}
                    placeholder="Ej. Obra de pavimentación en Av. Obregón"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                  <div className="detour-chips">
                    {REASON_PRESETS.map((txt) => (
                      <button key={txt} type="button" className="detour-chip" onClick={() => setReason(txt)}>
                        {txt}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="detour-dates">
                  <div className="form-field">
                    <label htmlFor="detour-starts">Inicio (opcional)</label>
                    <input id="detour-starts" type="datetime-local" value={startsLocal} onChange={(e) => setStartsLocal(e.target.value)} />
                  </div>
                  <div className="form-field">
                    <label htmlFor="detour-ends">Fin (opcional)</label>
                    <input id="detour-ends" type="datetime-local" value={endsLocal} onChange={(e) => setEndsLocal(e.target.value)} />
                  </div>
                </div>
                <div className="remap-snap-card">
                  <div style={{ minWidth: 0 }}>
                    <strong style={{ ...small, color: 'var(--ink)', display: 'block' }}>Publicar al guardar</strong>
                    <small style={{ ...small, color: 'var(--ink-muted)', lineHeight: 1.3, display: 'block', marginTop: 2 }}>
                      {publishNow ? 'Entra en vigor de inmediato (o en la fecha de inicio).' : 'Se guarda desactivado; actívelo después.'}
                    </small>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={publishNow}
                    aria-label="Publicar el desvío al guardarlo"
                    className={`toggle-switch ${publishNow ? 'on' : ''}`}
                    onClick={() => setPublishNow((v) => !v)}
                  >
                    <span className="toggle-thumb" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {view === 'new' && route && (
        <div className="remap-drawer-footer">
          {formError && (
            <div className="form-error-msg" role="alert" style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
              <AlertTriangle size={14} style={{ flexShrink: 0 }} />
              <span>{formError}</span>
            </div>
          )}
          <button
            type="button"
            className="btn-terra"
            style={{ width: '100%', padding: '11px 14px', fontSize: 'calc(0.84rem * var(--text-scale, 1))', opacity: saving || !detourReady ? 0.6 : 1 }}
            onClick={handleSave}
            disabled={saving || !detourReady}
          >
            <Save size={16} />
            {saving
              ? 'Guardando desvío...'
              : phase === 'closed'
              ? 'Marque el tramo cerrado'
              : snapping
              ? 'Trazando desvío...'
              : !detourReady
              ? 'Falta trazar el desvío'
              : publishNow
              ? 'Publicar desvío'
              : 'Guardar desvío'}
          </button>
        </div>
      )}
    </div>
  );
}
