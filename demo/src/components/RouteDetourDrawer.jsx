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
} from 'lucide-react';
import { ROUTES, normalizeText, projectPointOnRoute } from '../data/culiacanRoutes';
import RouteLabel from './RouteLabel';
import { api } from '../utils/api';
import {
  STATUS_LABEL,
  extractRouteSegment,
  formatDetourWindow,
  isDemoDetour,
  localInputToMs,
  segmentKm,
} from '../utils/detours';

const MAX_WAYPOINTS = 23; // el servicio de trazo por calles admite 25 puntos con los dos extremos
const MAX_CLICK_OFF_ROUTE_KM = 0.12;
const STATUS_TONE = { active: 'danger', scheduled: 'warn', expired: '', off: '' };
const small = { fontSize: 'calc(0.75rem * var(--text-scale, 1))' };

const dirLabel = (dir) => (dir === 'vuelta' ? 'Vuelta' : 'Ida');
const baseFor = (route, direction) => {
  if (!route) return [];
  const side = direction === 'vuelta' ? route.vuelta : route.ida;
  return Array.isArray(side) && side.length >= 2 ? side : direction === 'ida' ? route.waypoints || [] : [];
};

/**
 * Panel del administrador para los desvíos de ruta: lista (activar, desactivar, eliminar)
 * y asistente para crear uno: ruta -> tramo cerrado -> trayecto alterno -> motivo y vigencia.
 */
export default function RouteDetourDrawer({
  detours,
  demoMode,
  onExit,
  onEditorChange,
  onSelectRoute,
  onCreate,
  onUpdate,
  onDelete,
}) {
  const [view, setView] = useState('list'); // list | new
  const [previewId, setPreviewId] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [notice, setNotice] = useState({ kind: '', text: '' });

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

  // Los manejadores del mapa leen siempre el estado más reciente
  const live = useRef({});
  live.current = { base, clicked, phase, waypoints };
  const snapSeq = useRef(0);
  const snapAbort = useRef(null);

  const resetWizard = useCallback(() => {
    if (snapAbort.current) snapAbort.current.abort();
    snapSeq.current += 1;
    setRouteId(null);
    setRouteSearch('');
    setDirection('ida');
    setClicked([]);
    setWaypoints([]);
    setDetourPath([]);
    setSnapping(false);
    setReason('');
    setStartsLocal('');
    setEndsLocal('');
    setPublishNow(true);
    setFormError('');
  }, []);

  const resetPoints = useCallback(() => {
    if (snapAbort.current) snapAbort.current.abort();
    snapSeq.current += 1;
    setClicked([]);
    setWaypoints([]);
    setDetourPath([]);
    setSnapping(false);
    setFormError('');
  }, []);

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
    setWaypoints([...wps, coords]);
  }, []);

  const handleDragWaypoint = useCallback((idx, coords) => {
    setWaypoints((prev) => prev.map((pt, i) => (i === idx ? coords : pt)));
  }, []);
  const handleRemoveWaypoint = useCallback((idx) => {
    setWaypoints((prev) => prev.filter((_, i) => i !== idx));
  }, []);

  // Trayecto alterno por calles reales (si el servicio no responde, se traza en línea recta)
  useEffect(() => {
    if (closed.length < 2 || waypoints.length === 0) {
      setDetourPath([]);
      setSnapping(false);
      setSnapOk(true);
      setOverlapM(0);
      return undefined;
    }
    const start = closed[0];
    const end = closed[closed.length - 1];
    const points = [start, ...waypoints, end];
    if (snapAbort.current) snapAbort.current.abort();
    const ctrl = new AbortController();
    snapAbort.current = ctrl;
    const seq = ++snapSeq.current;
    setSnapping(true);
    api
      .snapRouteSegment(points, ctrl.signal, respectOneWay ? 'car' : 'foot', closed)
      .then((res) =>
        Array.isArray(res?.coords) && res.coords.length >= 2
          ? { coords: res.coords, ok: res.snapped !== false, overlap: res.avoidsClosed === false ? Math.round((res.overlapKm || 0) * 1000) : 0 }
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
    return () => ctrl.abort();
  }, [closed, waypoints, retryTick, respectOneWay]);

  useEffect(() => () => snapAbort.current?.abort(), []);

  // Cada punto se pega al trazo ya ajustado a calles (así no queda flotando sobre una cuadra)
  const shownWaypoints = useMemo(() => {
    if (detourPath.length < 2) return waypoints;
    return waypoints.map((pt) => {
      const proj = projectPointOnRoute(pt, detourPath);
      return proj.distToRouteKm <= 0.12 ? proj.snappedCoords : pt;
    });
  }, [waypoints, detourPath]);

  // Lo que el mapa dibuja: el asistente, o la vista previa de un desvío de la lista
  const previewDetour = useMemo(() => detours.find((d) => d.id === previewId) || null, [detours, previewId]);
  const editor = useMemo(() => {
    if (view === 'new' && route) {
      return {
        routeId: route.id,
        phase,
        closed,
        closedAnchors: closed.length >= 2 ? [closed[0], closed[closed.length - 1]] : clicked,
        direction,
        // Los puntos se muestran sobre la calle por la que realmente pasa el trazo
        waypoints: shownWaypoints,
        detourPath,
        guide: (snapping || !snapOk) && closed.length >= 2 && waypoints.length > 0 ? [closed[0], ...waypoints, closed[closed.length - 1]] : [],
        onMapClick: handleMapClick,
        onDragWaypoint: handleDragWaypoint,
        onRemoveWaypoint: handleRemoveWaypoint,
      };
    }
    if (view === 'list' && previewDetour) {
      return { routeId: previewDetour.routeId, direction: previewDetour.direction, phase: 'preview', closed: previewDetour.closed, closedAnchors: [], waypoints: [], detourPath: previewDetour.detour };
    }
    return null;
  }, [view, route, direction, phase, closed, clicked, shownWaypoints, waypoints, snapping, snapOk, detourPath, previewDetour, handleMapClick, handleDragWaypoint, handleRemoveWaypoint]);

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
    if (waypoints.length === 0 || detourPath.length < 2) return setFormError('Toque en el mapa las calles del desvío.');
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

  const q = normalizeText(routeSearch.trim());
  const filteredRoutes = q
    ? ROUTES.filter((r) => normalizeText(r.name).includes(q) || normalizeText(r.code).includes(q) || normalizeText(r.officialName).includes(q))
    : ROUTES;

  const closedTip =
    clicked.length === 0
      ? 'Paso 1 · Toque sobre la línea de la ruta donde empieza el cierre (A).'
      : clicked.length === 1
      ? 'Toque ahora donde termina el cierre (B).'
      : `Tramo cerrado de ${closedKm.toFixed(2)} km marcado en rojo.`;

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
                {detours.map((d) => {
                  const r = ROUTES.find((item) => item.id === d.routeId);
                  const demo = isDemoDetour(d);
                  const busy = busyId === d.id;
                  return (
                    <div key={d.id} className={`detour-item${previewId === d.id ? ' previewing' : ''}`}>
                      <div className="detour-item-top">
                        {r ? <RouteLabel route={r} /> : <strong>{d.routeId}</strong>}
                        <span className={`pill-badge ${STATUS_TONE[d.status] || ''}`}>{STATUS_LABEL[d.status]}</span>
                      </div>
                      <div className="detour-item-reason">{d.reason}</div>
                      <div className="detour-item-meta">
                        {dirLabel(d.direction)} · {formatDetourWindow(d)}
                        {demo && (
                          <span className="demo-tag" style={{ marginLeft: 6 }}>
                            <FlaskConical size={10} aria-hidden="true" /> Ejemplo
                          </span>
                        )}
                      </div>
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
                          onClick={() => {
                            const next = previewId === d.id ? null : d.id;
                            setPreviewId(next);
                            if (next) onSelectRoute(d.routeId);
                          }}
                        >
                          <Eye size={12} /> {previewId === d.id ? 'Ocultar' : 'Ver en mapa'}
                        </button>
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

            <div>
              <div className="remap-section-label">Sentido del cierre</div>
              <div className="remap-dir-grid" role="group" aria-label="Sentido de la ruta con el tramo cerrado">
                <button type="button" className={`remap-dir-btn ${direction === 'ida' ? 'active' : ''}`} onClick={() => changeDirection('ida')}>
                  <strong>Ida</strong>
                </button>
                <button
                  type="button"
                  className={`remap-dir-btn ${direction === 'vuelta' ? 'active' : ''}`}
                  onClick={() => changeDirection('vuelta')}
                  disabled={!hasVuelta}
                  style={!hasVuelta ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}
                >
                  <strong>Vuelta</strong>
                </button>
              </div>
            </div>

            <div className={`detour-step${phase === 'closed' ? ' current' : ' done'}`}>
              <div className="detour-step-title">
                <span className="detour-step-num">1</span> Tramo cerrado
                {clicked.length > 0 && (
                  <button type="button" className="btn-soft" style={{ padding: '3px 8px', ...small, marginLeft: 'auto' }} onClick={resetPoints}>
                    <Eraser size={12} /> Volver a marcar
                  </button>
                )}
              </div>
              <div className="remap-tip-box">{closedTip}</div>
            </div>

            <div className={`detour-step${phase === 'detour' ? ' current' : ''}`} aria-disabled={phase !== 'detour'}>
              <div className="detour-step-title">
                <span className="detour-step-num">2</span> Desvío por otras calles
                {waypoints.length > 0 && (
                  <button type="button" className="btn-soft" style={{ padding: '3px 8px', ...small, marginLeft: 'auto' }} onClick={() => setWaypoints((prev) => prev.slice(0, -1))}>
                    <Undo2 size={12} /> Quitar último
                  </button>
                )}
              </div>
              <div className="remap-tip-box">
                {phase !== 'detour'
                  ? 'Primero marque el tramo cerrado.'
                  : snapping
                  ? 'Trazando el desvío por calles y avenidas de Culiacán...'
                  : !snapOk && waypoints.length > 0
                  ? 'No se pudo trazar el desvío por calles (el servicio de calles no respondió). La línea punteada es solo una guía.'
                  : overlapM > 0
                  ? `El trazo aún recorre unos ${overlapM} m del tramo cerrado (en rojo). Mueva o agregue puntos para rodearlo por otra calle.`
                  : waypoints.length === 0
                  ? 'Toque en el mapa las calles por donde pasarán los camiones, desde A hasta B. Se traza por vialidades reales.'
                  : `${waypoints.length} ${waypoints.length === 1 ? 'punto' : 'puntos'} · Arrastre un punto para moverlo o toque más para ajustar el trayecto.`}
              </div>
              <label className="detour-oneway">
                <input type="checkbox" checked={respectOneWay} onChange={(e) => setRespectOneWay(e.target.checked)} />
                <span>Respetar el sentido de las calles (puede dar rodeos)</span>
              </label>
              {!snapping && !snapOk && waypoints.length > 0 && (
                <button type="button" className="btn-soft" style={{ padding: '6px 10px', ...small, marginTop: 6 }} onClick={() => setRetryTick((n) => n + 1)}>
                  <RefreshCw size={12} /> Reintentar trazado
                </button>
              )}
            </div>

            <div className={`detour-step${phase === 'detour' && waypoints.length > 0 ? ' current' : ''}`}>
              <div className="detour-step-title">
                <span className="detour-step-num">3</span> Motivo y vigencia
              </div>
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
            style={{ width: '100%', padding: '11px 14px', fontSize: 'calc(0.84rem * var(--text-scale, 1))', opacity: saving || snapping ? 0.6 : 1 }}
            onClick={handleSave}
            disabled={saving || snapping}
          >
            <Save size={16} />
            {saving ? 'Guardando desvío...' : snapping ? 'Trazando desvío...' : publishNow ? 'Publicar desvío' : 'Guardar desvío'}
          </button>
        </div>
      )}
    </div>
  );
}
