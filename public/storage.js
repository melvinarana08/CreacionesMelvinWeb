// storage.js — persistencia local del frontend:
//  - IndexedDB: cola de ventas pendientes (offline-first, idempotente por UUID)
//  - localStorage: deviceId, token de vendedor (si SELLER_TOKEN está activo), carrito
'use strict';

const DB_NAME = 'creaciones-melvin';
const DB_VERSION = 1;
const STORE = 'pending_sales';

const LS_DEVICE_ID = 'cm_device_id';
const LS_SELLER_TOKEN = 'cm_seller_token';
const LS_CART = 'cm_cart';
const LS_CATALOG = 'cm_catalog';
const LS_PRINT_SUCCESSES = 'cm_print_successes';
const LS_THEME = 'cm_theme';
const LS_EINK_MODE = 'cm_eink_mode';
const VALID_THEMES = new Set(['light', 'dark', 'eink']);

export const RECENT_LOCAL_SALES_LIMIT = 20;

export function createUuid(cryptoImpl = globalThis.crypto, random = Math.random) {
  // crypto.randomUUID disponible en contextos seguros (https/localhost)
  if (cryptoImpl && typeof cryptoImpl.randomUUID === 'function') return cryptoImpl.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const store = t.objectStore(STORE);
    const out = fn(store);
    t.oncomplete = () => { db.close(); resolve(out); };
    t.onerror = () => { db.close(); reject(t.error); };
    t.onabort = () => { db.close(); reject(t.error); };
  });
}

/** Guarda una venta pendiente en la cola local. Clave = UUID (idempotente). */
export function savePendingSale(payload) {
  return tx('readwrite', (store) => {
    store.put({ id: payload.id, payload, status: 'pending', savedAt: new Date().toISOString(), serverResponse: null });
  });
}

/** Marca una venta pendiente como sincronizada y guarda la respuesta del servidor. */
export function markSynced(id, serverSale) {
  return tx('readwrite', (store) => {
    const req = store.get(id);
    req.onsuccess = () => {
      const rec = req.result;
      if (rec) {
        rec.status = 'synced';
        rec.serverResponse = serverSale;
        rec.syncedAt = new Date().toISOString();
        store.put(rec);
      }
    };
  });
}

/** Marca una venta como conflicto (p. ej. precio cambió) conservando el payload. */
export function markConflict(id, reason) {
  return tx('readwrite', (store) => {
    const req = store.get(id);
    req.onsuccess = () => {
      const rec = req.result;
      if (rec) {
        rec.status = 'conflict';
        rec.conflictReason = reason;
        store.put(rec);
      }
    };
  });
}

async function readAllSales() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, 'readonly');
    const request = transaction.objectStore(STORE).getAll();
    let rows = [];
    request.onsuccess = () => { rows = request.result ?? []; };
    request.onerror = () => reject(request.error);
    transaction.oncomplete = () => { db.close(); resolve(rows); };
    transaction.onerror = () => { db.close(); reject(transaction.error); };
    transaction.onabort = () => { db.close(); reject(transaction.error); };
  });
}

export function listPendingSales() {
  return readAllSales();
}

function saleRecordTimestamp(record) {
  return record?.serverResponse?.serverTs
    || record?.syncedAt
    || record?.payload?.clientTs
    || record?.savedAt
    || '';
}

/** Devuelve ventas locales recientes desde la cola IndexedDB del dispositivo. */
export async function listRecentLocalSales(limit = RECENT_LOCAL_SALES_LIMIT) {
  const max = Number.isInteger(limit) && limit > 0 ? Math.min(limit, RECENT_LOCAL_SALES_LIMIT) : RECENT_LOCAL_SALES_LIMIT;
  const rows = await readAllSales();
  return rows
    .filter((record) => record && record.payload)
    .sort((a, b) => saleRecordTimestamp(b).localeCompare(saleRecordTimestamp(a)))
    .slice(0, max);
}

export async function countPending() {
  const rows = await readAllSales();
  return rows.filter((record) => record.status === 'pending').length;
}

export function removePending(id) {
  return tx('readwrite', (store) => store.delete(id));
}

// ---------- localStorage ----------

export function getDeviceId() {
  let id = localStorage.getItem(LS_DEVICE_ID);
  if (!id) {
    id = createUuid();
    localStorage.setItem(LS_DEVICE_ID, id);
  }
  return id;
}

export function saveCatalog(catalog) {
  if (!Array.isArray(catalog)) return;
  localStorage.setItem(LS_CATALOG, JSON.stringify(catalog));
}

export function loadCatalog() {
  try {
    const raw = localStorage.getItem(LS_CATALOG);
    if (!raw) return null;
    const catalog = JSON.parse(raw);
    return Array.isArray(catalog) ? catalog : null;
  } catch {
    return null;
  }
}

export function getSellerToken() {
  return localStorage.getItem(LS_SELLER_TOKEN) || null;
}

export function setSellerToken(token) {
  localStorage.setItem(LS_SELLER_TOKEN, token);
}

export function hasSellerToken() {
  return !!getSellerToken();
}

export function saveCart(cart) {
  localStorage.setItem(LS_CART, JSON.stringify(cart));
}

export function loadCart() {
  try {
    const raw = localStorage.getItem(LS_CART);
    const cart = raw ? JSON.parse(raw) : [];
    return Array.isArray(cart) ? cart : [];
  } catch {
    return [];
  }
}

export function clearCart() {
  localStorage.removeItem(LS_CART);
}

export function loadTheme(storage = globalThis.localStorage) {
  try {
    const storedTheme = storage?.getItem(LS_THEME);
    if (VALID_THEMES.has(storedTheme)) return storedTheme;
    if (storedTheme !== null) return 'light';
    if (storage?.getItem(LS_EINK_MODE) === 'true') {
      saveTheme('eink', storage);
      return 'eink';
    }
  } catch {
    return 'light';
  }
  return 'light';
}

function restoreStorageValue(storage, key, value) {
  try {
    if (value === null) storage.removeItem(key);
    else storage.setItem(key, value);
  } catch {
    // Rollback is best-effort when storage access is blocked.
  }
}

export function saveTheme(theme, storage = globalThis.localStorage) {
  if (!VALID_THEMES.has(theme)
    || typeof storage?.getItem !== 'function'
    || typeof storage?.setItem !== 'function'
    || typeof storage?.removeItem !== 'function') return false;

  let priorTheme;
  let priorEinkMode;
  let snapshotsReady = false;
  try {
    priorTheme = storage.getItem(LS_THEME);
    priorEinkMode = storage.getItem(LS_EINK_MODE);
    snapshotsReady = true;
    storage.setItem(LS_THEME, theme);
    storage.setItem(LS_EINK_MODE, theme === 'eink' ? 'true' : 'false');
    return true;
  } catch {
    if (snapshotsReady) {
      restoreStorageValue(storage, LS_THEME, priorTheme);
      restoreStorageValue(storage, LS_EINK_MODE, priorEinkMode);
    }
    return false;
  }
}

function loadPrintSuccesses() {
  try {
    const raw = localStorage.getItem(LS_PRINT_SUCCESSES);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function cleanPrintKey(key) {
  return typeof key === 'string' && key.trim().length > 0 && key.length <= 160 ? key.trim() : null;
}

export function getPrintSuccessAt(key) {
  const clean = cleanPrintKey(key);
  if (!clean) return null;
  const value = loadPrintSuccesses()[clean];
  return typeof value === 'string' && value ? value : null;
}

export function hasPrintSuccess(key) {
  return getPrintSuccessAt(key) !== null;
}

export function markPrintSuccess(key, timestamp = new Date().toISOString()) {
  const clean = cleanPrintKey(key);
  if (!clean) return false;
  const successes = loadPrintSuccesses();
  successes[clean] = timestamp;
  localStorage.setItem(LS_PRINT_SUCCESSES, JSON.stringify(successes));
  return true;
}

const LS_CLIENTS = 'cm_clients';
const MAX_CLIENT_NAME = 100;

/** Coincidencia case-insensitive para el directorio local. */
function sameClientName(a, b) {
  return a.toLocaleLowerCase('es') === b.toLocaleLowerCase('es');
}

/** Quita el cliente del directorio local por nombre, sin alterar el orden del resto. */
export function forgetClient(name) {
  if (typeof name !== 'string') return false;
  const clean = name.trim();
  if (!clean || clean.length > MAX_CLIENT_NAME) return false;
  const list = loadClients();
  const next = list.filter((c) => !sameClientName(c, clean));
  if (next.length === list.length) return false;
  saveClients(next);
  return true;
}

/**
 * Reemplaza un nombre en su misma posición (case-insensitive), evitando duplicados.
 * Ignora entradas inválidas y nombres ausentes del directorio.
 */
export function renameClient(oldName, newName) {
  if (typeof oldName !== 'string' || typeof newName !== 'string') return false;
  const oldClean = oldName.trim();
  const newClean = newName.trim();
  if (!oldClean || oldClean.length > MAX_CLIENT_NAME) return false;
  if (!newClean || newClean.length > MAX_CLIENT_NAME) return false;
  const list = loadClients();
  const index = list.findIndex((c) => sameClientName(c, oldClean));
  if (index === -1) return false;
  const mergeTarget = list.some((c, i) => i !== index && sameClientName(c, newClean));
  let next;
  if (mergeTarget) {
    // El nombre destino ya existe: el duplicado se elimina y sobrevive el existente.
    next = list.filter((c, i) => i !== index);
  } else {
    next = list.slice();
    next[index] = newClean;
  }
  saveClients(next);
  return true;
}

export function loadClients() {
  try {
    const raw = localStorage.getItem(LS_CLIENTS);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function saveClients(clients) {
  if (!Array.isArray(clients)) return;
  localStorage.setItem(LS_CLIENTS, JSON.stringify(clients.slice(0, 100)));
}

export function rememberClient(name) {
  if (typeof name !== 'string') return;
  const clean = name.trim();
  if (!clean || clean.length > 100) return;
  const list = loadClients().filter((c) => c.toLocaleLowerCase('es') !== clean.toLocaleLowerCase('es'));
  list.unshift(clean);
  saveClients(list);
}

// ---------- Perfiles de cliente (cm_client_profiles) ----------

const LS_CLIENT_PROFILES = 'cm_client_profiles';
const CLIENT_PROFILE_FIELDS = ['phone', 'email', 'address', 'notes'];
const CLIENT_PROFILE_LIMITS = { phone: 40, email: 120, address: 200, notes: 500 };
const CLIENT_PROFILE_META = ['id', 'createdAt', 'lastUsedAt', 'updatedAt'];

/** Clave de identidad case-insensitive (igual criterio que el directorio). */
function sameClientKey(a, b) {
  return a.toLocaleLowerCase('es') === b.toLocaleLowerCase('es');
}

/** Entrada completa y segura: solo {name, phone, email, address, notes} + metadatos simples. */
function sanitizeClientProfileEntry(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 100) return null;
  const entry = { name };
  for (const field of CLIENT_PROFILE_FIELDS) {
    const value = input[field];
    entry[field] = typeof value === 'string' ? value.trim().slice(0, CLIENT_PROFILE_LIMITS[field]) : '';
  }
  for (const meta of CLIENT_PROFILE_META) {
    const value = input[meta];
    if (typeof value === 'string' && value.length <= 100) entry[meta] = value;
    else if (typeof value === 'number' && Number.isFinite(value)) entry[meta] = value;
  }
  return entry;
}

/** Caché local de perfiles; tolera JSON malformado y entradas inválidas. */
export function loadClientProfiles() {
  try {
    const raw = localStorage.getItem(LS_CLIENT_PROFILES);
    const list = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) return [];
    const seen = new Set();
    const out = [];
    for (const item of list.map(sanitizeClientProfileEntry)) {
      if (!item) continue;
      const key = item.name.toLocaleLowerCase('es');
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
      if (out.length >= 100) break;
    }
    return out;
  } catch {
    return [];
  }
}

export function saveClientProfiles(list) {
  if (!Array.isArray(list)) return;
  localStorage.setItem(LS_CLIENT_PROFILES, JSON.stringify(list.map(sanitizeClientProfileEntry).filter(Boolean).slice(0, 100)));
}

/**
 * Upsert case-insensitive por nombre: recorta los campos y conserva los que no
 * llegan en esta llamada (p. ej. tras una edición que solo cambia el nombre).
 */
export function rememberClientProfile(profile) {
  if (!profile || typeof profile !== 'object' || Array.isArray(profile)) return false;
  const entry = sanitizeClientProfileEntry(profile);
  if (!entry) return false;
  const provided = {};
  for (const field of ['name', ...CLIENT_PROFILE_FIELDS, ...CLIENT_PROFILE_META]) {
    if (Object.hasOwn(profile, field)) provided[field] = entry[field];
  }
  const list = loadClientProfiles();
  const index = list.findIndex((p) => sameClientKey(p.name, entry.name));
  if (index === -1) list.unshift({ phone: '', email: '', address: '', notes: '', ...provided });
  else list[index] = { ...list[index], ...provided };
  saveClientProfiles(list);
  return true;
}

export function forgetClientProfile(name) {
  if (typeof name !== 'string') return false;
  const clean = name.trim();
  if (!clean) return false;
  const list = loadClientProfiles();
  const next = list.filter((p) => !sameClientKey(p.name, clean));
  if (next.length === list.length) return false;
  saveClientProfiles(next);
  return true;
}

/**
 * Renombra un perfil en su misma posición (case-insensitive). Si el nombre
 * destino ya existe, el existente sobrevive en su posición (igual criterio que
 * renameClient) y el duplicado se elimina.
 */
export function renameClientProfile(oldName, newName) {
  if (typeof oldName !== 'string' || typeof newName !== 'string') return false;
  const oldClean = oldName.trim();
  const newClean = newName.trim();
  if (!oldClean || !newClean) return false;
  const list = loadClientProfiles();
  const index = list.findIndex((p) => sameClientKey(p.name, oldClean));
  if (index === -1) return false;
  const mergeTarget = list.findIndex((p, i) => i !== index && sameClientKey(p.name, newClean));
  let next;
  if (mergeTarget !== -1) {
    next = list.filter((_, i) => i !== index);
    const adjusted = mergeTarget > index ? mergeTarget - 1 : mergeTarget;
    next[adjusted] = { ...next[adjusted], name: newClean };
  } else {
    next = list.slice();
    next[index] = { ...list[index], name: newClean };
  }
  saveClientProfiles(next);
  return true;
}

// ---------- Bandeja de clientes creados sin conexión (cm_pending_clients) ----------

const LS_PENDING_CLIENTS = 'cm_pending_clients';
const MAX_PENDING_CLIENTS = 50;

function savePendingClientList(list) {
  localStorage.setItem(LS_PENDING_CLIENTS, JSON.stringify(list.slice(0, MAX_PENDING_CLIENTS)));
}

/** Cola acotada de clientes creados sin conexión; deduplica por nombre. */
export function queuePendingClient(profile) {
  const entry = sanitizeClientProfileEntry(profile);
  if (!entry) return false;
  const list = listPendingClients();
  const next = list.filter((p) => !sameClientKey(p.name, entry.name));
  next.unshift(entry);
  savePendingClientList(next);
  return true;
}

export function listPendingClients() {
  try {
    const raw = localStorage.getItem(LS_PENDING_CLIENTS);
    const list = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) return [];
    return list.map(sanitizeClientProfileEntry).filter(Boolean).slice(0, MAX_PENDING_CLIENTS);
  } catch {
    return [];
  }
}

export function hasPendingClient(name) {
  if (typeof name !== 'string') return false;
  const clean = name.trim();
  if (!clean) return false;
  return listPendingClients().some((p) => sameClientKey(p.name, clean));
}

export function removePendingClient(name) {
  if (typeof name !== 'string') return false;
  const clean = name.trim();
  if (!clean) return false;
  const list = listPendingClients();
  const next = list.filter((p) => !sameClientKey(p.name, clean));
  if (next.length === list.length) return false;
  savePendingClientList(next);
  return true;
}
