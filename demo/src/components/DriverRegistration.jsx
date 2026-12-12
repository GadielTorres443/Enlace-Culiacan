import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  FlaskConical,
  IdCard,
  Mail,
  RefreshCw,
  Smartphone,
  UserPlus,
  Accessibility,
  X,
} from 'lucide-react';
import { api } from '../utils/api';
import CodeInput from './CodeInput';
import AcSwitch from './AcSwitch';
import RouteSearchSelect from './RouteSearchSelect';
import AppSelect from './AppSelect';
import { getLastAc, rememberAc } from '../utils/acPref';

const STEPS = [
  { id: 'contacto', label: 'Contacto' },
  { id: 'correo', label: 'Correo' },
  { id: 'sms', label: 'Teléfono' },
  { id: 'docs', label: 'Documentos' },
  { id: 'unidad', label: 'Unidad' },
];

function useCountdown(seconds) {
  const [left, setLeft] = useState(seconds || 0);
  useEffect(() => {
    setLeft(seconds || 0);
    if (!seconds) return undefined;
    const t = setInterval(() => setLeft((v) => Math.max(0, v - 1)), 1000);
    return () => clearInterval(t);
  }, [seconds]);
  return left;
}

const fmt = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

function SuccessMark({ text }) {
  return (
    <div className="reg-success" role="status">
      <svg className="reg-check" viewBox="0 0 52 52" aria-hidden="true">
        <circle className="reg-check-circle" cx="26" cy="26" r="23" fill="none" />
        <path className="reg-check-tick" fill="none" d="M15 27l8 8 15-17" />
      </svg>
      <strong>{text}</strong>
    </div>
  );
}

// Paso de código (correo o SMS) con cuenta regresiva, reenvío y animación de error / éxito
function CodeStep({ channel, reg, onReg, onVerified, config }) {
  const isMail = channel === 'correo';
  const info = isMail ? reg.emailCode : reg.phoneCode;
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [shake, setShake] = useState(0);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [resending, setResending] = useState(false);
  const expires = useCountdown(info?.expiresInSec);
  const wait = useCountdown(info?.resendInSec);
  const dead = !info || expires === 0;

  const submit = useCallback(
    async (value) => {
      if (busy || done) return;
      setBusy(true);
      setError('');
      try {
        const next = await api.registroVerificar(reg, channel, value);
        setDone(true);
        setTimeout(() => onVerified({ ...reg, ...next }), 900);
      } catch (e) {
        setError(e.message);
        setShake((n) => n + 1);
        setCode('');
        if (e.code === 'TOO_MANY_ATTEMPTS' || e.code === 'CODE_EXPIRED') onReg({ ...reg, [isMail ? 'emailCode' : 'phoneCode']: null });
      } finally {
        setBusy(false);
      }
    },
    [busy, done, reg, channel, isMail, onReg, onVerified]
  );

  const resend = async () => {
    setResending(true);
    setError('');
    try {
      const next = await api.registroReenviar(reg, channel);
      onReg({ ...reg, ...next });
      setCode('');
      setShake((n) => n + 1);
    } catch (e) {
      setError(e.message);
    } finally {
      setResending(false);
    }
  };

  if (done) return <SuccessMark text={isMail ? 'Correo verificado' : 'Teléfono verificado'} />;
  const Icon = isMail ? Mail : Smartphone;
  return (
    <div className="reg-body">
      <div className="reg-hero-icon" aria-hidden="true">
        <Icon size={26} />
      </div>
      <h3 className="reg-title">{isMail ? 'Revisa tu correo' : 'Revisa tus mensajes'}</h3>
      <p className="reg-text">
        Enviamos un código de {config?.codeLength || 6} dígitos a <strong>{isMail ? reg.email : reg.phone}</strong>.
      </p>
      <CodeInput
        value={code}
        onChange={setCode}
        onComplete={submit}
        invalid={Boolean(error)}
        disabled={busy || dead}
        shakeKey={shake}
        label={`Código de verificación enviado por ${isMail ? 'correo' : 'SMS'}`}
      />
      <div className="reg-live" aria-live="polite">
        {error ? (
          <div className="form-error-msg reg-error" role="alert">{error}</div>
        ) : dead ? (
          <div className="reg-hint">El código venció. Pide uno nuevo.</div>
        ) : (
          <div className="reg-hint tabular">Vence en {fmt(expires)}</div>
        )}
      </div>
      <button type="button" className="btn-terra reg-primary" disabled={busy || code.length < 6 || dead} onClick={() => submit(code)}>
        {busy ? 'Verificando…' : 'Verificar código'}
      </button>
      <button type="button" className="btn-soft reg-secondary" disabled={resending || wait > 0} onClick={resend}>
        <RefreshCw size={14} className={resending ? 'reg-spin' : ''} />
        {wait > 0 ? <span className="tabular">Reenviar en {wait} s</span> : 'Reenviar código'}
      </button>
      {info && info.resendsLeft <= 1 && <div className="reg-hint">Solo queda {info.resendsLeft} envío.</div>}
    </div>
  );
}

export default function DriverRegistration({ config, concessionaires, onRegister, onCancel, canCancel }) {
  const [step, setStep] = useState('contacto');
  const [dir, setDir] = useState('fwd');
  const [reg, setReg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [contact, setContact] = useState({ email: '', phone: '' });
  const [docs, setDocs] = useState({ firstName: '', paternalSurname: '', maternalSurname: '', licenseNumber: '', claveElector: '' });
  const [docResult, setDocResult] = useState(null);
  const [unit, setUnit] = useState(() => ({
    unitCode: '',
    plate: '',
    concessionaire: concessionaires[0],
    routeId: '',
    accessible: false,
    hasAc: getLastAc(),
  }));
  const topRef = useRef(null);

  const go = (next, direction = 'fwd') => {
    setDir(direction);
    setError('');
    setStep(next);
    topRef.current?.scrollTo?.({ top: 0 });
  };
  const idx = STEPS.findIndex((s) => s.id === step);

  const submitContact = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const next = await api.registroIniciar(contact.email.trim(), contact.phone.trim());
      setReg(next);
      go('correo');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const submitDocs = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await api.registroDocumentos(reg, {
        ...docs,
        firstName: docs.firstName.trim(),
        paternalSurname: docs.paternalSurname.trim(),
        maternalSurname: docs.maternalSurname.trim(),
      });
      setDocResult(result);
      setTimeout(() => go('unidad'), 1100);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const submitUnit = async (e) => {
    e.preventDefault();
    setError('');
    if (!unit.unitCode.trim() || !unit.plate.trim()) return setError('Complete número económico y placas de la unidad.');
    if (!unit.routeId) return setError('Seleccione la ruta oficial asignada al operador.');
    setBusy(true);
    try {
      rememberAc(unit.hasAc);
      await onRegister(
        {
          ...unit,
          firstName: docs.firstName.trim().replace(/\s+/g, ' '),
          paternalSurname: docs.paternalSurname.trim().replace(/\s+/g, ' '),
          maternalSurname: docs.maternalSurname.trim().replace(/\s+/g, ' '),
          fullName: `${docs.firstName} ${docs.paternalSurname} ${docs.maternalSurname}`.trim().replace(/\s+/g, ' '),
          phone: reg.phone,
          licenseNumber: docs.licenseNumber,
          registroId: reg.registroId,
        },
        reg.registroToken
      );
    } catch (err) {
      setError(err.message || 'No fue posible completar el registro.');
    } finally {
      setBusy(false);
    }
  };

  const simulated = config?.documents?.simulated;

  return (
    <div className="reg-wizard">
      <div className="reg-stepper-wrap">
        <ol className="reg-stepper" aria-hidden="true">
          {STEPS.map((s, i) => (
            <li key={s.id} className={`reg-step-dot${i < idx ? ' done' : ''}${i === idx ? ' current' : ''}`}>
              <span className="reg-step-bar" />
            </li>
          ))}
        </ol>
        <div className="reg-stepper-label" role="status">
          Paso {idx + 1} de {STEPS.length} · <strong>{STEPS[idx].label}</strong>
        </div>
      </div>

      <div className="reg-scroll" ref={topRef}>
        <div className={`reg-step ${dir}`} key={step}>
          {step === 'contacto' && (
            <form className="reg-body" onSubmit={submitContact}>
              <h3 className="reg-title">Tus datos de contacto</h3>
              <p className="reg-text">Te enviaremos un código a tu correo y otro a tu celular para comprobar que son tuyos.</p>
              <div className="form-field">
                <label htmlFor="reg-email">Correo electrónico</label>
                <input id="reg-email" type="email" required autoFocus autoComplete="email" inputMode="email" placeholder="nombre@correo.com" value={contact.email} onChange={(e) => setContact({ ...contact, email: e.target.value })} />
              </div>
              <div className="form-field">
                <label htmlFor="reg-phone">Celular (10 dígitos)</label>
                <input id="reg-phone" type="tel" required autoComplete="tel-national" inputMode="tel" placeholder="667 123 4567" value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} />
              </div>
              {config && !config.email?.available && <div className="form-error-msg" role="alert">El envío de códigos no está configurado en este servidor.</div>}
              {error && <div className="form-error-msg reg-error" role="alert">{error}</div>}
              <div className="reg-actions">
                {canCancel && (
                  <button type="button" className="btn-soft" onClick={onCancel}>
                    <X size={15} /> Cancelar
                  </button>
                )}
                <button type="submit" className="btn-terra reg-primary" disabled={busy}>
                  {busy ? 'Enviando código…' : 'Enviar código'} <ArrowRight size={16} />
                </button>
              </div>
            </form>
          )}

          {step === 'correo' && reg && (
            <CodeStep
              channel="correo"
              reg={reg}
              config={config}
              onReg={setReg}
              onVerified={(next) => {
                setReg(next);
                go('sms');
              }}
            />
          )}

          {step === 'sms' && reg && (
            <CodeStep
              channel="telefono"
              reg={reg}
              config={config}
              onReg={setReg}
              onVerified={(next) => {
                setReg(next);
                go('docs');
              }}
            />
          )}

          {step === 'docs' && reg && (
            <form className="reg-body" onSubmit={submitDocs}>
              <h3 className="reg-title">Licencia e INE</h3>
              <p className="reg-text">Comprobamos que el operador existe en el padrón. No guardamos tu clave de elector completa.</p>
              {simulated && (
                <div className="reg-sim-banner" role="note">
                  <FlaskConical size={15} aria-hidden="true" />
                  <span><strong>Modo de pruebas:</strong> la validación es simulada y no consulta ninguna base oficial.</span>
                </div>
              )}
              <div className="form-field">
                <label htmlFor="reg-first">Nombre(s)</label>
                <input id="reg-first" type="text" required autoComplete="given-name" placeholder="Ej. Carlos Antonio" value={docs.firstName} onChange={(e) => setDocs({ ...docs, firstName: e.target.value })} />
              </div>
              <div className="form-row-2">
                <div className="form-field">
                  <label htmlFor="reg-pat">Apellido paterno</label>
                  <input id="reg-pat" type="text" required autoComplete="family-name" placeholder="Ej. Mendoza" value={docs.paternalSurname} onChange={(e) => setDocs({ ...docs, paternalSurname: e.target.value })} />
                </div>
                <div className="form-field">
                  <label htmlFor="reg-mat">Apellido materno</label>
                  <input id="reg-mat" type="text" required autoComplete="additional-name" placeholder="Ej. Félix" value={docs.maternalSurname} onChange={(e) => setDocs({ ...docs, maternalSurname: e.target.value })} />
                </div>
              </div>
              <div className="form-field">
                <label htmlFor="reg-lic">Número de licencia</label>
                <input id="reg-lic" type="text" required autoCapitalize="characters" placeholder="Ej. SIN-502911" value={docs.licenseNumber} onChange={(e) => setDocs({ ...docs, licenseNumber: e.target.value.toUpperCase() })} />
              </div>
              <div className="form-field">
                <label htmlFor="reg-ine">Clave de elector (INE, 18 caracteres)</label>
                <input id="reg-ine" type="text" required maxLength={18} autoCapitalize="characters" autoComplete="off" spellCheck={false} placeholder="ABCDEF90010125H100" value={docs.claveElector} onChange={(e) => setDocs({ ...docs, claveElector: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') })} />
              </div>
              {docResult && (
                <div className="reg-doc-result" role="status">
                  <span className="reg-doc-chip ok"><BadgeCheck size={15} /> Licencia {docResult.license === 'verified' ? 'validada' : 'pendiente'}</span>
                  <span className="reg-doc-chip ok"><BadgeCheck size={15} /> INE {docResult.ine === 'verified' ? 'validado' : 'pendiente'}</span>
                  {docResult.pendingManual && <div className="reg-hint">El servicio de validación no respondió: el Centro de Movilidad lo revisará manualmente.</div>}
                </div>
              )}
              {error && <div className="form-error-msg reg-error" role="alert">{error}</div>}
              <div className="reg-actions">
                <button type="submit" className="btn-terra reg-primary" disabled={busy || Boolean(docResult)}>
                  <IdCard size={16} /> {busy ? 'Validando…' : docResult ? 'Validado' : 'Validar documentos'}
                </button>
              </div>
            </form>
          )}

          {step === 'unidad' && reg && (
            <form className="reg-body" onSubmit={submitUnit}>
              <h3 className="reg-title">Tu unidad</h3>
              <p className="reg-text">Último paso. El Centro de Movilidad aprobará tu registro antes de que inicies ruta.</p>
              <div className="form-row-2">
                <div className="form-field">
                  <label htmlFor="reg-unit">Número económico</label>
                  <input id="reg-unit" type="text" required autoCapitalize="characters" placeholder="Ej. CLN-701" value={unit.unitCode} onChange={(e) => setUnit({ ...unit, unitCode: e.target.value.toUpperCase() })} />
                </div>
                <div className="form-field">
                  <label htmlFor="reg-plate">Placas</label>
                  <input id="reg-plate" type="text" required autoCapitalize="characters" placeholder="Ej. A-4821-B" value={unit.plate} onChange={(e) => setUnit({ ...unit, plate: e.target.value.toUpperCase() })} />
                </div>
              </div>
              <div className="form-field">
                <label htmlFor="reg-route">Ruta oficial asignada (A–Z)</label>
                <RouteSearchSelect id="reg-route" value={unit.routeId} onChange={(routeId) => setUnit({ ...unit, routeId })} ariaLabel="Buscar y asignar ruta oficial al operador" />
              </div>
              <div className="form-field">
                <label id="reg-conc-label" htmlFor="reg-conc">Concesionario o alianza</label>
                <AppSelect id="reg-conc" labelId="reg-conc-label" value={unit.concessionaire} options={concessionaires} onChange={(concessionaire) => setUnit({ ...unit, concessionaire })} />
              </div>
              <div className="form-switch-card">
                <div className="form-switch-text">
                  <strong>
                    <Accessibility size={15} style={{ verticalAlign: 'text-bottom', marginRight: 5 }} />
                    Rampa de accesibilidad
                  </strong>
                  <small>La unidad cuenta con rampa para personas con discapacidad</small>
                </div>
                <button type="button" role="switch" aria-checked={unit.accessible} aria-label="Indicar si la unidad cuenta con rampa para personas con discapacidad" className={`toggle-switch ${unit.accessible ? 'on' : ''}`} onClick={() => setUnit({ ...unit, accessible: !unit.accessible })}>
                  <span className="toggle-thumb" />
                </button>
              </div>
              <AcSwitch value={unit.hasAc} onChange={(hasAc) => setUnit({ ...unit, hasAc })} id="reg-ac" />
              {error && <div className="form-error-msg reg-error" role="alert">{error}</div>}
              <div className="reg-actions">
                <button type="submit" className="btn-terra reg-primary" disabled={busy}>
                  <UserPlus size={16} /> {busy ? 'Guardando…' : 'Completar registro'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
      {(step === 'correo' || step === 'sms') && (
        <div className="reg-footer">
          <button type="button" className="btn-soft reg-back" onClick={() => { setReg(null); setDocResult(null); go('contacto', 'back'); }}>
            <ArrowLeft size={14} /> Cambiar correo o teléfono
          </button>
        </div>
      )}
    </div>
  );
}
