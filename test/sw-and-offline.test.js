// sw-and-offline.test.js — P2: actualización real de Service Worker (v30 → v31),
// sincronización offline frente a HTTP real (idempotencia, 409 price_changed, 4xx/5xx)
// y tickets PNG/ESC-POS en casos extremos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import http from 'node:http';
import { runInNewContext } from 'node:vm';
import { openDb } from '../server/db.js';
import { createApp } from '../server/app.js';
import { loadSeed } from '../server/catalog.js';
import { replaceCatalog } from '../server/store.js';
import { hashPassword } from '../server/auth.js';
import { runPendingSync, pendingClientSyncOutcome } from '../public/ui-interactions.js';
import { buildTicketBytes, buildEncargosTicketBytes, buildSingleEncargoTicketBytes } from '../public/printer.js';
import { buildReceiptLayout } from '../public/receipt-image.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SEED = path.join(ROOT, 'productos.json');
const SW_SOURCE = readFileSync(path.join(ROOT, 'public', 'sw.js'), 'utf8');

function createSwSandbox({ initialCaches = {}, fetchImpl }) {
  const stores = new Map();
  for (const [name, entries] of Object.entries(initialCaches)) {
    stores.set(name, new Map(Object.entries(entries)));
  }

  const keyOf = (req) => {
    if (typeof req === 'string') return req;
    const raw = req?.url || String(req);
    try {
      const u = new URL(raw, 'http://127.0.0.1:3000');
      return u.pathname + u.search;
    } catch {
      return raw;
    }
  };

  const makeCache = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const map = stores.get(name);
    return {
      async addAll(requests) {
        for (const req of requests) {
          const res = await fetchImpl(req);
          if (!res.ok) throw new Error(`Precache failed for ${keyOf(req)}`);
          map.set(keyOf(req), res);
        }
      },
      async put(req, res) {
        map.set(keyOf(req), res);
      },
      async match(req) {
        return map.get(keyOf(req));
      },
    };
  };

  const caches = {
    async open(name) { return makeCache(name); },
    async keys() { return [...stores.keys()]; },
    async delete(name) { return stores.delete(name); },
    async match(req) {
      const k = keyOf(req);
      for (const map of stores.values()) {
        if (map.has(k)) return map.get(k);
      }
      return undefined;
    },
  };

  const listeners = new Map();
  let skippedWaiting = false;
  let claimedClients = false;

  class FakeRequest {
    constructor(url, init = {}) {
      this.url = url.startsWith('http') ? url : `http://127.0.0.1:3000${url}`;
      this.method = init.method || 'GET';
      this.cache = init.cache || 'default';
      this.mode = init.mode || 'cors';
    }
  }

  const self = {
    addEventListener(type, fn) { listeners.set(type, fn); },
    skipWaiting() { skippedWaiting = true; return Promise.resolve(); },
    clients: {
      claim() { claimedClients = true; return Promise.resolve(); },
    },
  };

  runInNewContext(SW_SOURCE, {
    self,
    caches,
    fetch: fetchImpl,
    Request: FakeRequest,
    URL,
    Promise,
  });

  async function dispatchLifecycle(type) {
    let pending = Promise.resolve();
    listeners.get(type)({ waitUntil(p) { pending = p; } });
    await pending;
  }

  function dispatchFetch(request) {
    let responded = false;
    let responsePromise = null;
    listeners.get('fetch')({
      request,
      respondWith(p) { responded = true; responsePromise = Promise.resolve(p); },
    });
    return { responded, responsePromise };
  }

  return {
    stores,
    dispatchLifecycle,
    dispatchFetch,
    FakeRequest,
    state: () => ({ skippedWaiting, claimedClients, cacheKeys: [...stores.keys()] }),
  };
}

function fakeResponse(body, status = 200) {
  return {
    status,
    ok: status >= 200 && status < 300,
    body,
    clone() { return fakeResponse(body, status); },
  };
}

test('SW v30 → v31: purga cm-sales-v30, precarga v31 con reload, no cachea API y no envenena shell con 5xx', async () => {
  const fetched = [];
  let navMode = 'ok';
  const sandbox = createSwSandbox({
    initialCaches: {
      'cm-sales-v30': {
        '/': fakeResponse('OLD_V30_HTML'),
        '/app.js?v=30': fakeResponse('OLD_V30_APP'),
        '/styles.css': fakeResponse('OLD_V30_CSS'),
      },
    },
    async fetchImpl(req) {
      const url = typeof req === 'string' ? req : req.url;
      fetched.push({ url, cache: req?.cache });
      const pathname = new URL(url, 'http://127.0.0.1:3000').pathname;
      if (pathname === '/' && navMode === '503') return fakeResponse('Gateway down', 503);
      if (pathname === '/' && navMode === 'offline') throw new Error('offline');
      return fakeResponse(`FRESH_V31:${pathname}`);
    },
  });

  // 1. Install precarga en cm-sales-v31 con cache: 'reload' y llama skipWaiting()
  await sandbox.dispatchLifecycle('install');
  assert.equal(sandbox.state().skippedWaiting, true);
  assert.ok(fetched.length >= 16);
  assert.ok(fetched.every((f) => f.cache === 'reload'), 'toda la precarga debe usar cache: reload');
  assert.ok(sandbox.stores.has('cm-sales-v31'));
  assert.ok(sandbox.stores.get('cm-sales-v31').has('/app.js?v=31'));
  assert.ok(sandbox.stores.get('cm-sales-v31').has('/domain.js?v=31'));

  // 2. Activate elimina cm-sales-v30 y reclama clientes
  await sandbox.dispatchLifecycle('activate');
  assert.equal(sandbox.state().claimedClients, true);
  assert.deepEqual(sandbox.state().cacheKeys, ['cm-sales-v31']);

  // 3. API nunca se intercepta ni se cachea (GET y POST)
  for (const [method, u] of [
    ['GET', '/api/catalog'],
    ['GET', '/api/sales'],
    ['GET', '/api/clients/profiles'],
    ['POST', '/api/sales'],
    ['PUT', '/api/clients'],
  ]) {
    const res = sandbox.dispatchFetch(new sandbox.FakeRequest(u, { method }));
    assert.equal(res.responded, false, `${method} ${u} no debe ser interceptado por SW`);
  }

  // 4. Static asset usa cache-first desde cm-sales-v31
  const countBeforeStatic = fetched.length;
  const staticRes = sandbox.dispatchFetch(new sandbox.FakeRequest('/styles.css'));
  assert.equal(staticRes.responded, true);
  assert.equal((await staticRes.responsePromise).body, 'FRESH_V31:/styles.css');
  assert.equal(fetched.length, countBeforeStatic, 'asset precargado debe responderse desde caché');

  // 5. Navegación con error 503 NO debe sobrescribir el shell bueno en cm-sales-v31
  navMode = '503';
  const nav503 = sandbox.dispatchFetch(new sandbox.FakeRequest('/', { mode: 'navigate' }));
  assert.equal((await nav503.responsePromise).status, 503);

  // 6. Al quedar offline después del 503, el fallback devuelve el HTML bueno v31 (no el 503)
  navMode = 'offline';
  const navOffline = sandbox.dispatchFetch(new sandbox.FakeRequest('/', { mode: 'navigate' }));
  const fallback = await navOffline.responsePromise;
  assert.equal(fallback.status, 200);
  assert.equal(fallback.body, 'FRESH_V31:/');
});

test('sincronización offline contra API real: idempotencia, conflicto 409 price_changed, 4xx y 5xx', async (t) => {
  const db = openDb(':memory:');
  const seed = loadSeed(SEED);
  replaceCatalog(db, seed);
  const hash = await hashPassword('admin-pass-test');
  const app = createApp({ db, adminPasswordHash: hash, seedCatalog: SEED });
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((r) => server.close(() => { db.close(); r(); })));
  const base = `http://127.0.0.1:${server.address().port}`;

  const postSaleHttp = async (payload, sellerToken) => {
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (sellerToken) headers['X-Seller-Token'] = sellerToken;
      const res = await fetch(`${base}/api/sales`, { method: 'POST', headers, body: JSON.stringify(payload) });
      const data = await res.json().catch(() => null);
      if (res.ok) return { ok: true, status: res.status, data };
      return { ok: false, status: res.status, error: data?.error || { code: 'http_error', message: String(res.status) } };
    } catch {
      return { ok: false, status: 0, networkError: true, error: { code: 'network', message: 'Sin conexión' } };
    }
  };

  const short10 = seed.find((p) => p.name === 'Short').sizes.find((s) => s.size === 10);
  const uuidOk = '11111111-1111-4111-8111-111111111111';
  const uuidConflict = '22222222-2222-4222-8222-222222222222';
  const uuidBad4xx = '33333333-3333-4333-8333-333333333333';

  const queue = [
    {
      id: uuidOk,
      status: 'pending',
      payload: {
        id: uuidOk,
        deviceId: 'dev-offline-p2',
        clientName: 'Cliente Sintético',
        lines: [{ product: 'Short', size: 10, quantity: 2, unitPriceCents: short10.priceCents }],
        discountCents: 0,
        clientTs: '2026-12-27T12:00:00.000Z',
      },
    },
    {
      id: uuidConflict,
      status: 'pending',
      payload: {
        id: uuidConflict,
        deviceId: 'dev-offline-p2',
        clientName: 'Cliente Conflicto',
        lines: [{ product: 'Short', size: 10, quantity: 1, unitPriceCents: short10.priceCents + 100 }],
        discountCents: 0,
        clientTs: '2026-12-27T12:01:00.000Z',
      },
    },
    {
      id: uuidBad4xx,
      status: 'pending',
      payload: {
        id: uuidBad4xx,
        deviceId: 'dev-offline-p2',
        clientName: null,
        lines: [{ product: 'Short', size: 10, quantity: 1, unitPriceCents: short10.priceCents }],
        discountCents: short10.priceCents + 500, // 400 discount_exceeds_subtotal
        clientTs: '2026-12-27T12:02:00.000Z',
      },
    },
  ];

  const outcome = await runPendingSync({
    records: queue,
    postSale: postSaleHttp,
    getSellerToken: () => null,
    askSellerToken: () => null,
    markSynced: async (id, sale) => {
      const rec = queue.find((r) => r.id === id);
      rec.status = 'synced';
      rec.serverResponse = sale;
    },
    markConflict: async (id, reason) => {
      const rec = queue.find((r) => r.id === id);
      rec.status = 'conflict';
      rec.conflictReason = reason;
    },
  });

  assert.equal(outcome.sent, 1);
  assert.equal(outcome.conflicted, 1);
  assert.equal(outcome.failed, 1);
  assert.equal(queue[0].status, 'synced');
  assert.equal(queue[0].serverResponse.folio, 1);
  assert.equal(queue[1].status, 'conflict');
  assert.equal(queue[2].status, 'pending');

  // Replay idempotente del mismo UUID devuelve 200 con mismo folio y no duplica venta
  const replay = await postSaleHttp(queue[0].payload, null);
  assert.equal(replay.ok, true);
  assert.equal(replay.status, 200);
  assert.equal(replay.data.sale.folio, 1);
  const totalSales = db.prepare('SELECT COUNT(*) AS n FROM sales').get().n;
  assert.equal(totalSales, 1);

  // Clasificación 4xx vs 5xx/red para bandeja offline de clientes
  const badClientRes = await fetch(`${base}/api/clients`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '   ' }),
  });
  assert.equal(badClientRes.status, 400);
  assert.equal(pendingClientSyncOutcome({ ok: false, status: badClientRes.status }), 'discard');
  assert.equal(pendingClientSyncOutcome({ ok: false, status: 503 }), 'retry');
  assert.equal(pendingClientSyncOutcome({ ok: false, networkError: true }), 'retry');
  assert.equal(pendingClientSyncOutcome({ ok: true, status: 201 }), 'synced');
});

test('tickets PNG y ESC/POS en casos extremos: pendiente sin folio, nombres largos, cant 99 y descuento total', () => {
  const longProduct = 'Uniforme Escolar Institucional Confección Especial Extralargo Ñandutí';
  const longClient = 'María Guadalupe de los Ángeles Hernández-Villalobos del Sagrado Corazón de Jesús';
  const receipt = {
    id: 'abcdef12-3456-4789-8abc-def123456789',
    folio: null,
    savedAt: '27/12/2026, 18:30:00',
    date: '27/12/2026, 18:30:00',
    clientName: longClient,
    lines: [
      { product: longProduct, size: 'A medida', quantity: 99, unitPriceCents: 1275, lineTotalCents: 126225 },
      { product: 'Short', size: 10, quantity: 1, unitPriceCents: 650, lineTotalCents: 650 },
      { product: longProduct, size: '2XL', quantity: 2, unitPriceCents: 1500, lineTotalCents: 3000 },
    ],
    subtotalCents: 129875,
    discountCents: 129875,
    totalCents: 0,
  };

  // ESC/POS 58mm (32 columnas)
  const bytes = buildTicketBytes(receipt);
  const printable = [];
  for (let i = 0; i < bytes.length;) {
    if (bytes[i] === 0x1b) i += bytes[i + 1] === 0x40 ? 2 : 3;
    else if (bytes[i] === 0x1d) i += 3;
    else { printable.push(bytes[i]); i += 1; }
  }
  const rows = new TextDecoder().decode(new Uint8Array(printable)).split('\n');
  assert.ok(rows.every((r) => r.length <= 32), `fila > 32 cols: ${rows.find((r) => r.length > 32)}`);
  const fullText = rows.join('\n');
  assert.doesNotMatch(fullText, /Folio:\s*0\b/, 'nunca debe inventar folio 0 para venta pendiente');
  assert.match(fullText, /99 # A medida/);
  assert.match(fullText, /2 # 2XL/);
  assert.match(fullText, /TOTAL:.*\$0\.00/);
  assert.equal(fullText.split('Ñandutí').length - 1, 1, 'el producto repetido debe agruparse una sola vez');
  // Corte GS V 0 al final
  assert.deepEqual([...bytes.slice(-3)], [0x1d, 0x56, 0x00]);

  // PNG layout determinista
  const measure = (text, size) => Array.from(text).length * size * 0.6;
  const layout1 = buildReceiptLayout(receipt, { width: 480, measureText: measure });
  const layout2 = buildReceiptLayout(receipt, { width: 480, measureText: measure });
  assert.deepEqual(layout1, layout2, 'el layout PNG debe ser 100% determinista');
  const pngText = layout1.commands.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
  assert.match(pngText, /Pendiente de\s+sincronizar/);
  assert.doesNotMatch(pngText, /Folio:\s*\d+/);
  assert.match(pngText, /99 # A medida/);
  assert.match(pngText, /\$0\.00/);

  // Encargos (taller e individual) también envuelven cliente, fecha y nota largos <= 32 cols
  const longNote = 'Entregar en bolsa separada con etiqueta especial para la graduación escolar del viernes';
  for (const [label, encBytes] of [
    ['taller', buildEncargosTicketBytes({
      encargos: [{
        folio: 77,
        clientName: longClient,
        deliveryDate: 'Viernes 30 de diciembre por la mañana antes de las diez',
        notes: longNote,
        totalCents: 3000,
        items: [{ productName: longProduct, size: 'A medida', quantity: 2 }],
      }],
      summary: { grandTotalQty: 2, products: [{ name: longProduct, subtotalQty: 2, sizes: [{ size: 'A medida', quantity: 2 }] }] },
    })],
    ['individual', buildSingleEncargoTicketBytes({
      folio: 77,
      clientName: longClient,
      deliveryDate: 'Viernes 30 de diciembre por la mañana antes de las diez',
      notes: longNote,
      totalCents: 3000,
      items: [{ productName: longProduct, size: 'A medida', quantity: 2, unitPriceCents: 1500 }],
    })],
  ]) {
    const p = [];
    for (let i = 0; i < encBytes.length;) {
      if (encBytes[i] === 0x1b) i += encBytes[i + 1] === 0x40 ? 2 : 3;
      else if (encBytes[i] === 0x1d) i += 3;
      else { p.push(encBytes[i]); i += 1; }
    }
    const encRows = new TextDecoder().decode(new Uint8Array(p)).split('\n');
    assert.ok(encRows.every((r) => r.length <= 32), `${label}: fila > 32 cols: ${encRows.find((r) => r.length > 32)}`);
  }
});

test('SW PRECACHE cubre todos los imports ES relativos y modulepreload del app shell (cero fallos en arranque offline frío)', () => {
  const html = readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  const precacheMatch = SW_SOURCE.match(/const PRECACHE = \[([\s\S]*?)\];/);
  assert.ok(precacheMatch, 'PRECACHE debe existir en sw.js');
  const precached = new Set([...precacheMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]));

  // Scripts y modulepreload en index.html
  const htmlAssets = [
    ...[...html.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]),
    ...[...html.matchAll(/<link[^>]*rel="(?:stylesheet|modulepreload|manifest)"[^>]*href="([^"]+)"/g)].map((m) => m[1]),
  ];
  for (const asset of htmlAssets) {
    assert.ok(precached.has(asset), `index.html referencia ${asset} pero falta en sw.js PRECACHE`);
  }

  // Todos los imports relativos de cada módulo JS en public/ deben coincidir exactamente con PRECACHE
  const jsFiles = [...precached].filter((u) => /\.js(?:\?|$)/.test(u));
  for (const asset of jsFiles) {
    const fileName = asset.split('?')[0].slice(1);
    const src = readFileSync(path.join(ROOT, 'public', fileName), 'utf8');
    for (const match of src.matchAll(/\bfrom\s+['"](\.\/[^'"]+)['"]/g)) {
      const target = '/' + match[1].slice(2);
      assert.ok(precached.has(target), `${fileName} importa ${target} pero no está en sw.js PRECACHE`);
    }
  }
});
