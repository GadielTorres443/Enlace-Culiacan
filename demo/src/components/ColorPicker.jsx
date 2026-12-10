import React, { useState, useEffect } from 'react';
import { buildCustomTheme, normalizeHex } from '../utils/customTheme';

function hexToHsl(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const l = (max + min) / 2;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d + 6) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
  }
  return { h: Math.round(h * 60), s: Math.round(s * 100), l: Math.round(l * 100) };
}

function hslToHex({ h, s, l }) {
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const channel = (n) => {
    const k = (n + h / 30) % 12;
    const v = l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(v * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}

// Selector de color propio; onChange aplica el color en vivo
export default function ColorPicker({ color, darkMode, onChange }) {
  const [hsl, setHsl] = useState(() => hexToHsl(color));
  const [hexDraft, setHexDraft] = useState(color);

  useEffect(() => {
    // Si el color vino del hex, mover los deslizadores; si vino de ellos,
    // se conservan (en grises o extremos el hex no guarda el matiz)
    setHsl((prev) => (hslToHex(prev) === color ? prev : hexToHsl(color)));
    setHexDraft(color);
  }, [color]);

  const slide = (key, value) => {
    const next = { ...hsl, [key]: Number(value) };
    setHsl(next);
    onChange(hslToHex(next));
  };

  const theme = buildCustomTheme(color, darkMode);
  const { h, s, l } = hsl;
  const sliders = [
    {
      key: 'h',
      label: 'Matiz',
      max: 360,
      unit: '°',
      track: [0, 60, 120, 180, 240, 300, 360].map((x) => hslToHex({ h: x, s: 75, l: 50 })),
    },
    {
      key: 's',
      label: 'Intensidad',
      max: 100,
      unit: '%',
      track: [0, 100].map((x) => hslToHex({ h, s: x, l })),
    },
    {
      key: 'l',
      label: 'Claridad',
      max: 100,
      unit: '%',
      track: [0, 50, 100].map((x) => hslToHex({ h, s, l: x })),
    },
  ];

  return (
    <div className="color-picker">
      {sliders.map((sl) => (
        <label key={sl.key} className="color-slider">
          {sl.label}
          <input
            type="range"
            min="0"
            max={sl.max}
            value={hsl[sl.key]}
            onChange={(e) => slide(sl.key, e.target.value)}
            aria-label={sl.label}
            aria-valuetext={`${hsl[sl.key]}${sl.unit}`}
            style={{ '--track': `linear-gradient(90deg, ${sl.track.join(', ')})` }}
          />
        </label>
      ))}

      <label className="theme-hex-field">
        Color (hex)
        <input
          type="text"
          value={hexDraft}
          maxLength={7}
          spellCheck={false}
          aria-invalid={!normalizeHex(hexDraft)}
          onChange={(e) => {
            setHexDraft(e.target.value);
            // Solo se aplica con los 6 dígitos, para no saltar mientras se escribe
            if (/^#?[0-9a-f]{6}$/i.test(e.target.value.trim())) {
              onChange(normalizeHex(e.target.value));
            }
          }}
          onBlur={() => setHexDraft(color)}
        />
      </label>
      {!normalizeHex(hexDraft) && (
        <small className="color-error" role="alert">
          Escribe un color como #1E90FF
        </small>
      )}

      <div
        className="color-preview"
        style={{ background: theme['--white'] || '#ffffff', color: theme['--accent-text'] }}
      >
        <strong>Así se verá</strong>
        <span style={{ background: theme['--terra-800'], color: theme['--on-accent'] }}>Botón</span>
        <small aria-live="polite" style={{ color: darkMode ? '#d0d0d0' : '#5f5253' }}>
          Letra {theme['--on-accent'] === '#ffffff' ? 'clara' : 'oscura'}
        </small>
      </div>
    </div>
  );
}
