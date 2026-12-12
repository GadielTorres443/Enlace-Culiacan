import React from 'react';

// Nombre de ruta en listas: hasta dos líneas, con la clave siempre visible en su propia columna
export default function RouteLabel({ route, detail }) {
  return (
    <span className="route-label">
      <span className="dot" style={{ background: route.color }} />
      <span className="route-label-text">
        <strong>{route.name}</strong>
        {(detail || route.isRemapped) && (
          <small>{[route.isRemapped && 'Trazo actualizado', detail].filter(Boolean).join(' · ')}</small>
        )}
      </span>
      <span className="route-label-code">{route.code}</span>
    </span>
  );
}
