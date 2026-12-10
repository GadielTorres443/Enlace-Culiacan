import React, { useState, useRef, useEffect } from 'react';
import { ChevronDown } from 'lucide-react';
import usePresence from '../hooks/usePresence';

// Desplegable propio (reemplaza al <select> nativo) con teclado y roles de listbox.
export default function AppSelect({ id, labelId, value, options, onChange }) {
  const [open, setOpen] = useState(false);
  const presence = usePresence(open);
  const wrapRef = useRef(null);
  const triggerRef = useRef(null);
  const listRef = useRef(null);

  const optionNodes = () => Array.from(listRef.current?.querySelectorAll('[role="option"]') || []);

  const close = () => {
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  };

  useEffect(() => {
    if (!open) return undefined;
    const nodes = optionNodes();
    const current = nodes[Math.max(0, options.indexOf(value))];
    current?.focus({ preventScroll: true });
    listRef.current?.parentElement.scrollIntoView({ block: 'nearest' });

    const handleOutside = (e) => {
      if (!wrapRef.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', handleOutside);
    return () => document.removeEventListener('pointerdown', handleOutside);
  }, [open]);

  const handleKeyDown = (e) => {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      return;
    }
    const nodes = optionNodes();
    const index = nodes.indexOf(document.activeElement);
    const next = {
      ArrowDown: Math.min(index + 1, nodes.length - 1),
      ArrowUp: Math.max(index - 1, 0),
      Home: 0,
      End: nodes.length - 1,
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    nodes[next]?.focus();
  };

  const handleBlur = (e) => {
    if (e.relatedTarget && !wrapRef.current?.contains(e.relatedTarget)) setOpen(false);
  };

  return (
    <div className="route-search-select app-select" ref={wrapRef} onKeyDown={handleKeyDown} onBlur={handleBlur}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className="route-search-trigger"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-labelledby={`${labelId} ${id}-value`}
      >
        <span id={`${id}-value`} className="route-search-trigger-text">
          {value}
        </span>
        <ChevronDown size={15} color="var(--ink-muted)" style={{ flexShrink: 0 }} />
      </button>

      {presence.mounted && (
        <div className={`route-search-dropdown${presence.closing ? ' is-closing' : ''}`}>
          <div ref={listRef} className="route-search-list" role="listbox" aria-labelledby={labelId}>
            {options.map((option) => (
              <button
                key={option}
                type="button"
                role="option"
                aria-selected={option === value}
                className={`gov-route-option ${option === value ? 'active' : ''}`}
                onClick={() => {
                  onChange(option);
                  close();
                }}
              >
                {option}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
