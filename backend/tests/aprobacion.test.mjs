import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, driverPayload } from './helpers.mjs';

const ROUTE_ID = 'r001-loma-de-rodriguera';
const phone = (n) => ({ 'X-Device-Id': `telefono-de-prueba-${n}` });

describe('aprobación de choferes y límites contra abuso', () => {
  let s;
  let admin;
  before(async () => {
    s = await startServer();
    admin = await s.login();
  });
  after(() => s.stop());

  const register = async () =>
    (await s.api('/api/drivers', { method: 'POST', body: driverPayload({ routeId: ROUTE_ID, status: 'active' }) })).data;
  const approve = (id, approval, token = admin) =>
    s.api(`/api/drivers/${id}/approval`, { method: 'PATCH', token, body: { approval } });
  const start = (id, driverToken) =>
    s.api(`/api/drivers/${id}/status`, { method: 'PATCH', driverToken, body: { status: 'active' } });

  test('un registro nuevo queda pendiente, fuera de ruta y sin poder iniciar jornada', async () => {
    const { driver, driverToken } = await register();
    assert.equal(driver.approval, 'pending');
    assert.equal(driver.status, 'offline');
    const res = await start(driver.id, driverToken);
    assert.equal(res.status, 403);
    assert.equal(res.data.code, 'PENDING_APPROVAL');
    for (const [path, body] of [['location', { lat: 24.8, lng: -107.39 }], ['emergency', { active: true }]]) {
      const blocked = await s.api(`/api/drivers/${driver.id}/${path}`, { method: 'PATCH', driverToken, body });
      assert.equal(blocked.status, 403, path);
    }
  });

  test('solo el administrador aprueba; aprobado puede iniciar y rechazado no', async () => {
    const { driver, driverToken } = await register();
    assert.equal((await approve(driver.id, 'approved', null)).status, 401);
    assert.equal((await approve(driver.id, 'otra-cosa')).status, 400);
    assert.equal((await approve(driver.id, 'approved')).data.driver.approval, 'approved');
    assert.equal((await start(driver.id, driverToken)).status, 200);
    const rejected = await approve(driver.id, 'rejected');
    assert.equal(rejected.data.driver.status, 'offline');
    assert.equal((await start(driver.id, driverToken)).status, 403);
  });

  test('el mismo teléfono no suma dos veces el mismo punto de espera', async () => {
    const report = () =>
      s.api('/api/hotspots/report', {
        method: 'POST',
        headers: phone('espera'),
        body: { routeId: ROUTE_ID, coords: [24.81, -107.39], stopName: 'Esquina de prueba' },
      });
    const first = await report();
    const second = await report();
    assert.equal(first.status, 201);
    assert.equal(second.status, 200);
    assert.equal(second.data.duplicate, true);
    assert.equal(second.data.hotspot.waitingCount, first.data.hotspot.waitingCount);
  });

  test('los avisos anónimos salen sin verificar, no se repiten y tienen límite por teléfono', async () => {
    const send = (title, extra = {}) =>
      s.api('/api/alerts', { method: 'POST', headers: phone('avisos'), body: { title, detail: 'x' }, ...extra });
    const first = await send('Aviso anónimo');
    assert.equal(first.data.alert.verified, false);
    const again = await send('Aviso anónimo');
    assert.equal(again.data.duplicate, true);
    assert.equal(again.data.alert.id, first.data.alert.id);
    let last;
    for (let i = 0; i < 9; i++) last = await send(`Otro ${i}`);
    assert.equal(last.status, 429);

    const { driver, driverToken } = await register();
    await approve(driver.id, 'approved');
    const verified = await s.api('/api/alerts', {
      method: 'POST',
      driverToken,
      headers: { ...phone('chofer'), 'X-Driver-Id': String(driver.id) },
      body: { title: 'Tráfico', detail: 'x' },
    });
    assert.equal(verified.data.alert.verified, true);
  });

  test('una posición enviada tarde va al historial sin mover la unidad', async () => {
    const { driver, driverToken } = await register();
    await approve(driver.id, 'approved');
    await start(driver.id, driverToken);
    const location = (body) => s.api(`/api/drivers/${driver.id}/location`, { method: 'PATCH', driverToken, body });
    await location({ lat: 24.81, lng: -107.39 });
    const late = await location({ lat: 24.7, lng: -107.3, recordedMs: Date.now() - 120000 });
    assert.equal(late.data.queued, true);
    const profile = await s.api(`/api/drivers/${driver.id}/profile`, { driverToken });
    assert.equal(profile.data.driver.lat, 24.81);
    assert.equal((await location({ lat: 24.7, lng: -107.3, recordedMs: Date.now() - 7 * 3600000 })).status, 400);
  });
});