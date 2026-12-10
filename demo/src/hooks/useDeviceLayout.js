import { useState, useEffect } from 'react';

function detectDevice(width) {
  if (width < 768) {
    return { type: 'mobile', label: 'Móvil', isMobile: true, isTablet: false, isDesktop: false };
  }
  if (width < 1160) {
    return { type: 'tablet', label: 'Tablet', isMobile: false, isTablet: true, isDesktop: false };
  }
  return { type: 'desktop', label: 'Escritorio', isMobile: false, isTablet: false, isDesktop: true };
}

export function useDeviceLayout() {
  const [device, setDevice] = useState(() =>
    typeof window !== 'undefined' ? detectDevice(window.innerWidth) : detectDevice(1440)
  );

  useEffect(() => {
    const handleResize = () => {
      setDevice(detectDevice(window.innerWidth));
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  return device;
}
