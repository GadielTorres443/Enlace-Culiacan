// Pruebas de las correcciones de la auditoría del 12-dic (seguridad y privacidad)
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, driverPayload } from './helpers.mjs';

const ROUTE_ID = 'r001-loma-de-rodriguera';

describe('auditoría: seguridad y privacidad', () => {
  let s;
  let admin;
  before(async () => {
    s = await startServer();
    admin = await s.login();
  });
  after(() => s.stop());

  const registerApproved = async (extra = {}) => {
    const res = await s.api('/api/drivers', { method: 'POST', body: driverPayload({ routeId: ROUTE_ID, ...extra }) });
    assert.equal(res.status, 201, res.text);
    await s.api(`/api/drivers/${res.data.driver.id}/approval`, { method: 'PATCH', token: admin, body: { approval: 'approved' } });
    return res.data;
  };
  const start = (d, body = {}) =>
    s.api(`/api/drivers/${d.driver.id}/status`, {
      method: 'PATCH',
      driverToken: d.driverToken,
      body: { status: 'active', lat: 24.8068, lng: -107.396, ...body },
    });

  test('el CSV de avisos neutraliza fórmulas, pero deja los números negativos', async () => {
    await s.api('/api/alerts', { method: 'POST', body: { badge: 'Aviso', title: '=HYPERLINK("http://x.test","clic")', detail: '+cmd|calc' } });
    const csv = (await s.api('/api/export/alerts.csv', { token: admin })).text;
    assert.match(csv, /'=HYPERLINK/);
    assert.match(csv, /'\+cmd/);
    assert.doesNotMatch(csv, /(^|,)=HYPERLINK/m);
    const d = await registerApproved();
    await start(d);
    const padron = (await s.api('/api/export/drivers.csv', { token: admin })).text;
    assert.match(padron, /-107\.396/);
  });

  test('registro y turno exigen una ruta oficial y toman código y nombre del catálogo', async () => {
    const bad = await s.api('/api/drivers', { method: 'POST', body: driverPayload({ routeId: 'ruta-inventada' }) });
    assert.equal(bad.status, 400);
    const d = await registerApproved({ routeCode: 'FALSA', routeName: 'Ruta falsa' });
    assert.notEqual(d.driver.routeCode, 'FALSA');
    const noRoute = await start(d, { routeId: 'otra-inventada', routeCode: 'X', routeName: 'X' });
    assert.equal(noRoute.status, 400);
    const ok = await start(d, { routeId: 'r002-ruiz-cortinez', routeCode: 'FALSA', routeName: 'Falsa' });
    assert.equal(ok.status, 200, ok.text);
    assert.notEqual(ok.data.driver.routeCode, 'FALSA');
    assert.equal(ok.data.driver.routeId, 'r002-ruiz-cortinez');
    const edit = await s.api(`/api/drivers/${d.driver.id}`, { method: 'PATCH', driverToken: d.driverToken, body: { routeId: 'inventada' } });
    assert.equal(edit.status, 400);
  });

  test('los textos largos se recortan', async () => {
    const d = await s.api('/api/drivers', { method: 'POST', body: driverPayload({ concessionaire: 'C'.repeat(5000), plate: 'P'.repeat(500) }) });
    assert.equal(d.status, 201, d.text);
    assert.ok(d.data.driver.concessionaire.length <= 80);
    assert.ok(d.data.driver.plate.length <= 15);
  });

  test('una unidad fuera de turno no publica su posición', async () => {
    const d = await registerApproved();
    await start(d);
    const live = (await s.api('/api/state')).data.drivers.find((x) => x.id === d.driver.id);
    assert.equal(live.lat, 24.8068);
    await s.api(`/api/drivers/${d.driver.id}/status`, { method: 'PATCH', driverToken: d.driverToken, body: { status: 'offline' } });
    const off = (await s.api('/api/state')).data.drivers.find((x) => x.id === d.driver.id);
    assert.equal(off.lat, null);
    assert.equal(off.lng, null);
    // Una posición enviada ya fuera de turno se ignora
    const late = await s.api(`/api/drivers/${d.driver.id}/location`, { method: 'PATCH', driverToken: d.driverToken, body: { lat: 24.9, lng: -107.4 } });
    assert.equal(late.status, 200);
    assert.equal(late.data.ignored, true);
    const mine = (await s.api(`/api/drivers/${d.driver.id}/profile`, { driverToken: d.driverToken })).data.driver;
    assert.equal(mine.lat, 24.8068);
  });

  test('pedir rampa tiene límite por teléfono', async () => {
    const d = await registerApproved({ accessible: true });
    await start(d);
    let last;
    for (let i = 0; i < 8; i++) {
      last = await s.api(`/api/drivers/${d.driver.id}/ramp`, { method: 'PATCH', headers: { 'X-Device-Id': 'telefono-de-prueba-1' }, body: { requested: true, stopName: 'Parada', coords: [24.807, -107.394] } });
    }
    assert.equal(last.status, 429);
  });

  test('la nota del SOS se recorta y se limpia', async () => {
    const d = await registerApproved();
    await start(d);
    const r = await s.api(`/api/drivers/${d.driver.id}/emergency`, { method: 'PATCH', driverToken: d.driverToken, body: { active: true, note: `Pinchadura\n${'x'.repeat(3000)}` } });
    assert.equal(r.status, 200, r.text);
    assert.ok(r.data.alert.detail.length < 400);
    assert.ok(r.data.driver.emergencyNote.length <= 160);
  });

  test('los reportes de espera exigen una ruta oficial', async () => {
    const bad = await s.api('/api/hotspots/report', { method: 'POST', body: { routeId: 'x'.repeat(5000), coords: [24.81, -107.39] } });
    assert.equal(bad.status, 400);
  });

  test('el límite por hora de /registro/iniciar no se borra con tráfico de otros clientes', async () => {
    // 8 intentos por hora y por IP: el noveno se rechaza aunque haya muchas otras llaves en memoria
    const statuses = [];
    for (let i = 0; i < 10; i++) {
      statuses.push((await s.api('/api/registro/iniciar', { method: 'POST', body: { email: `n${i}@ejemplo.test`, phone: '6671112233' } })).status);
    }
    assert.ok(statuses.includes(429), statuses.join(','));
  });
});
