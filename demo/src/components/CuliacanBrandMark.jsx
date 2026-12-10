import React, { useId } from 'react';

/**
 * Emblema propio de Enlace Culiacán:
 * Combina las 3 líneas fluidas de los Tres Ríos (Humaya, Tamazula y Culiacán)
 * convergiendo en un enlace continuo que se adapta al tema activo de Culiacán.
 */
export default function CuliacanBrandMark({ size = 38 }) {
  const gradId = useId();

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 44 44"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <rect width="44" height="44" rx="12" fill={`url(#${gradId})`} />
      <rect
        x="1"
        y="1"
        width="42"
        height="42"
        rx="11"
        stroke="rgba(255,255,255,0.22)"
        strokeWidth="1.5"
      />
      {/* Tres Ríos convergiendo en una ruta limpia */}
      <path
        d="M9 14C14 14 16 19 22 19C28 19 30 14 35 14"
        stroke="#FFFFFF"
        strokeWidth="2.8"
        strokeLinecap="round"
      />
      <path
        d="M9 22.5C15 22.5 17 25.5 22 25.5C27 25.5 29 22.5 35 22.5"
        stroke="rgba(255,255,255,0.88)"
        strokeWidth="2.8"
        strokeLinecap="round"
      />
      <path
        d="M12 31C16.5 31 18.5 29 22 29C25.5 29 27.5 31 32 31"
        style={{ stroke: 'var(--brand-wave, #F4D5C6)' }}
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      {/* Nodo central (Parada / Culiacán) */}
      <circle cx="22" cy="19" r="3" fill="#FFFFFF" />
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="44" y2="44" gradientUnits="userSpaceOnUse">
          <stop style={{ stopColor: 'var(--brand-grad-from, #8E2428)' }} />
          <stop offset="1" style={{ stopColor: 'var(--brand-grad-to, #5C1318)' }} />
        </linearGradient>
      </defs>
    </svg>
  );
}
