import React, { useState } from 'react';
import { BellRing, Vibrate, Smartphone } from 'lucide-react';
import SettingsSection from './SettingsSection';
import { notificationStatus, requestNotificationPermission } from '../utils/platform';

const MINUTE_OPTIONS = [3, 5, 8];
const KEY = 'enlace_culiacan_arrival_alerts';
const DEFAULTS = { minutes: 3, sound: true, system: false };

export function loadArrivalPrefs() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(KEY) || '{}');
    return {
      minutes: MINUTE_OPTIONS.includes(saved.minutes) ? saved.minutes : DEFAULTS.minutes,
      sound: saved.sound !== false,
      system: saved.system === true,
    };
  } catch {
    return DEFAULTS;
  }
}

export function saveArrivalPrefs(prefs) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {}
}

function Option({ active, onClick, icon, label, value }) {
  return (
    <button type="button" className={`a11y-option arrival-option ${active ? 'active' : ''}`} onClick={onClick} aria-pressed={active}>
      <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        {icon} {label}
      </span>
      <span>{value}</span>
    </button>
  );
}

// Sección «Avisos de llegada» dentro de Ajustes del Pasajero
export default function ArrivalSettings({ prefs, onChange }) {
  const [permission, setPermission] = useState(notificationStatus);
  const set = (patch) => onChange({ ...prefs, ...patch });
  const systemOn = prefs.system && permission === 'granted';

  const toggleSystem = async () => {
    if (systemOn) {
      set({ system: false });
      return;
    }
    const result = await requestNotificationPermission();
    setPermission(result);
    set({ system: result === 'granted' });
  };

  return (
    <SettingsSection
      id="avisos"
      title="Avisos de llegada"
      summary={`Aviso a ${prefs.minutes} min · ${systemOn ? 'con notificación' : 'solo en la app'}`}
      icon={<BellRing size={16} />}
    >
      <div className="arrival-minutes" role="group" aria-label="Avisarme cuando falten">
        <span>Avisarme cuando falten</span>
        {MINUTE_OPTIONS.map((m) => (
          <button
            key={m}
            type="button"
            className={prefs.minutes === m ? 'btn-terra' : 'btn-soft'}
            onClick={() => set({ minutes: m })}
            aria-pressed={prefs.minutes === m}
          >
            {m} min
          </button>
        ))}
      </div>
      <Option
        active={prefs.sound}
        onClick={() => set({ sound: !prefs.sound })}
        icon={<Vibrate size={16} />}
        label="Sonido y vibración"
        value={prefs.sound ? 'Activado' : 'Apagado'}
      />
      <Option
        active={systemOn}
        onClick={toggleSystem}
        icon={<Smartphone size={16} />}
        label="Notificación del teléfono"
        value={systemOn ? 'Activado' : 'Apagado'}
      />
      <small className="arrival-note">
        <BellRing size={12} aria-hidden="true" />
        {permission === 'unsupported'
          ? 'Este navegador no permite notificaciones; verás el aviso dentro de la app.'
          : permission === 'denied'
          ? 'Las notificaciones están bloqueadas en el navegador; verás el aviso dentro de la app.'
          : 'Elige una ruta cercana y toca «Recibir notificación». La app debe seguir abierta.'}
      </small>
    </SettingsSection>
  );
}
