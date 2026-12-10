export const DEFAULT_THEME_ID = 'terracota';
export const THEME_STORAGE_KEY = 'enlace_culiacan_color_theme';

export const CULIACAN_THEMES = [
  {
    id: 'terracota',
    name: 'Tierra Rojiza',
    subtitle: 'Escudo y ladrillo tradicional de Culiacán',
    swatch: '#822026',
    swatchAccent: '#e9d6d1',
    metaLight: '#63161c',
    metaDark: '#120e0f',
  },
  {
    id: 'tres-rios',
    name: 'Tres Ríos',
    subtitle: 'Confluencia Humaya, Tamazula y Culiacán',
    swatch: '#14567b',
    swatchAccent: '#cbe0ec',
    metaLight: '#0e3d59',
    metaDark: '#0b1217',
  },
  {
    id: 'valle',
    name: 'Valle y Botánico',
    subtitle: 'Las Riberas, Jardín Botánico y valle agrícola',
    swatch: '#195e41',
    swatchAccent: '#cce3d8',
    metaLight: '#12442f',
    metaDark: '#0b1410',
  },
  {
    id: 'atardecer',
    name: 'Atardecer de Lomita',
    subtitle: 'Cielo cobrizo visto desde La Lomita',
    swatch: '#963412',
    swatchAccent: '#eed6c8',
    metaLight: '#6e240b',
    metaDark: '#140e0b',
  },
  {
    id: 'puente-negro',
    name: 'Puente Negro',
    subtitle: 'Acero ferroviario histórico sobre el río',
    swatch: '#2e3b4c',
    swatchAccent: '#d5dce4',
    metaLight: '#1e2733',
    metaDark: '#0c0e12',
  },
];

export function loadSavedThemeId() {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved && CULIACAN_THEMES.some((t) => t.id === saved)) {
      return saved;
    }
  } catch {}
  return DEFAULT_THEME_ID;
}
