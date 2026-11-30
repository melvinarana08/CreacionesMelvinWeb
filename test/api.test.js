import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import http from 'node:http';
import { createApp } from '../server/app.js';
import { openDb } from '../server/db.js';
import { loadSeed } from '../server/catalog.js';
import { hashPassword } from '../server/auth.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SEED = path.join(ROOT, 'productos.json');
const ADMIN_PASSWORD = 'test-password-123';
const ADMIN_HASH = await hashPassword(ADMIN_PASSWORD);

const UUID1 = '123e4567-e89b-12d3-a456-426614174000';
const UUID2 = '123e4567-e89b-12d3-a456-426614174001';
const UUID3 = '123e4567-e89b-12d3-a456-426614174002';

function salePayload(over = {}) {
  return {
    id: UUID1,
    deviceId: 'dev-test-1',
    clientName: 'Cliente de prueba',
    lines: [{ product: 'Short', size: 10, quantity: 2, unitPriceCents: 650 }],
    discountCents: 0,
    clientTs: '2026-08-24T12:00:00.000Z',
    ...over,
  };
}

function startServer(opts = {}) {
  const db = openDb(':memory:');
  replaceCatalogFromSeed(db);
  const handler = createApp({
    db,
    adminPasswordHash: ADMIN_HASH,
    seedCatalog: SEED,
    sellerToken: opts.sellerToken ?? null,
    sessions: opts.sessions,
    loginRateLimit: opts.loginRateLimit,
    secureCookieHost: opts.secureCookieHost,
  });
  const server = http.createServer(handler);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const base = `http://127.0.0.1:${server.address().port}`;
      resolve({ server, db, base, close: () => new Promise((r) => server.close(r)) });
    });
  });
}

function listenHandler(handler) {
  const server = http.createServer(handler);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        server,
        base: `http://127.0.0.1:${server.address().port}`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

import { replaceCatalog } from '../server/store.js';
function replaceCatalogFromSeed(db) {
  replaceCatalog(db, loadSeed(SEED));
}

async function jsonFetch(base, p, { method = 'GET', body, headers = {}, cookie } = {}) {
  const h = { ...headers };
  if (body !== undefined) h['Content-Type'] = 'application/json';
  if (cookie) h['Cookie'] = cookie;
  const res = await fetch(base + p, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined, redirect: 'manual' });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data, headers: res.headers, setCookie: res.headers.get('set-cookie') };
}

const cookieFrom = (setCookie) => setCookie.split(';')[0];

test('el catálogo y las ventas nuevas usan las tallas directas de Corbata', async (t) => {
  const { base, db, close } = await startServer();
  t.after(close);
  db.prepare('DELETE FROM products WHERE name IN (?, ?, ?, ?)').run('Corbata', 'Corbata Infatil', 'Corbata Infantil', 'Corbata Juvenil');
  const insert = db.prepare('INSERT INTO products (name, size, price_cents) VALUES (?, ?, ?)');
  insert.run('Corbata Infatil', 'S', 185);
  insert.run('Corbata Juvenil', 'M', 200);
  const asset = await jsonFetch(base, '/corbata.js');
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get('content-type'), /^text\/javascript/);
  const logged = await jsonFetch(base, '/api/catalog');
  assert.equal(logged.status, 200);
  assert.deepEqual(logged.data.catalog.filter(({ name }) => /^Corbata(?:$| )/.test(name)), [{
    name: 'Corbata', sizes: [{ size: 'Infantil', priceCents: 185 }, { size: 'Juvenil', priceCents: 200 }],
  }]);

  const lines = [
    { product: 'Corbata', size: 'Juvenil', unitPriceCents: 200, quantity: 1 },
    { product: 'Corbata Infatil', size: 'S', unitPriceCents: 185, quantity: 1 },
  ];
  const received = await jsonFetch(base, '/api/sales', { method: 'POST', body: salePayload({ lines }) });
  assert.equal(received.status, 201);
  assert.deepEqual(received.data.sale.items.map(({ productName, size }) => [productName, size]), [
    ['Corbata', 'Juvenil'], ['Corbata', 'Infantil'],
  ]);
  assert.equal(received.data.sale.totalCents, 385);
  const invalid = await jsonFetch(base, '/api/sales', { method: 'POST', body: salePayload({ id: UUID2,
    lines: [{ product: 'Corbata', size: 'S', unitPriceCents: 185, quantity: 1, customPrice: true }] }) });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.data.error.code, 'size_not_found');
  const stale = await jsonFetch(base, '/api/sales', { method: 'POST', body: salePayload({ id: UUID3,
    lines: [{ product: 'Corbata Juvenil', size: 'M', unitPriceCents: 185, quantity: 1 }] }) });
  assert.equal(stale.status, 409);
  assert.equal(stale.data.error.code, 'price_changed');
});

test('el historial de Ventas se consulta sin sesión admin y pagina por folio', async (t) => {
  const { base, close } = await startServer();
  t.after(close);
  for (const id of [UUID1, UUID2]) {
    assert.equal((await jsonFetch(base, '/api/sales', { method: 'POST', body: salePayload({ id }) })).status, 201);
  }

  const recent = await jsonFetch(base, '/api/sales?limit=1');
  assert.equal(recent.status, 200);
  assert.equal(recent.headers.get('cache-control'), 'no-store');
  assert.deepEqual(Object.keys(recent.data.sales[0]).sort(), ['folio', 'id', 'serverTs', 'status', 'totalCents']);
  assert.equal(recent.data.sales[0].id, UUID2);
  assert.equal(recent.data.nextBefore, 2);
  const older = await jsonFetch(base, `/api/sales?limit=1&before=${recent.data.nextBefore}`);
  assert.deepEqual(older.data.sales.map((sale) => sale.id), [UUID1]);
  assert.equal(older.data.nextBefore, null);
  assert.equal((await jsonFetch(base, '/api/sales?before=oops')).status, 400);
  assert.equal((await jsonFetch(base, `/api/sales/${UUID1}`)).data.sale.items[0].productName, 'Short');
  assert.equal((await jsonFetch(base, '/api/admin/sales')).status, 401);
  assert.equal((await jsonFetch(base, `/api/admin/sales/${UUID1}/void`, { method: 'POST', body: { reason: 'Test' } })).status, 401);
});

test('el historial conserva la política de token de vendedor cuando está configurado', async (t) => {
  const { base, close } = await startServer({ sellerToken: 'token-prueba' });
  t.after(close);
  assert.equal((await jsonFetch(base, '/api/sales')).status, 401);
  const authorized = await jsonFetch(base, '/api/sales', { headers: { 'X-Seller-Token': 'token-prueba' } });
  assert.equal(authorized.status, 200);
  assert.deepEqual(authorized.data, { sales: [], nextBefore: null });
});

test('el host HTTPS usa cookie Secure y el acceso LAN conserva su sesión por HTTP', async (t) => {
  const host = 'pos.example.test';
  const { base, close } = await startServer({ secureCookieHost: host });
  t.after(close);
  const signIn = (headers = {}) => jsonFetch(base, '/api/admin/login', { method: 'POST', body: { password: ADMIN_PASSWORD }, headers });
  const local = await signIn({ 'X-Forwarded-Proto': 'https' });
  assert.equal(local.status, 200);
  assert.doesNotMatch(local.setCookie, /; Secure/);
  // La API fetch de Node fija Host según la URL. El proxy envía el host original.
  const viaProxy = (route, { headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const request = http.request(new URL(route, base), {
      method: 'POST',
      headers: { Host: host, 'Content-Type': 'application/json', ...headers },
    }, (response) => {
      response.setEncoding('utf8');
      let raw = '';
      response.on('data', (chunk) => { raw += chunk; });
      response.on('end', () => resolve({
        status: response.statusCode, data: JSON.parse(raw), setCookie: response.headers['set-cookie']?.[0],
      }));
      response.on('error', reject);
    });
    request.on('error', reject);
    request.end(body ? JSON.stringify(body) : undefined);
  });
  const remote = await viaProxy('/api/admin/login', { body: { password: ADMIN_PASSWORD } });
  assert.equal(remote.status, 200);
  assert.match(remote.setCookie, /; Secure/);
  const logout = await viaProxy('/api/admin/logout', {
    headers: { Cookie: cookieFrom(remote.setCookie), Origin: `https://${host}`, 'X-CSRF-Token': remote.data.csrfToken },
  });
  assert.equal(logout.status, 200);
  assert.match(logout.setCookie, /Max-Age=0; Secure/);
});

async function login(base, password = ADMIN_PASSWORD) {
  const r = await jsonFetch(base, '/api/admin/login', { method: 'POST', body: { password } });
  assert.equal(r.status, 200);
  return cookieFrom(r.setCookie);
}

async function adminGet(base, cookie, p) {
  return jsonFetch(base, p, { cookie });
}

test('admin correction requires session, CSRF and same origin; retries do not duplicate history', async (t) => {
  const { base, close } = await startServer();
  t.after(close);
  const created = await jsonFetch(base, '/api/sales', { method: 'POST', body: salePayload() });
  assert.equal(created.status, 201);
  const route = `/api/admin/sales/${UUID1}/correct`;
  const body = { expectedRevision: 0, retryKey: UUID2, clientName: 'Corrección',
    lines: salePayload().lines, discountCents: 100 };
  assert.equal((await jsonFetch(base, route, { method: 'POST', body })).status, 401);
  const session = await jsonFetch(base, '/api/admin/login', { method: 'POST', body: { password: ADMIN_PASSWORD } });
  const cookie = cookieFrom(session.setCookie);
  assert.equal((await jsonFetch(base, route, { method: 'POST', body, cookie })).status, 403);
  assert.equal((await jsonFetch(base, route, { method: 'POST', body, cookie,
    headers: { Origin: 'https://attacker.invalid', 'X-CSRF-Token': session.data.csrfToken } })).status, 403);
  const options = { method: 'POST', body, cookie, headers: { 'X-CSRF-Token': session.data.csrfToken } };
  const saved = await jsonFetch(base, route, options);
  assert.equal(saved.status, 200);
  assert.equal(saved.data.sale.totalCents, 1200);
  assert.equal(saved.data.sale.corrections[0].before.totalCents, 1300);
  const publicSale = await jsonFetch(base, `/api/sales/${UUID1}`);
  assert.equal(publicSale.status, 200);
  assert.equal('corrections' in publicSale.data.sale, false);
  assert.equal((await jsonFetch(base, route, options)).data.sale.corrections.length, 1);
  assert.equal((await jsonFetch(base, route, { ...options, body: { ...body, retryKey: UUID3 } })).status, 409);
  assert.equal((await jsonFetch(base, `/api/admin/sales/${UUID1}/void`, {
    method: 'POST', body: { reason: 'Error' }, cookie, headers: options.headers })).status, 200);
  assert.equal((await jsonFetch(base, route, { ...options, body: { ...body, retryKey: UUID3, expectedRevision: 1 } })).status, 409);
});

test('sirve el módulo de interacciones de UI', async (t) => {
  const { base, close } = await startServer();
  t.after(close);

  const response = await fetch(`${base}/ui-interactions.js`);
  const source = await response.text();

  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /^text\/javascript(?:;|$)/);
  assert.match(source, /export async function performShare\b/);
});

test('sirve el módulo PNG de comprobantes', async (t) => {
  const { base, close } = await startServer();
  t.after(close);

  const response = await fetch(`${base}/receipt-image.js`);
  const source = await response.text();

  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /^text\/javascript(?:;|$)/);
  assert.match(source, /export function buildReceiptLayout\b/);
  assert.match(source, /export async function createReceiptPngFile\b/);
});

test('integración HTTP: flujo completo venta + admin', async (t) => {
  const ctx = await startServer();
  const { base, close } = ctx;
  t.after(close);

  // health
  const health = await jsonFetch(base, '/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.status, 'ok');

  // catálogo público
  const cat = await jsonFetch(base, '/api/catalog');
  assert.equal(cat.status, 200);
  const names = cat.data.catalog.map((p) => p.name);
  assert.ok(names.includes('Short') && names.includes('Pantalones'));
  const short = cat.data.catalog.find((p) => p.name === 'Short');
  assert.ok(short.sizes.some((s) => s.size === 10 && s.priceCents === 650));

  // venta válida
  const created = await jsonFetch(base, '/api/sales', { method: 'POST', body: salePayload() });
  assert.equal(created.status, 201);
  assert.equal(created.data.sale.folio, 1);
  assert.equal(created.data.sale.status, 'active');
  assert.equal(created.data.sale.totalCents, 1300);
  assert.equal(created.data.sale.items[0].productName, 'Short');

  // replay idempotente: mismo folio, 200
  const replay = await jsonFetch(base, '/api/sales', { method: 'POST', body: salePayload() });
  assert.equal(replay.status, 200);
  assert.equal(replay.data.sale.folio, 1);

  // validaciones
  const badDiscount = await jsonFetch(base, '/api/sales', {
    method: 'POST',
    body: salePayload({ discountCents: 99999 }),
  });
  assert.equal(badDiscount.status, 400);
  assert.equal(badDiscount.data.error.code, 'discount_exceeds_subtotal');

  const badPrice = await jsonFetch(base, '/api/sales', {
    method: 'POST',
    body: salePayload({ id: UUID2, lines: [{ product: 'Short', size: 10, quantity: 1, unitPriceCents: 999 }] }),
  });
  assert.equal(badPrice.status, 409);
  assert.equal(badPrice.data.error.code, 'price_changed');

  const badId = await jsonFetch(base, '/api/sales', {
    method: 'POST',
    body: salePayload({ id: 'no-es-uuid' }),
  });
  assert.equal(badId.status, 400);
  assert.equal(badId.data.error.code, 'invalid_id');

  // admin: sin sesión → 401
  const unauth = await adminGet(base, '', '/api/admin/sales');
  assert.equal(unauth.status, 401);

  // login con contraseña incorrecta → 401
  const badLogin = await jsonFetch(base, '/api/admin/login', { method: 'POST', body: { password: 'wrong-password' } });
  assert.equal(badLogin.status, 401);

  // login correcto
  const cookie = await login(base);

  // sesión expone csrfToken
  const session = await adminGet(base, cookie, '/api/admin/session');
  assert.equal(session.status, 200);
  assert.equal(session.data.authenticated, true);
  assert.ok(session.data.csrfToken);
  const csrf = session.data.csrfToken;

  // listar ventas
  const salesList = await adminGet(base, cookie, '/api/admin/sales');
  assert.equal(salesList.status, 200);
  assert.equal(salesList.data.sales.length, 1);
  assert.equal(salesList.data.sales[0].folio, 1);

  // mutación sin CSRF → 403
  const noCsrf = await jsonFetch(base, '/api/admin/sales', { method: 'POST', cookie });
  assert.equal(noCsrf.status, 403);

  // mutación con Origin extraño → 403
  const evilOrigin = await jsonFetch(base, '/api/admin/sales', {
    method: 'POST',
    cookie,
    headers: { 'X-CSRF-Token': csrf, Origin: 'https://evil.example' },
  });
  assert.equal(evilOrigin.status, 403);

  // anulación
  const voided = await jsonFetch(base, `/api/admin/sales/${UUID1}/void`, {
    method: 'POST',
    cookie,
    headers: { 'X-CSRF-Token': csrf },
    body: { reason: 'Cliente devolvió la mercancía' },
  });
  assert.equal(voided.status, 200);
  assert.equal(voided.data.sale.status, 'voided');
  assert.equal(voided.data.sale.voidReason, 'Cliente devolvió la mercancía');
  assert.equal(voided.data.sale.totalCents, 1300, 'el original se conserva');

  const voidAgain = await jsonFetch(base, `/api/admin/sales/${UUID1}/void`, {
    method: 'POST',
    cookie,
    headers: { 'X-CSRF-Token': csrf },
    body: { reason: 'otra vez' },
  });
  assert.equal(voidAgain.status, 409);
  assert.equal(voidAgain.data.error.code, 'already_voided');

  // editar/eliminar venta no existe como endpoint
  const del = await jsonFetch(base, `/api/admin/sales/${UUID1}`, { method: 'DELETE', cookie, headers: { 'X-CSRF-Token': csrf } });
  assert.ok([404, 405].includes(del.status), `DELETE debe estar prohibido, got ${del.status}`);

  // actualizar catálogo (admin)
  const newCatalog = [
    { name: 'Short', sizes: [{ size: 10, priceCents: 900 }, { size: 12, priceCents: 950 }] },
    { name: 'Nuevo Producto', sizes: [{ size: 4, priceCents: 300 }] },
    { name: 'Chalecos', sizes: [{ size: 'XS', priceCents: 1200 }, { size: 'Otro', priceCents: 1500 }] },
  ];
  const put = await jsonFetch(base, '/api/admin/catalog', {
    method: 'PUT',
    cookie,
    headers: { 'X-CSRF-Token': csrf },
    body: { catalog: newCatalog },
  });
  assert.equal(put.status, 200);
  const catAfter = await jsonFetch(base, '/api/catalog');
  assert.equal(catAfter.data.catalog.length, 3);
  assert.ok(catAfter.data.catalog.some((p) => p.name === 'Nuevo Producto'));

  // tallas en letras se guardan y pueden venderse
  const alphaSizeSale = await jsonFetch(base, '/api/sales', {
    method: 'POST',
    body: salePayload({
      id: UUID3,
      lines: [{ product: 'Chalecos', size: 'XS', quantity: 1, unitPriceCents: 1200 }],
    }),
  });
  assert.equal(alphaSizeSale.status, 201);
  assert.equal(alphaSizeSale.data.sale.items[0].size, 'XS');

  // con el precio nuevo, la venta vieja con precio viejo → 409 (precio inmutable en curso)
  const stale = await jsonFetch(base, '/api/sales', {
    method: 'POST',
    body: salePayload({ id: UUID2, lines: [{ product: 'Short', size: 10, quantity: 1, unitPriceCents: 650 }] }),
  });
  assert.equal(stale.status, 409);
  assert.equal(stale.data.error.code, 'price_changed');

  // la venta ya creada conserva su snapshot histórico
  const fetchOld = await jsonFetch(base, `/api/sales/${UUID1}`);
  assert.equal(fetchOld.status, 200);
  assert.equal(fetchOld.data.sale.items[0].unitPriceCents, 650);

  // PUT catálogo inválido → 400
  const badCat = await jsonFetch(base, '/api/admin/catalog', {
    method: 'PUT',
    cookie,
    headers: { 'X-CSRF-Token': csrf },
    body: { catalog: [{ name: 'X', sizes: [{ size: 4, priceCents: -1 }] }] },
  });
  assert.equal(badCat.status, 400);

  // audit log registra acciones de admin
  const audit = await adminGet(base, cookie, '/api/admin/audit');
  assert.equal(audit.status, 200);
  const actions = audit.data.entries.map((e) => e.action);
  assert.ok(actions.includes('admin.login_ok'));
  assert.ok(actions.includes('admin.login_fail'));
  assert.ok(actions.includes('sale.void'));
  assert.ok(actions.includes('catalog.replace'));

  // logout invalida la sesión
  const out = await jsonFetch(base, '/api/admin/logout', { method: 'POST', cookie, headers: { 'X-CSRF-Token': csrf } });
  assert.equal(out.status, 200);
  const sessionAfter = await adminGet(base, cookie, '/api/admin/session');
  assert.equal(sessionAfter.data.authenticated, false);
});

test('sesión admin persiste entre dos instancias que comparten SQLite', async (t) => {
  const db = openDb(':memory:');
  replaceCatalogFromSeed(db);
  const opts = { db, adminPasswordHash: ADMIN_HASH, seedCatalog: SEED };
  const instanceA = await listenHandler(createApp(opts));
  const instanceB = await listenHandler(createApp(opts));
  t.after(async () => {
    await Promise.all([instanceA.close(), instanceB.close()]);
    db.close();
  });

  const loginA = await jsonFetch(instanceA.base, '/api/admin/login', {
    method: 'POST',
    body: { password: ADMIN_PASSWORD },
  });
  assert.equal(loginA.status, 200);
  const cookie = cookieFrom(loginA.setCookie);
  const csrf = loginA.data.csrfToken;

  const sessionB = await adminGet(instanceB.base, cookie, '/api/admin/session');
  assert.equal(sessionB.status, 200);
  assert.equal(sessionB.data.authenticated, true);

  const catalog = (await jsonFetch(instanceA.base, '/api/catalog')).data.catalog;
  const putB = await jsonFetch(instanceB.base, '/api/admin/catalog', {
    method: 'PUT',
    cookie,
    headers: { 'X-CSRF-Token': csrf },
    body: { catalog },
  });
  assert.equal(putB.status, 200);
});

test('rate-limit: 5 intentos fallidos de login bloquean temporalmente', async (t) => {
  const ctx = await startServer();
  t.after(ctx.close);
  let last = 0;
  for (let i = 0; i < 6; i++) {
    const r = await jsonFetch(ctx.base, '/api/admin/login', { method: 'POST', body: { password: 'mala' } });
    last = r.status;
  }
  assert.equal(last, 429);
});

test('SELLER_TOKEN: endpoint de ventas exige X-Seller-Token cuando está habilitado', async (t) => {
  const ctx = await startServer({ sellerToken: 's3ller-secret' });
  t.after(ctx.close);

  const noToken = await jsonFetch(ctx.base, '/api/sales', { method: 'POST', body: salePayload() });
  assert.equal(noToken.status, 401);
  assert.equal(noToken.data.error.code, 'seller_token_required');

  const wrong = await jsonFetch(ctx.base, '/api/sales', {
    method: 'POST',
    body: salePayload(),
    headers: { 'X-Seller-Token': 'incorrecto' },
  });
  assert.equal(wrong.status, 401);

  const ok = await jsonFetch(ctx.base, '/api/sales', {
    method: 'POST',
    body: salePayload(),
    headers: { 'X-Seller-Token': 's3ller-secret' },
  });
  assert.equal(ok.status, 201);
  assert.equal(ok.data.sale.folio, 1);
});

test('cabeceras de seguridad básicas en respuestas', async (t) => {
  const ctx = await startServer();
  t.after(ctx.close);
  const r = await jsonFetch(ctx.base, '/api/health');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
  const html = await jsonFetch(ctx.base, '/');
  assert.ok(html.data.includes('Creaciones Melvin'));
  const csp = html.headers.get('content-security-policy');
  assert.ok(csp && csp.includes("script-src 'self'"), 'CSP sin inline scripts');
  assert.ok(csp && !csp.includes("'unsafe-inline'"), 'CSP no debe permitir inline');
});

test('body JSON malformado y content-type incorrecto → 400', async (t) => {
  const ctx = await startServer();
  t.after(ctx.close);
  const res = await fetch(ctx.base + '/api/sales', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{not json' });
  assert.equal(res.status, 400);
  const res2 = await fetch(ctx.base + '/api/sales', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'hola' });
  assert.equal(res2.status, 415);
});

// ---- Clientes: renombrar y borrar (CDE-1) ----

test('PUT /api/clients renombra un cliente y conserva created_at/last_used_at', async (t) => {
  const ctx = await startServer();
  t.after(ctx.close);
  await jsonFetch(ctx.base, '/api/clients', { method: 'POST', body: { name: 'Doña Ana  ' } });

  const before = ctx.db.prepare('SELECT name, created_at, last_used_at FROM clients').get();
  const r = await jsonFetch(ctx.base, '/api/clients', { method: 'PUT', body: { from: 'Doña Ana', to: '  Ana López  ' } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data, { name: 'Ana López' });
  const after = ctx.db.prepare('SELECT name, created_at, last_used_at FROM clients').get();
  assert.equal(after.name, 'Ana López');
  assert.equal(after.created_at, before.created_at);
  assert.equal(after.last_used_at, before.last_used_at);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM clients').get().n, 1);
});

test('PUT /api/clients acepta renombrar solo mayúsculas del mismo cliente', async (t) => {
  const ctx = await startServer();
  t.after(ctx.close);
  await jsonFetch(ctx.base, '/api/clients', { method: 'POST', body: { name: 'ana lopez' } });
  const r = await jsonFetch(ctx.base, '/api/clients', { method: 'PUT', body: { from: 'ana lopez', to: 'Ana Lopez' } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data, { name: 'Ana Lopez' });
});

test('PUT /api/clients rechaza colisión con otro cliente → 409 client_name_taken', async (t) => {
  const ctx = await startServer();
  t.after(ctx.close);
  await jsonFetch(ctx.base, '/api/clients', { method: 'POST', body: { name: 'Ana' } });
  await jsonFetch(ctx.base, '/api/clients', { method: 'POST', body: { name: 'Beto' } });
  const r = await jsonFetch(ctx.base, '/api/clients', { method: 'PUT', body: { from: 'Ana', to: 'beto' } });
  assert.equal(r.status, 409);
  assert.equal(r.data.error.code, 'client_name_taken');
  // El mismo nombre en otra capitalización tampoco colisiona consigo mismo
  const ok = await jsonFetch(ctx.base, '/api/clients', { method: 'PUT', body: { from: 'Ana', to: 'ANA' } });
  assert.equal(ok.status, 200);
});

test('PUT /api/clients con origen inexistente → 404 client_not_found', async (t) => {
  const ctx = await startServer();
  t.after(ctx.close);
  await jsonFetch(ctx.base, '/api/clients', { method: 'POST', body: { name: 'Ana' } });
  const r = await jsonFetch(ctx.base, '/api/clients', { method: 'PUT', body: { from: 'No Existe', to: 'Otro' } });
  assert.equal(r.status, 404);
  assert.equal(r.data.error.code, 'client_not_found');
});

test('PUT /api/clients valida nombres inválidos → 400 invalid_client_name', async (t) => {
  const ctx = await startServer();
  t.after(ctx.close);
  await jsonFetch(ctx.base, '/api/clients', { method: 'POST', body: { name: 'Ana' } });
  for (const body of [
    { from: '', to: 'Ana2' },
    { from: '   ', to: 'Ana2' },
    { from: 'Ana', to: '' },
    { from: 'Ana', to: 'x'.repeat(101) },
    { from: 42, to: 'Ana2' },
    { from: 'Ana', to: 42 },
  ]) {
    const r = await jsonFetch(ctx.base, '/api/clients', { method: 'PUT', body });
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(r.data.error.code, 'invalid_client_name');
  }
});

test('DELETE /api/clients borra por nombre case-insensitive y devuelto tal como está guardado', async (t) => {
  const ctx = await startServer();
  t.after(ctx.close);
  await jsonFetch(ctx.base, '/api/clients', { method: 'POST', body: { name: 'Doña Ana' } });
  const r = await jsonFetch(ctx.base, `/api/clients?name=${encodeURIComponent('doña ana')}`, { method: 'DELETE' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data, { name: 'Doña Ana' });
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM clients').get().n, 0);
});

test('DELETE /api/clients con cliente inexistente → 404 client_not_found', async (t) => {
  const ctx = await startServer();
  t.after(ctx.close);
  const r = await jsonFetch(ctx.base, `/api/clients?name=${encodeURIComponent('Nadie')}`, { method: 'DELETE' });
  assert.equal(r.status, 404);
  assert.equal(r.data.error.code, 'client_not_found');
});

test('renombrar o borrar un cliente no toca ventas ni encargos registrados', async (t) => {
  const ctx = await startServer();
  t.after(ctx.close);
  await jsonFetch(ctx.base, '/api/sales', {
    method: 'POST',
    body: { ...salePayload(), clientName: 'Cliente Histórico' },
  });
  await jsonFetch(ctx.base, '/api/encargos', {
    method: 'POST',
    body: {
      id: UUID2,
      deviceId: 'dev-test-1',
      clientName: 'Cliente Histórico',
      items: [{ productName: 'Short', size: 10, quantity: 1, unitPriceCents: 650 }],
      totalCents: 650,
    },
  });

  const ren = await jsonFetch(ctx.base, '/api/clients', { method: 'PUT', body: { from: 'Cliente Histórico', to: 'Cliente Corregido' } });
  assert.equal(ren.status, 200);
  const saleAfterRename = ctx.db.prepare('SELECT client_name FROM sales WHERE id = ?').get(UUID1);
  const encargoAfterRename = ctx.db.prepare('SELECT e.client_name FROM encargos e WHERE e.id = ?').get(UUID2);
  assert.equal(saleAfterRename.client_name, 'Cliente Histórico');
  assert.equal(encargoAfterRename.client_name, 'Cliente Histórico');

  const del = await jsonFetch(ctx.base, `/api/clients?name=${encodeURIComponent('Cliente Corregido')}`, { method: 'DELETE' });
  assert.equal(del.status, 200);
  const saleAfterDelete = ctx.db.prepare('SELECT client_name FROM sales WHERE id = ?').get(UUID1);
  const encargoAfterDelete = ctx.db.prepare('SELECT client_name FROM encargos WHERE id = ?').get(UUID2);
  assert.equal(saleAfterDelete.client_name, 'Cliente Histórico');
  assert.equal(encargoAfterDelete.client_name, 'Cliente Histórico');
});
