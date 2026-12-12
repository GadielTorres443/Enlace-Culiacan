import React from 'react';
import { Snowflake } from 'lucide-react';

// Interruptor «Aire acondicionado» (mismo estilo que el de rampa de accesibilidad)
export default function AcSwitch({ value, onChange, disabled = false, compact = false, id = 'ac-switch' }) {
  return (
    <div className={`form-switch-card ac-switch-card${compact ? ' compact' : ''}${value ? ' is-on' : ''}`}>
      <div className="form-switch-text">
        <strong>
          <Snowflake size={15} className="ac-flake" aria-hidden="true" />
          Aire acondicionado
        </strong>
        {!compact && <small>La unidad cuenta con aire acondicionado funcionando</small>}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={value}
        aria-label="Indicar si la unidad cuenta con aire acondicionado"
        disabled={disabled}
        className={`toggle-switch ${value ? 'on' : ''}`}
        onClick={() => onChange(!value)}
      >
        <span className="toggle-thumb" />
      </button>
    </div>
  );
}
