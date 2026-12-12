import React, { createContext, useContext, useEffect, useId, useRef } from 'react';
import { ChevronDown } from 'lucide-react';

// Acordeón de Ajustes: solo un submenú abierto a la vez. El estado vive en SettingsPanel.
export const SettingsAccordionContext = createContext(null);

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export default function SettingsSection({ id, title, summary, icon, children }) {
  const accordion = useContext(SettingsAccordionContext);
  const uid = useId();
  const rootRef = useRef(null);
  const contentRef = useRef(null);
  const open = accordion?.openId === id;
  const headId = `${uid}-head`;
  const bodyId = `${uid}-body`;

  // Al abrir, deja visible el submenú completo dentro del panel con scroll.
  useEffect(() => {
    if (!open) return undefined;
    const timer = setTimeout(
      () => rootRef.current?.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' }),
      prefersReducedMotion() ? 0 : 280
    );
    return () => clearTimeout(timer);
  }, [open]);

  // Si el contenido crece estando abierto (p. ej. aparece el selector de color), lo mantiene a la vista.
  useEffect(() => {
    if (!open || !contentRef.current || typeof ResizeObserver === 'undefined') return undefined;
    let last = contentRef.current.offsetHeight;
    const ro = new ResizeObserver(() => {
      const h = contentRef.current?.offsetHeight ?? 0;
      if (h > last) rootRef.current?.scrollIntoView({ block: 'nearest', behavior: 'auto' });
      last = h;
    });
    ro.observe(contentRef.current);
    return () => ro.disconnect();
  }, [open]);

  // Flechas, Inicio y Fin mueven el foco entre los encabezados.
  const onKeyDown = (e) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const heads = Array.from(
      e.currentTarget.closest('[role="dialog"]')?.querySelectorAll('.settings-section-head') || []
    );
    const i = heads.indexOf(e.currentTarget);
    if (i < 0) return;
    e.preventDefault();
    const next =
      e.key === 'Home' ? 0 : e.key === 'End' ? heads.length - 1
      : e.key === 'ArrowDown' ? (i + 1) % heads.length : (i - 1 + heads.length) % heads.length;
    heads[next].focus();
  };

  return (
    <div ref={rootRef} className={`settings-section${open ? ' is-open' : ''}`}>
      <button
        type="button"
        id={headId}
        className="settings-section-head"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => accordion?.toggle(id)}
        onKeyDown={onKeyDown}
      >
        <span className="settings-section-icon" aria-hidden="true">{icon}</span>
        <span className="settings-section-text">
          <strong>{title}</strong>
          {summary && <small>{summary}</small>}
        </span>
        <ChevronDown size={16} className="settings-section-chevron" aria-hidden="true" />
      </button>
      <div id={bodyId} role="region" aria-labelledby={headId} className="settings-section-body">
        <div className="settings-section-inner">
          <div ref={contentRef} className="settings-section-content">{children}</div>
        </div>
      </div>
    </div>
  );
}
