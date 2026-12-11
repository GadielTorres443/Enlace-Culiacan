export const minutesWord = (n) => (Number(n) === 1 ? 'minuto' : 'minutos');

// Por debajo de 50 m la distancia redondeada saldría como «0.0 km»
export const isArriving = (km) => Number(km) < 0.05;
export const kmText = (km) => (isArriving(km) ? 'menos de 50 m' : `${Number(km).toFixed(1)} km`);
