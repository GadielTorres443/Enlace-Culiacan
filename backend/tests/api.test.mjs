import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startServer, driverPayload, GOV_USER } from './helpers.mjs';

const ROUTE_ID = 'r001-loma-de-rodriguera';
const PICKUP = [24.80701, -107.39402];

describe('API general', () => {
  let s;
  let admin;
  before(async () => {
    s = await startServer();
    admin = await s.login();
  });
  after(() => s.stop());

  const register = async (extra) => {
    const res = await s.api('/api/drivers', { method: 'POST', body: driverPayload({ routeId: ROUTE_ID, ...extra }) });
    assert.equal(res.status, 201, res.text);
    // Los registros nuevos quedan pendientes: las demás pruebas parten de un operador aprobado
    const ok = await s.api(`/api/drivers/${res.data.driver.id}/approval`, {
      method: 'PATCH',
      token: admin,
      body: { approval: 'approved' },
    });
    assert.equal(ok.status, 200, ok.text);
    return res.data;
  };

  test('/api/health no revela archivo ni motor de la base', async () => {
    const { status, data } = await s.api('/api/health');
    assert.equal(status, 200);
    assert.equal(data.ok, true);
    assert.equal('dbFile' in data, false);
    assert.equal('engine' in data, false);
  });

  test('cabeceras de seguridad en API y en la página', async () => {
    for (const p of ['/api/state', '/', '/admin']) {
      const { headers } = await s.api(p);
      assert.equal(headers.get('x-content-type-options'), 'nosniff', p);
      assert.equal(headers.get('x-frame-options'), 'DENY', p);
      assert.equal(headers.get('referrer-policy'), 'no-referrer', p);
      assert.match(headers.get('content-security-policy') || '', /default-src 'self'/, p);
    }
  });

  test('cada app tiene su propia página y manifiesto', async () => {
    for (const app of ['pasajero', 'chofer']) {
      const page = await s.api(`/${app}`);
      assert.equal(page.status, 200);
      assert.ok(page.text.includes(`/manifest-${app}.webmanifest`), app);
      const manifest = await s.api(`/manifest-${app}.webmanifest`);
      assert.equal(manifest.data.start_url, `/${app}`);
    }
    for (const p of ['/', '/admin']) assert.ok((await s.api(p)).text.includes('/manifest.webmanifest'), p);
  });

  test('login: acepta la correcta, rechaza la incorrecta', async () => {
    assert.ok(admin);
    const bad = await s.api('/api/auth/login', { method: 'POST', body: { username: GOV_USER, password: 'x' } });
    assert.equal(bad.status, 401);
  });

  test('los endpoints de administración exigen sesión', async () => {
    const cases = [
      ['GET', '/api/drivers'],
      ['GET', '/api/export/drivers.csv'],
      ['DELETE', '/api/drivers/1'],
      ['POST', '/api/hotspots/official'],
      ['PATCH', '/api/hotspots/x/approve'],
      ['PATCH', '/api/hotspots/x'],
      ['DELETE', '/api/hotspots/x'],
      ['PUT', `/api/routes/${ROUTE_ID}/geometry`],
      ['DELETE', `/api/routes/${ROUTE_ID}/geometry`],
    ];
    for (const [method, p] of cases) {
      const res = await s.api(p, { method, body: method === 'GET' || method === 'DELETE' ? undefined : {} });
      assert.equal(res.status, 401, `${method} ${p}`);
    }
  });

  test('el token de administrador no se acepta en la URL', async () => {
    assert.equal((await s.api(`/api/drivers?token=${admin}`)).status, 401);
    assert.equal((await s.api('/api/drivers', { token: admin })).status, 200);
  });

  test('registro entrega token y el perfil solo se lee con él', async () => {
    const { driver, driverToken } = await register();
    assert.match(driverToken, /^[a-f0-9]{64}$/);
    const profile = `/api/drivers/${driver.id}/profile`;
    assert.equal((await s.api(profile)).status, 401);
    assert.equal((await s.api(profile, { driverToken: 'f'.repeat(64) })).status, 401);
    assert.equal((await s.api(profile, { driverToken })).status, 200);
  });

  test('el estado público no incluye datos personales', async () => {
    await register();
    const { data } = await s.api('/api/state');
    for (const d of data.drivers) {
      for (const k of ['phone', 'licenseNumber', 'fullName', 'paternalSurname', 'maternalSurname']) {
        assert.equal(k in d, false, k);
      }
    }
  });

  test('recuperar perfil rota el token', async () => {
    const payload = driverPayload({ routeId: ROUTE_ID });
    const reg = await s.api('/api/drivers', { method: 'POST', body: payload });
    const rec = await s.api('/api/drivers/recover', {
      method: 'POST',
      body: { identifier: payload.licenseNumber, phoneLast4: '4567' },
    });
    assert.equal(rec.status, 200);
    const profile = `/api/drivers/${reg.data.driver.id}/profile`;
    assert.equal((await s.api(profile, { driverToken: reg.data.driverToken })).status, 401);
    assert.equal((await s.api(profile, { driverToken: rec.data.driverToken })).status, 200);
  });

  test('registro duplicado responde 409', async () => {
    const payload = driverPayload({ routeId: ROUTE_ID });
    await s.api('/api/drivers', { method: 'POST', body: payload });
    assert.equal((await s.api('/api/drivers', { method: 'POST', body: payload })).status, 409);
  });

  test('rampa: la ubicación del pasajero solo la ven el chofer asignado y el admin', async () => {
    const a = await register();
    const b = await register();
    const st = await s.api(`/api/drivers/${a.driver.id}/status`, {
      method: 'PATCH',
      driverToken: a.driverToken,
      body: { status: 'active' },
    });
    assert.equal(st.status, 200);

    const controller = new AbortController();
    const stream = await fetch(`${s.base}/api/events?driverId=${a.driver.id}`, { signal: controller.signal });
    const reader = stream.body.getReader();
    await reader.read();

    const req = await s.api(`/api/drivers/${a.driver.id}/ramp`, {
      method: 'PATCH',
      body: { requested: true, stopName: 'Parada de prueba', coords: PICKUP },
    });
    assert.equal(req.status, 200);
    assert.equal(req.data.driver.rampRequested, true);
    assert.equal('rampCoords' in req.data.driver, false, 'respuesta al pasajero');

    let frames = '';
    while (!frames.includes('Parada de prueba')) {
      frames += new TextDecoder().decode((await reader.read()).value);
    }
    controller.abort();
    assert.equal(frames.includes('rampCoords'), false, 'evento en tiempo real');

    const state = await s.api('/api/state');
    assert.equal(state.text.includes('rampCoords'), false, '/api/state');

    const profile = `/api/drivers/${a.driver.id}/profile`;
    assert.deepEqual((await s.api(profile, { driverToken: a.driverToken })).data.driver.rampCoords, PICKUP);
    assert.equal((await s.api(profile, { driverToken: b.driverToken })).status, 401);
    const all = await s.api('/api/drivers', { token: admin });
    assert.deepEqual(all.data.drivers.find((d) => d.id === a.driver.id).rampCoords, PICKUP);
  });

  test('las coordenadas del pasajero no se publican dentro de nombres ni alertas', async () => {
    const a = await register();
    await s.api(`/api/drivers/${a.driver.id}/status`, { method: 'PATCH', driverToken: a.driverToken, body: { status: 'active' } });
    const label = 'Mi ubicación GPS (24.1111, -107.2222)';
    await s.api(`/api/drivers/${a.driver.id}/ramp`, { method: 'PATCH', body: { requested: true, stopName: label, coords: PICKUP } });
    await s.api('/api/alerts', { method: 'POST', body: { title: `Solicitud de rampa en ${label}`, detail: label } });
    await s.api('/api/hotspots/report', { method: 'POST', body: { routeId: ROUTE_ID, stopName: label, coords: PICKUP } });
    const { text } = await s.api('/api/state');
    assert.equal(text.includes('24.1111'), false);
    assert.equal(text.includes('Mi ubicación GPS'), false);
  });

  test('puntos de espera lejanos con nombre genérico no se mezclan', async () => {
    const report = (coords) =>
      s.api('/api/hotspots/report', { method: 'POST', body: { routeId: 'r002-ruiz-cortinez', stopName: 'Punto del pasajero', coords } });
    const a = await report([24.74, -107.41]);
    const b = await report([24.78, -107.37]);
    const c = await report([24.7401, -107.41]);
    assert.notEqual(a.data.hotspot.id, b.data.hotspot.id);
    assert.equal(c.data.hotspot.id, a.data.hotspot.id);
  });

  test('rampa: solo el chofer o el admin pueden cerrarla', async () => {
    const a = await register();
    const url = `/api/drivers/${a.driver.id}/ramp`;
    assert.equal((await s.api(url, { method: 'PATCH', body: { requested: false } })).status, 401);
    assert.equal(
      (await s.api(url, { method: 'PATCH', driverToken: a.driverToken, body: { requested: false } })).status,
      200
    );
  });

  test('/api/alerts valida tipo y recorta longitudes', async () => {
    const res = await s.api('/api/alerts', {
      method: 'POST',
      body: { type: '<img>', badge: 'b'.repeat(200), title: 't'.repeat(500), detail: 'a\u0000b' + 'd'.repeat(900) },
    });
    assert.equal(res.status, 201);
    const { alert } = res.data;
    assert.equal(alert.type, 'warning');
    assert.equal(alert.badge.length, 24);
    assert.equal(alert.title.length, 140);
    assert.equal(alert.detail.length, 300);
    assert.equal(alert.detail.includes('\u0000'), false);
  });

  test('cuerpos inválidos responden 400, no 500', async () => {
    for (const raw of ['{', 'null', '5', '"texto"', '[1]']) {
      const res = await s.api('/api/alerts', { method: 'POST', raw });
      assert.equal(res.status, 400, `cuerpo ${raw}`);
    }
  });

  test('un cuerpo demasiado grande responde 413', async () => {
    const res = await s.api('/api/alerts', { method: 'POST', raw: JSON.stringify({ detail: 'x'.repeat(1_200_000) }) });
    assert.equal(res.status, 413);
  });

  test('una URL mal formada no tira el servidor', async () => {
    for (const path of ['//[', '//%', '//a:b:c']) {
      await new Promise((resolve) => {
        const req = http.request({ port: s.port, host: '127.0.0.1', path }, (res) => {
          res.resume();
          res.on('end', resolve);
        });
        req.setTimeout(2000, () => req.destroy());
        req.on('error', resolve);
        req.on('close', resolve);
        req.end();
      });
    }
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(s.isAlive(), true, s.log());
    assert.equal((await s.api('/api/health')).status, 200);
  });

  test('no se pueden leer archivos fuera de la carpeta publicada', async () => {
    for (const p of ['/..%2f..%2fbackend%2fserver.mjs', '/%2e%2e/%2e%2e/backend/db.mjs']) {
      const res = await s.api(p);
      assert.equal(res.text.includes('DatabaseSync'), false, p);
      assert.equal(res.text.includes('createServer'), false, p);
    }
  });
});

describe('límites contra abuso', () => {
  let s;
  before(async () => {
    s = await startServer();
  });
  after(() => s.stop());

  test('recuperación bloqueada tras 5 fallos, también alternando licencia y número económico', async () => {
    const payload = driverPayload({ routeId: ROUTE_ID });
    await s.api('/api/drivers', { method: 'POST', body: payload });
    const attempt = (identifier, phoneLast4) =>
      s.api('/api/drivers/recover', { method: 'POST', body: { identifier, phoneLast4 } });
    for (let i = 0; i < 5; i++) assert.equal((await attempt(payload.licenseNumber, '0000')).status, 401);
    assert.equal((await attempt(payload.licenseNumber, '4567')).status, 429);
    assert.equal((await attempt(payload.unitCode, '4567')).status, 429);
  });

  test('tope de conexiones en tiempo real por IP', async () => {
    const controller = new AbortController();
    const open = []; // se conservan las respuestas para que las conexiones sigan abiertas
    for (let i = 0; i < 41; i++) {
      open.push(await fetch(`${s.base}/api/events`, { signal: controller.signal }));
    }
    const statuses = open.map((r) => r.status);
    controller.abort();
    assert.equal(statuses.filter((x) => x === 200).length, 40);
    assert.equal(statuses[40], 429);
  });

  test('login limitado por IP', async () => {
    let last = 0;
    for (let i = 0; i < 11; i++) {
      last = (await s.api('/api/auth/login', { method: 'POST', body: { username: 'a', password: 'b' } })).status;
    }
    assert.equal(last, 429);
  });
});
