import React, { useState, useRef, useEffect } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';

/**
 * Interactive bottom sheet that supports both smooth pointer dragging (mouse & touch)
 * and 1-tap toggle on the handle bar to expand/collapse and reveal the full map behind it.
 */
export default function DraggableSheet({
  collapsedHeight = 112,
  expandedHeight = 458,
  midHeight, // opcional: posición intermedia en la que arranca la hoja
  onHeightChange,
  peekSummary,
  onCollapsedChange,
  resetScrollKey,
  children,
}) {
  const bodyRef = useRef(null);
  // Al cambiar de contenido (p. ej. otra ruta) el panel vuelve al inicio
  useEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [resetScrollKey]);
  // Posiciones de menor a mayor altura
  const snaps = midHeight
    ? [collapsedHeight, midHeight, expandedHeight]
    : [collapsedHeight, expandedHeight];
  const [snap, setSnap] = useState(() => snaps.length === 3 ? 1 : snaps.length - 1);
  const isCollapsed = snap === 0;
  const isMid = Boolean(midHeight) && snap === 1;

  const goTo = (next) => {
    setSnap(next);
    if (onCollapsedChange) onCollapsedChange(next === 0);
    if (onHeightChange) onHeightChange(snaps[next]);
  };
  // Un toque sube un nivel; desde arriba vuelve a recoger
  const cycle = () => goTo((snap + 1) % snaps.length);

  const [dragHeight, setDragHeight] = useState(null);
  const startYRef = useRef(0);
  const startHeightRef = useRef(expandedHeight);
  const movedRef = useRef(false);

  const currentHeight = dragHeight !== null ? dragHeight : snaps[snap];

  const handlePointerDown = (e) => {
    if (e.button !== 0) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    startYRef.current = e.clientY;
    startHeightRef.current = snaps[snap];
    movedRef.current = false;
    setDragHeight(startHeightRef.current);
  };

  const handlePointerMove = (e) => {
    if (dragHeight === null) return;
    const deltaY = e.clientY - startYRef.current; // positive = dragging down
    if (Math.abs(deltaY) > 5) {
      movedRef.current = true;
    }
    const next = Math.max(
      collapsedHeight - 10,
      Math.min(expandedHeight + 16, startHeightRef.current - deltaY)
    );
    setDragHeight(next);
  };

  const handlePointerUp = (e) => {
    if (dragHeight === null) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    if (!movedRef.current) {
      // Clean 1-click / 1-tap toggle on handle
      cycle();
    } else {
      // Se acomoda en la posición más cercana a donde se soltó
      const dist = (n) => Math.abs(snaps[n] - dragHeight);
      goTo(snaps.reduce((best, _, n) => (dist(n) < dist(best) ? n : best), 0));
    }
    setDragHeight(null);
  };

  const handlePointerCancel = (e) => {
    if (dragHeight === null) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {}
    setDragHeight(null);
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      cycle();
    }
  };

  return (
    <div
      className={`draggable-sheet ${dragHeight !== null ? 'dragging' : ''}`}
      style={{ height: `${currentHeight}px` }}
    >
      {/* Interactive Drag & Tap Handle */}
      <button
        type="button"
        className="sheet-drag-zone"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onKeyDown={handleKeyDown}
        aria-expanded={!isCollapsed}
        aria-label={isCollapsed || isMid ? 'Subir panel de controles' : 'Bajar panel para ver más mapa'}
        title="Arrastra o toca para ver más mapa"
      >
        <span className="sheet-handle" aria-hidden="true" />
        <span className="sheet-hint">
          {isCollapsed || isMid ? (
            <>
              <ChevronUp size={13} /> Subir panel
            </>
          ) : (
            <>
              <ChevronDown size={13} /> Deslizar para ver mapa
            </>
          )}
        </span>
      </button>

      {/* Content switches cleanly to compact peek header when collapsed */}
      <div className="sheet-scroll-body" ref={bodyRef}>
        {isCollapsed && dragHeight === null && peekSummary ? peekSummary : children}
      </div>
    </div>
  );
}
