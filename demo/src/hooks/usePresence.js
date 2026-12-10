import { useEffect, useState } from 'react';

// Mantiene montado un menú mientras dura su animación de cierre.
// El tiempo debe cubrir --menu-dur (index.css).
export default function usePresence(open, exitMs = 190) {
  const [rendered, setRendered] = useState(open);
  if (open && !rendered) setRendered(true);

  useEffect(() => {
    if (open || !rendered) return undefined;
    const timer = setTimeout(() => setRendered(false), exitMs);
    return () => clearTimeout(timer);
  }, [open, rendered, exitMs]);

  return { mounted: open || rendered, closing: !open && rendered };
}
