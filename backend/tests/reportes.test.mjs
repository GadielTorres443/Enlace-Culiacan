import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, driverPayload } from './helpers.mjs';

const ROUTE_ID = 'r001-loma-de-rodriguera';
const today = new Date().toLocaleDateString('en-CA');

describe('reportes del administrador', () => {
  let s;
  let admin;
  before(async () => {
    s = await startServer();
    admin = await s.login();
  });
  after(() => s.stop());

  const activeDriver = async () => {
    const { data } = await s.api('/api/drivers', { method: 'POST', body: driverPayload({ routeId: ROUTE_ID, accessible: true }) });
    const id = data.driver.id;
    await s.api(`/api/drivers/${id}/approval`, { method: 'PATCH', token: admin, body: { approval: 'approved' } });
    const driver = { id, driverToken: data.driverToken };
    await s.api(`/api/drivers/${id}/status`, { method: 'PATCH', driverToken: driver.driverToken, body: { status: 'active' } });
    return driver;
  };
  const patch = (driver, path, body) =>
    s.api(`/api/drivers/${driver.id}/${path}`, { method: 'PATCH', driverToken: driver.driverToken, body });

  test('cuenta empalmes, rampas, esperas, SOS y avisos del periodo', async () => {
    const first = await activeDriver();
    const second = await activeDriver();
    await patch(first, 'location', { lat: 24.81, lng: -107.39 });
    await patch(second, 'location', { lat: 24.8101, lng: -107.39 });
    await patch(first, 'ramp', { requested: true, stopName: 'Parada de prueba' });
    await patch(first, 'ramp', { requested: false });
    await patch(first, 'emergency', { active: true });
    await s.api('/api/hotspots/report', { method: 'POST', body: { routeId: ROUTE_ID, coords: [24.81, -107.39] } });

    const res = await s.api(`/api/reports?from=${today}&to=${today}`, { token: admin });
    assert.equal(res.status, 200, res.text);
    const { totals, routes, alerts } = res.data;
    assert.ok(totals.bunching >= 1);
    assert.equal(totals.rampRequested, 1);
    assert.equal(totals.rampAssisted, 1);
    assert.equal(totals.sos, 1);
    assert.equal(totals.demand, 1);
    assert.equal(routes[0].routeId, ROUTE_ID);
    assert.ok(alerts.some((a) => a.unverified > 0));
  });

  test('un rango sin datos sale en ceros y las fechas inválidas se rechazan', async () => {
    const old = await s.api('/api/reports?from=2000-01-01&to=2000-01-02', { token: admin });
    assert.equal(old.data.totals.demand, 0);
    assert.deepEqual(old.data.routes, []);
    assert.equal((await s.api('/api/reports?from=ayer&to=hoy', { token: admin })).status, 400);
    assert.equal((await s.api(`/api/reports?from=${today}&to=2000-01-01`, { token: admin })).status, 400);
  });

  test('solo el administrador consulta y exporta', async () => {
    const query = `?from=${today}&to=${today}`;
    assert.equal((await s.api(`/api/reports${query}`)).status, 401);
    assert.equal((await s.api(`/api/export/report.csv${query}`)).status, 401);
    const csv = await s.api(`/api/export/report.csv${query}`, { token: admin });
    assert.equal(csv.status, 200);
    assert.match(csv.text, /Ruta,Empalmes,Desvíos/);
  });
});