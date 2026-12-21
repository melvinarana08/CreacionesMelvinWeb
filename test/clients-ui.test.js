// clients-ui.test.js — T2: contratos de UI de perfiles de cliente, historial por
// cliente, persistencia (caché local + bandeja offline) y versión de caché v30.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { normalizeClientProfile, formatClientProfileSummary } from '../public/ui-interactions.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
const css = readFileSync(path.join(ROOT, 'public', 'styles.css'), 'utf8');
const app = readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
const api = readFileSync(path.join(ROOT, 'public', 'api.js'), 'utf8');
const storage = readFileSync(path.join(ROOT, 'public', 'storage.js'), 'utf8');
const sw = readFileSync(path.join(ROOT, 'public', 'sw.js'), 'utf8');

test('el formulario de clientes crea con perfil completo vía POST {name, ...perfil}', () => {
  for (const id of [
    'createCustomerForm', 'customerNameInput', 'customerPhoneInput',
    'customerEmailInput', 'customerAddressInput', 'customerNotesInput',
    'createCustomerBtn', 'customerCreateStatus',
  ]) assert.ok(html.includes(`id="${id}"`), `falta ${id}`);
  assert.match(app, /normalizeClientProfile\(/);
  assert.match(app, /Api\.postClient\(name, profile\)/);
  // Sin conexión: se guarda local y se encola para sincronizar solo, con estado honesto
  assert.match(app, /S\.queuePendingClient\(/);
  assert.match(app, /Se sincronizará automáticamente cuando haya conexión/);
  // Error del servidor (no de red): no muta el estado local
  assert.match(app, /if \(!res\.ok && !res\.networkError\) \{\s*showCustomerStatus\(res\.error\?\.message \|\| 'No se pudo guardar el cliente\.', 'failure'\);\s*return;/);
});

test('api.js expone perfiles, historial por cliente y peticiones extendidas', () => {
  assert.match(api, /export const fetchClientProfiles = \(\) => apiFetch\('\/api\/clients\/profiles'\)/);
  assert.match(api, /export const fetchClientSales = \(name, sellerToken, limit = 200\) =>/);
  assert.match(api, /encodeURIComponent\(name\)/);
  // Compatibilidad con las firmas previas
  assert.match(api, /export const fetchClients = \(\) => apiFetch\('\/api\/clients'\)/);
  assert.match(api, /export const deleteClient = \(name\)/);
});

test('storage.js mantiene cm_clients y agrega caché de perfiles y bandeja offline', () => {
  assert.match(storage, /'cm_clients'/);
  assert.match(storage, /export function forgetClient\(name\)/);
  assert.match(storage, /export function renameClient\(oldName, newName\)/);
  assert.match(storage, /'cm_client_profiles'/);
  assert.match(storage, /export function loadClientProfiles\(\)/);
  assert.match(storage, /export function saveClientProfiles\(list\)/);
  assert.match(storage, /export function rememberClientProfile\(profile\)/);
  assert.match(storage, /export function forgetClientProfile\(name\)/);
  assert.match(storage, /export function renameClientProfile\(oldName, newName\)/);
  assert.match(storage, /'cm_pending_clients'/);
  assert.match(storage, /export function queuePendingClient\(profile\)/);
  assert.match(storage, /export function listPendingClients\(\)/);
  assert.match(storage, /export function removePendingClient\(name\)/);
  assert.match(storage, /export function hasPendingClient\(name\)/);
});

test('bandeja offline: 5xx conserva la entrada; borrar/editar un pendiente no lo resucita', () => {
  assert.match(app, /pendingClientSyncOutcome/);
  assert.match(app, /const outcome = pendingClientSyncOutcome\(res\)/);
  assert.match(app, /outcome === 'synced' \|\| outcome === 'discard'/);
  // La edición de un cliente aún no sincronizado actualiza la bandeja en vez de llamar a PUT.
  assert.match(app, /if \(S\.hasPendingClient\(oldName\)\) \{[\s\S]{0,1200}S\.removePendingClient\(oldName\);\s*S\.queuePendingClient\(\{ name: newName/);
  assert.match(app, /if \(hasClientNameCollision\(collisionNames, oldName, newName\)\)/);
  assert.match(app, /Si es un duplicado, borrá ese cliente en vez de renombrar/);
  assert.match(app, /Cambios guardados; se sincronizarán con el servidor automáticamente\./);
  // El borrado (éxito 200 y 404) limpia la bandeja para no recrear el cliente después.
  const deleteAt = app.indexOf('async function deleteCustomer(');
  const deleteBody = app.slice(deleteAt, app.indexOf('\nasync function createCustomer(', deleteAt));
  const removeCalls = deleteBody.match(/S\.removePendingClient\(name\)/g) || [];
  assert.ok(removeCalls.length >= 2, `borrar debe limpiar la bandeja en éxito y 404: ${removeCalls.length}`);
});

test('loadClientsList une perfiles del servidor preservando su orden y deja locales al final', () => {
  // Carga local primero (estado instantáneo) y luego fusiona GET /api/clients/profiles
  assert.match(app, /async function loadClientsList\(\) \{[\s\S]{0,200}S\.loadClientProfiles\(\)/);
  assert.match(app, /Api\.fetchClientProfiles\(\)/);
  // El orden del servidor se conserva: no se re-agrega nombre por nombre con unshift
  const flushAt = app.indexOf('async function flushPendingClients()');
  const refreshAt = app.indexOf('async function refreshClientProfilesFromServer()');
  const loadAt = app.indexOf('async function loadClientsList()');
  assert.ok(flushAt >= 0 && refreshAt > flushAt && loadAt > refreshAt, 'orden flush -> refresh perfiles -> loadClientsList');
  const flushBody = app.slice(flushAt, refreshAt);
  const refreshBody = app.slice(refreshAt, loadAt);
  const body = app.slice(loadAt, app.indexOf('\nfunction ', loadAt));
  assert.doesNotMatch(refreshBody, /S\.rememberClient\(c\.name\)/, 'no debe revertir el orden del servidor con unshift');
  assert.match(refreshBody, /saveClientProfiles/);
  // Sin red se conserva el estado local sin romper
  assert.match(refreshBody, /catch/);
  assert.match(body, /refreshClientProfilesFromServer\(\)/);
  // La sincronización de clientes pendientes se dispara al conectar
  assert.match(app, /function flushPendingClients\(/);
  assert.match(app, /flushPendingClients\(\)/);
  assert.match(app, /Api\.postClient\(profile\.name, profile\)/);
  assert.match(app, /S\.removePendingClient\(/);
  // R2-clients-sync-loop: sin ciclo flush -> loadClientsList -> syncAll/flush.
  assert.match(flushBody, /if \(flushingClients\) return;/);
  assert.doesNotMatch(flushBody, /loadClientsList\(|syncAll\(/);
  assert.match(flushBody, /refreshClientProfilesFromServer\(\)/);
  assert.match(flushBody, /if \(!processed\) return;/);
  for (const part of [refreshBody, body]) {
    assert.doesNotMatch(part, /flushPendingClients\(|syncAll\(/);
  }
});

test('las filas de clientes muestran el perfil y exponen Historial/Editar/Borrar accesibles', () => {
  assert.match(app, /setAttribute\('aria-label', `Ver historial de \$\{name\}`\)/);
  assert.match(app, /setAttribute\('aria-label', `Editar \$\{name\}`\)/);
  assert.match(app, /setAttribute\('aria-label', `Borrar \$\{name\}`\)/);
  assert.match(app, /'Historial'/);
  assert.match(app, /formatClientProfileSummary\(/);
  assert.match(css, /\.customer-profile-summary/);
});

test('la edición inline cubre nombre y perfil, y guarda con putClient extendido', () => {
  assert.match(app, /state\.customerEditName/);
  assert.match(app, /\.customer-name-input/);
  assert.match(app, /maxLength = 100/);
  assert.match(app, /Api\.putClient\(oldName, newName, profileToSend\)/);
  assert.match(app, /S\.renameClientProfile\(oldName/);
  assert.match(app, /S\.rememberClientProfile\(/);
  // Etiquetas accesibles de los campos del perfil en la fila de edición
  assert.match(app, /aria-label', `\$\{label\} de \$\{name\}`\)/);
  for (const label of ['Teléfono', 'Correo', 'Dirección', 'Notas']) {
    assert.ok(app.includes(`'${label}',`), `falta etiqueta ${label}`);
  }
});

test('la búsqueda de clientes también coincide con teléfono, correo, dirección y notas', () => {
  const renderAt = app.indexOf('function renderCustomersList()');
  const body = app.slice(renderAt, app.indexOf('\nfunction ', renderAt));
  assert.match(body, /filterCustomerSuggestions\(state\.clients, query/);
  assert.match(body, /toLocaleLowerCase\('es'\)\.includes\(/);
  for (const field of ['phone', 'email', 'address', 'notes']) {
    assert.ok(body.includes(field), `la búsqueda debe considerar ${field}`);
  }
});

test('el historial por cliente abre un diálogo con X, pie Cerrar y perfil visible', () => {
  for (const id of [
    'clientHistoryDialog', 'closeClientHistoryXBtn', 'clientHistoryTitle',
    'clientHistoryProfile', 'clientHistoryStatus', 'clientHistoryList', 'closeClientHistoryBtn',
  ]) assert.ok(html.includes(`id="${id}"`), `falta ${id}`);
  const dialog = html.match(/<dialog id="clientHistoryDialog"[\s\S]*?<\/dialog>/)?.[0] || '';
  const xTag = dialog.match(/<button[^>]*id="closeClientHistoryXBtn"[^>]*>[\s\S]*?<\/button>/)?.[0] || '';
  assert.match(xTag, /class="dialog-close-btn"/);
  assert.match(xTag, /aria-label="Cerrar historial del cliente"/);
  assert.ok(xTag.includes('✕'));
  assert.match(dialog, /class="dialog-frame"/);
  assert.match(dialog, /class="dialog-scroll"/);
  const xAt = dialog.indexOf('id="closeClientHistoryXBtn"');
  const listAt = dialog.indexOf('id="clientHistoryList"');
  const footerAt = dialog.indexOf('id="closeClientHistoryBtn"');
  assert.ok(xAt >= 0 && xAt < listAt && listAt < footerAt);
  // Cierres: X, botón inferior y Escape (nativo de <dialog>)
  assert.match(app, /closeClientHistoryXBtn'\)\.addEventListener\('click'/);
  assert.match(app, /closeClientHistoryBtn'\)\.addEventListener\('click'/);
});

test('el historial del cliente consulta la API con token, renderiza filas con folio/estado/total y maneja la carrera', () => {
  assert.match(app, /readSellerSale\(\(token\) => Api\.fetchClientSales\(name, token\), isCurrent\)/);
  assert.match(app, /clientHistoryRequest/);
  const fnAt = app.indexOf('async function loadClientHistory(');
  const body = app.slice(fnAt, app.indexOf('\nfunction ', fnAt));
  assert.match(body, /\$\('clientHistoryDialog'\)\.open/, 'isCurrent debe exigir que el diálogo siga abierto');
  // Sin conexión y vacío: mensajes honestos
  assert.match(app, /Sin conexión al servidor\. Conéctate para consultar el historial de este cliente\./);
  assert.match(app, /todavía no tiene ventas registradas/);
  // Filas newest-first con folio, fecha, Anulada y total; detalle en solo lectura
  const renderAt = app.indexOf('function renderClientHistorySales(');
  const render = app.slice(renderAt, app.indexOf('\nfunction ', renderAt));
  assert.match(render, /Folio \$\{sale\.folio\}/);
  assert.match(render, /· Anulada/);
  assert.match(render, /D\.formatUSD\(sale\.totalCents\)/);
  assert.match(render, /openSaleDetail\(sale, \{ readOnly: true \}\)/);
  assert.doesNotMatch(render, /innerHTML/);
});

test('caché de la PWA alineada en v30 en shell, SW y versión reportada', () => {
  assert.match(sw, /cm-sales-v30/);
  assert.ok(sw.includes("'/app.js?v=30'"));
  assert.ok(sw.includes("'/domain.js?v=30'"));
  assert.ok(html.includes('src="/app.js?v=30"'));
  assert.ok(html.includes('/domain.js?v=30'));
  assert.match(app, /from '\.\/domain\.js\?v=30'/);
  assert.match(app, /swVersion = 'v30'/);
  assert.ok(html.includes('cache v30'));
});

test('comportamiento puro: perfil normalizado y resumen legible', () => {
  assert.deepEqual(
    normalizeClientProfile({ phone: ' 555 ', email: '', address: 'calle', notes: undefined }),
    { ok: true, profile: { phone: '555', email: '', address: 'calle', notes: '' } },
  );
  assert.equal(normalizeClientProfile({ phone: 5 }).ok, false);
  assert.equal(
    formatClientProfileSummary({ name: 'Ana', phone: '555', email: 'a@x.com' }),
    'Tel: 555 · a@x.com',
  );
});

test('comportamiento puro: bandeja de clientes pendientes acotada y deduplicada', async () => {
  class MemoryStorage {
    constructor() { this.values = new Map(); }
    getItem(key) { return this.values.has(key) ? this.values.get(key) : null; }
    setItem(key, value) { this.values.set(key, String(value)); }
    removeItem(key) { this.values.delete(key); }
  }
  globalThis.localStorage = new MemoryStorage();
  const S2 = await import('../public/storage.js');
  S2.removePendingClient('Ana');
  assert.equal(S2.queuePendingClient({ name: 'Ana', phone: '1' }), true);
  assert.equal(S2.queuePendingClient({ name: 'ana', phone: '2' }), true);
  assert.equal(S2.listPendingClients().length, 1);
  assert.equal(S2.removePendingClient('ANA'), true);
  assert.deepEqual(S2.listPendingClients(), []);
});
