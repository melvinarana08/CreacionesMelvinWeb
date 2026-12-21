import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

class MemoryStorage {
  constructor() { this.values = new Map(); }
  getItem(key) { return this.values.has(key) ? this.values.get(key) : null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
  clear() { this.values.clear(); }
}

globalThis.localStorage = new MemoryStorage();
const S = await import('../public/storage.js');

beforeEach(() => localStorage.clear());

test('createUuid usa randomUUID cuando el contexto seguro lo ofrece', () => {
  const expected = '123e4567-e89b-42d3-a456-426614174000';
  assert.equal(S.createUuid({ randomUUID: () => expected }), expected);
});

test('createUuid genera un UUID v4 válido cuando randomUUID no existe', () => {
  const id = S.createUuid({}, () => 0.5);
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('saveCatalog y loadCatalog conservan el último catálogo válido', () => {
  const catalog = [{ name: 'Short', sizes: [{ size: 10, priceCents: 650 }] }];
  S.saveCatalog(catalog);
  assert.deepEqual(S.loadCatalog(), catalog);
});

test('loadCatalog devuelve null si no hay caché o está dañada', () => {
  assert.equal(S.loadCatalog(), null);
  localStorage.setItem('cm_catalog', '{mal json');
  assert.equal(S.loadCatalog(), null);
  localStorage.setItem('cm_catalog', JSON.stringify({ no: 'array' }));
  assert.equal(S.loadCatalog(), null);
});

test('tema persiste valores válidos y refleja la compatibilidad e-ink', () => {
  for (const theme of ['light', 'dark', 'eink']) {
    assert.equal(S.saveTheme(theme), true);
    assert.equal(S.loadTheme(), theme);
    assert.equal(localStorage.getItem('cm_theme'), theme);
    assert.equal(localStorage.getItem('cm_eink_mode'), theme === 'eink' ? 'true' : 'false');
  }
  assert.equal(S.saveTheme('sepia'), false);
  assert.equal(S.loadTheme(), 'eink', 'un valor rechazado no modifica el tema anterior');
});

test('tema prioriza la clave nueva válida sobre el legado', () => {
  localStorage.setItem('cm_theme', 'dark');
  localStorage.setItem('cm_eink_mode', 'true');
  assert.equal(S.loadTheme(), 'dark');
  assert.equal(localStorage.getItem('cm_theme'), 'dark');
});

test('tema malformado devuelve claro sin migrar el legado verdadero', () => {
  localStorage.setItem('cm_theme', 'malformed');
  localStorage.setItem('cm_eink_mode', 'true');
  assert.equal(S.loadTheme(), 'light');
  assert.equal(localStorage.getItem('cm_theme'), 'malformed');
  assert.equal(localStorage.getItem('cm_eink_mode'), 'true');
});

test('tema ausente migra el legado verdadero a e-ink', () => {
  localStorage.setItem('cm_eink_mode', 'true');
  assert.equal(S.loadTheme(), 'eink');
  assert.equal(localStorage.getItem('cm_theme'), 'eink');
  assert.equal(localStorage.getItem('cm_eink_mode'), 'true');
});

test('tema vuelve a claro y no lanza cuando cualquier acceso está bloqueado', () => {
  const blocked = {
    getItem() { throw new Error('get bloqueado'); },
    setItem() { throw new Error('set bloqueado'); },
    removeItem() { throw new Error('remove bloqueado'); },
  };
  assert.equal(S.loadTheme(blocked), 'light');
  assert.equal(S.saveTheme('dark', blocked), false);

  const blockedSet = new MemoryStorage();
  blockedSet.setItem = () => { throw new Error('set bloqueado'); };
  assert.equal(S.saveTheme('dark', blockedSet), false);

  let writes = 0;
  const blockedRemove = {
    getItem() { return null; },
    setItem() {
      writes += 1;
      if (writes === 2) throw new Error('segundo set bloqueado');
    },
    removeItem() { throw new Error('remove bloqueado'); },
  };
  assert.equal(S.saveTheme('dark', blockedRemove), false);
  assert.equal(S.loadTheme(null), 'light');
  assert.equal(S.saveTheme('dark', null), false);
});

test('tema revierte ambas claves si falla una vez la segunda escritura', () => {
  class FailSecondWriteStorage extends MemoryStorage {
    constructor() {
      super();
      this.values.set('cm_eink_mode', 'true');
      this.writeCount = 0;
    }
    setItem(key, value) {
      this.writeCount += 1;
      if (this.writeCount === 2) throw new Error('fallo único en espejo legado');
      super.setItem(key, value);
    }
  }

  const storage = new FailSecondWriteStorage();
  assert.equal(S.saveTheme('dark', storage), false);
  assert.equal(storage.getItem('cm_theme'), null, 'restaura la ausencia de la clave nueva');
  assert.equal(storage.getItem('cm_eink_mode'), 'true', 'restaura el valor legado exacto');
});

test('seguimiento de impresión exitosa se guarda por clave estable', () => {
  assert.equal(S.hasPrintSuccess('sale:abc'), false);
  assert.equal(S.getPrintSuccessAt('sale:abc'), null);
  assert.equal(S.markPrintSuccess('sale:abc', '2026-08-24T12:00:00.000Z'), true);
  assert.equal(S.hasPrintSuccess('sale:abc'), true);
  assert.equal(S.getPrintSuccessAt('sale:abc'), '2026-08-24T12:00:00.000Z');
});

test('seguimiento de impresión ignora claves inválidas y localStorage dañado', () => {
  localStorage.setItem('cm_print_successes', '{mal json');
  assert.equal(S.hasPrintSuccess('sale:abc'), false);
  assert.equal(S.markPrintSuccess('', '2026-08-24T12:00:00.000Z'), false);
  assert.equal(S.getPrintSuccessAt(''), null);
});

test('forgetClient elimina el cliente sin distinguir mayúsculas y conserva el orden', () => {
  S.saveClients(['Ana López', 'Beto', 'Carla']);
  assert.equal(S.forgetClient('  beto '), true);
  assert.deepEqual(S.loadClients(), ['Ana López', 'Carla']);
  assert.equal(S.forgetClient('nadie'), false);
  assert.deepEqual(S.loadClients(), ['Ana López', 'Carla']);
});

test('forgetClient ignora nombres inválidos', () => {
  S.saveClients(['Ana', 'Beto']);
  assert.equal(S.forgetClient(''), false);
  assert.equal(S.forgetClient('   '), false);
  assert.equal(S.forgetClient('x'.repeat(101)), false);
  assert.equal(S.forgetClient(null), false);
  assert.deepEqual(S.loadClients(), ['Ana', 'Beto']);
});

test('renameClient reemplaza en la misma posición, sin distinguir mayúsculas y sin duplicar', () => {
  S.saveClients(['Ana', 'Beto', 'Carla']);
  assert.equal(S.renameClient('beto', 'Roberto'), true);
  assert.deepEqual(S.loadClients(), ['Ana', 'Roberto', 'Carla']);
  // Renombrar a un nombre que ya existe: se fusiona y queda solo el existente, en su propia posición
  assert.equal(S.renameClient('Carla', 'ana'), true);
  assert.deepEqual(S.loadClients(), ['Ana', 'Roberto']);
});

test('renameClient es case-insensitive en el matching del origen', () => {
  S.saveClients(['Ana López']);
  assert.equal(S.renameClient('ana lópez', 'Ana López Gómez'), true);
  assert.deepEqual(S.loadClients(), ['Ana López Gómez']);
});

test('renameClient ignora entrada inválida o nombres ausentes', () => {
  S.saveClients(['Ana', 'Beto']);
  assert.equal(S.renameClient('', 'Nadie'), false);
  assert.equal(S.renameClient('Ana', '   '), false);
  assert.equal(S.renameClient('Ana', 'x'.repeat(101)), false);
  assert.equal(S.renameClient(null, 'Nadie'), false);
  assert.equal(S.renameClient('No Existe', 'Nadie'), false);
  assert.deepEqual(S.loadClients(), ['Ana', 'Beto']);
});

// ---------- Perfiles de cliente (cm_client_profiles) ----------

test('loadClientProfiles devuelve lista vacía sin caché, malformada o no-array', () => {
  assert.deepEqual(S.loadClientProfiles(), []);
  localStorage.setItem('cm_client_profiles', '{mal json');
  assert.deepEqual(S.loadClientProfiles(), []);
  localStorage.setItem('cm_client_profiles', JSON.stringify({ no: 'lista' }));
  assert.deepEqual(S.loadClientProfiles(), []);
});

test('loadClientProfiles descarta entradas sin nombre válido y recorta longitudes', () => {
  localStorage.setItem('cm_client_profiles', JSON.stringify([
    { name: '  Ana  ', phone: ' 555 ', email: 'a@x.com', address: 'calle', notes: 'nota', id: 7 },
    { phone: 'sin nombre' },
    'texto suelto',
    null,
  ]));
  assert.deepEqual(S.loadClientProfiles(), [
    { name: 'Ana', phone: '555', email: 'a@x.com', address: 'calle', notes: 'nota', id: 7 },
  ]);
});

test('saveClientProfiles rechaza no-arrays, sanea y deduplica sin distinguir mayúsculas', () => {
  S.saveClientProfiles('no');
  assert.deepEqual(S.loadClientProfiles(), []);
  S.saveClientProfiles([
    { name: 'Ana', phone: '1' },
    { name: 'ana', phone: '2' },
  ]);
  assert.deepEqual(S.loadClientProfiles(), [{ name: 'Ana', phone: '1', email: '', address: '', notes: '' }]);
});

test('rememberClientProfile crea, actualiza por nombre sin distinguir mayúsculas y conserva campos no enviados', () => {
  assert.equal(S.rememberClientProfile({ name: 'Ana', phone: '555' }), true);
  assert.deepEqual(S.loadClientProfiles(), [{ name: 'Ana', phone: '555', email: '', address: '', notes: '' }]);
  // Upsert case-insensitive: no duplica y conserva email ya guardado
  assert.equal(S.rememberClientProfile({ name: '  ana ', email: ' a@x.com ' }), true);
  assert.deepEqual(S.loadClientProfiles(), [
    { name: 'ana', phone: '555', email: 'a@x.com', address: '', notes: '' },
  ]);
  assert.equal(S.rememberClientProfile({ phone: 'sin nombre' }), false);
  assert.equal(S.rememberClientProfile(null), false);
  assert.deepEqual(S.loadClientProfiles().length, 1);
});

test('rememberClientProfile recorta los campos a sus límites máximos', () => {
  S.rememberClientProfile({
    name: 'Ana',
    phone: 'p'.repeat(60),
    email: 'e'.repeat(200),
    address: 'd'.repeat(300),
    notes: 'n'.repeat(600),
  });
  const [profile] = S.loadClientProfiles();
  assert.equal(profile.phone.length, 40);
  assert.equal(profile.email.length, 120);
  assert.equal(profile.address.length, 200);
  assert.equal(profile.notes.length, 500);
});

test('forgetClientProfile elimina sin distinguir mayúsculas y devuelve false si no existe', () => {
  S.rememberClientProfile({ name: 'Ana López', phone: '555' });
  assert.equal(S.forgetClientProfile('  ana lópez '), true);
  assert.deepEqual(S.loadClientProfiles(), []);
  assert.equal(S.forgetClientProfile('Ana'), false);
  assert.equal(S.forgetClientProfile(''), false);
  assert.equal(S.forgetClientProfile(null), false);
});

test('renameClientProfile renombra en su posición, sin distinguir mayúsculas, y fusiona duplicados', () => {
  S.rememberClientProfile({ name: 'Ana', phone: '1', notes: 'nota' });
  S.rememberClientProfile({ name: 'Beto', phone: '2' });
  assert.equal(S.renameClientProfile('beto', 'Roberto'), true);
  assert.deepEqual(S.loadClientProfiles(), [
    { name: 'Roberto', phone: '2', email: '', address: '', notes: '' },
    { name: 'Ana', phone: '1', email: '', address: '', notes: 'nota' },
  ]);
  // Destino existente: se fusiona en el existente, en su propia posición
  assert.equal(S.renameClientProfile('Roberto', 'ana'), true);
  assert.deepEqual(S.loadClientProfiles(), [
    { name: 'ana', phone: '1', email: '', address: '', notes: 'nota' },
  ]);
  assert.equal(S.renameClientProfile('nadie', 'Nadie'), false);
  assert.equal(S.renameClientProfile('', 'Nadie'), false);
  assert.equal(S.renameClientProfile(null, 'Nadie'), false);
});

// ---------- Bandeja de clientes sin sincronizar (cm_pending_clients) ----------

test('queuePendingClient acumula, sanea y deduplica por nombre sin distinguir mayúsculas', () => {
  assert.equal(S.queuePendingClient({ name: 'Ana', phone: '555' }), true);
  assert.equal(S.queuePendingClient({ name: '  ana  ', phone: '666' }), true);
  assert.deepEqual(S.listPendingClients(), [{ name: 'ana', phone: '666', email: '', address: '', notes: '' }]);
  assert.equal(S.queuePendingClient({ phone: 'sin nombre' }), false);
  assert.equal(S.queuePendingClient(null), false);
  assert.equal(S.listPendingClients().length, 1);
});

test('removePendingClient elimina sin distinguir mayúsculas y devuelve false si no existe', () => {
  S.queuePendingClient({ name: 'Ana', phone: '555' });
  assert.equal(S.hasPendingClient('  ana '), true);
  assert.equal(S.hasPendingClient('Beto'), false);
  assert.equal(S.removePendingClient('  ana '), true);
  assert.deepEqual(S.listPendingClients(), []);
  assert.equal(S.removePendingClient('Ana'), false);
  assert.equal(S.removePendingClient(''), false);
});

test('listPendingClients es resistente a JSON malformado y entradas inválidas', () => {
  localStorage.setItem('cm_pending_clients', '{mal json');
  assert.deepEqual(S.listPendingClients(), []);
  localStorage.setItem('cm_pending_clients', JSON.stringify([
    { name: 'Ana', phone: '555' },
    { roto: true },
    'suelto',
  ]));
  assert.deepEqual(S.listPendingClients(), [{ name: 'Ana', phone: '555', email: '', address: '', notes: '' }]);
});

test('la bandeja de clientes pendientes está acotada', () => {
  for (let i = 0; i < 80; i++) S.queuePendingClient({ name: `Cliente ${i}` });
  assert.ok(S.listPendingClients().length <= 60, `cola acotada, tamaño ${S.listPendingClients().length}`);
});
