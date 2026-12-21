import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  applySelectedCustomer,
  clampQuantity,
  downloadFileWithObjectUrl,
  filterCustomerSuggestions,
  formatClientProfileSummary,
  hasClientNameCollision,
  normalizeClientProfile,
  pendingClientSyncOutcome,
  performShare,
  runPendingSync,
  syncResultMessage,
  shouldDismissCustomerSuggestions,
  shouldShowCustomerSuggestions,
  updateQuantityControls,
  updateSizeChipSelection,
} from '../public/ui-interactions.js';

test('sync queue sends only pending records and reports durable outcomes and progress', async () => {
  const rows = [
    { id: 'ok', status: 'pending', payload: { id: 'ok' } },
    { id: 'conflict', status: 'pending', payload: { id: 'conflict' } },
    { id: 'retry', status: 'pending', payload: { id: 'retry' } },
    { id: 'already', status: 'synced' },
  ];
  const calls = [];
  const outcome = await runPendingSync({
    records: rows,
    getSellerToken: () => 'existing',
    askSellerToken: () => { throw new Error('unexpected token prompt'); },
    postSale: async (payload, token) => {
      calls.push(['post', payload.id, token]);
      if (payload.id === 'ok') return { ok: true, data: { sale: { id: payload.id, folio: 8 } } };
      if (payload.id === 'conflict') return { ok: false, error: { code: 'price_changed', message: 'new price' } };
      return { ok: false, networkError: true, error: { code: 'network' } };
    },
    markSynced: async (id) => { rows.find((row) => row.id === id).status = 'synced'; },
    markConflict: async (id) => { rows.find((row) => row.id === id).status = 'conflict'; },
    onProgress: (index, total) => calls.push(['progress', index, total]),
  });
  assert.deepEqual(outcome, { total: 3, sent: 1, conflicted: 1, failed: 1, tokenRequired: 0, networkFailed: true });
  assert.deepEqual(calls.filter(([kind]) => kind === 'progress'), [['progress', 1, 3], ['progress', 2, 3], ['progress', 3, 3]]);
  assert.equal(calls.filter(([kind]) => kind === 'post').length, 3);
  assert.equal(rows.find((row) => row.id === 'ok').status, 'synced');
  assert.equal(rows.find((row) => row.id === 'retry').status, 'pending');
  assert.match(syncResultMessage(outcome, 1, 1, true).text, /1 enviada.*1 pendiente.*1 en conflicto.*1 sin enviar.*Sin conexión/);
});

test('successful response without a sale remains pending and counts as a failure', async () => {
  const record = { id: 'missing', status: 'pending', payload: { id: 'missing' } };
  let synced = 0;
  const outcome = await runPendingSync({
    records: [record],
    getSellerToken: () => null,
    postSale: async () => ({ ok: true, data: {} }),
    markSynced: async () => { synced++; record.status = 'synced'; },
  });
  assert.equal(synced, 0);
  assert.equal(record.status, 'pending');
  assert.deepEqual(outcome, { total: 1, sent: 0, conflicted: 0, failed: 1, tokenRequired: 0, networkFailed: false });
});

test('successful response with a different sale identity remains retryable', async () => {
  const record = { id: 'original', status: 'pending', payload: { id: 'original' } };
  let synced = 0;
  const outcome = await runPendingSync({
    records: [record],
    getSellerToken: () => null,
    postSale: async () => ({ ok: true, data: { sale: { id: 'other', folio: 9 } } }),
    markSynced: async () => { synced++; record.status = 'synced'; },
  });
  assert.equal(synced, 0);
  assert.equal(record.status, 'pending');
  assert.equal(outcome.sent, 0);
  assert.equal(outcome.failed, 1);
});

test('token retry and transient errors keep failed sales pending; empty and completed results differ', async () => {
  const rows = [{ id: 'token', status: 'pending', payload: { id: 'token' } }, { id: 'error', status: 'pending', payload: { id: 'error' } }];
  const tokens = [];
  const result = await runPendingSync({
    records: rows,
    getSellerToken: () => null,
    askSellerToken: () => 'seller',
    postSale: async (payload, token) => {
      tokens.push(token);
      if (payload.id === 'error') throw new Error('temporary');
      return token ? { ok: true, data: { sale: { id: payload.id, folio: 9 } } } : { ok: false, error: { code: 'seller_token_required' } };
    },
    markSynced: async (id) => { rows.find((row) => row.id === id).status = 'synced'; },
    markConflict: async () => {},
  });
  assert.deepEqual(tokens, [null, 'seller', null]);
  assert.equal(result.sent, 1);
  assert.equal(result.failed, 1);
  assert.equal(rows[1].status, 'pending');
  assert.equal(syncResultMessage({ total: 0, sent: 0 }, 0, 0, false).text, 'No hay ventas pendientes.');
  assert.equal(syncResultMessage({ total: 1, sent: 1 }, 0, 0, false).type, 'success');
  assert.match(syncResultMessage({ total: 1, sent: 0, failed: 0, tokenRequired: 1 }, 1, 0, false).text, /token de vendedor/);
  assert.match(syncResultMessage({ total: 1, sent: 0, failed: 0, tokenRequired: 0 }, 1, 0, true).text, /Sin conexión/);
});

function fakeChip(name, quantity) {
  const classes = new Set(['btn']);
  const attributes = new Map([['aria-pressed', 'false']]);
  return {
    name,
    dataset: quantity == null ? {} : { quantity: String(quantity) },
    focused: false,
    disabled: false,
    classList: {
      toggle(className, enabled) { if (enabled) classes.add(className); else classes.delete(className); },
      contains(className) { return classes.has(className); },
    },
    setAttribute(attribute, value) { attributes.set(attribute, value); },
    getAttribute(attribute) { return attributes.get(attribute); },
  };
}

test('entrada manual y vista previa contigua tienen etiquetas y anuncio accesible', () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="manualLineToggle"[^>]*type="checkbox"/);
  assert.match(html, /for="manualSizeInput"/);
  assert.match(html, /for="manualPriceInput"/);
  assert.match(html, /class="picker-add-row">\s*<span id="addLinePreview"[^>]*aria-live="polite"[^>]*>[^<]*<\/span>\s*<button[^>]*id="addLineBtn"/);
});

test('updateSizeChipSelection conserva objetos y foco mientras actualiza estado accesible', () => {
  const first = fakeChip('4');
  const selected = fakeChip('6');
  const last = fakeChip('8');
  selected.focused = true;
  const chips = [first, selected, last];
  const identities = [...chips];
  updateSizeChipSelection(chips, selected);
  chips.forEach((chip, index) => assert.equal(chip, identities[index]));
  assert.equal(selected.focused, true);
  assert.equal(selected.classList.contains('selected'), true);
  assert.equal(selected.getAttribute('aria-pressed'), 'true');
  assert.equal(first.getAttribute('aria-pressed'), 'false');
});

test('cantidad se limita a 1–99 y actualiza límites y presets exactos', () => {
  assert.equal(clampQuantity(-3), 1);
  assert.equal(clampQuantity(100), 99);
  assert.equal(clampQuantity(4.6), 5);
  const valueNode = {};
  const minusButton = fakeChip('minus');
  const plusButton = fakeChip('plus');
  const presets = [3, 6, 9, 12].map((value) => fakeChip(String(value), value));
  assert.equal(updateQuantityControls({ value: 9, valueNode, minusButton, plusButton, presets }), 9);
  assert.equal(valueNode.textContent, '9');
  assert.equal(presets[2].getAttribute('aria-pressed'), 'true');
  assert.equal(presets[1].getAttribute('aria-pressed'), 'false');
  updateQuantityControls({ value: 1, valueNode, minusButton, plusButton, presets });
  assert.equal(minusButton.disabled, true);
  assert.equal(plusButton.disabled, false);
  updateQuantityControls({ value: 99, valueNode, minusButton, plusButton, presets });
  assert.equal(minusButton.disabled, false);
  assert.equal(plusButton.disabled, true);
});

test('selección de cliente cierra, oculta sugerencias, no enfoca el teclado y anuncia el nombre', () => {
  const calls = [];
  const input = { value: '', focus: () => calls.push('focus') };
  const dialog = { close: () => calls.push('close') };
  const suggestions = { hidden: false };
  const status = { hidden: true, textContent: '' };
  assert.equal(applySelectedCustomer({ name: '  María Pérez ', input, dialog, suggestions, status }), true);
  assert.equal(input.value, 'María Pérez');
  assert.equal(suggestions.hidden, true);
  assert.deepEqual(calls, ['close']);
  assert.equal(status.hidden, false);
  assert.equal(status.textContent, 'Cliente elegido: María Pérez');
});

test('sugerencias filtran por subcadena sin distinguir mayúsculas, conservan recencia y limitan a 8', () => {
  const names = ['María reciente', 'Carlos', 'MARÍA segunda', 'Ana', 'Beto', 'Cora', 'Dora', 'Elena', 'Fabi', 'Gabi'];
  assert.deepEqual(filterCustomerSuggestions(names, 'maría'), ['María reciente', 'MARÍA segunda']);
  assert.deepEqual(filterCustomerSuggestions(names, '').slice(0, 2), ['María reciente', 'Carlos']);
  assert.equal(filterCustomerSuggestions(names, '').length, 8);
  assert.deepEqual(filterCustomerSuggestions([' Ana ', 'ana', '', null], ''), ['Ana']);
});

test('saved customer suggestions rank exact, prefix, substring, then bounded typos with recency ties', () => {
  assert.deepEqual(filterCustomerSuggestions(
    ['Prdoro', 'Pedro viejo', 'Don Pedro', 'Pedra', 'Prdro', 'Pedro'], 'Prdro'),
  ['Prdro', 'Prdoro', 'Pedro']);
  assert.deepEqual(filterCustomerSuggestions(
    ['Pedro reciente', 'PEDRO', 'Pedrito', 'Don Pedro', 'Prdro', 'Petro'], 'pedro'),
  ['PEDRO', 'Pedro reciente', 'Don Pedro', 'Prdro', 'Petro']);
  assert.deepEqual(filterCustomerSuggestions(['María', 'Maria', 'Mario'], 'MARIA'), ['María', 'Mario']);
  assert.deepEqual(filterCustomerSuggestions(['Pedro', 'Alba'], 'P'), ['Pedro']);
  assert.deepEqual(filterCustomerSuggestions(['Pedro', 'Pilar'], 'zzzzzz'), []);
  assert.equal(filterCustomerSuggestions(Array(20).fill('Pedro').concat(['Ana']), '', 100).length, 2);
});

test('el directorio puede pedir más de ocho coincidencias sin truncar la búsqueda', () => {
  const names = Array.from({ length: 12 }, (_, i) => `Cliente ${i + 1}`);
  assert.equal(filterCustomerSuggestions(names, 'cliente').length, 8, 'las sugerencias inline conservan el límite de 8');
  assert.equal(filterCustomerSuggestions(names, 'cliente', names.length).length, 12);
  assert.deepEqual(filterCustomerSuggestions(names, 'cliente', names.length), names);
});

test('sugerencias solo se muestran durante interacción y con coincidencias', () => {
  assert.equal(shouldShowCustomerSuggestions({ engaged: true, matches: ['Ana'] }), true);
  assert.equal(shouldShowCustomerSuggestions({ engaged: false, matches: ['Ana'] }), false);
  assert.equal(shouldShowCustomerSuggestions({ engaged: true, matches: [] }), false);
});

test('Escape, puntero exterior y salida de foco cierran sin tragarse selección táctil', () => {
  const input = {};
  const suggestionButton = {};
  const suggestions = { contains: (node) => node === suggestionButton };
  assert.equal(shouldDismissCustomerSuggestions({ type: 'keydown', key: 'Escape' }), true);
  assert.equal(shouldDismissCustomerSuggestions({ type: 'keydown', key: 'Enter' }), false);
  assert.equal(shouldDismissCustomerSuggestions({ type: 'pointerdown', target: suggestionButton, input, suggestions }), false);
  assert.equal(shouldDismissCustomerSuggestions({ type: 'pointerdown', target: {}, input, suggestions }), true);
  assert.equal(shouldDismissCustomerSuggestions({ type: 'focusout', relatedTarget: suggestionButton, input, suggestions }), false);
  assert.equal(shouldDismissCustomerSuggestions({ type: 'focusout', relatedTarget: {}, input, suggestions }), true);
});

test('descarga con URL temporal y difiere su revocación a una macrotarea', () => {
  const calls = [];
  let scheduled;
  const anchor = {
    click() { calls.push(['click', this.href, this.download]); },
    remove() { calls.push(['remove']); },
  };
  const url = downloadFileWithObjectUrl({
    file: { png: true },
    filename: 'ticket.png',
    createObjectURL: () => { calls.push(['create']); return 'blob:ticket'; },
    revokeObjectURL: (value) => calls.push(['revoke', value]),
    createAnchor: () => anchor,
    schedule: (callback, delay) => { calls.push(['schedule', delay]); scheduled = callback; },
  });
  assert.equal(url, 'blob:ticket');
  assert.deepEqual(calls, [
    ['create'],
    ['click', 'blob:ticket', 'ticket.png'],
    ['remove'],
    ['schedule', 0],
  ]);
  scheduled();
  assert.deepEqual(calls.at(-1), ['revoke', 'blob:ticket']);
});

test('comparte PNG + texto solo cuando canShare acepta el archivo', async () => {
  const calls = [];
  const file = { name: 'ticket.png' };
  const result = await performShare({
    payload: { title: 'Ticket', text: 'Contenido' }, file,
    canShare: ({ files }) => files[0] === file,
    share: async (value) => calls.push(['share', value]),
    download: async () => calls.push(['download']),
    copy: async () => calls.push(['copy']),
  });
  assert.deepEqual(result, { status: 'shared' });
  assert.deepEqual(calls, [['share', { title: 'Ticket', text: 'Contenido', files: [file] }]]);
});

test('si archivos no están soportados descarga PNG y copia texto', async () => {
  const calls = [];
  const file = { name: 'ticket.png' };
  const result = await performShare({
    payload: { title: 'Ticket', text: 'Texto compañero' }, file,
    canShare: () => false,
    share: async () => calls.push(['share']),
    download: async (value, name) => calls.push(['download', value, name]),
    copy: async (text) => calls.push(['copy', text]),
  });
  assert.deepEqual(result, { status: 'downloaded-copied', downloaded: true });
  assert.deepEqual(calls, [['download', file, 'ticket.png'], ['copy', 'Texto compañero']]);
});

test('fallo nativo no cancelado activa descarga y copia', async () => {
  const calls = [];
  const file = { name: 'ticket.png' };
  const result = await performShare({
    payload: { title: 'Ticket', text: 'Texto' }, file,
    canShare: () => true,
    share: async () => { throw new Error('falló'); },
    download: async () => calls.push('download'),
    copy: async () => calls.push('copy'),
  });
  assert.equal(result.status, 'downloaded-copied');
  assert.deepEqual(calls, ['download', 'copy']);
});

test('AbortError no descarga, copia ni solicita respaldo', async () => {
  const calls = [];
  const abort = new Error('cancelado');
  abort.name = 'AbortError';
  const result = await performShare({
    payload: { title: 'Ticket', text: 'Contenido' }, file: { name: 'ticket.png' },
    canShare: () => true,
    share: async () => { throw abort; },
    download: async () => calls.push('download'),
    copy: async () => calls.push('copy'),
  });
  assert.deepEqual(result, { status: 'cancelled' });
  assert.deepEqual(calls, []);
});

test('descarga queda útil aunque no exista portapapeles y el prompt lo maneja la UI', async () => {
  const result = await performShare({
    payload: { title: 'Ticket', text: 'Texto' }, file: { name: 'ticket.png' },
    canShare: null, share: null, download: async () => {}, copy: null,
  });
  assert.deepEqual(result, { status: 'downloaded-manual', downloaded: true });
});

test('si descarga y portapapeles fallan conserva el respaldo manual', async () => {
  const copyError = new Error('portapapeles bloqueado');
  const result = await performShare({
    payload: { title: 'Ticket', text: 'Texto manual' },
    file: { name: 'ticket.png' },
    canShare: () => false,
    share: async () => {},
    download: async () => { throw new Error('descarga bloqueada'); },
    copy: async () => { throw copyError; },
  });
  assert.equal(result.status, 'manual');
  assert.equal(result.downloaded, false);
  assert.equal(result.error, copyError);
});

test('sin PNG conserva compartir texto y respaldo manual', async () => {
  const shared = await performShare({
    payload: { title: 'Ticket', text: 'Texto' }, file: null,
    share: async () => {}, copy: null,
  });
  assert.deepEqual(shared, { status: 'shared-text' });

  const copied = [];
  const fallback = await performShare({
    payload: { title: 'Ticket', text: 'Texto' }, file: null,
    share: null, copy: async (value) => copied.push(value),
  });
  assert.deepEqual(fallback, { status: 'copied', downloaded: false });
  assert.deepEqual(copied, ['Texto']);

  const manual = await performShare({ payload: { title: 'Ticket', text: 'Texto' }, file: null, share: null, copy: null });
  assert.deepEqual(manual, { status: 'manual', downloaded: false });
});

// ---------- Perfiles de cliente: normalizeClientProfile / resumen ----------

test('normalizeClientProfile recorta los campos y tolera campos ausentes', () => {
  assert.deepEqual(
    normalizeClientProfile({ phone: ' 555 ', email: ' a@x.com ', address: '  calle 1 ', notes: ' nota ' }),
    { ok: true, profile: { phone: '555', email: 'a@x.com', address: 'calle 1', notes: 'nota' } },
  );
  assert.deepEqual(
    normalizeClientProfile({}),
    { ok: true, profile: { phone: '', email: '', address: '', notes: '' } },
  );
  assert.deepEqual(
    formatClientProfileSummary({ name: 'Ana', phone: '555', email: 'a@x.com', address: 'calle 1', notes: 'x' }),
    'Tel: 555 · a@x.com · calle 1',
  );
  assert.equal(formatClientProfileSummary({ name: 'Beto' }), '');
  assert.equal(formatClientProfileSummary(null), '');
});

test('normalizeClientProfile rechaza valores que no son texto y exceden el máximo', () => {
  assert.equal(normalizeClientProfile({ phone: 555 }).ok, false);
  assert.equal(normalizeClientProfile({ notes: ['x'] }).ok, false);
  assert.equal(normalizeClientProfile(null).ok, false);
  assert.equal(normalizeClientProfile('texto').ok, false);
  const tooLong = normalizeClientProfile({ address: 'a'.repeat(201) });
  assert.equal(tooLong.ok, false);
  assert.match(tooLong.reason, /200/);
  const okLimit = normalizeClientProfile({ notes: 'n'.repeat(500) });
  assert.equal(okLimit.ok, true);
  const overLimit = normalizeClientProfile({ notes: 'n'.repeat(501) });
  assert.equal(overLimit.ok, false);
  assert.match(overLimit.reason, /500/);
});

test('pendingClientSyncOutcome conserva la bandeja ante red/5xx y la vacía ante 2xx/4xx', () => {
  for (const status of [200, 201]) {
    assert.equal(pendingClientSyncOutcome({ ok: true, status }), 'synced');
  }
  for (const status of [400, 404, 409, 422]) {
    assert.equal(pendingClientSyncOutcome({ ok: false, status, error: { code: 'x' } }), 'discard');
  }
  for (const status of [500, 502, 503]) {
    assert.equal(pendingClientSyncOutcome({ ok: false, status, error: { code: 'x' } }), 'retry');
  }
  assert.equal(pendingClientSyncOutcome({ ok: false, networkError: true, status: 0 }), 'retry');
  assert.equal(pendingClientSyncOutcome(null), 'retry');
});

test('hasClientNameCollision detecta renombres pendientes hacia otro cliente existente', () => {
  assert.equal(hasClientNameCollision(['Ana', 'Beto'], 'Ana', 'beto'), true);
  assert.equal(hasClientNameCollision(['Ana', 'Beto'], 'ana', 'Beto'), true);
  assert.equal(hasClientNameCollision(['Ana', 'Beto'], 'Ana', 'ANA'), false, 'la misma persona con mayúsculas no colisiona');
  assert.equal(hasClientNameCollision(['Ana', 'Beto'], 'Ana', 'Carla'), false);
  assert.equal(hasClientNameCollision(['Ana', 'Beto'], 'Ana', ''), false);
  assert.equal(hasClientNameCollision(null, 'Ana', 'Beto'), false);
});
