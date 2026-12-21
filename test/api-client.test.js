import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apiFetch } from '../public/api.js';

test('apiFetch envía explícitamente las credenciales same-origin para la sesión admin', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });

  let captured;
  globalThis.fetch = async (path, options) => {
    captured = { path, options };
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const result = await apiFetch('/api/admin/session');
  assert.equal(result.ok, true);
  assert.equal(captured.path, '/api/admin/session');
  assert.equal(captured.options.credentials, 'same-origin');
});

async function captureClientRequest(t, run, expectedPath) {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const calls = [];
  globalThis.fetch = async (path, options) => {
    calls.push({ path, options, body: options?.body ? JSON.parse(options.body) : null });
    return new Response(JSON.stringify({ name: 'Ana' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const result = await run();
  assert.equal(result.ok, true);
  assert.equal(calls.length, 1, `se esperaba una sola petición a ${expectedPath}`);
  return calls[0];
}

test('postClient envía el nombre como campo autoritario junto con el perfil', async (t) => {
  const Api = await import('../public/api.js');
  const call = await captureClientRequest(t, () => Api.postClient('  Ana  ', { name: 'IGNORADO', phone: ' 555 ', notes: 'nota' }), '/api/clients');
  assert.equal(call.path, '/api/clients');
  assert.equal(call.options.method, 'POST');
  assert.deepEqual(call.body, { phone: ' 555 ', notes: 'nota', name: '  Ana  ' });
});

test('postClient sigue funcionando sin perfil (solo nombre)', async (t) => {
  const Api = await import('../public/api.js');
  const call = await captureClientRequest(t, () => Api.postClient('Beto'), '/api/clients');
  assert.deepEqual(call.body, { name: 'Beto' });
});

test('putClient envía from, to y los campos de perfil extendidos', async (t) => {
  const Api = await import('../public/api.js');
  const call = await captureClientRequest(
    t,
    () => Api.putClient('Ana', 'Ana López', { phone: '555', email: 'a@x.com' }),
    '/api/clients',
  );
  assert.equal(call.options.method, 'PUT');
  assert.deepEqual(call.body, { from: 'Ana', to: 'Ana López', phone: '555', email: 'a@x.com' });
});

test('fetchClientProfiles consulta el endpoint de perfiles sin token', async (t) => {
  const Api = await import('../public/api.js');
  const call = await captureClientRequest(t, () => Api.fetchClientProfiles(), '/api/clients/profiles');
  assert.equal(call.path, '/api/clients/profiles');
  assert.equal(call.options.method, 'GET');
  assert.equal(call.options.headers['X-Seller-Token'], undefined);
});

test('fetchClientSales codifica el nombre, usa límite por defecto y envía el token de vendedor', async (t) => {
  const Api = await import('../public/api.js');
  const call = await captureClientRequest(
    t,
    () => Api.fetchClientSales('Ana & López', 'vendedor-token'),
    '/api/clients/sales',
  );
  assert.equal(call.path, '/api/clients/sales?name=Ana%20%26%20L%C3%B3pez&limit=200');
  assert.equal(call.options.method, 'GET');
  assert.equal(call.options.headers['X-Seller-Token'], 'vendedor-token');
});

test('fetchClientSales acepta límite explícito', async (t) => {
  const Api = await import('../public/api.js');
  const call = await captureClientRequest(
    t,
    () => Api.fetchClientSales('Ana', 'tk', 50),
    '/api/clients/sales',
  );
  assert.equal(call.path, '/api/clients/sales?name=Ana&limit=50');
});