import React, { useState, useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { SlidersHorizontal, Type, Contrast, Volume2, Sun, Moon, Palette, Accessibility } from 'lucide-react';
import { CULIACAN_THEMES } from '../data/culiacanThemes';
import { speakText } from '../utils/accessibility';
import { withThemeFade } from '../utils/themeFade';
import ColorPicker from './ColorPicker';
import usePresence from '../hooks/usePresence';
import SettingsSection, { SettingsAccordionContext } from './SettingsSection';

// Botón "Ajustes" propio de cada app. El menú se monta dentro del marco de esa app
// (teléfono o panel lateral del admin), así nunca se sale de él.
export default function SettingsPanel({
  settings,
  darkMode,
  onToggleDarkMode,
  className = 'btn-soft',
  style,
  onOpen,
  children,
}) {
  const [host, setHost] = useState(null);
  const [openId, setOpenId] = useState(null);
  const triggerRef = useRef(null);
  const popoverRef = useRef(null);
  const open = Boolean(host);
  const presence = usePresence(open);
  // Recuerda dónde se montó el menú para poder animar su salida.
  const lastHostRef = useRef(null);
  if (host) lastHostRef.current = host;
  const portalHost = host || lastHostRef.current;
  const {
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
  } = settings;
  const isCustom = colorTheme === 'custom';
  const activeTheme = isCustom
    ? { name: 'Personalizado' }
    : CULIACAN_THEMES.find((t) => t.id === colorTheme) || CULIACAN_THEMES[0];
  const useCustom = () => {
    if (!isCustom) withThemeFade(() => setColorTheme('custom'));
  };

  useEffect(() => {
    if (!open) return undefined;
    const handlePointer = (e) => {
      if (triggerRef.current?.contains(e.target) || popoverRef.current?.contains(e.target)) return;
      setHost(null);
    };
    const handleKey = (e) => {
      if (e.key === 'Escape') setHost(null);
    };
    document.addEventListener('mousedown', handlePointer, true);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handlePointer, true);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  // Al cerrar Ajustes, todos los submenús vuelven a quedar plegados.
  useEffect(() => {
    if (!presence.mounted) setOpenId(null);
  }, [presence.mounted]);

  const accordion = useMemo(
    () => ({ openId, toggle: (id) => setOpenId((cur) => (cur === id ? null : id)) }),
    [openId]
  );

  const toggleOpen = () => {
    if (open) {
      setHost(null);
      return;
    }
    if (onOpen) onOpen();
    setHost(triggerRef.current.closest('.smartphone, .gov-drawer'));
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={className}
        style={style}
        onClick={toggleOpen}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label="Ajustes"
        title="Ajustes"
      >
        <SlidersHorizontal size={15} />
      </button>

      {presence.mounted && portalHost &&
        createPortal(
          <div ref={popoverRef} className={`a11y-popover app-settings-popover${presence.closing ? ' is-closing' : ''}`} role="dialog" aria-label="Ajustes">
            <SettingsAccordionContext.Provider value={accordion}>
              <SettingsSection id="apariencia" title="Apariencia y colores" summary={`${activeTheme.name} · ${darkMode ? 'Oscuro' : 'Claro'}`} icon={<Palette size={16} />}>
            <div className="theme-mini-block">
              <div className="theme-mini-label">
                Tema Culiacán
                <span>{activeTheme.name}</span>
              </div>
              <div className="theme-mini-strip" role="group" aria-label="Temas de colores de Culiacán">
                {CULIACAN_THEMES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className={`theme-mini-swatch ${colorTheme === t.id ? 'active' : ''}`}
                    onClick={() => withThemeFade(() => setColorTheme(t.id))}
                    aria-pressed={colorTheme === t.id}
                    aria-label={`Tema ${t.name}`}
                    title={`${t.name} — ${t.subtitle}`}
                  >
                    <span className="theme-mini-swatch-fill" style={{ background: t.swatch }} />
                  </button>
                ))}
                <button
                  type="button"
                  className={`theme-mini-swatch ${isCustom ? 'active' : ''}`}
                  onClick={useCustom}
                  aria-pressed={isCustom}
                  aria-label="Color personalizado"
                  title="Personalizado — elige tu color"
                >
                  <span
                    className="theme-mini-swatch-fill"
                    style={{
                      background: isCustom
                        ? customColor
                        : 'conic-gradient(#e5484d, #f5d90a, #30a46c, #0090ff, #8e4ec6, #e5484d)',
                    }}
                  />
                </button>
              </div>
            </div>
            {isCustom && (
              <ColorPicker
                color={customColor}
                darkMode={darkMode}
                onChange={setCustomColor}
              />
            )}
            <div className="gov-demo-toggle-row">
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 'calc(0.8rem * var(--text-scale, 1))', color: 'var(--ink)' }}>
                {darkMode ? <Sun size={15} color="var(--warn)" /> : <Moon size={15} color="var(--accent-text, var(--terra-800))" />} Modo oscuro
              </strong>
              <button
                type="button"
                role="switch"
                aria-checked={darkMode}
                aria-label="Activar o desactivar modo oscuro"
                className={`toggle-switch ${darkMode ? 'on' : ''}`}
                onClick={() => withThemeFade(onToggleDarkMode)}
              >
                <span className="toggle-thumb" />
              </button>
            </div>

              </SettingsSection>
              <SettingsSection id="accesibilidad" title="Accesibilidad y lectura" summary="Texto, contraste y voz" icon={<Accessibility size={16} />}>
            <button
              type="button"
              className={`a11y-option ${largeText ? 'active' : ''}`}
              onClick={() => setLargeText((v) => !v)}
              aria-pressed={largeText}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Type size={16} /> Texto grande (A+)
              </span>
              <span>{largeText ? 'Activado' : 'Apagado'}</span>
            </button>
            <button
              type="button"
              className={`a11y-option ${highContrast ? 'active' : ''}`}
              onClick={() => setHighContrast((v) => !v)}
              aria-pressed={highContrast}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Contrast size={16} /> Alto contraste AAA
              </span>
              <span>{highContrast ? 'Activado' : 'Apagado'}</span>
            </button>
            <button
              type="button"
              className={`a11y-option ${voiceEnabled ? 'active' : ''}`}
              onClick={() => {
                const next = !voiceEnabled;
                setVoiceEnabled(next);
                if (next) speakText('Asistente de voz de Enlace Culiacán activado.');
              }}
              aria-pressed={voiceEnabled}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Volume2 size={16} /> Lectura por voz
              </span>
              <span>{voiceEnabled ? 'Activado' : 'Apagado'}</span>
            </button>

              </SettingsSection>
              {children}
            </SettingsAccordionContext.Provider>
          </div>,
          portalHost
        )}
    </>
  );
}
