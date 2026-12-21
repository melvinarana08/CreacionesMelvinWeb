// clients.test.js — T1: perfiles de cliente (schema v4), historial por cliente
// y auditoría de mutaciones de cliente. Solo bases temporales / :memory:.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import http from 'node:http';
import { createApp } from '../server/app.js';
import { openDb } from '../server/db.js';
import { loadSeed } from '../server/catalog.js';
import { replaceCatalog } from '../server/store.js';
import { upsertClient, listClientProfiles } from '../server/store.js';
import { hashPassword } from '../server/auth.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SEED = path.join(ROOT, 'productos.json');
const ADMIN_HASH = await hashPassword('test-password-123');

const UUID1 = '123e4567-e89b-12d3-a456-426614174000';
const UUID2 = '123e4567-e89b-12d3-a456-426614174001';
const UUID3 = '123e4567-e89b-12d3-a456-426614174002';

function startServer(opts = {}) {
  const db = openDb(':memory:');
  replaceCatalog(db, loadSeed(SEED));
  const handler = createApp({
    db,
    adminPasswordHash: ADMIN_HASH,
    seedCatalog: SEED,
    sellerToken: opts.sellerToken ?? null,
  });
  const server = http.createServer(handler);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const base = `http://127.0.0.1:${server.address().port}`;
      resolve({ server, db, base, close: () => new Promise((r) => server.close(r)) });
    });
  });
}

async function jsonFetch(base, p, { method = 'GET', body, headers = {} } = {}) {
  const h = { ...headers };
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const res = await fetch(base + p, {
    method,
    headers: h,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { status: res.status, data };
}

function salePayload(over = {}) {
  return {
    deviceId: 'dev-test-1',
    lines: [{ product: 'Short', size: 10, quantity: 2, unitPriceCents: 650 }],
    discountCents: 0,
    clientTs: '2026-08-24T12:00:00.000Z',
    ...over,
  };
}

// ---------- Migraciones ----------

test('migración v3→v4 conserva el cliente existente y deja el perfil vacío por defecto', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'cm-clients-v3-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'sales.db');
  const legacy = new DatabaseSync(file);
  legacy.exec(`
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO meta (key, value) VALUES ('schema_version', '3');
    CREATE TABLE clients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      created_at TEXT NOT NULL,
      last_used_at TEXT NOT NULL
    );
    INSERT INTO clients (name, created_at, last_used_at)
      VALUES ('Doña Ana', '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z');
  `);
  legacy.close();

  const db = openDb(file);
  assert.equal(db.prepare("SELECT value FROM meta WHERE key='schema_version'").get().value, '4');
  const row = db.prepare('SELECT * FROM clients').get();
  assert.equal(row.name, 'Doña Ana');
  assert.equal(row.created_at, '2026-01-01T00:00:00.000Z');
  assert.equal(row.last_used_at, '2026-01-02T00:00:00.000Z');
  assert.equal(row.phone, '');
  assert.equal(row.email, '');
  assert.equal(row.address, '');
  assert.equal(row.notes, '');
  assert.equal(row.updated_at, '');
  db.close();
});

test('migración v1→v4 sube limpio sin perder ventas ni crear la tabla dos veces', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'cm-clients-v1-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'sales.db');
  const legacy = new DatabaseSync(file);
  legacy.exec(`
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO meta (key, value) VALUES ('schema_version', '1');
    CREATE TABLE products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      size INTEGER NOT NULL,
      price_cents INTEGER NOT NULL,
      UNIQUE(name, size)
    );
    CREATE TABLE sales (
      id TEXT PRIMARY KEY,
      folio INTEGER NOT NULL UNIQUE,
      client_name TEXT,
      device_id TEXT NOT NULL,
      subtotal_cents INTEGER NOT NULL,
      discount_cents INTEGER NOT NULL,
      total_cents INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      client_ts TEXT,
      server_ts TEXT NOT NULL,
      void_reason TEXT,
      voided_at TEXT
    );
    CREATE TABLE sale_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sale_id TEXT NOT NULL REFERENCES sales(id) ON DELETE RESTRICT,
      product_name TEXT NOT NULL,
      size INTEGER NOT NULL,
      unit_price_cents INTEGER NOT NULL,
      quantity INTEGER NOT NULL
    );
    INSERT INTO sales (id, folio, client_name, device_id, subtotal_cents, discount_cents, total_cents, server_ts)
      VALUES ('${UUID1}', 1, 'Ana', 'dev-1', 650, 0, 650, '2026-01-01T00:00:00.000Z');
  `);
  legacy.close();

  const db = openDb(file);
  assert.equal(db.prepare("SELECT value FROM meta WHERE key='schema_version'").get().value, '4');
  const sale = db.prepare('SELECT id, folio, client_name, revision FROM sales').get();
  assert.equal(sale.folio, 1);
  assert.equal(sale.client_name, 'Ana');
  assert.equal(sale.revision, 0);
  const cols = db.prepare('PRAGMA table_info(clients)').all().map((c) => c.name);
  for (const column of ['phone', 'email', 'address', 'notes', 'updated_at']) {
    assert.ok(cols.includes(column), `clients.${column} existe tras migrar desde v1`);
  }
  db.close();
});

test('versión de esquema futura sigue rechazándose', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'cm-clients-v99-'));
  t.after(() => {
    // openDb libera el manejador al GC al rechazar; reintentar el borrado.
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {
      // residuo temporal fuera del repositorio; no afecta el resultado
    }
  });
  const file = path.join(dir, 'sales.db');
  const legacy = new DatabaseSync(file);
  legacy.exec(`
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO meta (key, value) VALUES ('schema_version', '99');
  `);
  legacy.close();
  assert.throws(() => openDb(file), /no soportado/);
});

test('base nueva arranca directamente en v4', () => {
  const db = openDb(':memory:');
  assert.equal(db.prepare("SELECT value FROM meta WHERE key='schema_version'").get().value, '4');
  const cols = db.prepare('PRAGMA table_info(clients)').all().map((c) => c.name);
  for (const column of ['phone', 'email', 'address', 'notes', 'updated_at']) {
    assert.ok(cols.includes(column), `clients.${column} existe en esquema nuevo`);
  }
});

test('el perfil del cliente persiste al cerrar y reabrir la base (reinicio/despliegue)', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'cm-clients-reopen-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'sales.db');
  const first = openDb(file);
  upsertClient(first, { name: 'Ana Persistente', phone: '555-0101', email: 'ana@example.com', address: 'Calle 7', notes: 'frecuente' });
  first.close();

  const reopened = openDb(file);
  assert.equal(reopened.prepare("SELECT value FROM meta WHERE key='schema_version'").get().value, '4');
  const [profile] = listClientProfiles(reopened, 10);
  assert.equal(profile.name, 'Ana Persistente');
  assert.equal(profile.phone, '555-0101');
  assert.equal(profile.email, 'ana@example.com');
  assert.equal(profile.address, 'Calle 7');
  assert.equal(profile.notes, 'frecuente');
  reopened.close();
});

// ---------- Perfiles: crear / leer / editar / limpiar / validar ----------

test('POST /api/clients crea cliente con perfil y GET /api/clients/profiles lo devuelve', async (t) => {
  const ctx = await startServer();
  t.after(ctx.close);
  const created = await jsonFetch(ctx.base, '/api/clients', {
    method: 'POST',
    body: {
      name: '  Ana Pérez  ',
      phone: ' 555-1234 ',
      email: 'ana@example.com',
      address: 'Calle 1 #23',
      notes: 'Cliente frecuente',
    },
  });
  assert.equal(created.status, 201);
  assert.deepEqual(created.data, { name: 'Ana Pérez' });

  const list = await jsonFetch(ctx.base, '/api/clients/profiles');
  assert.equal(list.status, 200);
  assert.equal(list.data.clients.length, 1);
  const c = list.data.clients[0];
  assert.equal(c.name, 'Ana Pérez');
  assert.equal(c.phone, '555-1234');
  assert.equal(c.email, 'ana@example.com');
  assert.equal(c.address, 'Calle 1 #23');
  assert.equal(c.notes, 'Cliente frecuente');
  assert.equal(typeof c.id, 'number');
  for (const key of ['createdAt', 'lastUsedAt', 'updatedAt']) {
    assert.match(c[key], /^\d{4}-\d{2}-\d{2}T/, `${key} es ISO`);
  }
});

test('GET /api/clients sigue devolviendo solo nombres, orden last_used_at DESC y límite', async (t) => {
  const ctx = await startServer();
  t.after(ctx.close);
  await jsonFetch(ctx.base, '/api/clients', { method: 'POST', body: { name: 'Ana' } });
  await jsonFetch(ctx.base, '/api/clients', { method: 'POST', body: { name: 'Beto' } });
  const list = await jsonFetch(ctx.base, '/api/clients');
  assert.equal(list.status, 200);
  assert.deepEqual(list.data, { clients: ['Beto', 'Ana'] });
  const limited = await jsonFetch(ctx.base, '/api/clients?limit=1');
  assert.deepEqual(limited.data, { clients: ['Beto'] });
  // Los perfiles son aditivos: el endpoint legacy no los expone
  const profiles = await jsonFetch(ctx.base, '/api/clients/profiles?limit=1');
  assert.equal(profiles.data.clients.length, 1);
  assert.equal(profiles.data.clients[0].name, 'Beto');
});

test('touch (POST sin perfil) no borra el perfil guardado', async (t) => {
  const ctx = await startServer();
  t.after(ctx.close);
  await jsonFetch(ctx.base, '/api/clients', {
    method: 'POST',
    body: { name: 'Ana Lopez', phone: '555-1234', email: 'ana@example.com' },
  });
  const touched = await jsonFetch(ctx.base, '/api/clients', {
    method: 'POST',
    body: { name: 'ana lopez', phone: '', address: '' },
  });
  assert.equal(touched.status, 201);
  assert.deepEqual(touched.data, { name: 'ana lopez' });
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM clients').get().n, 1, 'sin duplicados en el touch');
  const c = (await jsonFetch(ctx.base, '/api/clients/profiles')).data.clients[0];
  assert.equal(c.phone, '555-1234', 'el teléfono NO se limpió en un touch');
  assert.equal(c.email, 'ana@example.com');
  assert.equal(c.address, '');
  // Una venta que menciona al cliente tampoco borra el perfil
  await jsonFetch(ctx.base, '/api/sales', {
    method: 'POST',
    body: salePayload({ id: UUID1, clientName: 'ana lopez' }),
  });
  const afterSale = (await jsonFetch(ctx.base, '/api/clients/profiles')).data.clients[0];
  assert.equal(afterSale.phone, '555-1234');
});

test('POST con campos no vacíos actualiza el perfil existente sin borrar los demás', async (t) => {
  const ctx = await startServer();
  t.after(ctx.close);
  await jsonFetch(ctx.base, '/api/clients', {
    method: 'POST',
    body: { name: 'Ana', phone: '555-1234', notes: 'vieja nota' },
  });
  const r = await jsonFetch(ctx.base, '/api/clients', {
    method: 'POST',
    body: { name: 'Ana', phone: '555-9999' },
  });
  assert.equal(r.status, 201);
  const c = (await jsonFetch(ctx.base, '/api/clients/profiles')).data.clients[0];
  assert.equal(c.phone, '555-9999');
  assert.equal(c.notes, 'vieja nota', 'campo omitido se conserva');
});

test('PUT /api/clients edita y limpia campos de perfil sin renombrar', async (t) => {
  const ctx = await startServer();
  t.after(ctx.close);
  await jsonFetch(ctx.base, '/api/clients', {
    method: 'POST',
    body: { name: 'Ana Pérez', phone: '555-1234', email: 'ana@example.com', address: 'Calle 1', notes: 'nota' },
  });
  const before = ctx.db.prepare('SELECT created_at, last_used_at FROM clients').get();
  const r = await jsonFetch(ctx.base, '/api/clients', {
    method: 'PUT',
    body: { from: 'Ana Pérez', phone: '', notes: 'nueva nota' },
  });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data, { name: 'Ana Pérez' });
  const row = ctx.db.prepare('SELECT * FROM clients').get();
  assert.equal(row.phone, '', 'phone se limpió');
  assert.equal(row.notes, 'nueva nota');
  assert.equal(row.email, 'ana@example.com', 'email omitido se conserva');
  assert.equal(row.address, 'Calle 1', 'address omitido se conserva');
  assert.equal(row.created_at, before.created_at);
  assert.equal(row.last_used_at, before.last_used_at);
  assert.notEqual(row.updated_at, '');
});

test('PUT rename-only conserva perfil, created_at, last_used_at y updated_at, y devuelve la forma legacy', async (t) => {
  const ctx = await startServer();
  t.after(ctx.close);
  await jsonFetch(ctx.base, '/api/clients', {
    method: 'POST',
    body: { name: 'Doña Ana', phone: '555-1234', notes: 'nota' },
  });
  const before = ctx.db.prepare('SELECT created_at, last_used_at, updated_at, phone, email, address, notes FROM clients').get();
  const r = await jsonFetch(ctx.base, '/api/clients', {
    method: 'PUT',
    body: { from: 'Doña Ana', to: '  Ana López  ' },
  });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data, { name: 'Ana López' });
  const after = ctx.db.prepare('SELECT * FROM clients').get();
  assert.equal(after.name, 'Ana López');
  assert.equal(after.created_at, before.created_at);
  assert.equal(after.last_used_at, before.last_used_at);
  assert.equal(after.updated_at, before.updated_at);
  assert.equal(after.phone, before.phone);
  assert.equal(after.email, before.email);
  assert.equal(after.address, before.address);
  assert.equal(after.notes, before.notes);
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM clients').get().n, 1);
});

test('PUT combina renombre y perfil en una sola llamada', async (t) => {
  const ctx = await startServer();
  t.after(ctx.close);
  await jsonFetch(ctx.base, '/api/clients', { method: 'POST', body: { name: 'Ana' } });
  const r = await jsonFetch(ctx.base, '/api/clients', {
    method: 'PUT',
    body: { from: 'Ana', to: 'Ana B', phone: '555-0000' },
  });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data, { name: 'Ana B' });
  const row = ctx.db.prepare('SELECT * FROM clients').get();
  assert.equal(row.name, 'Ana B');
  assert.equal(row.phone, '555-0000');
});

test('validación de perfil → 400 invalid_client_profile, sin crear ni mutar datos', async (t) => {
  const ctx = await startServer();
  t.after(ctx.close);
  await jsonFetch(ctx.base, '/api/clients', {
    method: 'POST',
    body: { name: 'Ana', phone: '555-1234' },
  });
  for (const body of [
    { name: 'Nueva', phone: 'x'.repeat(41) },
    { name: 'Nueva', email: 'x'.repeat(121) },
    { name: 'Nueva', address: 'x'.repeat(201) },
    { name: 'Nueva', notes: 'x'.repeat(501) },
    { name: 'Nueva', phone: 42 },
    { name: 'Nueva', notes: null },
  ]) {
    const r = await jsonFetch(ctx.base, '/api/clients', { method: 'POST', body });
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(r.data.error.code, 'invalid_client_profile');
  }
  // Nada se creó y el perfil de Ana sigue intacto
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM clients').get().n, 1);
  assert.equal(ctx.db.prepare('SELECT phone FROM clients').get().phone, '555-1234');

  // PUT con perfil inválido → 400 y el perfil almacenado no cambia
  for (const body of [
    { from: 'Ana', phone: 'x'.repeat(41) },
    { from: 'Ana', email: 42 },
    { from: 'Ana', to: 'Ana B', notes: 'x'.repeat(501) },
  ]) {
    const r = await jsonFetch(ctx.base, '/api/clients', { method: 'PUT', body });
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(r.data.error.code, 'invalid_client_profile');
  }
  assert.equal(ctx.db.prepare('SELECT phone FROM clients').get().phone, '555-1234');
  assert.equal(ctx.db.prepare('SELECT name FROM clients').get().name, 'Ana');

  // Nombre inválido mantiene invalid_client_name
  const badName = await jsonFetch(ctx.base, '/api/clients', {
    method: 'POST',
    body: { name: 'x'.repeat(101), phone: '555' },
  });
  assert.equal(badName.status, 400);
  assert.equal(badName.data.error.code, 'invalid_client_name');
});

test('PUT sin to ni campos de perfil mantiene el 400 legacy', async (t) => {
  const ctx = await startServer();
  t.after(ctx.close);
  await jsonFetch(ctx.base, '/api/clients', { method: 'POST', body: { name: 'Ana', phone: '555' } });
  for (const body of [{ from: 'Ana' }, { from: 'Ana', extra: true }]) {
    const r = await jsonFetch(ctx.base, '/api/clients', { method: 'PUT', body });
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(r.data.error.code, 'invalid_client_name');
  }
  assert.equal(ctx.db.prepare('SELECT COUNT(*) AS n FROM clients').get().n, 1);
  assert.equal(ctx.db.prepare('SELECT phone FROM clients').get().phone, '555');
});

test('los campos de perfil se recortan (trim) al guardar', async (t) => {
  const ctx = await startServer();
  t.after(ctx.close);
  await jsonFetch(ctx.base, '/api/clients', {
    method: 'POST',
    body: { name: 'Ana', phone: '  555  ', email: ' a@b.com ', notes: '  hola  ' },
  });
  const c = (await jsonFetch(ctx.base, '/api/clients/profiles')).data.clients[0];
  assert.equal(c.phone, '555');
  assert.equal(c.email, 'a@b.com');
  assert.equal(c.notes, 'hola');
});

// ---------- Historial por cliente ----------

test('GET /api/clients/sales filtra case-insensitive, ordena folio DESC e incluye items/status/totals', async (t) => {
  const ctx = await startServer();
  t.after(ctx.close);
  await jsonFetch(ctx.base, '/api/sales', {
    method: 'POST',
    body: salePayload({ id: UUID1, clientName: 'Cliente Uno' }),
  });
  await jsonFetch(ctx.base, '/api/sales', {
    method: 'POST',
    body: salePayload({ id: UUID2, clientName: 'cliente uno', discountCents: 100 }),
  });
  await jsonFetch(ctx.base, '/api/sales', {
    method: 'POST',
    body: salePayload({ id: UUID3, clientName: 'Otro' }),
  });

  const r = await jsonFetch(ctx.base, `/api/clients/sales?name=${encodeURIComponent('  CLIENTE UNO  ')}`);
  assert.equal(r.status, 200);
  assert.equal(r.data.clientName, 'CLIENTE UNO');
  assert.equal(r.data.sales.length, 2);
  const [first, second] = r.data.sales;
  assert.equal(first.folio, 2, 'folio DESC');
  assert.equal(second.folio, 1);
  assert.equal(first.clientName, 'cliente uno');
  assert.equal(first.status, 'active');
  assert.equal(first.totalCents, 1200);
  assert.deepEqual(first.corrections, []);
  assert.equal(first.items.length, 1);
  assert.equal(first.items[0].productName, 'Short');
  assert.equal(first.items[0].size, 10);
  assert.equal(first.items[0].quantity, 2);
  assert.equal(first.items[0].unitPriceCents, 650);
  assert.equal(second.discountCents, 0, 'la venta del folio 1 no tiene descuento');

  // Límite opcional con clamp 1..500
  const one = await jsonFetch(ctx.base, `/api/clients/sales?name=cliente uno&limit=1`);
  assert.equal(one.data.sales.length, 1);
  assert.equal(one.data.sales[0].folio, 2);
  const clamped = await jsonFetch(ctx.base, `/api/clients/sales?name=cliente uno&limit=0`);
  assert.equal(clamped.data.sales.length, 1);
  const big = await jsonFetch(ctx.base, `/api/clients/sales?name=cliente uno&limit=99999`);
  assert.equal(big.data.sales.length, 2);
});

test('GET /api/clients/sales devuelve arreglo vacío para cliente desconocido o eliminado', async (t) => {
  const ctx = await startServer();
  t.after(ctx.close);
  const unknown = await jsonFetch(ctx.base, `/api/clients/sales?name=${encodeURIComponent('Nadie')}`);
  assert.equal(unknown.status, 200);
  assert.deepEqual(unknown.data, { clientName: 'Nadie', sales: [] });

  await jsonFetch(ctx.base, '/api/sales', {
    method: 'POST',
    body: salePayload({ id: UUID1, clientName: 'Cliente X' }),
  });
  const del = await jsonFetch(ctx.base, `/api/clients?name=${encodeURIComponent('Cliente X')}`, { method: 'DELETE' });
  assert.equal(del.status, 200);
  const afterDelete = await jsonFetch(ctx.base, `/api/clients/sales?name=${encodeURIComponent('Cliente X')}`);
  assert.equal(afterDelete.status, 200);
  assert.equal(afterDelete.data.sales.length, 1, 'el historial sobrevive al borrado del directorio');
});

test('GET /api/clients/sales no muta nada', async (t) => {
  const ctx = await startServer();
  t.after(ctx.close);
  await jsonFetch(ctx.base, '/api/sales', {
    method: 'POST',
    body: salePayload({ id: UUID1, clientName: 'Cliente Uno' }),
  });
  const before = ctx.db.prepare('SELECT created_at, last_used_at FROM clients').get();
  await jsonFetch(ctx.base, `/api/clients/sales?name=${encodeURIComponent('cliente uno')}`);
  const after = ctx.db.prepare('SELECT created_at, last_used_at FROM clients').get();
  assert.equal(after.created_at, before.created_at);
  assert.equal(after.last_used_at, before.last_used_at);
});

test('GET /api/clients/sales con nombre inválido → 400 invalid_client_name', async (t) => {
  const ctx = await startServer();
  t.after(ctx.close);
  const missing = await jsonFetch(ctx.base, '/api/clients/sales');
  assert.equal(missing.status, 400);
  assert.equal(missing.data.error.code, 'invalid_client_name');
  const blank = await jsonFetch(ctx.base, `/api/clients/sales?name=${encodeURIComponent('   ')}`);
  assert.equal(blank.status, 400);
  assert.equal(blank.data.error.code, 'invalid_client_name');
  const huge = await jsonFetch(ctx.base, `/api/clients/sales?name=${encodeURIComponent('x'.repeat(101))}`);
  assert.equal(huge.status, 400);
  assert.equal(huge.data.error.code, 'invalid_client_name');
});

test('GET /api/clients/sales exige X-Seller-Token cuando está configurado', async (t) => {
  const ctx = await startServer({ sellerToken: 's3ller-secret' });
  t.after(ctx.close);
  const noToken = await jsonFetch(ctx.base, `/api/clients/sales?name=Ana`);
  assert.equal(noToken.status, 401);
  assert.equal(noToken.data.error.code, 'seller_token_required');
  const wrong = await jsonFetch(ctx.base, `/api/clients/sales?name=Ana`, {
    headers: { 'X-Seller-Token': 'incorrecto' },
  });
  assert.equal(wrong.status, 401);
  const ok = await jsonFetch(ctx.base, `/api/clients/sales?name=Ana`, {
    headers: { 'X-Seller-Token': 's3ller-secret' },
  });
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.data.sales, []);
});

// ---------- Auditoría ----------

test('auditoría client.create/update/delete sin valores sensibles', async (t) => {
  const ctx = await startServer();
  t.after(ctx.close);
  await jsonFetch(ctx.base, '/api/clients', {
    method: 'POST',
    body: { name: 'Ana', phone: '555-secreto', email: 'ana@secreto.com', notes: 'nota-secreta' },
  });
  await jsonFetch(ctx.base, '/api/clients', { method: 'POST', body: { name: 'Ana' } }); // touch: sin auditoría
  await jsonFetch(ctx.base, '/api/clients', {
    method: 'PUT',
    body: { from: 'Ana', to: 'Ana B', phone: 'nuevo-secreto' },
  });
  await jsonFetch(ctx.base, `/api/clients?name=${encodeURIComponent('Ana B')}`, { method: 'DELETE' });

  const rows = ctx.db.prepare("SELECT action, actor, detail FROM audit_log WHERE action LIKE 'client.%' ORDER BY id").all();
  assert.equal(rows.length, 3, 'touch no genera auditoría; create/update/delete sí');
  assert.equal(rows[0].action, 'client.create');
  assert.deepEqual(JSON.parse(rows[0].detail), { id: 1, name: 'Ana' });
  assert.equal(rows[1].action, 'client.update');
  const update = JSON.parse(rows[1].detail);
  assert.equal(update.from, 'Ana');
  assert.equal(update.to, 'Ana B');
  assert.deepEqual(update.changed, ['phone']);
  assert.equal(rows[2].action, 'client.delete');
  assert.deepEqual(JSON.parse(rows[2].detail), { id: 1, name: 'Ana B' });

  const serialized = rows.map((r) => `${r.actor ?? ''}${r.detail ?? ''}`).join('|');
  assert.ok(!serialized.includes('555-secreto'), 'nunca se audita el valor del teléfono');
  assert.ok(!serialized.includes('ana@secreto.com'), 'nunca se audita el email');
  assert.ok(!serialized.includes('nota-secreta'), 'nunca se audita notes');
  assert.ok(!serialized.includes('nuevo-secreto'), 'nunca se audita el nuevo valor');
  assert.ok(rows[0].actor && rows[0].actor.length > 0, 'actor (IP) presente');
});

test('POST que actualiza un perfil existente genera client.update con campos cambiados', async (t) => {
  const ctx = await startServer();
  t.after(ctx.close);
  await jsonFetch(ctx.base, '/api/clients', { method: 'POST', body: { name: 'Ana', phone: 'viejo' } });
  await jsonFetch(ctx.base, '/api/clients', { method: 'POST', body: { name: 'Ana', phone: 'nuevo', notes: 'x' } });
  const rows = ctx.db.prepare("SELECT action, detail FROM audit_log WHERE action LIKE 'client.%' ORDER BY id").all();
  assert.equal(rows.length, 2);
  assert.equal(rows[1].action, 'client.update');
  const detail = JSON.parse(rows[1].detail);
  assert.deepEqual(detail.changed, ['phone', 'notes']);
  assert.ok(!rows[1].detail.includes('nuevo'), 'sin valores en el detalle');
});
