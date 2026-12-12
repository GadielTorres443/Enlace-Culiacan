import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, driverPayload } from './helpers.mjs';

const ROUTE_ID = 'r001-loma-de-rodriguera';

describe('registro verificado del chofer', () => {
  let s;
  before(async () => {
    s = await startServer({ REGISTRO_VERIFICADO: '1' });
  });
  after(() => s.stop());

  // El código sale por la consola del servidor (modo desarrollo); se lee del registro
  const lastCode = (kind) => [...s.log().matchAll(new RegExp(`código ${kind} para [^:]+: (\\d{6})`, 'g'))].at(-1)?.[1];
  const hdr = (token) => ({ 'X-Registro-Token': token });
  let n = 0;
  const ine = () => `ABCDEF9001${String(10 + n).padStart(2, '0')}25H100`;
  const license = () => `SIN-${100000 + n}`;
  const start = async () => {
    n += 1;
    const body = { email: `chofer${n}@example.test`, phone: `667100${String(n).padStart(4, '0')}` };
    return s.api('/api/registro/iniciar', { method: 'POST', body, headers: { 'X-Forwarded-For': `10.0.0.${n}` } });
  };
  const verify = (reg, canal, codigo) =>
    s.api('/api/registro/verificar', { method: 'POST', headers: hdr(reg.registroToken), body: { registroId: reg.registroId, canal, codigo } });

  async function verifiedContacts() {
    const r = await start();
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const reg = r.data;
    const e = await verify(reg, 'correo', lastCode('de correo'));
    assert.equal(e.data.emailVerified, true, JSON.stringify(e.data));
    const p = await verify(reg, 'telefono', lastCode('SMS'));
    assert.equal(p.data.phoneVerified, true, JSON.stringify(p.data));
    return reg;
  }
  const docs = (reg, extra = {}) =>
    s.api('/api/registro/documentos', {
      method: 'POST',
      headers: hdr(reg.registroToken),
      body: { registroId: reg.registroId, licenseNumber: license(), claveElector: ine(), firstName: 'Ana', paternalSurname: 'Lopez', maternalSurname: 'Perez', ...extra },
    });

  test('config pública indica el modo y que la validación es simulada', async () => {
    const { data } = await s.api('/api/registro/config');
    assert.equal(data.required, true);
    assert.equal(data.documents.simulated, true);
    assert.equal(data.codeLength, 6);
  });

  test('sin registro verificado no se puede crear el perfil', async () => {
    const r = await s.api('/api/drivers', { method: 'POST', body: driverPayload({ routeId: ROUTE_ID }) });
    assert.equal(r.status, 401);
    assert.equal(r.data.code, 'REGISTRATION_INVALID');
  });

  test('flujo completo: correo, SMS, documentos y perfil con aire acondicionado', async () => {
    const reg = await verifiedContacts();
    const d = await docs(reg);
    assert.equal(d.status, 200, JSON.stringify(d.data));
    assert.equal(d.data.simulated, true);
    assert.equal(d.data.license, 'verified');
    const payload = driverPayload({ routeId: ROUTE_ID, licenseNumber: license(), hasAc: true, registroId: reg.registroId });
    const created = await s.api('/api/drivers', { method: 'POST', headers: hdr(reg.registroToken), body: payload });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    assert.equal(created.data.driver.approval, 'pending');
    assert.equal(created.data.driver.hasAc, true);
    // El estado público no expone correo ni INE
    const pub = (await s.api('/api/state')).data.drivers.find((x) => x.id === created.data.driver.id);
    assert.equal(pub.email, undefined);
    assert.equal(pub.ineLast4, undefined);
    assert.equal(pub.hasAc, true);
    // Un registro no se puede usar dos veces
    const again = await s.api('/api/drivers', { method: 'POST', headers: hdr(reg.registroToken), body: { ...payload, unitCode: 'U-OTRA' } });
    assert.equal(again.status, 409);
    // El administrador sí ve el estado de verificación, pero nunca el INE completo
    const admin = await s.login();
    const row = (await s.api('/api/drivers', { token: admin })).data.drivers.find((x) => x.id === created.data.driver.id);
    assert.equal(row.emailVerified, true);
    assert.equal(row.phoneVerified, true);
    assert.equal(row.licenseCheck, 'verified');
    assert.equal(row.docsCheckMode, 'simulado');
    assert.equal(row.ineLast4, ine().slice(-4));
    assert.ok(!JSON.stringify(row).includes('ABCDEF'));
    // Los códigos y el INE no aparecen en el registro del servidor
    assert.ok(!s.log().includes('ABCDEF'));
    assert.ok(!s.log().includes(license()));
  });

  test('código incorrecto cuenta intentos y se invalida al agotarlos', async () => {
    const reg = (await start()).data;
    const good = lastCode('de correo');
    const bad = good === '000000' ? '111111' : '000000';
    for (let i = 4; i >= 1; i--) {
      const r = await verify(reg, 'correo', bad);
      assert.equal(r.status, 400);
      assert.equal(r.data.attemptsLeft, i);
    }
    assert.equal((await verify(reg, 'correo', bad)).data.code, 'TOO_MANY_ATTEMPTS');
    // Ni el código correcto sirve ya: hay que pedir otro
    assert.equal((await verify(reg, 'correo', good)).status, 410);
  });

  test('el reenvío respeta el enfriamiento', async () => {
    const reg = (await start()).data;
    const early = await s.api('/api/registro/reenviar', { method: 'POST', headers: hdr(reg.registroToken), body: { registroId: reg.registroId, canal: 'correo' } });
    assert.equal(early.status, 429);
    assert.equal(early.data.code, 'RESEND_COOLDOWN');
  });

  test('el teléfono no se verifica antes que el correo ni con el token de otro registro', async () => {
    const reg = (await start()).data;
    assert.equal((await verify(reg, 'telefono', '123456')).status, 400);
    const other = (await start()).data;
    const crossed = await s.api('/api/registro/verificar', { method: 'POST', headers: hdr(other.registroToken), body: { registroId: reg.registroId, canal: 'correo', codigo: '123456' } });
    assert.equal(crossed.status, 401);
  });

  test('documentos: formato inválido y no encontrados (simulado)', async () => {
    const reg = await verifiedContacts();
    assert.equal((await docs(reg, { claveElector: 'CORTA' })).data.code, 'INE_FORMAT');
    const missing = await docs(reg, { licenseNumber: 'NOEXISTE-1' });
    assert.equal(missing.status, 422);
    assert.equal(missing.data.code, 'DOCUMENT_NOT_FOUND');
    assert.equal(missing.data.simulated, true);
  });

  test('la licencia validada no se puede cambiar al crear el perfil', async () => {
    const reg = await verifiedContacts();
    assert.equal((await docs(reg)).status, 200);
    const r = await s.api('/api/drivers', { method: 'POST', headers: hdr(reg.registroToken), body: driverPayload({ routeId: ROUTE_ID, licenseNumber: 'OTRA-9999', registroId: reg.registroId }) });
    assert.equal(r.status, 400);
    assert.equal(r.data.code, 'LICENSE_CHANGED');
  });

  test('con teléfono y licencia verificados el operador no puede cambiarlos solo', async () => {
    const reg = await verifiedContacts();
    await docs(reg);
    const lic = license();
    const created = (await s.api('/api/drivers', { method: 'POST', headers: hdr(reg.registroToken), body: driverPayload({ routeId: ROUTE_ID, licenseNumber: lic, registroId: reg.registroId }) })).data;
    const edit = await s.api(`/api/drivers/${created.driver.id}`, { method: 'PATCH', driverToken: created.driverToken, body: { phone: '6679999999' } });
    assert.equal(edit.status, 403);
    assert.equal(edit.data.code, 'VERIFIED_FIELD_LOCKED');
    const plate = await s.api(`/api/drivers/${created.driver.id}`, { method: 'PATCH', driverToken: created.driverToken, body: { plate: 'ZZZ-123' } });
    assert.equal(plate.status, 200);
  });
});
