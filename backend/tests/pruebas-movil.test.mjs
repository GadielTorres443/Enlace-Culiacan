// Fallos encontrados en las pruebas con el teléfono real (auditoria/pruebas-movil-2026-12-12.md)
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import pg from 'pg';
import { startServer, driverPayload } from './helpers.mjs';
import { crearDisyuntor } from '../disyuntor.mjs';

const CENTRO = [24.8068, -107.396];

async function readUntil(res, done, ms = 5000) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let text = '';
  const limit = Date.now() + ms;
  while (Date.now() < limit && !done(text)) {
    const chunk = await Promise.race([reader.read(), new Promise((r) => setTimeout(() => r(null), limit - Date.now()))]);
    if (!chunk || chunk.done) break;
    text += dec.decode(chunk.value, { stream: true });
  }
  reader.cancel().catch(() => {});
  return text;
}

describe('pruebas con el teléfono: servidor', () => {
  let s;
  let token;
  let sql;
  before(async () => {
    s = await startServer();
    token = await s.login();
    sql = new pg.Client({ connectionString: s.dbUrl });
    await sql.connect();
  });
  after(async () => {
    await sql.end();
    await s.stop();
  });

  async function driver({ active = true, ...extra } = {}) {
    const payload = driverPayload(extra);
    const r = await s.api('/api/drivers', { method: 'POST', body: payload });
    assert.equal(r.status, 201, r.text);
    const id = r.data.driver.id;
    await s.api(`/api/drivers/${id}/approval`, { method: 'PATCH', token, body: { approval: 'approved' } });
    const d = { id, t: r.data.driverToken, payload };
    if (active) {
      const on = await s.api(`/api/drivers/${id}/status`, { method: 'PATCH', driverToken: d.t, body: { status: 'active', lat: CENTRO[0], lng: CENTRO[1] } });
      assert.equal(on.status, 200, on.text);
    }
    return d;
  }
  const loc = (d, body) => s.api(`/api/drivers/${d.id}/location`, { method: 'PATCH', driverToken: d.t, body });
  const row = async (id) => (await sql.query('SELECT * FROM drivers WHERE id = $1', [id])).rows[0];

  test('una posición atrasada no regresa la unidad en el mapa', async () => {
    const d = await driver();
    await loc(d, { lat: 24.81, lng: -107.4 });
    const late = await loc(d, { lat: 24.79, lng: -107.38, recordedMs: Date.now() - 8000, sentMs: Date.now() });
    assert.equal(late.data.queued, true);
    assert.equal((await row(d.id)).lat, 24.81);
  });

  test('un reloj de teléfono adelantado no hace pasar por actual una posición vieja', async () => {
    const d = await driver();
    await loc(d, { lat: 24.81, lng: -107.4 });
    const ahead = 10 * 60000;
    const r = await loc(d, { lat: 24.79, lng: -107.38, recordedMs: Date.now() + ahead - 60000, sentMs: Date.now() + ahead });
    assert.equal(r.data.queued, true);
    assert.equal((await row(d.id)).lat, 24.81);
  });

  test('el resumen suma el recorrido por hora real aunque los puntos lleguen desordenados', async () => {
    const d = await driver();
    await sql.query('UPDATE drivers SET shift_started_ms = $2 WHERE id = $1', [d.id, Date.now() - 600000]);
    await sql.query('DELETE FROM gps_history WHERE driver_id = $1', [d.id]);
    // Sube 0.01° (1.1 km) en línea recta; el segundo punto llega al final
    for (const [lat, ago] of [[24.8, 300], [24.81, 100], [24.805, 200]]) {
      await loc(d, { lat, lng: -107.4, speedKmh: 900, recordedMs: Date.now() - ago * 1000, sentMs: Date.now() });
    }
    await sql.query('UPDATE drivers SET lat = 24.81, lng = -107.4 WHERE id = $1', [d.id]);
    const off = await s.api(`/api/drivers/${d.id}/status`, { method: 'PATCH', driverToken: d.t, body: { status: 'offline' } });
    assert.equal(off.data.summary.distanceKm, 1.1);
    const speeds = (await sql.query('SELECT max(speed_kmh) AS v FROM gps_history WHERE driver_id = $1', [d.id])).rows[0].v;
    assert.equal(speeds, 120);
  });

  test('el SOS fuera de turno no publica la posición del chofer', async () => {
    const d = await driver();
    await s.api(`/api/drivers/${d.id}/status`, { method: 'PATCH', driverToken: d.t, body: { status: 'offline' } });
    const r = await s.api(`/api/drivers/${d.id}/emergency`, { method: 'PATCH', driverToken: d.t, body: { active: true } });
    assert.equal(r.status, 200);
    assert.doesNotMatch(r.data.alert.detail, /24\.\d/);
  });

  test('rechazar a un chofer borra la rampa y el SOS pendientes', async () => {
    const d = await driver();
    await s.api(`/api/drivers/${d.id}/ramp`, { method: 'PATCH', body: { requested: true, stopName: 'Centro', coords: CENTRO } });
    await s.api(`/api/drivers/${d.id}/emergency`, { method: 'PATCH', driverToken: d.t, body: { active: true, note: 'x' } });
    await s.api(`/api/drivers/${d.id}/approval`, { method: 'PATCH', token, body: { approval: 'rejected' } });
    const r = await row(d.id);
    assert.deepEqual([r.ramp_stop_name, r.ramp_lat, r.ramp_lng, r.emergency_note, r.status], [null, null, null, null, 'offline']);
  });

  test('si la base falla al abrir el tiempo real, el servidor sigue vivo', async () => {
    await sql.query('ALTER TABLE strategic_stops RENAME TO strategic_stops_x');
    await new Promise((r) => setTimeout(r, 1600)); // vence el estado en memoria
    await fetch(`${s.base}/api/events`).then((r) => r.text()).catch(() => {});
    await sql.query('ALTER TABLE strategic_stops_x RENAME TO strategic_stops');
    assert.equal(s.isAlive(), true);
    assert.equal((await s.api('/api/state')).status, 200);
  });

  test('cerrar una unidad sin señal avisa a los ya conectados, con un solo aviso', async () => {
    const d = await driver();
    const stream = await fetch(`${s.base}/api/events`);
    await new Promise((r) => setTimeout(r, 300));
    await sql.query('UPDATE drivers SET last_gps_ms = $2 WHERE id = $1', [d.id, Date.now() - 16 * 60000]);
    await new Promise((r) => setTimeout(r, 1600));
    await Promise.all(Array.from({ length: 8 }, () => s.api('/api/state')));
    const text = await readUntil(stream, (t) => (t.match(/event: state/g) || []).length >= 2);
    const last = JSON.parse(text.split('event: state\ndata: ').at(-1).split('\n')[0]);
    assert.equal(last.drivers.find((x) => x.id === d.id).status, 'offline');
    const { rows } = await sql.query("SELECT count(*)::int AS c FROM alerts WHERE badge = 'Inactividad GPS' AND title LIKE $1", [`${d.payload.unitCode} %`]);
    assert.equal(rows[0].c, 1);
  });

  test('identificadores desmedidos o con bytes nulos responden 400, no error interno', async () => {
    const huge = '99999999999999999999';
    for (const [p, o] of [
      [`/api/drivers/${huge}/profile`, {}],
      [`/api/drivers/${huge}/ramp`, { method: 'PATCH', body: { requested: true } }],
      ['/api/hotspots/%00', { method: 'DELETE', token }],
      ['/api/alerts', { method: 'POST', body: { title: 'x' }, headers: { 'X-Driver-Id': huge } }],
      ['/api/drivers/recover', { method: 'POST', body: { identifier: 'A\u0000B', phoneLast4: '1234' } }],
    ]) {
      const r = await s.api(p, o);
      assert.ok(r.status >= 400 && r.status < 500, `${p} → ${r.status}`);
    }
  });

  test('las sesiones del panel se guardan como huella', async () => {
    const { rows } = await sql.query('SELECT token FROM gov_sessions');
    assert.ok(!rows.some((r) => r.token === token));
    assert.ok(rows.some((r) => r.token === crypto.createHash('sha256').update(token).digest('hex')));
  });

  test('/api/health solo da conteos al panel', async () => {
    assert.deepEqual((await s.api('/api/health')).data, { ok: true });
    assert.ok((await s.api('/api/health', { token })).data.counts.drivers >= 1);
  });

  test('los reportes rechazan fechas que no existen', async () => {
    assert.equal((await s.api('/api/reports?from=2026-02-31&to=2026-03-05', { token })).status, 400);
    assert.equal((await s.api('/api/reports?from=2028-02-29&to=2028-03-01', { token })).status, 200);
  });

  test('cambiar el identificador del teléfono no infla la demanda de un punto', async () => {
    let last;
    for (let i = 0; i < 9; i++) {
      last = await s.api('/api/hotspots/report', {
        method: 'POST',
        headers: { 'X-Device-Id': `telefono-falso-${i}` },
        body: { routeId: 'r001-loma-de-rodriguera', stopName: 'Prueba', coords: CENTRO },
      });
    }
    assert.equal(last.data.duplicate, true);
    assert.equal(last.data.hotspot.waitingCount, 5);
  });

  test('las paradas oficiales recortan el nombre y solo aceptan rutas del catálogo', async () => {
    const r = await s.api('/api/hotspots/official', {
      method: 'POST',
      token,
      body: { name: 'P'.repeat(5000), routeIds: ['r001-loma-de-rodriguera', 'inventada'], coords: CENTRO },
    });
    assert.equal(r.status, 201);
    assert.equal(r.data.hotspot.name.length, 120);
    assert.deepEqual(r.data.hotspot.routeIds, ['r001-loma-de-rodriguera']);
  });

  test('el padrón en CSV incluye aire y estado del registro', async () => {
    const { text } = await s.api('/api/export/drivers.csv', { token });
    assert.match(text.split('\n')[0], /Aire Acondicionado.*Registro/);
  });

  test('recuperar: espacios dobles y licencia igual al número económico de otro', async () => {
    const a = await driver({ active: false, licenseNumber: 'AB 12', phone: '6670001111' });
    await sql.query("UPDATE drivers SET license_number = 'AB  12' WHERE id = $1", [a.id]);
    const b = await driver({ active: false, unitCode: 'AB 12', phone: '6670002222' });
    const rec = (phoneLast4) => s.api('/api/drivers/recover', { method: 'POST', body: { identifier: 'ab   12', phoneLast4 } });
    assert.equal((await rec('1111')).data.driver.id, a.id);
    assert.equal((await rec('2222')).data.driver.id, b.id);
  });
});

describe('recuperar perfil con código', () => {
  let s;
  before(async () => {
    s = await startServer({ REGISTRO_VERIFICADO: '1' });
    const sql = new pg.Client({ connectionString: s.dbUrl });
    await sql.connect();
    await sql.query(
      `INSERT INTO drivers (full_name, phone, license_number, unit_code, plate, concessionaire, route_id, route_code, route_name, approval)
       VALUES ('Ana Prueba', '6670003333', 'REC-1', 'U-REC', 'P-1', 'X', 'r001-loma-de-rodriguera', 'R001', 'Loma', 'approved')`
    );
    await sql.end();
  });
  after(() => s.stop());
  const start = () => s.api('/api/drivers/recover', { method: 'POST', body: { identifier: 'U-REC', phoneLast4: '3333' } });
  const confirm = (recoveryId, code) => s.api('/api/drivers/recover/confirm', { method: 'POST', body: { recoveryId, code } });

  test('unidad y 4 dígitos ya no bastan: se pide el código del celular registrado', async () => {
    const r = await start();
    assert.equal(r.status, 202);
    assert.equal(r.data.driverToken, undefined);
    assert.equal(r.data.driver, undefined);
    assert.match(r.data.sentTo, /3333$/);
    assert.equal((await start()).status, 429, 'el reenvío respeta la espera');
    const code = [...s.log().matchAll(/código SMS para [^:]+: (\d{6})/g)].at(-1)[1];
    const wrong = code === '000000' ? '111111' : '000000';
    assert.equal((await confirm(r.data.recoveryId, wrong)).data.attemptsLeft, 4);
    const ok = await confirm(r.data.recoveryId, code);
    assert.equal(ok.status, 200, ok.text);
    assert.ok(ok.data.driverToken);
    assert.equal((await confirm(r.data.recoveryId, code)).status, 410, 'el código sirve una sola vez');
  });
});

describe('registro: el SMS falla después de verificar el correo', () => {
  let s;
  let fake;
  let failing = true;
  before(async () => {
    fake = http.createServer((_req, res) => {
      res.writeHead(failing ? 500 : 201, { 'Content-Type': 'application/json' });
      res.end('{}');
    });
    await new Promise((r) => fake.listen(0, r));
    s = await startServer({
      REGISTRO_VERIFICADO: '1',
      SMS_MODE: 'twilio',
      TWILIO_ACCOUNT_SID: 'AC_prueba',
      TWILIO_AUTH_TOKEN: 'x',
      TWILIO_FROM: '+520000000000',
      TWILIO_API_BASE: `http://127.0.0.1:${fake.address().port}`,
    });
  });
  after(async () => {
    await s.stop();
    fake.close();
  });

  test('el correo queda verificado, se avisa y "Reenviar código" funciona', async () => {
    const reg = (await s.api('/api/registro/iniciar', { method: 'POST', body: { email: 'a@example.test', phone: '6670004444' } })).data;
    const headers = { 'X-Registro-Token': reg.registroToken };
    const codigo = [...s.log().matchAll(/código de correo para [^:]+: (\d{6})/g)].at(-1)[1];
    const r = await s.api('/api/registro/verificar', { method: 'POST', headers, body: { registroId: reg.registroId, canal: 'correo', codigo } });
    assert.equal(r.status, 200, r.text);
    assert.equal(r.data.emailVerified, true);
    assert.ok(r.data.smsError);
    failing = false;
    const again = await s.api('/api/registro/reenviar', { method: 'POST', headers, body: { registroId: reg.registroId, canal: 'telefono' } });
    assert.equal(again.status, 200, again.text);
    assert.ok(again.data.phoneCode.expiresInSec > 0);
  });
});

test('disyuntor: tras varios fallos seguidos deja de consultar un rato', async () => {
  const d = crearDisyuntor({ fallos: 2, pausaMs: 40 });
  d.fallo();
  d.ok();
  d.fallo();
  assert.equal(d.abierto, false);
  d.fallo();
  assert.equal(d.abierto, true);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(d.abierto, false);
});

test('con TRUST_PROXY=1 una IP inventada en X-Forwarded-For no evita los límites', async (t) => {
  const s = await startServer({ TRUST_PROXY: '1' });
  t.after(() => s.stop());
  const intento = (xff) =>
    s.api('/api/auth/login', { method: 'POST', headers: { 'X-Forwarded-For': xff }, body: { username: 'x@example.test', password: 'mala' } });
  let last;
  for (let i = 0; i < 30; i++) last = await intento(`10.0.0.${i}, 9.9.9.9`);
  assert.equal(last.status, 429);
  assert.notEqual((await intento('8.8.4.4')).status, 429, 'otro usuario real no queda bloqueado');
});
