// Capa única para lo que depende del teléfono: avisos del sistema, vibración, GPS y pantalla.
// Hoy usa las APIs web. Al empaquetar con Capacitor solo se cambia este archivo
// (LocalNotifications/PushNotifications, Haptics, geolocalización en segundo plano, KeepAwake).

export function notificationStatus() {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return window.Notification.permission; // 'default' | 'granted' | 'denied'
}

// Debe llamarse desde un toque del usuario, nunca al abrir la app
export async function requestNotificationPermission() {
  const status = notificationStatus();
  if (status !== 'default') return status;
  try {
    return await window.Notification.requestPermission();
  } catch {
    return notificationStatus();
  }
}

export async function showSystemNotification(title, body, tag) {
  if (notificationStatus() !== 'granted') return false;
  const options = { body, tag, renotify: Boolean(tag), icon: '/icon-192.png', lang: 'es-MX' };
  try {
    // Android solo permite notificar a través del service worker
    const registration = await navigator.serviceWorker?.getRegistration();
    if (registration) {
      await registration.showNotification(title, options);
      return true;
    }
    new window.Notification(title, options);
    return true;
  } catch {
    return false;
  }
}

export function vibrate(pattern = [180, 90, 220]) {
  try {
    navigator.vibrate?.(pattern);
  } catch {}
}

// Seguimiento de posición que se reinicia solo si el navegador deja de entregar lecturas.
// onStatus recibe 'ok' | 'lost' | 'denied'. Devuelve la función para detenerlo.
export function watchPosition(onPosition, onStatus = () => {}, { silenceMs = 30000 } = {}) {
  if (!navigator.geolocation) {
    onStatus('denied');
    return () => {};
  }
  let watchId = null;
  let lastFix = Date.now();
  let stopped = false;

  const start = () => {
    if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    watchId = navigator.geolocation.watchPosition(
      (position) => {
        lastFix = Date.now();
        onStatus('ok');
        onPosition(position);
      },
      (error) => {
        if (error?.code === 1) onStatus('denied');
        else if (Date.now() - lastFix >= silenceMs) onStatus('lost');
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 }
    );
  };

  const check = setInterval(() => {
    if (stopped || Date.now() - lastFix < silenceMs) return;
    onStatus('lost');
    start();
  }, 10000);

  // Al volver a la app el seguimiento puede haber quedado congelado
  const onVisible = () => {
    if (document.visibilityState === 'visible') start();
  };
  document.addEventListener('visibilitychange', onVisible);
  start();

  return () => {
    stopped = true;
    clearInterval(check);
    document.removeEventListener('visibilitychange', onVisible);
    if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  };
}
