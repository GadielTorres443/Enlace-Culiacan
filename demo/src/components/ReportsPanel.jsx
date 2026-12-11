import React, { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { api } from '../utils/api';
import { ROUTES } from '../data/culiacanRoutes';

const METRICS = [
  ['bunching', 'Empalmes'],
  ['detour', 'Desvíos'],
  ['signalLost', 'Sin señal'],
  ['offlineMinutes', 'Min. sin señal'],
  ['demand', 'Puntos de espera'],
  ['rampRequested', 'Rampas pedidas'],
  ['rampAssisted', 'Rampas atendidas'],
  ['sos', 'SOS'],
];

const day = (offset = 0) => new Date(Date.now() - offset * 86400000).toLocaleDateString('en-CA');

// Cifras fijas de muestra: solo se enseñan en Modo DEMO y van marcadas como «Ejemplo»
function sampleReport() {
  const routes = ROUTES.slice(0, 4).map((route, i) => ({
    routeId: route.id,
    routeName: `${route.code} ${route.name}`,
    bunching: 9 - i * 2,
    detour: 4 - i,
    signalLost: 5 + i,
    offlineMinutes: 18 + i * 7,
    demand: 42 - i * 9,
    rampRequested: 6 - i,
    rampAssisted: 5 - i,
    sos: i === 0 ? 1 : 0,
  }));
  const totals = Object.fromEntries(METRICS.map(([key]) => [key, routes.reduce((sum, r) => sum + r[key], 0)]));
  return {
    totals,
    routes,
    historySince: null,
    alerts: [
      { badge: 'Empalme Real', total: totals.bunching, unverified: 0 },
      { badge: '📍 Demanda en Vivo', total: totals.demand, unverified: totals.demand },
      { badge: 'Desvío Real', total: totals.detour, unverified: 0 },
    ],
  };
}

export default function ReportsPanel({ demoMode }) {
  const [from, setFrom] = useState(() => day(6));
  const [to, setTo] = useState(() => day(0));
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');

  const validRange = from && to && from <= to;

  useEffect(() => {
    if (demoMode || !validRange) return undefined;
    let current = true;
    setReport(null);
    setError('');
    api
      .getReport(from, to)
      .then((data) => current && setReport(data))
      .catch((err) => current && setError(err.message));
    return () => {
      current = false;
    };
  }, [from, to, demoMode, validRange]);

  const data = demoMode ? sampleReport() : report;
  const empty = data && !data.alerts.length && !data.routes.length;
  const tag = demoMode && <span className="demo-tag">Ejemplo</span>;

  const handleExport = () =>
    api.downloadExport('report.csv', `?from=${from}&to=${to}`).catch((err) => setError(err.message));

  return (
    <div className="reports-panel">
      <div className="reports-range">
        <label>
          Desde
          <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          Hasta
          <input type="date" value={to} min={from} max={day(0)} onChange={(e) => setTo(e.target.value)} />
        </label>
      </div>

      <button type="button" className="btn-soft" onClick={handleExport} disabled={demoMode || !validRange}>
        <Download size={16} /> Exportar CSV
      </button>

      {demoMode && <p className="reports-note">Cifras de ejemplo. Desactive el Modo DEMO para ver y exportar datos reales.</p>}
      {!demoMode && !validRange && <p className="reports-note">La fecha inicial debe ser anterior a la final.</p>}
      {!demoMode && error && (
        <p className="form-error-msg" role="alert">
          {error}
        </p>
      )}
      {!demoMode && validRange && !data && !error && <p className="reports-note">Cargando…</p>}
      {empty && <p className="reports-note">No hay registros en estas fechas.</p>}

      {data && !empty && (
        <>
          <div className="hotspot-card">
            <strong>Totales {tag}</strong>
            <dl className="reports-grid">
              {METRICS.map(([key, label]) => (
                <div key={key}>
                  <dt>{label}</dt>
                  <dd className="tabular">{data.totals[key]}</dd>
                </div>
              ))}
            </dl>
          </div>

          {data.routes.map((route) => (
            <div key={route.routeId} className="hotspot-card">
              <strong>
                {route.routeName} {tag}
              </strong>
              <dl className="reports-grid">
                {METRICS.filter(([key]) => route[key] > 0).map(([key, label]) => (
                  <div key={key}>
                    <dt>{label}</dt>
                    <dd className="tabular">{route[key]}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}

          <div className="hotspot-card">
            <strong>Avisos por tipo {tag}</strong>
            <ul className="reports-alerts">
              {data.alerts.map((alert) => (
                <li key={`${alert.badge}-${alert.type}`}>
                  <span>
                    {alert.badge}
                    {alert.unverified > 0 && <small> · {alert.unverified} sin verificar</small>}
                  </span>
                  <b className="tabular">{alert.total}</b>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}

      {!demoMode && data?.historySince && (
        <p className="reports-note">
          Empalmes, señal, rampas y esperas se registran desde el{' '}
          {new Date(data.historySince).toLocaleDateString('es-MX', { day: 'numeric', month: 'long', year: 'numeric' })}.
        </p>
      )}
    </div>
  );
}