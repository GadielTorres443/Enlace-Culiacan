import { useState, useEffect } from 'react';
import { CULIACAN_THEMES, loadSavedThemeId } from '../data/culiacanThemes';
import { normalizeHex } from '../utils/customTheme';

// Claves anteriores (compartidas): solo se leen la primera vez para no perder lo ya elegido
const LEGACY_A11Y_KEY = 'enlace_culiacan_a11y_prefs';

function readJson(key) {
  try {
    return JSON.parse(window.localStorage.getItem(key)) || null;
  } catch {
    return null;
  }
}

// Tema y accesibilidad propios de cada app: 'passenger' | 'driver' | 'admin'
export function useAppPrefs(app) {
  const storageKey = `enlace_culiacan_${app}_prefs`;
  const [initial] = useState(() => {
    const saved = readJson(storageKey) || {
      ...readJson(LEGACY_A11Y_KEY),
      colorTheme: loadSavedThemeId(),
    };
    return {
      colorTheme:
        saved.colorTheme === 'custom' || CULIACAN_THEMES.some((t) => t.id === saved.colorTheme)
          ? saved.colorTheme
          : CULIACAN_THEMES[0].id,
      customColor: normalizeHex(saved.customColor) || '#822026',
      largeText: Boolean(saved.largeText),
      highContrast: Boolean(saved.highContrast),
      voiceEnabled: Boolean(saved.voiceEnabled),
      darkMode: Boolean(saved.darkMode),
    };
  });
  const [colorTheme, setColorTheme] = useState(initial.colorTheme);
  const [customColor, setCustomColor] = useState(initial.customColor);
  const [largeText, setLargeText] = useState(initial.largeText);
  const [highContrast, setHighContrast] = useState(initial.highContrast);
  const [voiceEnabled, setVoiceEnabled] = useState(initial.voiceEnabled);
  // Lo usa el Chofer; Pasajero y Admin conservan sus claves de modo oscuro anteriores
  const [darkMode, setDarkMode] = useState(initial.darkMode);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        storageKey,
        JSON.stringify({ colorTheme, customColor, largeText, highContrast, voiceEnabled, darkMode })
      );
    } catch {}
  }, [storageKey, colorTheme, customColor, largeText, highContrast, voiceEnabled, darkMode]);

  return {
    app,
    colorTheme,
    setColorTheme,
    customColor,
    setCustomColor,
    largeText,
    setLargeText,
    highContrast,
    setHighContrast,
    voiceEnabled,
    setVoiceEnabled,
    darkMode,
    setDarkMode,
  };
}

// Clases y atributo que delimitan el tema/accesibilidad al contenedor de una app
export function appScope(settings) {
  return {
    className: [
      'app-scope',
      settings.highContrast ? 'high-contrast' : '',
      settings.largeText ? 'large-text' : '',
    ]
      .filter(Boolean)
      .join(' '),
    'data-theme': settings.colorTheme,
    'data-app': settings.app,
  };
}
