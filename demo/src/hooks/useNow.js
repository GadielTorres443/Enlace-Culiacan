import { useEffect, useState } from 'react';

// Hora actual que se refresca cada `everyMs`: sirve para saber cuándo empieza o termina una vigencia
export default function useNow(everyMs = 30000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}
