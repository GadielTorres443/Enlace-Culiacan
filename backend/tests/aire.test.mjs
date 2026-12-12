import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, driverPayload } from './helpers.mjs';

describe('aire acondicionado de la unidad', () => {
  let s;
  before(async () => {
    s = await startServer();
  });
  after(() => s.stop());

  test('se registra, se cambia en cualquier momento y es público', async () => {
    const { driver, driverToken } = (await s.api('/api/drivers', { method: 'POST', body: driverPayload({ hasAc: true }) })).data;
    assert.equal(driver.hasAc, true);
    const off = await s.api(`/api/drivers/${driver.id}/ac`, { method: 'PATCH', driverToken, body: { hasAc: false } });
    assert.equal(off.status, 200);
    assert.equal(off.data.driver.hasAc, false);
    const pub = (await s.api('/api/state')).data.drivers.find((d) => d.id === driver.id);
    assert.equal(pub.hasAc, false);
    // Sin token de operador no se puede cambiar
    assert.equal((await s.api(`/api/drivers/${driver.id}/ac`, { method: 'PATCH', body: { hasAc: true } })).status, 401);
    // Valor inválido
    assert.equal((await s.api(`/api/drivers/${driver.id}/ac`, { method: 'PATCH', driverToken, body: { hasAc: 'si' } })).status, 400);
  });

  test('sin indicarlo, la unidad queda sin aire', async () => {
    const { driver } = (await s.api('/api/drivers', { method: 'POST', body: driverPayload() })).data;
    assert.equal(driver.hasAc, false);
  });
});
