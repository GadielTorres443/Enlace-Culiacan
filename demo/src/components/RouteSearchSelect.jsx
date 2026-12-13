import React, { useState, useMemo, useRef, useEffect } from 'react';
import { Search, ChevronDown, X } from 'lucide-react';
import { ROUTES, normalizeText } from '../data/culiacanRoutes';
import usePresence from '../hooks/usePresence';
import RouteLabel from './RouteLabel';
import { prefersReducedMotion } from '../utils/motion';

/**
 * Reusable alphabetical (A-Z) accent-insensitive searchable route selector
 * used in Driver registration and standby shift screens.
 */
export default function RouteSearchSelect({
  id,
  value,
  onChange,
  ariaLabel = 'Buscar y seleccionar ruta oficial',
  placeholder = 'Buscar ruta (A–Z o clave)...',
  ...ariaProps
}) {
  const [open, setOpen] = useState(false);
  const presence = usePresence(open);
  const [query, setQuery] = useState('');
  const wrapRef = useRef(null);
  const dropdownRef = useRef(null);

  const selectedRoute = value ? ROUTES.find((r) => r.id === value) || null : null;

  useEffect(() => {
    if (open && dropdownRef.current) {
      dropdownRef.current.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    }
  }, [open]);

  // Al abrirse el teclado del teléfono la lista quedaba tapada: el buscador sube al inicio de lo visible
  useEffect(() => {
    if (!open) return undefined;
    const onResize = () => {
      if (dropdownRef.current?.contains(document.activeElement)) dropdownRef.current.scrollIntoView({ block: 'start' });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [open]);

  useEffect(() => {
    const handleOutside = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const handleKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', handleOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('pointerdown', handleOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, []);

  const filtered = useMemo(() => {
    const q = normalizeText(query.trim());
    if (!q) return ROUTES;
    return ROUTES.filter(
      (r) =>
        normalizeText(r.name).includes(q) ||
        normalizeText(r.code).includes(q) ||
        normalizeText(r.officialName).includes(q)
    );
  }, [query]);

  return (
    <div className="route-search-select" ref={wrapRef}>
      <button
        id={id}
        type="button"
        className="route-search-trigger"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label={selectedRoute ? `${ariaLabel}: ${selectedRoute.name} (${selectedRoute.code})` : ariaLabel}
        {...ariaProps}
      >
        {selectedRoute ? (
          <>
            <span className="dot" style={{ background: selectedRoute.color, width: 9, height: 9 }} />
            <span className="route-search-trigger-text">{selectedRoute.name}</span>
            <span className="route-label-code">{selectedRoute.code}</span>
          </>
        ) : (
          <span className="route-search-trigger-text" style={{ color: 'var(--ink-muted)', fontWeight: 600 }}>
            Seleccionar ruta...
          </span>
        )}
        <ChevronDown size={15} color="var(--ink-muted)" style={{ flexShrink: 0 }} />
      </button>

      {presence.mounted && (
        <div ref={dropdownRef} className={`route-search-dropdown${presence.closing ? ' is-closing' : ''}`} role="listbox" aria-label={ariaLabel}>
          <div className="gov-route-search-box">
            <Search size={14} color="var(--ink-muted)" />
            <input
              type="text"
              autoFocus={!window.matchMedia('(pointer: coarse)').matches}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={placeholder}
              aria-label="Filtrar ruta por nombre o clave"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Limpiar búsqueda"
                style={{
                  border: 'none',
                  background: 'transparent',
                  cursor: 'pointer',
                  padding: 0,
                  display: 'flex',
                  alignItems: 'center',
                  color: 'var(--ink-muted)',
                }}
              >
                <X size={13} />
              </button>
            )}
          </div>

          <div className="route-search-list">
            {filtered.length === 0 ? (
              <div
                style={{
                  padding: '10px',
                  fontSize: 'calc(0.75rem * var(--text-scale, 1))',
                  color: 'var(--ink-muted)',
                  textAlign: 'center',
                }}
              >
                No se encontraron rutas con "{query}".
              </div>
            ) : (
              filtered.map((r) => {
                const active = selectedRoute?.id === r.id;
                return (
                  <button
                    key={r.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    className={`gov-route-option ${active ? 'active' : ''}`}
                    onClick={() => {
                      onChange(r.id);
                      setOpen(false);
                      setQuery('');
                    }}
                  >
                    <RouteLabel route={r} />
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
