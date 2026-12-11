import React from 'react';
import {
  Search,
  X,
  Waypoints,
  Move,
  Plus,
  Trash2,
  Undo2,
  Redo2,
  RotateCcw,
  Save,
  CheckCircle2,
  AlertTriangle,
  ArrowLeftRight,
  Route as RouteIcon,
} from 'lucide-react';
import { ROUTES, normalizeText } from '../data/culiacanRoutes';

/**
 * Dedicated Route Remapper panel rendered inside the Admin drawer.
 * Provides A-Z route search, directional switching (Ida/Vuelta), street-snapped
 * interactive map tools (Mover/Agregar/Quitar), undo/redo, restore GTFS baseline,
 * and persistent SQLite save.
 */
export default function RouteRemapDrawer({
  selectedRoute,
  showRouteList,
  onToggleRouteList,
  searchQuery,
  onSearchChange,
  onPickRoute,
  overrideIds,
  activeDirection,
  onChangeDirection,
  idaKm,
  vueltaKm,
  hasVuelta,
  activeTool,
  onChangeTool,
  snapToStreets,
  onToggleSnap,
  snappingBusy,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  isDirty,
  confirmExit,
  onRequestExit,
  onConfirmExit,
  onCancelExit,
  confirmReset,
  onRequestReset,
  onConfirmReset,
  onCancelReset,
  resetting,
  saving,
  onSave,
  errorMsg,
  successMsg,
  anchorCount,
}) {
  const q = normalizeText(searchQuery.trim());
  const filteredRoutes = q
    ? ROUTES.filter(
        (r) =>
          normalizeText(r.name).includes(q) ||
          normalizeText(r.code).includes(q) ||
          normalizeText(r.officialName).includes(q)
      )
    : ROUTES;

  const isSelectedEdited = Boolean(selectedRoute && overrideIds.has(selectedRoute.id));

  const toolTipCopy =
    activeTool === 'move'
      ? 'Arrastra cualquier punto numerado a otra calle o avenida. Toca los símbolos + sobre la línea para agregar un desvío.'
      : activeTool === 'add'
      ? 'Haz clic sobre cualquier calle o avenida del mapa para insertar un nuevo punto y desviar el trazo.'
      : anchorCount > 2
      ? 'Toca cualquier punto numerado en el mapa para eliminarlo y recalcular el tramo.'
      : 'La ruta debe conservar al menos 2 puntos (inicio y fin).';

  return (
    <div className="remap-drawer-shell">
      {/* Header */}
      <div className="drawer-head remap-drawer-head">
        <div className="drawer-head-row">
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
            <span className="remap-head-icon">
              <Waypoints size={15} />
            </span>
            <div className="drawer-head-title" style={{ margin: 0 }}>
              Remapear Rutas
            </div>
            {isSelectedEdited && (
              <span className="pill-badge access" style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', flexShrink: 0 }}>
                Editada
              </span>
            )}
          </div>

          <button
            type="button"
            className="btn-soft"
            style={{ padding: '5px 10px', fontSize: 'calc(0.75rem * var(--text-scale, 1))', flexShrink: 0 }}
            onClick={onRequestExit}
            aria-label="Salir del editor de rutas"
          >
            <X size={13} /> Salir
          </button>
        </div>

        {confirmExit && (
          <div className="inline-confirm-bar" role="alert">
            <span>¿Descartar cambios sin guardar?</span>
            <div style={{ display: 'inline-flex', gap: 4 }}>
              <button
                type="button"
                className="btn-soft"
                style={{ padding: '4px 8px', fontSize: 'calc(0.75rem * var(--text-scale, 1))' }}
                onClick={onCancelExit}
              >
                Seguir
              </button>
              <button
                type="button"
                className="btn-terra"
                style={{ padding: '4px 8px', fontSize: 'calc(0.75rem * var(--text-scale, 1))', background: 'var(--danger)' }}
                onClick={onConfirmExit}
              >
                Descartar
              </button>
            </div>
          </div>
        )}

        {/* Active Route Bar OR Search Prompt */}
        {selectedRoute && !showRouteList ? (
          <div className="remap-selected-card">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}>
              <span
                className="dot"
                style={{ background: selectedRoute.color, width: 11, height: 11, flexShrink: 0 }}
              />
              <div style={{ minWidth: 0 }}>
                <div className="remap-selected-name">
                  {selectedRoute.name}{' '}
                  <span style={{ opacity: 0.72, fontWeight: 700 }}>({selectedRoute.code})</span>
                </div>
                <div className="remap-selected-meta tabular">
                  {anchorCount} puntos de control · {isDirty ? 'Cambios sin guardar' : 'Sincronizada'}
                </div>
              </div>
            </div>

            <button
              type="button"
              className="btn-soft"
              style={{ padding: '5px 9px', fontSize: 'calc(0.75rem * var(--text-scale, 1))', flexShrink: 0 }}
              onClick={() => onToggleRouteList(true)}
            >
              <ArrowLeftRight size={12} /> Cambiar
            </button>
          </div>
        ) : (
          <div className="drawer-search-bar">
            <Search size={14} color="var(--accent-text, var(--terra-800))" />
            <input
              type="text"
              autoFocus
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Buscar ruta para remapear (A–Z o clave)..."
              aria-label="Buscar ruta entre las 47 oficiales para remapear"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                aria-label="Limpiar búsqueda de ruta"
              >
                <X size={13} />
              </button>
            )}
            {selectedRoute && (
              <button
                type="button"
                className="btn-soft"
                style={{ padding: '3px 7px', fontSize: 'calc(0.75rem * var(--text-scale, 1))' }}
                onClick={() => onToggleRouteList(false)}
              >
                Volver
              </button>
            )}
          </div>
        )}
      </div>

      {/* Body: Either Route Picker List OR Interactive Editing Controls */}
      <div className="drawer-body remap-drawer-body">
        {!selectedRoute || showRouteList ? (
          <>
            <div className="remap-section-label">
              <RouteIcon size={12} />
              {filteredRoutes.length} {filteredRoutes.length === 1 ? 'ruta disponible' : 'rutas disponibles'}
            </div>

            {filteredRoutes.length === 0 ? (
              <div className="hotspot-card" style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', color: 'var(--ink-muted)' }}>
                No se encontraron rutas con "{searchQuery}".
              </div>
            ) : (
              <div className="remap-route-list" role="listbox" aria-label="Rutas oficiales para remapear">
                {filteredRoutes.map((route) => {
                  const isCurrent = selectedRoute?.id === route.id;
                  const isCustom = overrideIds.has(route.id);
                  return (
                    <button
                      key={route.id}
                      type="button"
                      role="option"
                      aria-selected={isCurrent}
                      className={`remap-route-item ${isCurrent ? 'active' : ''}`}
                      onClick={() => onPickRoute(route.id)}
                    >
                      <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}>
                        <span className="dot" style={{ background: route.color, width: 9, height: 9 }} />
                        <span style={{ minWidth: 0, textAlign: 'left' }}>
                          <strong style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {route.name} <span style={{ opacity: 0.72, fontWeight: 700 }}>({route.code})</span>
                          </strong>
                          <small style={{ color: 'var(--ink-muted)', fontSize: 'calc(0.75rem * var(--text-scale, 1))' }}>
                            {route.kmIda} km Ida · {route.zone}
                          </small>
                        </span>
                      </span>
                      {isCustom && (
                        <span className="pill-badge access" style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', flexShrink: 0 }}>
                          Editada
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </>
        ) : (
          <>
            {/* Direction Switcher */}
            <div>
              <div className="remap-section-label">Sentido del trazo</div>
              <div className="remap-dir-grid" role="group" aria-label="Sentido de ruta a editar">
                <button
                  type="button"
                  className={`remap-dir-btn ${activeDirection === 'ida' ? 'active' : ''}`}
                  onClick={() => onChangeDirection('ida')}
                >
                  <strong>Ida</strong>
                  <span className="tabular">{idaKm.toFixed(1)} km</span>
                </button>
                <button
                  type="button"
                  className={`remap-dir-btn ${activeDirection === 'vuelta' ? 'active' : ''}`}
                  onClick={() => onChangeDirection('vuelta')}
                  disabled={!hasVuelta}
                  style={!hasVuelta ? { opacity: 0.5, cursor: 'not-allowed' } : undefined}
                >
                  <strong>Vuelta</strong>
                  <span className="tabular">
                    {hasVuelta ? `${vueltaKm.toFixed(1)} km` : 'Sin trazo'}
                  </span>
                </button>
              </div>
            </div>

            {/* Editing Tools */}
            <div>
              <div className="remap-section-label">Herramienta en mapa</div>
              <div className="remap-tool-grid" role="group" aria-label="Herramienta de edición de ruta">
                <button
                  type="button"
                  className={`remap-tool-btn ${activeTool === 'move' ? 'active' : ''}`}
                  onClick={() => onChangeTool('move')}
                >
                  <Move size={15} />
                  <span>Mover</span>
                </button>
                <button
                  type="button"
                  className={`remap-tool-btn ${activeTool === 'add' ? 'active' : ''}`}
                  onClick={() => onChangeTool('add')}
                >
                  <Plus size={15} />
                  <span>Agregar</span>
                </button>
                <button
                  type="button"
                  className={`remap-tool-btn ${activeTool === 'delete' ? 'active danger' : ''}`}
                  onClick={() => onChangeTool('delete')}
                >
                  <Trash2 size={15} />
                  <span>Quitar</span>
                </button>
              </div>
            </div>

            {/* Street Snapping Toggle */}
            <div className="remap-snap-card">
              <div style={{ minWidth: 0 }}>
                <strong style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', color: 'var(--ink)', display: 'block' }}>
                  Ajustar a calles y avenidas
                </strong>
                <small style={{ fontSize: 'calc(0.75rem * var(--text-scale, 1))', color: 'var(--ink-muted)', lineHeight: 1.3, display: 'block', marginTop: 2 }}>
                  {snapToStreets
                    ? 'Traza automáticamente sobre vialidades reales de Culiacán.'
                    : 'Modo libre (línea directa entre puntos sin ajuste vial).'}
                </small>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={snapToStreets}
                aria-label="Activar o desactivar ajuste automático a calles y avenidas"
                className={`toggle-switch ${snapToStreets ? 'on' : ''}`}
                onClick={onToggleSnap}
              >
                <span className="toggle-thumb" />
              </button>
            </div>

            {/* Undo / Redo / Restore GTFS Row */}
            <div className="remap-history-row">
              <button
                type="button"
                className="btn-soft"
                style={{ padding: '7px 9px', fontSize: 'calc(0.75rem * var(--text-scale, 1))' }}
                onClick={onUndo}
                disabled={!canUndo || snappingBusy || saving}
                title="Deshacer último movimiento"
              >
                <Undo2 size={13} /> Deshacer
              </button>
              <button
                type="button"
                className="btn-soft"
                style={{ padding: '7px 9px', fontSize: 'calc(0.75rem * var(--text-scale, 1))' }}
                onClick={onRedo}
                disabled={!canRedo || snappingBusy || saving}
                title="Rehacer movimiento"
              >
                <Redo2 size={13} /> Rehacer
              </button>
              <button
                type="button"
                className="btn-soft"
                style={{ padding: '7px 9px', fontSize: 'calc(0.75rem * var(--text-scale, 1))', marginLeft: 'auto' }}
                onClick={onRequestReset}
                disabled={(!isSelectedEdited && !isDirty) || snappingBusy || saving || resetting}
                title="Restaurar trazo oficial original GTFS"
              >
                <RotateCcw size={13} /> Restaurar
              </button>
            </div>

            {confirmReset && (
              <div className="inline-confirm-bar" role="alert">
                <span>¿Restaurar geometría oficial original?</span>
                <div style={{ display: 'inline-flex', gap: 4 }}>
                  <button
                    type="button"
                    className="btn-soft"
                    style={{ padding: '4px 8px', fontSize: 'calc(0.75rem * var(--text-scale, 1))' }}
                    onClick={onCancelReset}
                  >
                    No
                  </button>
                  <button
                    type="button"
                    className="btn-terra"
                    style={{ padding: '4px 8px', fontSize: 'calc(0.75rem * var(--text-scale, 1))', background: 'var(--danger)' }}
                    onClick={onConfirmReset}
                    disabled={resetting}
                  >
                    {resetting ? 'Restaurando...' : 'Sí, restaurar'}
                  </button>
                </div>
              </div>
            )}

            {/* Contextual Guidance Tip */}
            <div className="remap-tip-box">
              {snappingBusy
                ? 'Ajustando trazo por calles y avenidas de Culiacán...'
                : toolTipCopy}
            </div>

            {errorMsg && (
              <div className="form-error-msg" role="alert" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <AlertTriangle size={14} style={{ flexShrink: 0 }} />
                <span>{errorMsg}</span>
              </div>
            )}

            {successMsg && (
              <div className="remap-success-msg" role="status">
                <CheckCircle2 size={15} style={{ flexShrink: 0 }} />
                <span>{successMsg}</span>
              </div>
            )}
          </>
        )}
      </div>

      {/* Sticky Footer Save CTA */}
      {selectedRoute && !showRouteList && (
        <div className="remap-drawer-footer">
          <button
            type="button"
            className="btn-terra"
            style={{
              width: '100%',
              padding: '11px 14px',
              fontSize: 'calc(0.84rem * var(--text-scale, 1))',
              opacity: saving || snappingBusy || !isDirty ? 0.6 : 1,
            }}
            onClick={onSave}
            disabled={saving || snappingBusy || !isDirty}
          >
            <Save size={16} />
            {saving
              ? 'Guardando en base de datos...'
              : snappingBusy
              ? 'Ajustando calles...'
              : 'Guardar ruta en BD'}
          </button>
        </div>
      )}
    </div>
  );
}
