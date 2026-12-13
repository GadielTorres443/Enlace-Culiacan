import React, { useEffect, useState } from 'react';
import { ArrowLeft, RefreshCw, Smartphone } from 'lucide-react';
import CodeInput from './CodeInput';

// Segundo paso de "Ya estoy registrado": el código que llega al celular registrado.
// Se guarda en la pestaña: Android puede recargarla mientras el chofer va a leer el mensaje.
const KEY = 'enlace_culiacan_recuperacion';

export function loadRecovery() {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(KEY));
    return saved && saved.expiresAt > Date.now() ? saved : null;
  } catch {
    return null;
  }
}

export function saveRecovery(value) {
  try {
    if (value) window.sessionStorage.setItem(KEY, JSON.stringify(value));
    else window.sessionStorage.removeItem(KEY);
  } catch {}
}

export default function RecoverCode({ recovery, onConfirm, onResend, onBack }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [shake, setShake] = useState(0);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [dead, setDead] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => setDead(false), [recovery.recoveryId]);

  const expired = dead || now >= recovery.expiresAt;
  const wait = Math.max(0, Math.ceil((recovery.resendAt - now) / 1000));

  const run = async (action) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (err) {
      setError(err.message || 'No se pudo completar. Intente de nuevo.');
      setCode('');
      setShake((n) => n + 1);
      if (err.code === 'CODE_EXPIRED') setDead(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="reg-body driver-form">
      <div className="reg-hero-icon" aria-hidden="true">
        <Smartphone size={26} />
      </div>
      <h3 className="reg-title">Confirme que es usted</h3>
      <p className="reg-text">
        Enviamos un código de 6 dígitos a <strong>{recovery.sentTo}</strong>.
      </p>
      <CodeInput
        value={code}
        onChange={setCode}
        onComplete={(value) => run(() => onConfirm(value))}
        invalid={Boolean(error)}
        disabled={busy || expired}
        shakeKey={shake}
        label="Código para vincular su perfil"
      />
      <div className="reg-live" aria-live="polite">
        {expired && !error && <div className="reg-hint">El código venció. Pida uno nuevo.</div>}
        {error && <div className="form-error-msg reg-error" role="alert">{error}</div>}
      </div>
      <button type="button" className="btn-terra reg-primary" disabled={busy || expired || code.length < 6} onClick={() => run(() => onConfirm(code))}>
        {busy ? 'Verificando…' : 'Vincular mi perfil'}
      </button>
      <button type="button" className="btn-soft reg-secondary" disabled={busy || wait > 0} onClick={() => run(async () => { await onResend(); setCode(''); })}>
        <RefreshCw size={14} /> {wait > 0 ? <span className="tabular">Reenviar en {wait} s</span> : 'Reenviar código'}
      </button>
      <button type="button" className="btn-soft reg-secondary" onClick={onBack}>
        <ArrowLeft size={14} /> Cambiar datos
      </button>
    </div>
  );
}
