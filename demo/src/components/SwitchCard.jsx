import React from 'react';
import { Accessibility, Snowflake } from 'lucide-react';

// Tarjeta con interruptor: toda la tarjeta es el control, no solo el interruptor
function SwitchCard({ id, icon, title, hint, label, value, onChange, disabled = false, compact = false, className = '' }) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={value}
      aria-label={label}
      disabled={disabled}
      className={`form-switch-card ${className}${compact ? ' compact' : ''}${value ? ' is-on' : ''}`}
      onClick={() => onChange(!value)}
    >
      <span className="form-switch-text">
        <strong>
          {icon}
          {title}
        </strong>
        {!compact && <small>{hint}</small>}
      </span>
      <span className={`toggle-switch ${value ? 'on' : ''}`} aria-hidden="true">
        <span className="toggle-thumb" />
      </span>
    </button>
  );
}

export function AcSwitch(props) {
  return (
    <SwitchCard
      id="ac-switch"
      {...props}
      className="ac-switch-card"
      icon={<Snowflake size={15} className="ac-flake" aria-hidden="true" />}
      title="Aire acondicionado"
      hint="La unidad cuenta con aire acondicionado funcionando"
      label="Indicar si la unidad cuenta con aire acondicionado"
    />
  );
}

export function RampSwitch(props) {
  return (
    <SwitchCard
      {...props}
      icon={<Accessibility size={15} aria-hidden="true" />}
      title="Rampa de accesibilidad"
      hint="La unidad cuenta con rampa para personas con discapacidad"
      label="Indicar si la unidad cuenta con rampa para personas con discapacidad"
    />
  );
}
