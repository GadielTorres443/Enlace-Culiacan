export const minutesWord = (n) => (Number(n) === 1 ? 'minuto' : 'minutos');

// Por debajo de 50 m la distancia redondeada saldría como «0.0 km»
export const isArriving = (km) => Number(km) < 0.05;
export const kmText = (km) => (isArriving(km) ? 'menos de 50 m' : `${Number(km).toFixed(1)} km`);

// «hace 3 min» cuando la última posición ya no es reciente; vacío si es de hace menos de un minuto
export const positionAge = (ms, now = Date.now()) => {
  const minutes = ms ? Math.floor((now - ms) / 60000) : 0;
  if (minutes < 1) return '';
  return minutes < 60 ? `hace ${minutes} min` : `hace ${Math.floor(minutes / 60)} h`;
};