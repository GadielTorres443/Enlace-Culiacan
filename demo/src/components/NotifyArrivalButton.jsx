import React, { useEffect, useState } from 'react';
import { Bell, BellRing } from 'lucide-react';
import { getPointToPolylineDistanceKm } from '../data/culiacanRoutes';

// Solo se puede pedir el aviso estando junto a la ruta
export const NOTIFY_RADIUS_KM = 0.5;

// Distancia al trazo (Ida o Vuelta), no solo a las paradas
export function distanceToRouteKm(coords, route) {
  const lines = [route.ida, route.vuelta].filter((line) => line?.length >= 2);
  return Math.min(...(lines.length ? lines : [route.waypoints]).map((line) => getPointToPolylineDistanceKm(coords, line)));
}

const distanceText = (km) => (km < 1 ? `${Math.ceil((km * 1000) / 10) * 10} m` : `${km.toFixed(1)} km`);

function useOnline() {
  const [online, setOnline] = useState(() => navigator.onLine !== false);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

function hint(distanceKm, permission, active, online) {
  if (active && !online) return 'Sin conexión: no llegan posiciones nuevas; el aviso se retrasará.';
  if (distanceKm === null) {
    if (active) return 'Sin ubicación por ahora; el aviso sigue activo.';
    if (permission === 'requesting') return 'Buscando tu ubicación…';
    if (permission === 'outside') return 'Tu ubicación está fuera de Culiacán.';
    return 'Activa tu ubicación para recibir el aviso.';
  }
  if (distanceKm <= NOTIFY_RADIUS_KM) return '';
  return active
    ? `Te alejaste a ${distanceText(distanceKm)} de la ruta; el aviso sigue activo.`
    : `La ruta pasa a ${distanceText(distanceKm)}; acércate a 500 m.`;
}

export default function NotifyArrivalButton({ distanceKm, permission, active, onToggle, onRequestLocation }) {
  const near = distanceKm !== null && distanceKm <= NOTIFY_RADIUS_KM;
  const online = useOnline();
  const note = hint(distanceKm, permission, active, online);
  const needsGps = distanceKm === null && permission !== 'requesting';

  return (
    <div className="notify-box">
      <button
        type="button"
        className={`notify-btn ${active ? 'on' : ''}`}
        onClick={onToggle}
        disabled={!active && !near}
        aria-pressed={active}
      >
        {active ? <BellRing size={17} aria-hidden="true" /> : <Bell size={17} aria-hidden="true" />}
        {active ? (online ? 'Te avisaremos · Cancelar' : 'Aviso activo sin conexión · Cancelar') : 'Recibir notificación'}
      </button>
      {note && (
        <div className="notify-note" role="status">
          <span>{note}</span>
          {needsGps && (
            <button type="button" className="notify-gps" onClick={onRequestLocation}>
              Activar GPS
            </button>
          )}
        </div>
      )}
    </div>
  );
}
