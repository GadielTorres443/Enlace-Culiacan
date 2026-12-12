import React, { useEffect, useRef } from 'react';

// Código de 6 dígitos: un solo campo real (autocompletado de SMS, pegado y lector de pantalla)
// dibujado como casillas. Se envía solo al completar los dígitos.
export default function CodeInput({ value, onChange, onComplete, length = 6, invalid = false, disabled = false, label, autoFocus = true, shakeKey = 0 }) {
  const ref = useRef(null);
  useEffect(() => {
    if (autoFocus && !disabled) ref.current?.focus();
  }, [autoFocus, disabled, shakeKey]);

  const handle = (e) => {
    const next = e.target.value.replace(/\D/g, '').slice(0, length);
    onChange(next);
    if (next.length === length && onComplete) onComplete(next);
  };

  return (
    <div className={`code-input${invalid ? ' invalid' : ''}`} key={shakeKey}>
      <input
        ref={ref}
        className="code-input-field"
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="one-time-code"
        maxLength={length}
        value={value}
        disabled={disabled}
        aria-label={label}
        aria-invalid={invalid}
        onChange={handle}
      />
      <div className="code-boxes" aria-hidden="true" onClick={() => ref.current?.focus()}>
        {Array.from({ length }, (_, i) => (
          <span
            key={i}
            className={`code-box${value[i] ? ' filled' : ''}${i === value.length && !disabled ? ' current' : ''}`}
          >
            {value[i] ? <b key={value[i] + i}>{value[i]}</b> : null}
          </span>
        ))}
      </div>
    </div>
  );
}
