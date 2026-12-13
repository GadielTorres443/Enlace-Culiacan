import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './helpers.mjs';

const ROUTES = JSON.parse(
  fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'demo', 'src', 'data', 'officialRoutes.json'), 'utf8')
);
const ROUTE = ROUTES[0];
const IDA = ROUTE.ida;
// Tramo cerrado: un pedazo real del trazo; el desvío parte y llega a los mismos extremos pero rodea por otra calle
const CLOSED = IDA.slice(10, 20);
const DETOUR = [CLOSED[0], [CLOSED[0][0] + 0.003, CLOSED[0][1] + 0.003], [CLOSED.at(-1)[0] + 0.003, CLOSED.at(-1)[1] + 0.003], CLOSED.at(-1)];
const base = { direction: 'ida', reason: 'Obra de pavimentación', closed: CLOSED, detour: DETOUR };
const HOUR = 3600 * 1000;

describe('Desvíos de ruta', () => {
  let s;
  let admin;
  before(async () => {
    s = await startServer();
    admin = await s.login();
  });
  after(() => s.stop());

  const create = (body = base, routeId = ROUTE.id, token = admin) =>
    s.api(`/api/routes/${encodeURIComponent(routeId)}/detours`, { method: 'POST', token, body });
  const state = async () => (await s.api('/api/state')).data;

  test('crear, cambiar y borrar exigen sesión de administrador', async () => {
    assert.equal((await create(base, ROUTE.id, null)).status, 401);
    assert.equal((await s.api('/api/detours/1', { method: 'PATCH', body: {} })).status, 401);
    assert.equal((await s.api('/api/detours/1', { method: 'DELETE' })).status, 401);
  });

  test('sugerir ruta alterna exige sesión y valida el tramo cerrado', async () => {
    const suggest = (body, token = admin) => s.api('/api/detours/suggest', { method: 'POST', token, body });
    assert.equal((await suggest({ routeId: ROUTE.id, closed: CLOSED }, null)).status, 401);
    assert.equal((await suggest({ routeId: 'ruta-que-no-existe', closed: CLOSED })).status, 404);
    const noClosed = await suggest({ routeId: ROUTE.id, direction: 'ida', closed: [CLOSED[0]] });
    assert.equal(noClosed.status, 400);
    assert.match(noClosed.data.error, /tramo cerrado/);
    const off = await suggest({ routeId: ROUTE.id, direction: 'ida', closed: [[24.9, -107.5], [24.91, -107.5]] });
    assert.equal(off.status, 400);
    assert.match(off.data.error, /sobre el trazo/);
  });

  test('un desvío creado aparece en el estado público', async () => {
    const res = await create();
    assert.equal(res.status, 201, res.text);
    const { routeDetour, alert } = res.data;
    assert.equal(routeDetour.routeId, ROUTE.id);
    assert.equal(routeDetour.active, true);
    assert.equal(routeDetour.version, 1);
    assert.equal(routeDetour.startsAtMs, null);
    assert.equal(routeDetour.endsAtMs, null);
    assert.deepEqual(routeDetour.closed, CLOSED);
    assert.match(alert.detail, /pavimentación/);

    const pub = (await state()).routeDetours.find((d) => d.id === routeDetour.id);
    assert.ok(pub);
    assert.equal(pub.reason, 'Obra de pavimentación');
    assert.equal('createdBy' in pub, false, 'no se publica quién lo creó');
  });

  test('rechaza datos inválidos con un mensaje claro', async () => {
    const cases = [
      [{ ...base, reason: '  ' }, /motivo/],
      [{ ...base, closed: [CLOSED[0]] }, /tramo cerrado/],
      [{ ...base, detour: [DETOUR[0]] }, /desvío necesita/],
      [{ ...base, closed: [[24.9, -107.5], [24.91, -107.5]] }, /sobre el trazo/],
      [{ ...base, detour: [[CLOSED[0][0] + 0.02, CLOSED[0][1]], DETOUR.at(-1)] }, /empezar donde/],
      [{ ...base, detour: CLOSED }, /pasa por el tramo cerrado/],
      [{ ...base, endsAt: Date.now() - HOUR }, /ya pasó/],
      [{ ...base, startsAt: Date.now() + 2 * HOUR, endsAt: Date.now() + HOUR }, /posterior/],
      [{ ...base, startsAt: 'no-es-fecha' }, /no es válida/],
    ];
    for (const [body, pattern] of cases) {
      const res = await create(body);
      assert.equal(res.status, 400, JSON.stringify(body).slice(0, 80));
      assert.match(res.data.error, pattern);
    }
    assert.equal((await create(base, 'ruta-que-no-existe')).status, 404);
  });

  test('la vigencia se guarda y puede quitarse', async () => {
    const startsAt = Date.now() + HOUR;
    const endsAt = Date.now() + 5 * HOUR;
    const res = await create({ ...base, startsAt, endsAt, active: false });
    assert.equal(res.status, 201, res.text);
    const d = res.data.routeDetour;
    assert.equal(d.startsAtMs, startsAt);
    assert.equal(d.endsAtMs, endsAt);
    assert.equal(d.active, false);

    const cleared = await s.api(`/api/detours/${d.id}`, { method: 'PATCH', token: admin, body: { startsAt: null, endsAt: null } });
    assert.equal(cleared.status, 200, cleared.text);
    assert.equal(cleared.data.routeDetour.startsAtMs, null);
    assert.equal(cleared.data.routeDetour.endsAtMs, null);
  });

  test('activar y desactivar sube la versión y deja una alerta', async () => {
    const { routeDetour } = (await create()).data;
    const off = await s.api(`/api/detours/${routeDetour.id}`, { method: 'PATCH', token: admin, body: { active: false } });
    assert.equal(off.status, 200, off.text);
    assert.equal(off.data.routeDetour.active, false);
    assert.equal(off.data.routeDetour.version, 2);
    assert.equal(off.data.alert.badge, 'Desvío desactivado');
    const on = await s.api(`/api/detours/${routeDetour.id}`, { method: 'PATCH', token: admin, body: { active: true, reason: 'Evento deportivo' } });
    assert.equal(on.data.routeDetour.version, 3);
    assert.equal(on.data.routeDetour.reason, 'Evento deportivo');
    assert.equal(on.data.alert.badge, 'Desvío activado');
    assert.equal((await s.api(`/api/detours/${routeDetour.id}`, { method: 'PATCH', token: admin, body: { reason: '' } })).status, 400);
  });

  test('eliminar lo quita del estado y avisa por alerta', async () => {
    const { routeDetour } = (await create()).data;
    const del = await s.api(`/api/detours/${routeDetour.id}`, { method: 'DELETE', token: admin });
    assert.equal(del.status, 200, del.text);
    assert.equal(del.data.deletedDetourId, routeDetour.id);
    assert.equal((await state()).routeDetours.some((d) => d.id === routeDetour.id), false);
    assert.equal((await s.api(`/api/detours/${routeDetour.id}`, { method: 'DELETE', token: admin })).status, 404);
    assert.equal((await s.api('/api/detours/abc', { method: 'DELETE', token: admin })).status, 404);
  });

  test('los clientes conectados reciben el cambio en tiempo real', async () => {
    const controller = new AbortController();
    const stream = await fetch(`${s.base}/api/events?scope=filtered&routes=${encodeURIComponent(ROUTE.id)}`, { signal: controller.signal });
    const reader = stream.body.getReader();
    await reader.read(); // estado inicial

    const { routeDetour } = (await create({ ...base, reason: 'Cierre por maratón' })).data;
    let frames = '';
    while (!frames.includes('Cierre por maratón')) frames += new TextDecoder().decode((await reader.read()).value);
    assert.match(frames, /event: patch/);
    assert.match(frames, /"routeDetour"/);

    await s.api(`/api/detours/${routeDetour.id}`, { method: 'DELETE', token: admin });
    while (!frames.includes('deletedRouteDetourId')) frames += new TextDecoder().decode((await reader.read()).value);
    controller.abort();
  });

  test('los desvíos terminados hace más de una semana ya no se listan', async () => {
    const { routeDetour } = (await create({ ...base, reason: 'Cierre antiguo' })).data;
    // Se simula el paso del tiempo directo en la base (la API no permite fechas pasadas)
    const pg = (await import('pg')).default;
    const client = new pg.Client({ connectionString: s.dbUrl });
    await client.connect();
    await client.query('UPDATE route_detours SET ends_ms = $1 WHERE id = $2', [Date.now() - 8 * 24 * HOUR, routeDetour.id]);
    await client.end();
    assert.equal((await state()).routeDetours.some((d) => d.id === routeDetour.id), false);
  });

  test('el chofer en ruta recibe por tiempo real cada cambio del administrador', async () => {
    const ctl = new AbortController();
    const res = await fetch(`${s.base}/api/events`, { signal: ctl.signal });
    assert.equal(res.status, 200);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    const patches = [];
    (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const frame = buf.slice(0, i);
            buf = buf.slice(i + 2);
            if (frame.includes('event: patch')) patches.push(JSON.parse(frame.split('data: ')[1]));
          }
        }
      } catch {}
    })();
    const waitFor = async (fn) => {
      for (let n = 0; n < 50 && !patches.some(fn); n++) await new Promise((r) => setTimeout(r, 100));
      return patches.find(fn);
    };
    try {
      const { routeDetour } = (await create()).data;
      assert.ok(await waitFor((p) => p.routeDetour?.id === routeDetour.id && p.routeDetour.version === 1), 'llega el desvío nuevo');
      await s.api(`/api/detours/${routeDetour.id}`, { method: 'PATCH', token: admin, body: { reason: 'Cambio en vivo' } });
      assert.ok(await waitFor((p) => p.routeDetour?.id === routeDetour.id && p.routeDetour.reason === 'Cambio en vivo'), 'llega la edición');
      await s.api(`/api/detours/${routeDetour.id}`, { method: 'PATCH', token: admin, body: { active: false } });
      assert.ok(await waitFor((p) => p.routeDetour?.id === routeDetour.id && p.routeDetour.active === false), 'llega la desactivación');
      await s.api(`/api/detours/${routeDetour.id}`, { method: 'DELETE', token: admin });
      assert.ok(await waitFor((p) => p.deletedRouteDetourId === routeDetour.id), 'llega el borrado');
    } finally {
      ctl.abort();
    }
  });
});

describe('Sugerencia de ruta alterna (servicio de calles simulado)', () => {
  let s;
  let admin;
  before(async () => {
    s = await startServer({ NODE_OPTIONS: `--import ${new URL('./calles-simuladas.mjs', import.meta.url).href}` });
    admin = await s.login();
  });
  after(() => s.stop());

  test('propone alternativas ordenadas que se pueden publicar, sin mandar ráfagas al servicio', async () => {
    const body = { routeId: ROUTE.id, direction: 'ida', closed: CLOSED };
    // Dos a la vez: el servicio simulado rechaza las ráfagas, así que solo pasan si van en fila
    const [res, other] = await Promise.all([
      s.api('/api/detours/suggest', { method: 'POST', token: admin, body }),
      s.api('/api/detours/suggest', { method: 'POST', token: admin, body: { ...body, profile: 'car' } }),
    ]);
    for (const r of [res, other]) {
      assert.equal(r.status, 200, r.text);
      assert.ok(!r.data.unavailable);
      assert.ok(r.data.proposals.length >= 1 && r.data.proposals.length <= 3);
    }
    const { proposals } = res.data;
    assert.ok(proposals.length >= 2, 'debe ofrecer más de una alternativa');
    const kms = proposals.map((p) => p.distanceKm);
    assert.deepEqual(kms, [...kms].sort((a, b) => a - b));
    for (const p of proposals) {
      assert.deepEqual(p.coords[0], CLOSED[0]);
      assert.deepEqual(p.coords.at(-1), CLOSED.at(-1));
      assert.ok(p.waypoints.length >= 1);
      const pub = await s.api(`/api/routes/${encodeURIComponent(ROUTE.id)}/detours`, {
        method: 'POST',
        token: admin,
        body: { ...base, detour: p.coords },
      });
      assert.equal(pub.status, 201, pub.text);
    }
  });

});
