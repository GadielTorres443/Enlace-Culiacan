// Tema a partir de un color elegido, cuidando el contraste (WCAG 2.x, mínimo AA 4.5:1)

const toRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (rgb) => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

export const normalizeHex = (value) => {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(value || '').trim());
  if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  return `#${h.toLowerCase()}`;
};

// mix(a, b, t): t = 0 devuelve a, t = 1 devuelve b
export const mix = (a, b, t) => {
  const to = toRgb(b);
  return toHex(toRgb(a).map((v, i) => v + (to[i] - v) * t));
};

const luminance = (hex) => {
  const [r, g, b] = toRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

// Acerca el color a `target` (negro o blanco) hasta lograr el contraste pedido contra `bg`
const ensure = (color, bg, ratio, target) => {
  let out = color;
  for (let t = 0.04; contrast(out, bg) < ratio && t <= 1.001; t += 0.04) out = mix(color, target, t);
  return out;
};

// Color de letra e iconos sobre el acento: blanco si alcanza AA; si no, oscuro
export const onColor = (bg) =>
  ['#ffffff', '#111111'].find((c) => contrast(c, bg) >= 4.5) || '#000000';

export function buildCustomTheme(color, dark) {
  const base = normalizeHex(color) || '#822026';
  const surface = dark ? '#1b1b1b' : '#ffffff';
  const pole = dark ? '#ffffff' : '#000000';
  // Un acento casi igual al fondo no se distinguiría como botón
  const accent = ensure(base, surface, 1.6, pole);
  const on = onColor(accent);
  // Las variantes se alejan del color de la letra, así el contraste solo puede mejorar
  const away = on === '#ffffff' ? '#000000' : '#ffffff';

  const tint = (t) => (dark ? mix('#1b1b1b', accent, t) : mix('#ffffff', accent, t));
  const t50 = tint(dark ? 0.08 : 0.04);
  const t100 = tint(dark ? 0.13 : 0.09);
  const t200 = tint(dark ? 0.28 : 0.2);
  const strongText = ensure(accent, t100, 7, pole);

  const vars = {
    '--terra-950': mix(accent, away, 0.3),
    '--terra-900': strongText,
    '--terra-800': accent,
    '--terra-700': mix(accent, away, 0.08),
    '--terra-600': mix(accent, dark ? '#ffffff' : '#808080', 0.2),
    '--terra-200': t200,
    '--terra-100': t100,
    '--terra-50': t50,
    '--brand-solid-strong': mix(accent, away, 0.18),
    '--brand-rgb': toRgb(accent).join(', '),
    '--brand-grad-from': accent,
    '--brand-grad-to': mix(accent, away, 0.3),
    '--brand-wave': on,
    '--on-accent': on,
    '--accent-text': ensure(accent, t100, 4.5, pole),
    '--glass-border': `rgba(${toRgb(strongText).join(', ')}, ${dark ? 0.18 : 0.14})`,
  };

  if (dark) {
    Object.assign(vars, {
      '--ivory': mix('#101010', accent, 0.04),
      '--white': mix('#1b1b1b', accent, 0.04),
      '--glass': 'rgba(27, 27, 27, 0.92)',
      '--ink': '#f4f4f4',
      '--ink-soft': '#d0d0d0',
      '--ink-muted': '#a3a3a3',
    });
  } else {
    vars['--ivory'] = mix('#f7f7f7', accent, 0.04);
    vars['--ink-muted'] = '#666666';
  }
  return vars;
}

const block = (selector, vars) =>
  `${selector}{${Object.entries(vars)
    .map(([k, v]) => `${k}:${v}`)
    .join(';')}}`;

// Reglas CSS limitadas al contenedor de una app; el alto contraste siempre gana
export function customThemeCss(app, color) {
  const scope = `.app-scope[data-app='${app}'][data-theme='custom']:not(.high-contrast)`;
  const darkSelectors = {
    passenger: [`.smartphone${scope}.passenger-dark`],
    driver: [`.smartphone${scope}.driver-night`],
    admin: [`${scope} .gov-canvas.admin-dark`, `body${scope}.shell-dark`],
  }[app];
  return (
    block(scope, buildCustomTheme(color, false)) +
    block(darkSelectors.join(','), buildCustomTheme(color, true))
  );
}
