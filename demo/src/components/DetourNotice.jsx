import React from 'react';
import { Construction, CheckCircle2 } from 'lucide-react';
import { formatDetourWindow } from '../utils/detours';

// Aviso de los desvíos en vigor de una ruta. Lo usan el Pasajero y el Chofer.
// `onAck` agrega un botón para marcar el aviso como leído (solo el Chofer).
export default function DetourNotice({ detours, heading, onAck, ackLabel = 'Entendido', alert = false }) {
  if (!detours || detours.length === 0) return null;
  return (
    <div className="detour-notice" role={alert ? 'alert' : 'status'}>
      <div className="detour-notice-head">
        <Construction size={16} aria-hidden="true" />
        <strong>{heading || (detours.length > 1 ? 'Esta ruta tiene desvíos vigentes' : 'Esta ruta tiene un desvío vigente')}</strong>
      </div>
      <ul className="detour-notice-list">
        {detours.map((d) => (
          <li key={d.id}>
            <span>{d.reason}</span>
            <small>
              {d.direction === 'vuelta' ? 'Vuelta' : 'Ida'} · {formatDetourWindow(d)}
            </small>
          </li>
        ))}
      </ul>
      <div className="detour-legend" aria-label="Cómo verlo en el mapa">
        <span><i className="detour-swatch closed" aria-hidden="true" /> Tramo cerrado (rojo)</span>
        <span><i className="detour-swatch alt" aria-hidden="true" /> Desvío (morado, rayado)</span>
      </div>
      {onAck && (
        <button type="button" className="btn-soft detour-ack" onClick={onAck}>
          <CheckCircle2 size={14} aria-hidden="true" /> {ackLabel}
        </button>
      )}
    </div>
  );
}
