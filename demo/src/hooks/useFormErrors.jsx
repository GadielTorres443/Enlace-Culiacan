import React, { useCallback, useState } from 'react';

function messageFor(el) {
  const { validity } = el;
  if (validity.valueMissing) return 'Este dato es obligatorio.';
  if (validity.typeMismatch && el.type === 'email') return 'El correo no es válido. Ejemplo: nombre@correo.com';
  return el.title || 'Revise este dato.';
}

// Validación con mensajes propios bajo cada campo (el formulario lleva noValidate)
export default function useFormErrors() {
  const [errors, setErrors] = useState({});

  const reveal = (id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'center' });
  };

  const fail = useCallback((id, message) => {
    setErrors({ [id]: message });
    reveal(id);
  }, []);

  const check = useCallback((form) => {
    const found = {};
    for (const el of form.elements) {
      if (el.id && el.willValidate && !el.validity.valid) found[el.id] = messageFor(el);
    }
    setErrors(found);
    const [first] = Object.keys(found);
    if (first) reveal(first);
    return !first;
  }, []);

  const clear = useCallback((id) => {
    setErrors((prev) => {
      if (!prev[id]) return prev;
      const { [id]: _, ...rest } = prev;
      return rest;
    });
  }, []);

  return {
    check,
    fail,
    clear,
    formProps: { noValidate: true, onInput: (e) => clear(e.target.id) },
    inputProps: (id) => (errors[id] ? { 'aria-invalid': true, 'aria-describedby': `${id}-error` } : {}),
    errorFor: (id) =>
      errors[id] ? (
        <span className="field-error" id={`${id}-error`} role="alert">
          {errors[id]}
        </span>
      ) : null,
  };
}
