// app.js — UI de la PWA de ventas de Creaciones Melvin.
// Flujo offline-first: guardar en IndexedDB (cola) → mostrar comprobante →
// limpiar carrito → sincronizar con el servidor (idempotente por UUID).
'use strict';

import * as D from './domain.js?v=31';
import { isCorbata } from './corbata.js';
import * as S from './storage.js';
import * as Api from './api.js';
import * as Printer from './printer.js';
import { createReceiptPngFile, receiptImageFilename } from './receipt-image.js';
import {
  applySelectedCustomer,
  downloadFileWithObjectUrl,
  runPendingSync,
  syncResultMessage,
  filterCustomerSuggestions,
  formatClientProfileSummary,
  hasClientNameCollision,
  normalizeClientProfile,
  pendingClientSyncOutcome,
  performShare,
  shouldDismissCustomerSuggestions,
  shouldShowCustomerSuggestions,
  updateQuantityControls,
  updateSizeChipSelection,
} from './ui-interactions.js';

const $ = (id) => document.getElementById(id);

const state = {
  catalog: [],
  selectedCategory: null,
  selectedSize: null,
  qty: 1,
  cart: S.loadCart(),
  discountCents: 0,
  clientName: '',
  receipt: null,
  receiptImageFile: null,
  receiptImageToken: 0,
  receiptImagePreparing: false,
  sharingReceipt: false,
  online: navigator.onLine,
  pendingCount: 0,
  admin: { csrf: null, authenticated: false },
  pendingVoidId: null,
  finishBtnVisible: false,
  encargos: [],
  clients: S.loadClients(),
  clientProfiles: S.loadClientProfiles(),
  customerSuggestionsEngaged: false,
  encargoMode: false,
  activeEncargoId: null,
  encargosSubtab: 'summary',
  printingKeys: new Set(),
  finalizingSale: false,
  correction: null,
  customerEditName: null,
};

// ---------------- Utilidades de render (siempre textContent) ----------------

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// Icono decorativo del sprite SVG inline de index.html (nunca reemplaza el texto accesible).
function iconEl(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#i-${name}`);
  svg.append(use);
  return svg;
}

function updateMobileCartBar() {
  const bar = $('mobileCartBar');
  const inSale = !$('saleView').hidden;
  const showAdd = inSale && !$('sizePicker').hidden;
  const showCart = inSale && state.cart.length > 0 && !state.finishBtnVisible;
  bar.hidden = !showAdd && !showCart;
  $('mobileAddLineBtn').hidden = !showAdd;
  $('mobileCartInfo').hidden = !showCart;
  $('mobileCartBtn').hidden = !showCart;
  if (showCart) {
    const totalQty = state.cart.reduce((sum, l) => sum + l.quantity, 0);
    const subtotal = D.computeSubtotal(state.cart);
    const total = D.computeTotal(subtotal, state.discountCents);
    $('mobileCartCount').textContent = `${totalQty} prenda${totalQty === 1 ? '' : 's'}`;
    $('mobileCartTotal').textContent = D.formatUSD(total);
  }
}

function clearClientSelectionStatus() {
  const status = $('clientSelectionStatus');
  if (!status) return;
  status.textContent = '';
  status.hidden = true;
}

function renderCart() {
  const list = $('cartList');
  const frag = document.createDocumentFragment();
  const subtotal = D.computeSubtotal(state.cart);
  const total = D.computeTotal(subtotal, state.discountCents);

  $('cartEmpty').hidden = state.cart.length > 0;
  for (const line of D.groupLinesByProduct(state.cart)) {
    const li = el('li', 'cart-item');
    const info = el('div', 'cart-item-info');
    info.append(el('div', 'cart-item-name', D.saleProductLabel(line.product)), el('div', 'cart-item-sub', D.formatUnitPriceSummary(line)));
    const price = el('div', 'cart-item-price', D.formatUSD(D.computeLineTotal(line.unitPriceCents, line.quantity)));
    const controls = el('div', 'cart-item-controls');
    for (const [delta, label, symbol] of [[-1, 'Disminuir', '−'], [1, 'Aumentar', '+']]) {
      const button = el('button', 'btn', symbol);
      button.type = 'button';
      button.setAttribute('aria-label', `${label} cantidad de ${line.product} talla ${line.size}`);
      button.disabled = delta < 0 ? line.quantity <= 1 : line.quantity >= 99;
      button.addEventListener('click', () => {
        const index = state.cart.indexOf(line);
        if (index < 0) return;
        const updated = D.changeLineQuantity(line, delta);
        if (!updated) return;
        state.cart[index] = updated;
        if (!state.correction) S.saveCart(state.cart);
        renderCart();
      });
      controls.append(button);
      if (delta < 0) controls.append(el('span', 'cart-item-quantity', String(line.quantity)));
    }
    const rm = el('button', 'remove-btn', '✕');
    rm.type = 'button';
    rm.setAttribute('aria-label', `Quitar ${line.product} talla ${line.size}`);
    rm.addEventListener('click', () => {
      const i = state.cart.indexOf(line);
      if (i < 0) return;
      state.cart.splice(i, 1);
      if (!state.correction) S.saveCart(state.cart);
      renderCart();
    });
    li.append(info, price, controls, rm);
    frag.append(li);
  }
  list.replaceChildren(frag);

  const discountValid = D.validateDiscount(state.discountCents, subtotal);
  $('discountInput').value = state.discountCents > 0 ? (state.discountCents / 100).toFixed(2) : '';
  $('subtotalVal').textContent = D.formatUSD(subtotal);
  $('totalVal').textContent = D.formatUSD(total);

  // Modo Encargo vs Venta normal
  if (state.encargoMode) {
    $('cartTitle').textContent = state.activeEncargoId ? 'Entregando Encargo' : 'Nuevo Encargo (Pedido)';
    $('cancelEncargoModeBtn').hidden = false;
    $('encargoNotesRow').hidden = false;
    $('finishBtn').hidden = !state.activeEncargoId;
    $('saveAsEncargoBtn').hidden = Boolean(state.activeEncargoId);
  } else {
    $('cartTitle').textContent = state.correction ? `Corrigiendo folio ${state.correction.sale.folio}` : 'Venta actual';
    $('cancelEncargoModeBtn').hidden = true;
    $('encargoNotesRow').hidden = true;
    $('finishBtn').hidden = false;
    $('saveAsEncargoBtn').hidden = Boolean(state.correction);
  }
  $('cancelSaleCorrectionBtn').hidden = !state.correction;
  $('finishBtnLabel').textContent = state.correction ? 'Guardar corrección' : 'Finalizar venta';

  $('finishBtn').disabled = state.cart.length === 0 || !discountValid.ok;
  $('saveAsEncargoBtn').disabled = state.cart.length === 0;
  showError('cartError', discountValid.ok ? null : discountValid.reason);

  updateMobileCartBar();
}

function showError(id, message) {
  const node = $(id);
  node.hidden = !message;
  if (message) node.textContent = message;
}

function showCatalogStatus(message, type = 'saving') {
  const node = $('catalogStatus');
  node.hidden = !message;
  node.className = `status-text ${type}`;
  node.textContent = message || '';
}

function renderCatalog() {
  const list = $('categoryList');
  const frag = document.createDocumentFragment();
  for (const product of state.catalog) {
    const active = state.selectedCategory === product.name;
    const btn = el('button', 'btn' + (active ? ' selected' : ''), product.name);
    btn.type = 'button';
    btn.setAttribute('aria-pressed', String(active));
    btn.addEventListener('click', () => {
      openPicker(product);
      for (const child of list.children) {
        const isSelected = child === btn;
        child.classList.toggle('selected', isSelected);
        child.setAttribute('aria-pressed', String(isSelected));
      }
      btn.focus({ preventScroll: true });
    });
    frag.append(btn);
  }
  list.replaceChildren(frag);
  list.dataset.catalogReady = 'true';

  const current = state.catalog.find((product) => product.name === state.selectedCategory);
  if (current) openPicker(current, true);
  else {
    $('sizePicker').hidden = true;
    updateMobileCartBar();
  }
}

function openPicker(product, keepSelection = false) {
  const productChanged = state.selectedCategory !== product.name;
  state.selectedCategory = product.name;
  if (!keepSelection || productChanged) {
    state.selectedSize = null;
    state.qty = 1;
    $('manualLineToggle').checked = false;
    $('manualLineFields').hidden = true;
    $('manualSizeInput').value = '';
    $('manualPriceInput').value = '';
  } else if (!product.sizes.some((s) => s.size === state.selectedSize)) {
    state.selectedSize = null;
  }
  $('pickerTitle').textContent = `${D.saleProductLabel(product.name)} — cantidad y talla`;
  $('manualSizeField').hidden = isCorbata(product.name);
  $('manualLineLabel').textContent = $('manualSizeField').hidden
    ? 'Precio manual (solo esta venta)'
    : 'Talla y precio manuales (solo esta venta)';
  $('sizeGuidance').hidden = true;
  $('sizeChips').removeAttribute('aria-invalid');
  const chips = $('sizeChips');
  const chipFrag = document.createDocumentFragment();
  for (const s of product.sizes) {
    const chip = el('button', 'btn' + (s.size === state.selectedSize ? ' selected' : ''), String(s.size));
    chip.type = 'button';
    chip.setAttribute('aria-pressed', String(s.size === state.selectedSize));
    chip.addEventListener('click', () => {
      state.selectedSize = s.size;
      updateSizeChipSelection(chips.children, chip);
      $('sizeGuidance').hidden = true;
      chips.removeAttribute('aria-invalid');
      updateAddPreview();
    });
    chipFrag.append(chip);
  }
  chips.replaceChildren(chipFrag);
  setQuantity(state.qty);
  updateAddPreview();
  $('sizePicker').hidden = false;
  updateMobileCartBar();
}

function usesManualSize() {
  return $('manualLineToggle').checked && !isCorbata(state.selectedCategory);
}

function updateAddPreview() {
  const size = usesManualSize() ? D.normalizeSizeInput($('manualSizeInput').value) : state.selectedSize;
  $('addLinePreview').textContent = D.formatAddPreview(state.selectedCategory, size, state.qty);
}

function setQuantity(value) {
  state.qty = updateQuantityControls({
    value,
    valueNode: $('qtyValue'),
    minusButton: $('qtyMinus'),
    plusButton: $('qtyPlus'),
    presets: document.querySelectorAll('.qty-preset'),
  });
  updateAddPreview();
  return state.qty;
}

// ---------------- Consulta de precios ----------------

function renderPricesFilter() {
  const filter = $('pricesFilter');
  const current = filter.value;
  filter.replaceChildren();
  const allOpt = el('option', null, 'Todos los productos');
  allOpt.value = '';
  filter.append(allOpt);
  for (const product of state.catalog) {
    const opt = el('option', null, product.name);
    opt.value = product.name;
    filter.append(opt);
  }
  if (current && state.catalog.some((p) => p.name === current)) filter.value = current;
}

function renderPricesList() {
  const rows = D.priceRowsFromCatalog(state.catalog, $('pricesFilter').value);
  const container = $('pricesList');
  container.replaceChildren();
  if (rows.length === 0) {
    container.append(el('p', 'muted', 'No hay productos para mostrar.'));
    return;
  }
  for (const product of rows) {
    const card = el('div', 'price-card');
    card.append(el('h3', 'price-card-title', product.name));
    const rowsDiv = el('div', 'price-rows');
    for (const size of product.sizes) {
      const row = el('div', 'price-row');
      row.append(el('span', null, `Talla ${size.size}`), el('span', 'price-row-value', D.formatUSD(size.priceCents)));
      rowsDiv.append(row);
    }
    card.append(rowsDiv);
    container.append(card);
  }
}

/** Abre la consulta de precios de inmediato con el catálogo cacheado; la red refresca después. */
function openPricesDialog() {
  renderPricesFilter();
  renderPricesList();
  $('pricesDialog').showModal();
  refreshPricesCatalog();
}

async function refreshPricesCatalog() {
  const res = await Api.fetchCatalog();
  if (res.ok && Array.isArray(res.data?.catalog)) {
    state.catalog = D.orderCatalogSizes(res.data.catalog);
    S.saveCatalog(state.catalog);
    state.online = true;
    renderCatalog();
  } else {
    state.online = false;
  }
  renderStatus();
  renderPricesFilter();
  renderPricesList();
}

function renderStatus() {
  $('connDot').className = 'dot ' + (state.online ? 'dot-on' : 'dot-off');
  $('connText').textContent = state.online ? 'En línea' : 'Sin conexión';
  const badge = $('pendingBadge');
  badge.hidden = state.pendingCount === 0;
  badge.textContent = `${state.pendingCount} pendiente${state.pendingCount === 1 ? '' : 's'}`;
}

// ---------------- Sincronización (cola offline) ----------------

async function refreshPendingCount() {
  try {
    state.pendingCount = await S.countPending();
  } catch {
    state.pendingCount = 0;
  }
  renderStatus();
}

/** Pide el token de vendedor una vez si el servidor lo exige. */
function askSellerToken() {
  const token = window.prompt('Este servidor requiere el token de vendedor:');
  if (token && token.trim()) {
    S.setSellerToken(token.trim());
    return token.trim();
  }
  return null;
}

let syncing = false;
let retryAfterSync = false;

function showSyncStatus(message, type) {
  const node = $('syncStatus');
  node.textContent = message;
  node.className = `sync-status ${type || ''}`;
}

async function syncAll({ announce = false } = {}) {
  if (syncing) { retryAfterSync = true; return; }
  syncing = true;
  const button = $('syncBtn');
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  if (announce) showSyncStatus('Revisando ventas pendientes…', 'saving');
  try {
    const records = await S.listPendingSales();
    const outcome = await runPendingSync({
      records,
      postSale: Api.postSale,
      markSynced: S.markSynced,
      markConflict: S.markConflict,
      getSellerToken: () => S.hasSellerToken() ? S.getSellerToken() : null,
      askSellerToken,
      onProgress: (index, total) => showSyncStatus(`Sincronizando ${index} de ${total}…`, 'saving'),
      onSynced: (rec, sale) => {
        if (state.receipt && state.receipt.id === rec.id && !state.receipt.folio) {
          state.receipt.folio = sale.folio;
          renderReceipt();
        }
      },
      onConflict: (rec) => alert(`La venta ${rec.id.slice(0, 8)} no se pudo enviar: el precio cambió. Revísala en la administración (pendiente de resolver).`),
    });
    const current = await S.listPendingSales();
    state.pendingCount = current.filter((rec) => rec.status === 'pending').length;
    const conflicts = current.filter((rec) => rec.status === 'conflict').length;
    if (outcome.networkFailed) state.online = false;
    else if (outcome.sent) state.online = true;
    renderStatus();
    const result = syncResultMessage(outcome, state.pendingCount, conflicts, outcome.networkFailed || (!navigator.onLine && !outcome.sent));
    showSyncStatus(announce || records.length || current.length ? result.text : '', result.type);
    // La bandeja de clientes creados sin conexión se envía con la misma
    // oportunidad de sincronización (arranque, botón, visibilitychange y online).
    await flushPendingClients();
  } catch (error) {
    console.error('No se pudo leer o actualizar la cola local:', error);
    showSyncStatus('No se pudo revisar la cola local. Las ventas guardadas se conservan; reintentá.', 'failure');
  } finally {
    syncing = false;
    button.disabled = false;
    button.removeAttribute('aria-busy');
    if (retryAfterSync) {
      retryAfterSync = false;
      syncAll();
    }
  }
}

// ---------------- Flujo de venta ----------------

function leaveSaleCorrection() {
  if (!state.correction) return;
  const previous = state.correction.previous;
  state.correction = null;
  state.cart = previous.cart;
  state.discountCents = previous.discountCents;
  $('clientInput').value = previous.clientName;
  clearClientSelectionStatus();
  renderCart();
}

function editCompletedSale(sale) {
  if (!state.admin.csrf || sale.status !== 'active' || state.correction || state.encargoMode) return;
  state.correction = {
    sale,
    previous: { cart: state.cart, discountCents: state.discountCents, clientName: $('clientInput').value },
    retryKey: null,
    requestContent: null,
  };
  state.cart = sale.items.map((item) => ({ product: item.productName, size: item.size,
    quantity: item.quantity, unitPriceCents: item.unitPriceCents,
    ...(item.customPrice ? { customPrice: true } : {}) }));
  state.discountCents = sale.discountCents;
  $('clientInput').value = sale.clientName || '';
  clearClientSelectionStatus();
  $('saleDetailDialog').close();
  showSaleView();
  renderCart();
  $('cartSection').scrollIntoView({ behavior: 'smooth' });
}

async function saveSaleCorrection() {
  const editing = state.correction;
  if (!editing || !state.admin.csrf || state.finalizingSale) return;
  const built = D.buildSalePayload({ cart: state.cart, clientName: $('clientInput').value,
    discountCents: state.discountCents, deviceId: editing.sale.deviceId, id: editing.sale.id });
  if (!built.ok) { showError('cartError', built.reason); return; }
  const content = JSON.stringify({ clientName: built.payload.clientName,
    discountCents: built.payload.discountCents, lines: built.payload.lines });
  if (editing.requestContent !== content) {
    editing.requestContent = content;
    editing.retryKey = S.createUuid();
  }
  const correction = { ...JSON.parse(content), expectedRevision: editing.sale.revision, retryKey: editing.retryKey };
  state.finalizingSale = true;
  $('finishBtn').disabled = true;
  $('cartSection').inert = true;
  try {
    const result = await Api.adminCorrectSale(state.admin.csrf, editing.sale.id, correction);
    if (!result.ok) {
      if (result.status === 401) requireAdminLogin();
      renderCart();
      showError('cartError', result.error.message);
      return;
    }
    leaveSaleCorrection();
    showError('cartError', null);
    showAdminLogin();
    await enterAdminPanel();
    openSaleDetail(result.data.sale);
  } finally {
    state.finalizingSale = false;
    $('cartSection').inert = false;
    $('finishBtn').disabled = state.cart.length === 0 || !D.validateDiscount(state.discountCents, D.computeSubtotal(state.cart)).ok;
  }
}

async function finalizeSale() {
  if (state.finalizingSale) return;
  if (state.correction) return saveSaleCorrection();
  const built = D.buildSalePayload({
    cart: state.cart,
    clientName: $('clientInput').value,
    discountCents: state.discountCents,
    deviceId: S.getDeviceId(),
    id: S.createUuid(),
  });
  if (!built.ok) {
    showError('cartError', built.reason);
    return;
  }

  state.finalizingSale = true;
  const finishButton = $('finishBtn');
  finishButton.disabled = true;
  finishButton.setAttribute('aria-busy', 'true');
  try {
    if (built.payload.clientName === null && !window.confirm(
      'No agregaste el nombre del cliente. ¿Deseas finalizar la venta sin nombre? Pulsa Cancelar para volver y agregarlo.'
    )) return;

    // Guardar local PRIMERO (offline-first). Solo si se guarda se limpia el carrito.
    await S.savePendingSale(built.payload);

    if (built.payload.clientName) {
      S.rememberClient(built.payload.clientName);
      if (state.online) Api.postClient(built.payload.clientName).catch(() => {});
      loadClientsList();
    }

    // Si correspondía a un encargo en entrega, marcarlo como entregado.
    if (state.activeEncargoId) {
      const encargoId = state.activeEncargoId;
      state.activeEncargoId = null;
      exitEncargoMode();
      const sellerToken = S.hasSellerToken() ? S.getSellerToken() : null;
      Api.deliverEncargo(encargoId, built.payload.id, sellerToken)
        .then(() => loadEncargos())
        .catch((err) => console.error('Error al marcar encargo entregado:', err));
    }

    const subtotalCents = D.computeSubtotal(built.payload.lines);
    state.receipt = {
      id: built.payload.id,
      lines: built.payload.lines.map((l) => ({ ...l })),
      subtotalCents,
      discountCents: built.payload.discountCents,
      totalCents: D.computeTotal(subtotalCents, built.payload.discountCents),
      clientName: built.payload.clientName,
      folio: null,
      savedAt: new Date().toLocaleString('es'),
    };
    state.cart = [];
    state.discountCents = 0;
    $('clientInput').value = '';
    clearClientSelectionStatus();
    $('encargoNotesInput').value = '';
    S.clearCart();
    renderCart();
    showReceipt();
    refreshPendingCount();
    syncAll(); // intento inmediato; si falla, queda en cola
  } catch (e) {
    console.error('Fallo al guardar localmente:', e);
    showError('cartError', 'No se pudo guardar la venta en este dispositivo. Intenta de nuevo.');
  } finally {
    state.finalizingSale = false;
    finishButton.removeAttribute('aria-busy');
    const discountValid = D.validateDiscount(state.discountCents, D.computeSubtotal(state.cart));
    finishButton.disabled = state.cart.length === 0 || !discountValid.ok;
  }
}

// ---------------- Impresión térmica Bluetooth ----------------

function printKey(kind, id) {
  return id ? `${kind}:${id}` : null;
}

function duplicatePrintMessage() {
  return 'Este ticket ya se imprimió correctamente en este dispositivo. Si continúas, saldrá otra copia. ¿Deseas imprimir otra copia?';
}

async function runPrintWithSafety({ key, button = null, status, print }) {
  if (key && state.printingKeys.has(key)) return { ok: false, reason: 'Impresión en curso' };
  if (key && S.hasPrintSuccess(key) && !window.confirm(duplicatePrintMessage())) {
    status?.('Impresión cancelada. No se imprimió otra copia.', 'failure');
    return { ok: false, canceled: true };
  }
  if (key) state.printingKeys.add(key);
  if (button) {
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
  }
  try {
    const result = await print();
    if (result.ok && key) S.markPrintSuccess(key);
    return result;
  } finally {
    if (button) {
      button.disabled = false;
      button.removeAttribute('aria-busy');
    }
    if (key) state.printingKeys.delete(key);
  }
}

function showPrintStatus(message, type = 'saving') {
  const node = $('printStatus');
  node.hidden = !message;
  node.className = `status-text ${type}`;
  node.textContent = message || '';
}

function showShareStatus(message, type = 'saving') {
  const node = $('shareStatus');
  node.hidden = !message;
  node.className = `status-text ${type}`;
  node.textContent = message || '';
}

function downloadReceiptFile(file, filename) {
  return downloadFileWithObjectUrl({
    file,
    filename,
    createObjectURL: (value) => URL.createObjectURL(value),
    revokeObjectURL: (url) => URL.revokeObjectURL(url),
    createAnchor: () => {
      const link = document.createElement('a');
      link.hidden = true;
      document.body.append(link);
      return link;
    },
    schedule: (callback) => setTimeout(callback, 0),
  });
}

async function prepareReceiptImage(receipt) {
  const token = ++state.receiptImageToken;
  state.receiptImageFile = null;
  state.receiptImagePreparing = true;
  const button = $('shareReceiptBtn');
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  showShareStatus('Preparando imagen del ticket…', 'saving');
  try {
    const { file } = await createReceiptPngFile(receipt);
    if (token !== state.receiptImageToken || state.receipt !== receipt) return;
    state.receiptImageFile = file;
    showShareStatus('Imagen lista para compartir.', 'success');
  } catch (error) {
    if (token !== state.receiptImageToken || state.receipt !== receipt) return;
    console.error('No se pudo preparar la imagen del ticket:', error);
    showShareStatus('No se pudo preparar la imagen. Todavía podés compartir el texto.', 'failure');
  } finally {
    if (token === state.receiptImageToken && state.receipt === receipt) {
      state.receiptImagePreparing = false;
      button.disabled = state.sharingReceipt;
      if (!state.sharingReceipt) button.removeAttribute('aria-busy');
    }
  }
}

async function shareCurrentReceipt() {
  if (!state.receipt || state.receiptImagePreparing || state.sharingReceipt) return;
  state.sharingReceipt = true;
  const button = $('shareReceiptBtn');
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  try {
    await shareReceipt(state.receipt, state.receiptImageFile, showShareStatus);
  } finally {
    state.sharingReceipt = false;
    button.disabled = state.receiptImagePreparing;
    if (!state.receiptImagePreparing) button.removeAttribute('aria-busy');
  }
}

async function shareReceipt(receipt, file, report) {
  const text = D.formatShareTicket(receipt);
  const title = receipt.folio
    ? `Ticket Creaciones Melvin · Folio ${receipt.folio}`
    : 'Ticket Creaciones Melvin · Pendiente de sincronizar';
  report(file ? 'Abriendo opciones para compartir…' : 'Compartiendo respaldo en texto…', 'saving');

  const result = await performShare({
    payload: { title, text },
    file,
    filename: receiptImageFilename(receipt),
    canShare: typeof navigator.canShare === 'function' ? (payload) => navigator.canShare(payload) : null,
    share: typeof navigator.share === 'function' ? (payload) => navigator.share(payload) : null,
    download: file ? downloadReceiptFile : null,
    copy: navigator.clipboard && typeof navigator.clipboard.writeText === 'function'
      ? (value) => navigator.clipboard.writeText(value)
      : null,
  });

  if (result.status === 'shared' || result.status === 'shared-text') {
    report(result.status === 'shared' ? 'Ticket compartido como imagen.' : 'Ticket compartido como texto.', 'success');
  } else if (result.status === 'cancelled') {
    report('Compartir cancelado.', 'saving');
  } else if (result.status === 'downloaded-copied') {
    report('Imagen descargada y texto copiado para compartir.', 'success');
  } else if (result.status === 'copied') {
    report('Ticket copiado. Puede pegarlo en la conversación de WhatsApp.', 'success');
  } else {
    window.prompt('Copie este ticket para compartirlo:', text);
    report(result.downloaded
      ? 'Imagen descargada. Puede acompañarla con el texto mostrado.'
      : 'Copie el texto mostrado para compartir el ticket.', 'saving');
  }
}

async function printCurrentReceipt(event) {
  if (!state.receipt) return;
  showPrintStatus('Conectando con la impresora… Por favor espera.', 'saving');
  const r = state.receipt;
  const ticketData = {
    title: r.folio ? `Folio ${r.folio}` : 'Ticket',
    lines: r.lines.map((l) => ({
      product: l.product,
      size: l.size,
      quantity: l.quantity,
      unitPriceCents: l.unitPriceCents,
      lineTotalCents: D.computeLineTotal(l.unitPriceCents, l.quantity),
    })),
    subtotalCents: r.subtotalCents,
    discountCents: r.discountCents,
    totalCents: r.totalCents,
    folio: r.folio,
    clientName: r.clientName,
    date: r.savedAt,
  };
  const result = await runPrintWithSafety({
    key: printKey('sale', r.id),
    button: event?.currentTarget || $('printReceiptBtn'),
    status: showPrintStatus,
    print: () => Printer.printReceipt(ticketData),
  });
  if (result.canceled) return;
  if (result.ok) {
    showPrintStatus('Ticket impreso correctamente.', 'success');
  } else {
    showPrintStatus(`No se pudo imprimir. Revisa la impresora e intenta de nuevo. Detalle: ${result.reason}`, 'failure');
  }
}

function showReceipt() {
  setActiveNavigation(null);
  $('customersView').hidden = true;
  $('saleView').hidden = true;
  $('adminView').hidden = true;
  $('encargosView').hidden = true;
  $('receiptView').hidden = false;
  const bar = $('mobileCartBar');
  if (bar) bar.hidden = true;
  renderReceipt();
}

function renderReceiptProducts(body, lines) {
  for (const { product, items } of D.groupReceiptLines(lines)) {
    const group = el('div', 'receipt-product');
    group.append(el('strong', 'receipt-product-name', product));
    for (const item of items) {
      const row = el('div', 'receipt-line');
      row.append(
        el('span', null, D.formatUnitPriceSummary(item)),
        el('span', null, D.formatUSD(D.computeLineTotal(item.unitPriceCents, item.quantity))),
      );
      group.append(row);
    }
    body.append(group);
  }
}

function renderReceipt() {
  const r = state.receipt;
  if (!r) return;
  $('receiptStatus').textContent = r.folio
    ? `Venta registrada · Folio ${r.folio}`
    : 'Venta guardada en este dispositivo. Se sincronizará automáticamente al recuperar conexión.';
  const body = $('receiptBody');
  body.replaceChildren();
  body.append(el('p', 'muted', `Fecha: ${r.savedAt}`));
  if (r.clientName) body.append(el('p', 'muted', `Cliente: ${r.clientName}`));
  body.append(el('p', 'receipt-key', 'Cantidad # Talla'));
  renderReceiptProducts(body, r.lines);
  const sub = el('div', 'receipt-line');
  sub.append(el('span', null, 'Subtotal'), el('span', null, D.formatUSD(r.subtotalCents)));
  body.append(sub);
  if (r.discountCents > 0) {
    const disc = el('div', 'receipt-line');
    disc.append(el('span', null, 'Descuento'), el('span', null, `−${D.formatUSD(r.discountCents)}`));
    body.append(disc);
  }
  const total = el('div', 'receipt-line receipt-total');
  total.append(el('span', null, 'TOTAL'), el('span', null, D.formatUSD(r.totalCents)));
  body.append(total);
  body.append(el('p', 'muted', 'Gracias por su compra.'));
  prepareReceiptImage(r);
}

function localSaleDisplay(record) {
  const serverSale = record.serverResponse;
  const payload = record.payload;
  const folio = serverSale?.folio ? `Folio ${serverSale.folio}` : 'Pendiente de sincronizar';
  const rawDate = serverSale?.serverTs || record.syncedAt || payload?.clientTs || record.savedAt;
  const date = rawDate ? new Date(rawDate).toLocaleString('es') : 'Fecha no disponible';
  const client = serverSale?.clientName || payload?.clientName || '';
  const subtotal = serverSale?.subtotalCents ?? D.computeSubtotal(payload?.lines || []);
  const discount = serverSale?.discountCents ?? payload?.discountCents ?? 0;
  const total = serverSale?.totalCents ?? D.computeTotal(subtotal, discount);
  return { folio, date, client, total };
}

function localSaleForDetail(record) {
  const serverSale = record.serverResponse;
  if (serverSale?.items) return { ...serverSale, id: serverSale.id || record.id };
  const payload = record.payload;
  const subtotal = D.computeSubtotal(payload.lines || []);
  const discount = payload.discountCents || 0;
  return {
    id: payload.id || record.id,
    items: (payload.lines || []).map((line) => ({ ...line, productName: line.product })),
    subtotalCents: subtotal,
    discountCents: discount,
    totalCents: D.computeTotal(subtotal, discount),
    folio: null,
    clientName: payload.clientName,
    serverTs: record.savedAt || payload.clientTs,
  };
}

function showLocalSalesStatus(message, type = 'saving') {
  const node = $('localSalesStatus');
  node.hidden = !message;
  node.className = `status-text ${type}`;
  node.textContent = message || '';
}

function renderLocalSales(records) {
  const list = $('localSalesList');
  list.replaceChildren();
  if (records.length === 0) {
    list.append(el('p', 'muted', 'No hay ventas guardadas en este dispositivo todavía.'));
    return;
  }
  for (const record of records) {
    const info = localSaleDisplay(record);
    const btn = el('button', 'local-sale-button');
    btn.type = 'button';
    btn.append(
      el('span', 'local-sale-title', info.folio),
      el('span', 'local-sale-meta', `${info.date}${info.client ? ` · ${info.client}` : ''}`),
      el('span', 'local-sale-total', D.formatUSD(info.total))
    );
    btn.addEventListener('click', () => openSaleDetail(localSaleForDetail(record), { readOnly: true }));
    list.append(btn);
  }
}

async function openLocalSalesDialog() {
  showLocalSalesStatus('Cargando ventas recientes de este dispositivo…', 'saving');
  $('localSalesDialog').showModal();
  try {
    const records = await S.listRecentLocalSales();
    renderLocalSales(records);
    showLocalSalesStatus(null);
  } catch (e) {
    console.error('No se pudo leer el historial local:', e);
    renderLocalSales([]);
    showLocalSalesStatus('No se pudieron leer las ventas guardadas en este dispositivo.', 'failure');
  }
}

// ---------------- Navegación ----------------

function closeNavigation(restoreFocus = false) {
  const wasOpen = !$('sideNav').hidden;
  $('sideNav').hidden = true;
  $('navBackdrop').hidden = true;
  $('navToggleBtn').setAttribute('aria-expanded', 'false');
  $('navToggleBtn').setAttribute('aria-label', 'Abrir menú');
  if (window.matchMedia?.('(min-width: 900px)').matches) $('sideNav').hidden = false;
  if (restoreFocus && wasOpen) $('navToggleBtn').focus();
}

function setActiveNavigation(id) {
  closeNavigation();
  $('saleHistoryView').hidden = id !== 'navHistoryBtn';
  for (const key of ['navSalesBtn', 'navHistoryBtn', 'navEncargosBtn', 'navCustomersBtn', 'adminLink']) {
    const button = $(key);
    button.classList.toggle('active', key === id);
    if (key === id) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
}

// ---------------- Historial de ventas ----------------

let historyNextBefore = null;
let historyRequest = 0;
let historyDetailRequest = 0;

function showHistoryStatus(message, type = 'saving') {
  const node = $('saleHistoryStatus');
  node.hidden = !message;
  node.className = `status-text ${type}`;
  node.textContent = message || '';
}

async function readSellerSale(request, isCurrent) {
  const result = await request(S.getSellerToken());
  if (result.error?.code !== 'seller_token_required' || !isCurrent()) return result;
  const token = askSellerToken();
  return token ? request(token) : result;
}

async function viewHistorySale(id, button) {
  const request = ++historyDetailRequest;
  const page = historyRequest;
  const isCurrent = () => request === historyDetailRequest && page === historyRequest && !$('saleHistoryView').hidden;
  button.disabled = true;
  try {
    const result = await readSellerSale((token) => Api.fetchSale(id, token), isCurrent);
    if (!isCurrent()) return;
    if (result.ok && result.data?.sale) {
      showHistoryStatus(null);
      openSaleDetail(result.data.sale, { readOnly: true });
    } else {
      showHistoryStatus(result.error?.message || 'No se pudo abrir la venta.', 'failure');
    }
  } finally {
    button.disabled = false;
  }
}

async function loadSaleHistory(before = null) {
  const request = ++historyRequest;
  const isCurrent = () => request === historyRequest && !$('saleHistoryView').hidden;
  const list = $('saleHistoryList');
  const more = $('saleHistoryMoreBtn');
  if (before === null) list.replaceChildren();
  more.hidden = true;
  showHistoryStatus('Cargando ventas…');
  const result = await readSellerSale((token) => Api.fetchSalesHistory(before, token), isCurrent);
  if (!isCurrent()) return;
  if (!result.ok || !Array.isArray(result.data?.sales)) {
    historyNextBefore = before;
    more.textContent = 'Reintentar';
    more.hidden = false;
    showHistoryStatus(result.networkError
      ? 'Sin conexión al servidor. Puede consultar las ventas de este dispositivo.'
      : result.error?.message || 'No se pudo cargar el historial de ventas.', 'failure');
    return;
  }

  const frag = document.createDocumentFragment();
  for (const sale of result.data.sales) {
    const button = el('button', 'local-sale-button');
    button.type = 'button';
    const date = new Date(sale.serverTs).toLocaleString('es');
    button.append(
      el('span', 'local-sale-title', `Folio ${sale.folio}`),
      el('span', 'local-sale-meta', sale.status === 'voided' ? `${date} · Anulada` : date),
      el('span', 'local-sale-total', D.formatUSD(sale.totalCents)),
    );
    button.addEventListener('click', () => viewHistorySale(sale.id, button));
    frag.append(button);
  }
  list.append(frag);
  historyNextBefore = result.data.nextBefore;
  more.textContent = 'Cargar más ventas';
  more.hidden = historyNextBefore === null;
  showHistoryStatus(list.childElementCount ? null : 'Todavía no hay ventas registradas.');
}

function showSaleHistory() {
  setActiveNavigation('navHistoryBtn');
  for (const id of ['saleView', 'encargosView', 'customersView', 'receiptView', 'adminView']) $(id).hidden = true;
  window.scrollTo(0, 0);
  $('saleHistoryTitle').focus({ preventScroll: true });
  loadSaleHistory();
}

function showCustomersView() {
  setActiveNavigation('navCustomersBtn');
  $('saleView').hidden = true;
  $('encargosView').hidden = true;
  $('receiptView').hidden = true;
  $('adminView').hidden = true;
  $('customersView').hidden = false;
  $('mobileCartBar').hidden = true;
  state.clientProfiles = S.loadClientProfiles();
  state.clients = S.loadClients();
  renderCustomersList();
  loadClientsList();
}

// ---------------- Administración ----------------

function showAdminLogin() {
  setActiveNavigation('adminLink');
  $('customersView').hidden = true;
  state.admin.authenticated = false;
  $('saleView').hidden = true;
  $('receiptView').hidden = true;
  $('encargosView').hidden = true;
  $('adminView').hidden = false;
  $('adminLogin').hidden = false;
  $('adminPanel').hidden = true;
  const bar = $('mobileCartBar');
  if (bar) bar.hidden = true;
}

/** Regresa al panel principal (venta). Usado al salir de administración o cancelar el login. */
function showSaleView() {
  setActiveNavigation('navSalesBtn');
  $('customersView').hidden = true;
  $('adminView').hidden = true;
  $('receiptView').hidden = true;
  $('encargosView').hidden = true;
  $('saleView').hidden = false;
  renderCart();
}

function showEncargosView() {
  setActiveNavigation('navEncargosBtn');
  $('customersView').hidden = true;
  $('adminView').hidden = true;
  $('receiptView').hidden = true;
  $('saleView').hidden = true;
  $('encargosView').hidden = false;
  const bar = $('mobileCartBar');
  if (bar) bar.hidden = true;
  loadEncargos();
}

function requireAdminLogin(message = 'Tu sesión de administración terminó. Inicia sesión nuevamente.') {
  state.admin.csrf = null;
  showAdminLogin();
  showError('adminLoginError', message);
}

function switchAdminTab(tabName, { load = true } = {}) {
  const target = ['ventas', 'catalogo', 'auditoria'].includes(tabName) ? tabName : 'ventas';
  document.querySelectorAll('#adminPanel .tabs .tab').forEach((t) => {
    const selected = t.dataset.tab === target;
    t.classList.toggle('active', selected);
    t.setAttribute('aria-selected', String(selected));
  });
  for (const name of ['ventas', 'catalogo', 'auditoria']) {
    $('tab-' + name).hidden = name !== target;
  }
  if (!load) return;
  if (target === 'ventas') loadAdminSales();
  if (target === 'catalogo') loadCatalogEditor();
  if (target === 'auditoria') loadAudit();
}

function wireTablistKeyboard(tablist, onSelect) {
  if (!tablist) return;
  tablist.addEventListener('keydown', (event) => {
    const tabs = [...tablist.querySelectorAll('[role="tab"]')];
    const index = tabs.indexOf(document.activeElement);
    if (index < 0 || tabs.length === 0) return;
    let nextIndex = -1;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = tabs.length - 1;
    if (nextIndex < 0) return;
    event.preventDefault();
    const target = tabs[nextIndex];
    target.focus();
    onSelect(target);
  });
}

async function enterAdminPanel() {
  state.admin.authenticated = true;
  $('adminLogin').hidden = true;
  $('adminPanel').hidden = false;
  $('adminPasswordInput').value = '';
  showError('adminLoginError', null);
  switchAdminTab('ventas', { load: false });
  await loadAdminSales();
}

async function loadAdminSales() {
  $('adminSalesEmpty').hidden = true;
  const status = $('salesFilter').value;
  const res = await Api.adminListSales(state.admin.csrf, status);
  if (!res.ok) {
    if (res.status === 401) {
      requireAdminLogin();
      return;
    }
    showError('adminSalesEmpty', 'No se pudieron cargar las ventas.');
    return;
  }
  const list = $('adminSalesList');
  if (res.data.sales.length === 0) {
    list.replaceChildren();
    $('adminSalesEmpty').textContent = 'Sin ventas.';
    $('adminSalesEmpty').hidden = false;
    return;
  }
  $('adminSalesEmpty').hidden = true;
  const frag = document.createDocumentFragment();
  for (const sale of res.data.sales) {
    const li = el('li', 'admin-item' + (sale.status === 'voided' ? ' voided' : ''));
    const head = el('div', 'admin-item-head');
    head.append(el('span', null, `Folio ${sale.folio}`), el('span', null, sale.status === 'voided' ? 'ANULADA' : D.formatUSD(sale.totalCents)));
    li.append(head);
    const sub = el('div', 'admin-item-sub');
    const client = sale.clientName ? ` · ${sale.clientName}` : '';
    const when = new Date(sale.serverTs).toLocaleString('es');
    sub.append(el('span', null, `${when}${client} · ${sale.items.length} línea(s) · ${sale.deviceId || ''}`));
    li.append(sub);
    for (const item of sale.items) {
      const line = el('div', 'admin-item-sub');
      line.textContent = `${item.productName} · ${D.formatUnitPriceSummary(item)}`;
      li.append(line);
    }
    if (sale.status === 'voided') {
      const vr = el('div', 'void-reason', `Anulada: ${sale.voidReason || 'sin motivo'}`);
      li.append(vr);
    }
    // Botones de acción: Ver (detalle + reimprimir) y Anular
    const actions = el('div', 'admin-item-actions');
    const viewBtn = el('button', 'btn btn-small', 'Ver');
    viewBtn.addEventListener('click', () => openSaleDetail(sale));
    actions.append(viewBtn);
    if (sale.status !== 'voided') {
      if (state.pendingVoidId === sale.id) {
        const form = el('div', 'meta-row void-form');
        const input = document.createElement('input');
        input.type = 'text';
        input.maxLength = 200;
        input.placeholder = 'Motivo de anulación (obligatorio)';
        const okBtn = el('button', 'btn btn-primary', 'Confirmar');
        const cancelBtn = el('button', 'btn', 'Cancelar');
        okBtn.addEventListener('click', async () => {
          const reason = input.value.trim();
          if (!reason) return;
          const resVoid = await Api.adminVoidSale(state.admin.csrf, sale.id, reason);
          if (resVoid.ok) state.pendingVoidId = null;
          else showError('adminSalesEmpty', resVoid.error.message);
          await loadAdminSales();
        });
        cancelBtn.addEventListener('click', () => { state.pendingVoidId = null; loadAdminSales(); });
        form.append(input, okBtn, cancelBtn);
        li.append(form);
      } else {
        const voidBtn = el('button', 'btn btn-small', 'Anular');
        voidBtn.addEventListener('click', () => { state.pendingVoidId = sale.id; loadAdminSales(); });
        actions.append(voidBtn);
      }
    }
    li.append(actions);
    frag.append(li);
  }
  list.replaceChildren(frag);
}

// ---- Detalle de venta (diálogo) ----

let saleDetailCache = null;
let saleDetailReadOnly = true;
let saleDetailShare = null;

function openSaleDetail(sale, { readOnly = false } = {}) {
  saleDetailCache = sale;
  saleDetailReadOnly = readOnly;
  const receipt = {
    id: sale.id,
    folio: sale.folio,
    status: sale.status,
    savedAt: sale.serverTs ? new Date(sale.serverTs).toLocaleString('es') : '',
    clientName: sale.clientName,
    lines: sale.items.map((item) => ({ ...item, product: item.productName })),
    subtotalCents: sale.subtotalCents,
    discountCents: sale.discountCents,
    totalCents: sale.totalCents,
  };
  const body = $('saleDetailBody');
  body.replaceChildren();
  const folio = sale.folio == null ? 'Pendiente de sincronizar' : `Folio ${sale.folio}`;
  body.append(el('p', 'muted', [folio, receipt.savedAt].filter(Boolean).join(' · ')));
  if (sale.clientName) body.append(el('p', 'muted', `Cliente: ${sale.clientName}`));
  if (sale.status === 'voided') {
    body.append(el('p', 'void-reason', readOnly ? 'Venta anulada' : `ANULADA: ${sale.voidReason || 'sin motivo'}`));
  }
  body.append(el('hr', 'receipt-sep'));
  renderReceiptProducts(body, receipt.lines);
  body.append(el('hr', 'receipt-sep'));
  const sub = el('div', 'receipt-line');
  sub.append(el('span', null, 'Subtotal'), el('span', null, D.formatUSD(sale.subtotalCents)));
  body.append(sub);
  if (sale.discountCents > 0) {
    const disc = el('div', 'receipt-line');
    disc.append(el('span', null, 'Descuento'), el('span', null, `−${D.formatUSD(sale.discountCents)}`));
    body.append(disc);
  }
  const total = el('div', 'receipt-line receipt-total');
  total.append(el('span', null, 'TOTAL'), el('span', null, D.formatUSD(sale.totalCents)));
  body.append(total);
  for (const change of readOnly ? [] : sale.corrections || []) {
    body.append(el('p', 'muted', `Corrección ${change.revision} · ${new Date(change.correctedAt).toLocaleString('es')}`));
    body.append(el('p', 'muted', `Antes: ${D.formatUSD(change.before.totalCents)} · Después: ${D.formatUSD(change.after.totalCents)}`));
  }
  $('saleDetailEditBtn').hidden = readOnly || sale.status !== 'active' || !state.admin.csrf || Boolean(state.correction);
  showSaleDetailStatus(null);
  $('saleDetailDialog').showModal();
  prepareSavedReceiptShare(receipt);
}

function showSaleDetailStatus(message, type = 'saving') {
  const node = $('saleDetailStatus');
  node.hidden = !message;
  node.className = `status-text ${type}`;
  node.textContent = message || '';
}

async function prepareSavedReceiptShare(receipt) {
  const preview = { receipt, file: null };
  saleDetailShare = preview;
  const button = $('saleDetailShareBtn');
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  try {
    const { file } = await createReceiptPngFile(receipt);
    preview.file = file;
  } catch (error) {
    console.error('No se pudo preparar la imagen del comprobante guardado:', error);
  } finally {
    if (saleDetailShare === preview) {
      button.disabled = false;
      button.removeAttribute('aria-busy');
    }
  }
}

async function shareSavedReceipt(event) {
  const preview = saleDetailShare;
  const button = event.currentTarget;
  if (!preview || button.disabled) return;
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  try {
    await shareReceipt(preview.receipt, preview.file, (message, type) => {
      if (saleDetailShare === preview) showSaleDetailStatus(message, type);
    });
  } finally {
    if (saleDetailShare === preview) {
      button.disabled = false;
      button.removeAttribute('aria-busy');
    }
  }
}

async function reprintFromDetail(event) {
  const receipt = saleDetailShare?.receipt;
  if (!receipt) return;
  showSaleDetailStatus('Conectando con la impresora… Por favor espera.', 'saving');
  const ticketData = {
    ...receipt,
    title: receipt.folio == null ? 'Ticket pendiente' : `Folio ${receipt.folio}`,
    lines: receipt.lines.map((line) => ({
      ...line,
      lineTotalCents: D.computeLineTotal(line.unitPriceCents, line.quantity),
    })),
    date: receipt.savedAt,
  };
  const result = await runPrintWithSafety({
    key: printKey('sale', receipt.id),
    button: event?.currentTarget || $('saleDetailReprintBtn'),
    status: showSaleDetailStatus,
    print: () => Printer.printReceipt(ticketData),
  });
  if (result.canceled) return;
  if (result.ok) {
    showSaleDetailStatus('Ticket reimpreso correctamente.', 'success');
  } else {
    showSaleDetailStatus(`No se pudo imprimir. Revisa la impresora e intenta de nuevo. Detalle: ${result.reason}`, 'failure');
  }
}

// ---- Editor de catálogo y precios ----

/** Modelo editable en memoria: [{name, sizes:[{size, priceCents, priceInput}]}] */
let priceEditor = [];
const selectedNewProductSizes = new Map();
const LETTER_SIZES = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', 'Otro'];

function sizeSelectionKey(size) {
  return `${typeof size}:${String(size).toLocaleLowerCase('es')}`;
}

async function loadCatalogEditor() {
  showCatalogStatus('Cargando catálogo…', 'saving');
  const res = await Api.fetchCatalog();
  if (!res.ok) {
    showCatalogStatus('No se pudo cargar el catálogo. Revisa la conexión e intenta de nuevo.', 'failure');
    return;
  }
  priceEditor = D.priceEditorFromCatalog(res.data.catalog);
  renderCatalogEditor();
  showCatalogStatus(null);
  showError('catalogError', null);
}

function renderCatalogEditor() {
  const container = $('catalogEditor');
  container.replaceChildren();
  for (const product of priceEditor) {
    const card = el('div', 'price-card');
    card.dataset.productName = product.name;

    // Cabecera con título y acciones (Renombrar y Borrar producto)
    const header = el('div', 'price-card-header');
    const title = el('h4', 'price-card-title', product.name);
    const actions = el('div', 'price-card-actions');

    const renameBtn = el('button', 'btn btn-small btn-rename-product', 'Renombrar');
    renameBtn.prepend(iconEl('edit'));
    renameBtn.type = 'button';
    renameBtn.setAttribute('aria-label', `Renombrar producto ${product.name}`);
    renameBtn.addEventListener('click', () => {
      const newName = window.prompt(`Nuevo nombre para "${product.name}":`, product.name);
      if (newName === null) return;
      const res = D.renameProductInEditor(priceEditor, product.name, newName);
      if (!res.ok) {
        alert(`${res.reason}`);
        return;
      }
      priceEditor = res.editor;
      renderCatalogEditor();
      showCatalogStatus('Hay cambios sin guardar.', 'saving');
    });

    const delProdBtn = el('button', 'btn btn-small btn-danger-soft btn-delete-product', 'Borrar');
    delProdBtn.prepend(iconEl('trash'));
    delProdBtn.type = 'button';
    delProdBtn.setAttribute('aria-label', `Eliminar producto ${product.name}`);
    delProdBtn.addEventListener('click', () => {
      if (!window.confirm(`¿Eliminar el producto "${product.name}" y todas sus tallas del catálogo?`)) return;
      const res = D.deleteProductFromEditor(priceEditor, product.name);
      if (!res.ok) {
        alert(`${res.reason}`);
        return;
      }
      priceEditor = res.editor;
      renderCatalogEditor();
      showCatalogStatus('Hay cambios sin guardar.', 'saving');
    });

    actions.append(renameBtn, delProdBtn);
    header.append(title, actions);
    card.append(header);

    // Lista de tallas con input de precio y botón para borrar talla
    const rows = el('div', 'price-rows');
    for (const size of product.sizes) {
      const row = el('div', 'price-row');
      const label = el('label', null, `Talla ${size.size}`);
      const group = el('div', 'price-input-group');

      const input = document.createElement('input');
      input.type = 'text';
      input.inputMode = 'decimal';
      input.value = size.priceInput;
      input.placeholder = '0.00';
      input.setAttribute('aria-label', `Precio talla ${size.size} de ${product.name}`);
      input.addEventListener('focus', function () { this.select(); });
      input.addEventListener('input', () => {
        size.priceInput = input.value;
        showCatalogStatus('Hay cambios sin guardar.', 'saving');
      });

      const delSizeBtn = el('button', 'btn-delete-size', '✕');
      delSizeBtn.type = 'button';
      delSizeBtn.setAttribute('aria-label', `Quitar talla ${size.size} de ${product.name}`);
      delSizeBtn.title = 'Eliminar esta talla';
      delSizeBtn.addEventListener('click', () => {
        const res = D.deleteSizeFromProduct(priceEditor, product.name, size.size);
        if (!res.ok) {
          alert(`${res.reason}`);
          return;
        }
        priceEditor = res.editor;
        renderCatalogEditor();
        showCatalogStatus('Hay cambios sin guardar.', 'saving');
      });

      group.append(input, delSizeBtn);
      row.append(label, group);
      rows.append(row);
    }
    card.append(rows);

    // Pie de tarjeta para agregar una talla individual a este producto
    const footer = el('div', 'price-card-footer');
    const addSizeBtn = el('button', 'btn btn-small btn-add-size', '+ Talla');
    addSizeBtn.type = 'button';
    addSizeBtn.setAttribute('aria-label', `Agregar talla a ${product.name}`);
    addSizeBtn.addEventListener('click', () => {
      const raw = window.prompt(`Nueva talla para "${product.name}" (ej: 16, M, 22 o 4XL):`);
      if (raw === null) return;
      const res = D.addSizeToProduct(priceEditor, product.name, raw);
      if (!res.ok) {
        alert(`${res.reason}`);
        return;
      }
      priceEditor = res.editor;
      renderCatalogEditor();
      showCatalogStatus('Hay cambios sin guardar.', 'saving');
    });
    footer.append(addSizeBtn);
    card.append(footer);

    container.append(card);
  }
}

function updateSelectedSizesText() {
  const sizes = [...selectedNewProductSizes.values()];
  $('selectedSizesText').textContent = sizes.length
    ? `Tallas seleccionadas: ${sizes.join(', ')}`
    : 'Ninguna talla seleccionada.';
}

function toggleNewProductSize(size, button) {
  const key = sizeSelectionKey(size);
  if (selectedNewProductSizes.has(key)) selectedNewProductSizes.delete(key);
  else selectedNewProductSizes.set(key, size);
  const selected = selectedNewProductSizes.has(key);
  button.classList.toggle('selected', selected);
  button.setAttribute('aria-pressed', String(selected));
  updateSelectedSizesText();
}

function renderSizeOption(containerId, sizes) {
  const container = $(containerId);
  container.replaceChildren();
  for (const size of sizes) {
    const button = el('button', 'btn btn-small', String(size));
    button.type = 'button';
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => toggleNewProductSize(size, button));
    container.append(button);
  }
}

function openProductDialog() {
  selectedNewProductSizes.clear();
  $('productNameInput').value = '';
  $('customSizeInput').value = '';
  showError('productDialogError', null);
  renderSizeOption('newProductSizeOptions', Array.from({ length: 20 }, (_, i) => i + 1));
  renderSizeOption('newProductLetterSizes', LETTER_SIZES);
  updateSelectedSizesText();
  $('productDialog').showModal();
  $('productNameInput').focus();
}

function addCustomProductSize() {
  const raw = $('customSizeInput').value;
  const size = D.normalizeSizeInput(raw);
  if (size === null) {
    showError('productDialogError', 'Escribe una talla válida (por ejemplo: 22 o 4XL).');
    return;
  }
  selectedNewProductSizes.set(sizeSelectionKey(size), size);
  $('customSizeInput').value = '';
  showError('productDialogError', null);
  updateSelectedSizesText();
}

function createNewProduct() {
  const created = D.createProductEditor(
    $('productNameInput').value,
    [...selectedNewProductSizes.values()],
    priceEditor
  );
  if (!created.ok) {
    showError('productDialogError', created.reason);
    return;
  }
  priceEditor.push(created.product);
  renderCatalogEditor();
  $('productDialog').close();
  showCatalogStatus(`Producto “${created.product.name}” agregado. Completa sus precios y pulsa Guardar cambios.`, 'saving');
  const cards = $('catalogEditor').querySelectorAll('.price-card');
  cards[cards.length - 1]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

async function saveCatalog() {
  showError('catalogError', null);
  const converted = D.priceEditorToCatalog(priceEditor);
  if (!converted.ok) {
    showCatalogStatus(converted.reason, 'failure');
    return;
  }

  const saveButton = $('catalogSaveBtn');
  saveButton.disabled = true;
  saveButton.textContent = 'Guardando…';
  showCatalogStatus('Guardando cambios en el servidor…', 'saving');

  const res = await Api.adminPutCatalog(state.admin.csrf, converted.catalog);
  if (res.ok && Array.isArray(res.data?.catalog)) {
    priceEditor = D.priceEditorFromCatalog(res.data.catalog);
    state.catalog = D.orderCatalogSizes(res.data.catalog);
    S.saveCatalog(state.catalog);
    renderCatalogEditor();
    renderCatalog();
    showCatalogStatus('Catálogo actualizado correctamente. Los nuevos precios y productos ya están disponibles en ventas.', 'success');
  } else {
    if (res.status === 401) {
      requireAdminLogin('La sesión terminó antes de guardar. Tus cambios no se enviaron; inicia sesión y vuelve a introducirlos.');
    } else {
      showCatalogStatus(`No se guardaron los cambios: ${res.error.message}`, 'failure');
    }
  }

  saveButton.disabled = false;
  saveButton.textContent = 'Guardar cambios';
}

async function loadAudit() {
  const res = await Api.adminAudit(state.admin.csrf);
  const list = $('auditList');
  list.replaceChildren();
  if (!res.ok) {
    list.append(el('li', 'admin-item', 'No se pudo cargar la auditoría.'));
    return;
  }
  for (const entry of res.data.entries) {
    const li = el('li', 'admin-item');
    const head = el('div', 'admin-item-head');
    head.append(el('span', null, entry.action), el('span', null, new Date(entry.ts).toLocaleString('es')));
    li.append(head);
    const sub = el('div', 'admin-item-sub');
    sub.textContent = `${entry.actor || ''}${entry.detail ? ' — ' + JSON.stringify(entry.detail) : ''}`.trim();
    li.append(sub);
    list.append(li);
  }
}

// ---------------- Gestión de Encargos y Clientes ----------------

function enterEncargoMode(activeEncargo = null) {
  state.encargoMode = true;
  if (activeEncargo) {
    state.activeEncargoId = activeEncargo.id;
    $('clientInput').value = activeEncargo.clientName || '';
    clearClientSelectionStatus();
    $('encargoNotesInput').value = activeEncargo.notes || '';
  } else {
    state.activeEncargoId = null;
  }
  showSaleView();
  renderCart();
  if (!$('clientInput').value) {
    $('clientInput').focus();
  }
}

function exitEncargoMode() {
  state.encargoMode = false;
  state.activeEncargoId = null;
  $('encargoNotesInput').value = '';
  renderCart();
}

async function saveCurrentCartAsEncargo() {
  if (state.cart.length === 0) {
    showError('cartError', 'Agrega al menos una prenda para el encargo.');
    return;
  }
  const clientName = $('clientInput').value.trim();
  if (!clientName) {
    showError('cartError', 'Por favor ingresa o selecciona el nombre del cliente para el encargo.');
    $('clientInput').focus();
    return;
  }
  showError('cartError', null);

  const notes = $('encargoNotesInput').value.trim() || null;
  const payload = {
    id: S.createUuid(),
    clientName,
    notes,
    items: state.cart.map((line) => ({
      productName: line.product,
      size: line.size,
      unitPriceCents: line.unitPriceCents,
      quantity: line.quantity,
    })),
    totalCents: D.computeSubtotal(state.cart),
  };

  let token = S.hasSellerToken() ? S.getSellerToken() : null;
  let res = await Api.postEncargo(payload, token);
  if (!res.ok && res.error && res.error.code === 'seller_token_required') {
    token = askSellerToken();
    if (!token) return;
    res = await Api.postEncargo(payload, token);
  }

  if (!res.ok) {
    showError('cartError', res.error?.message || 'No se pudo guardar el encargo en el servidor.');
    return;
  }

  // Guardado exitoso: registrar cliente
  S.rememberClient(clientName);
  if (state.online) Api.postClient(clientName).catch(() => {});
  loadClientsList();

  // Limpiar carrito y estado
  state.cart = [];
  state.discountCents = 0;
  S.clearCart();
  $('clientInput').value = '';
  clearClientSelectionStatus();
  $('encargoNotesInput').value = '';
  exitEncargoMode();
  renderCart();

  const folioText = res.data?.encargo?.folio ? `Folio E-${res.data.encargo.folio}` : 'guardado';
  alert(`Encargo guardado con éxito (${folioText}) para ${clientName}.`);
  showEncargosView();
  switchEncargosSubtab('clients');
}

function switchEncargosSubtab(tabName) {
  state.encargosSubtab = tabName;
  $('tabSummaryBtn').classList.toggle('active', tabName === 'summary');
  $('tabClientsBtn').classList.toggle('active', tabName === 'clients');
  $('tabDeliveredBtn').classList.toggle('active', tabName === 'delivered');

  $('tabSummaryBtn').setAttribute('aria-selected', String(tabName === 'summary'));
  $('tabClientsBtn').setAttribute('aria-selected', String(tabName === 'clients'));
  $('tabDeliveredBtn').setAttribute('aria-selected', String(tabName === 'delivered'));

  $('encargosSummarySection').hidden = tabName !== 'summary';
  $('encargosClientsSection').hidden = tabName !== 'clients';
  $('encargosDeliveredSection').hidden = tabName !== 'delivered';

  const activeBtn = tabName === 'clients' ? $('tabClientsBtn') : tabName === 'delivered' ? $('tabDeliveredBtn') : $('tabSummaryBtn');
  activeBtn?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}

async function loadEncargos({ badgeOnly = false } = {}) {
  const token = S.hasSellerToken() ? S.getSellerToken() : null;
  const pendingPromise = Api.fetchEncargos(token, 'pending');
  const deliveredPromise = badgeOnly ? Promise.resolve(null) : Api.fetchEncargos(token, 'delivered');
  const [pendingRes, deliveredRes] = await Promise.all([pendingPromise, deliveredPromise]);

  if (pendingRes.ok && Array.isArray(pendingRes.data?.encargos)) {
    state.encargos = pendingRes.data.encargos;
  } else {
    state.encargos = [];
  }

  const count = state.encargos.length;
  $('encargosBadge').textContent = String(count);
  $('encargosBadge').hidden = count === 0;
  $('encargosCountText').textContent = String(count);

  if (badgeOnly && $('encargosView').hidden) return;

  const delivered = (deliveredRes?.ok && Array.isArray(deliveredRes.data?.encargos)) ? deliveredRes.data.encargos : [];
  renderEncargosSummary(state.encargos);
  renderEncargosClients(state.encargos);
  renderEncargosDelivered(delivered);
}

function renderEncargosSummary(encargos) {
  const container = $('encargosSummaryContent');
  container.replaceChildren();

  const summary = D.aggregateEncargosByProductAndSize(encargos);
  if (summary.products.length === 0) {
    container.append(el('p', 'muted', 'No hay encargos pendientes en este momento. Los pedidos que tomes en tus rutas aparecerán aquí consolidados por prenda y talla para el taller.'));
    return;
  }

  const headerBox = el('div', 'workshop-summary-header');
  headerBox.append(
    el('div', 'workshop-summary-title', `Total a confeccionar / alistar: ${summary.grandTotalQty} prenda${summary.grandTotalQty === 1 ? '' : 's'}`),
    el('div', 'workshop-summary-sub', `Consolidado de ${encargos.length} pedido${encargos.length === 1 ? '' : 's'} activo${encargos.length === 1 ? '' : 's'}`)
  );
  container.append(headerBox);

  for (const prod of summary.products) {
    const card = el('div', 'encargo-card workshop-card');
    const head = el('div', 'admin-item-head');
    head.append(
      el('strong', null, `${prod.name}`),
      el('span', 'badge badge-primary', `${prod.subtotalQty} prenda${prod.subtotalQty === 1 ? '' : 's'}`)
    );
    card.append(head);

    const grid = el('div', 'workshop-size-grid');
    for (const s of prod.sizes) {
      const chip = el('div', 'workshop-size-chip');
      const sLabel = typeof s.size === 'string' ? `Talla ${s.size}` : `Talla ${s.size}`;
      chip.append(el('span', 'size-label', sLabel), el('span', 'size-qty', `x${s.quantity}`));
      grid.append(chip);
    }
    card.append(grid);
    container.append(card);
  }
}

function renderEncargosClients(encargos) {
  const container = $('encargosClientsList');
  container.replaceChildren();

  if (encargos.length === 0) {
    container.append(el('p', 'muted', 'No hay pedidos pendientes por cliente.'));
    return;
  }

  for (const enc of encargos) {
    const card = el('div', 'encargo-card');
    const head = el('div', 'admin-item-head');
    head.append(
      el('strong', null, `${enc.clientName}`),
      el('span', 'badge', `Folio E-${enc.folio}`)
    );
    card.append(head);

    const meta = el('div', 'encargo-meta');
    const dateStr = enc.serverTs ? new Date(enc.serverTs).toLocaleDateString('es') : '';
    meta.append(el('span', 'muted', dateStr));
    if (enc.notes) meta.append(el('span', 'encargo-note', ` · Nota: ${enc.notes}`));
    card.append(meta);

    const itemsList = el('ul', 'encargo-items-list');
    for (const it of enc.items || []) {
      const li = el('li', 'encargo-item-row');
      const sLabel = typeof it.size === 'string' ? `Talla ${it.size}` : `Talla ${it.size}`;
      li.append(
        el('span', null, `${it.productName} · ${sLabel} (${it.quantity} pza${it.quantity === 1 ? '' : 's'})`),
        el('span', 'muted', D.formatUSD(D.computeLineTotal(it.unitPriceCents, it.quantity)))
      );
      itemsList.append(li);
    }
    card.append(itemsList);

    const totalRow = el('div', 'encargo-total-row');
    totalRow.append(el('span', null, 'Total estimado: '), el('strong', null, D.formatUSD(enc.totalCents)));
    card.append(totalRow);

    const actions = el('div', 'encargo-actions');
    const convertBtn = el('button', 'btn btn-primary btn-small', 'Convertir a Venta');
    convertBtn.prepend(iconEl('cart'));
    convertBtn.addEventListener('click', () => convertEncargoToSale(enc));

    const printBtn = el('button', 'btn btn-small', 'Ticket');
    printBtn.prepend(iconEl('printer'));
    printBtn.addEventListener('click', () => printSingleEncargoTicket(enc, printBtn));

    const cancelBtn = el('button', 'btn btn-small btn-danger-soft', '✕ Cancelar');
    cancelBtn.addEventListener('click', () => cancelEncargoAction(enc));

    actions.append(convertBtn, printBtn, cancelBtn);
    card.append(actions);
    container.append(card);
  }
}

function convertEncargoToSale(encargo) {
  if (state.cart.length > 0) {
    if (!window.confirm('Tu carrito actual tiene prendas. ¿Deseas reemplazarlas con las prendas de este encargo?')) {
      return;
    }
  }

  state.cart = (encargo.items || []).map((it) => ({
    product: it.productName,
    size: it.size,
    quantity: it.quantity,
    unitPriceCents: it.unitPriceCents,
  }));
  S.saveCart(state.cart);
  state.discountCents = 0;
  state.activeEncargoId = encargo.id;
  state.encargoMode = true;

  $('clientInput').value = encargo.clientName || '';
  clearClientSelectionStatus();
  $('encargoNotesInput').value = encargo.notes || '';

  showSaleView();
  renderCart();
}

async function printSingleEncargoTicket(encargo, button = null) {
  const res = await runPrintWithSafety({
    key: printKey('encargo', encargo.id),
    button,
    print: () => Printer.printSingleEncargo(encargo),
  });
  if (res.canceled) return;
  if (res.ok) {
    alert('Ticket de encargo impreso correctamente.');
  } else {
    alert(`No se pudo imprimir. Revisa la impresora e intenta de nuevo. Detalle: ${res.reason}`);
  }
}

async function cancelEncargoAction(encargo) {
  if (!window.confirm(`¿Deseas cancelar el encargo E-${encargo.folio} de ${encargo.clientName}?`)) {
    return;
  }
  const token = S.hasSellerToken() ? S.getSellerToken() : null;
  const res = await Api.cancelEncargo(encargo.id, token);
  if (res.ok) {
    await loadEncargos();
  } else {
    alert(`No se pudo cancelar: ${res.error?.message || 'Error del servidor'}`);
  }
}

function renderEncargosDelivered(deliveredEncargos) {
  const container = $('encargosDeliveredList');
  container.replaceChildren();

  if (!deliveredEncargos || deliveredEncargos.length === 0) {
    container.append(el('p', 'muted', 'No hay historial de encargos entregados recientemente.'));
    return;
  }

  for (const enc of deliveredEncargos) {
    const card = el('div', 'encargo-card delivered');
    const head = el('div', 'admin-item-head');
    head.append(
      el('strong', null, `${enc.clientName}`),
      el('span', 'badge badge-success', 'Entregado')
    );
    card.append(head);

    const meta = el('div', 'encargo-meta');
    const delDate = enc.deliveredAt ? new Date(enc.deliveredAt).toLocaleString('es') : '';
    meta.append(el('span', 'muted', `Entregado: ${delDate} · Folio E-${enc.folio}`));
    card.append(meta);

    const totalRow = el('div', 'encargo-total-row');
    const countItems = (enc.items || []).reduce((sum, it) => sum + (it.quantity || 1), 0);
    totalRow.append(
      el('span', null, `${countItems} prenda${countItems === 1 ? '' : 's'}`),
      el('strong', null, D.formatUSD(enc.totalCents))
    );
    card.append(totalRow);
    container.append(card);
  }
}

async function printEncargosSummaryTicketAction(event) {
  if (!state.encargos || state.encargos.length === 0) {
    alert('No hay encargos activos para imprimir.');
    return;
  }
  const summary = D.aggregateEncargosByProductAndSize(state.encargos);
  const summaryKey = `workshop:${state.encargos.map((enc) => enc.id).sort().join(',')}`;
  const res = await runPrintWithSafety({
    key: summaryKey,
    button: event?.currentTarget || $('printEncargosSummaryBtn'),
    print: () => Printer.printEncargosTicket({
      encargos: state.encargos,
      summary,
      date: new Date().toLocaleDateString('es'),
    }),
  });
  if (res.canceled) return;
  if (res.ok) {
    alert('Ticket de taller impreso correctamente.');
  } else {
    alert(`No se pudo imprimir. Revisa la impresora e intenta de nuevo. Detalle: ${res.reason}`);
  }
}

// ---------------- Directorio y selector de clientes ----------------

function getCustomerProfile(name) {
  const key = String(name).trim().toLocaleLowerCase('es');
  return state.clientProfiles.find((p) => typeof p?.name === 'string' && p.name.toLocaleLowerCase('es') === key) || null;
}

function renderClientState() {
  if (state.customerSuggestionsEngaged) renderInlineCustomerSuggestions();
  if (!$('customersView').hidden) renderCustomersList();
}

/**
 * Descarga la bandeja de clientes creados sin conexión: POST /api/clients por
 * cada uno. Un solo vuelo (flag) para no solaparse con sí misma; cada éxito o
 * error definitivo (4xx) la vacía, y un fallo de red o del servidor (5xx)
 * conserva el elemento para reintentarlo más tarde. Sin red no genera bucle:
 * sale tras el primer intento fallido.
 */
let flushingClients = false;
async function flushPendingClients() {
  if (flushingClients) return;
  flushingClients = true;
  try {
    const pending = S.listPendingClients();
    if (!pending.length) return;
    let processed = false;
    for (const profile of pending) {
      try {
        const res = await Api.postClient(profile.name, profile);
        const outcome = pendingClientSyncOutcome(res);
        if (outcome === 'synced' || outcome === 'discard') {
          S.removePendingClient(profile.name);
          processed = true;
        } else {
          break; // sin conexión o error 5xx: la bandeja queda intacta para el próximo intento
        }
      } catch {
        break; // error inesperado de red: reintentar más tarde
      }
    }
    if (!processed) return;
    state.clientProfiles = S.loadClientProfiles();
    state.clients = S.loadClients();
    renderClientState();
    // Refrescar solo perfiles (GET), nunca re-disparar syncAll ni la bandeja.
    await refreshClientProfilesFromServer();
  } finally {
    flushingClients = false;
  }
}

/**
 * Consulta GET /api/clients/profiles y fusiona el resultado en caché/UI. No
 * llama a syncAll ni a flushPendingClients: es una lectura sin efectos de cola.
 */
async function refreshClientProfilesFromServer() {
  try {
    const res = await Api.fetchClientProfiles();
    if (!res.ok || !Array.isArray(res.data?.clients)) return;
    const serverProfiles = res.data.clients.filter((p) => p && typeof p.name === 'string' && p.name.trim());
    if (!serverProfiles.length) return;
    // El orden del servidor (más recientes primero) manda; los perfiles solo
    // locales y los nombres legacy de cm_clients van después, sin duplicados.
    const merged = [];
    const seen = new Set();
    for (const profile of serverProfiles) {
      const key = profile.name.toLocaleLowerCase('es');
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(profile);
    }
    for (const local of [...S.loadClientProfiles(), ...S.loadClients().filter((n) => typeof n === 'string').map((name) => ({ name }))]) {
      const clean = typeof local?.name === 'string' ? local.name.trim() : '';
      if (!clean) continue;
      const key = clean.toLocaleLowerCase('es');
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(local.name ? { ...local, name: clean } : { name: clean });
    }
    S.saveClientProfiles(merged);
    S.saveClients(merged.map((p) => p.name));
    state.clientProfiles = S.loadClientProfiles();
    state.clients = S.loadClients();
    renderClientState();
  } catch {
    /* offline: se conserva el estado local */
  }
}

async function loadClientsList() {
  // Estado local inmediato: nunca se bloquea la UI esperando la red.
  state.clientProfiles = S.loadClientProfiles();
  state.clients = S.loadClients();
  renderClientState();
  await refreshClientProfilesFromServer();
}

function openClientPicker() {
  const searchInput = $('clientPickerSearch');
  searchInput.value = $('clientInput').value || '';
  renderClientChips(searchInput.value);
  $('clientPickerDialog').showModal();
  searchInput.focus();
}

function hideInlineCustomerSuggestions() {
  state.customerSuggestionsEngaged = false;
  $('inlineClientSuggestions').hidden = true;
  $('clientInput').setAttribute('aria-expanded', 'false');
}

function renderInlineCustomerSuggestions() {
  const input = $('clientInput');
  const container = $('inlineClientSuggestions');
  const matches = filterCustomerSuggestions(state.clients, input.value);
  container.replaceChildren();
  if (!shouldShowCustomerSuggestions({ engaged: state.customerSuggestionsEngaged, matches })) {
    container.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    return;
  }
  for (const name of matches) {
    const button = el('button', 'inline-client-suggestion', name);
    button.type = 'button';
    button.addEventListener('pointerdown', (event) => event.preventDefault());
    button.addEventListener('click', () => chooseCustomer(name));
    container.append(button);
  }
  container.hidden = false;
  input.setAttribute('aria-expanded', 'true');
}

function showInlineCustomerSuggestions() {
  state.customerSuggestionsEngaged = true;
  renderInlineCustomerSuggestions();
}

function chooseCustomer(name) {
  const selected = applySelectedCustomer({
    name,
    input: $('clientInput'),
    dialog: $('clientPickerDialog'),
    suggestions: $('inlineClientSuggestions'),
    status: $('clientSelectionStatus'),
  });
  if (!selected) return;
  state.customerSuggestionsEngaged = false;
  $('clientInput').setAttribute('aria-expanded', 'false');
  S.rememberClient(name);
  state.clients = S.loadClients();
  loadClientsList();
  $('finishBtn').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function renderClientChips(filterText = '') {
  const container = $('clientChipsList');
  container.replaceChildren();

  const matched = filterCustomerSuggestions(state.clients, filterText, 8);

  if (matched.length === 0) {
    container.append(el('p', 'muted', 'No hay clientes guardados que coincidan. Escribe el nombre arriba para usarlo.'));
    return;
  }

  for (const name of matched) {
    const chip = el('button', 'client-chip', name);
    chip.type = 'button';
    chip.addEventListener('click', () => chooseCustomer(name));
    container.append(chip);
  }
}

function renderCustomersList() {
  const list = $('customersList');
  list.replaceChildren();
  const query = $('customerSearchInput').value.trim();
  let matches;
  if (query) {
    // Nombres con tolerancia a tipeos + coincidencias por perfil
    // (teléfono/correo/dirección/notas, sin distinguir mayúsculas).
    const matched = new Set(filterCustomerSuggestions(state.clients, query, state.clients.length || 1).map((n) => n.toLocaleLowerCase('es')));
    const needle = query.toLocaleLowerCase('es');
    for (const profile of state.clientProfiles) {
      if (typeof profile?.name !== 'string') continue;
      const key = profile.name.toLocaleLowerCase('es');
      if (matched.has(key)) continue;
      const profileHit = ['phone', 'email', 'address', 'notes']
        .some((field) => typeof profile[field] === 'string' && profile[field].toLocaleLowerCase('es').includes(needle));
      if (profileHit) matched.add(key);
    }
    matches = state.clients.filter((name) => matched.has(name.toLocaleLowerCase('es')));
  } else {
    matches = state.clients;
  }
  // Si el cliente en edición desapareció del directorio, cancelar la edición
  // (el filtro de búsqueda solo oculta la fila, no la descarta).
  if (state.customerEditName && !state.clients.some((name) => name === state.customerEditName)) {
    state.customerEditName = null;
  }
  if (!matches.length) {
    list.append(el('li', 'muted', 'No hay clientes guardados que coincidan.'));
    return;
  }
  const frag = document.createDocumentFragment();
  for (const name of matches) {
    if (state.customerEditName === name) {
      frag.append(renderCustomerEditRow(name));
    } else {
      frag.append(renderCustomerDisplayRow(name));
    }
  }
  list.append(frag);
}

function renderCustomerDisplayRow(name) {
  const item = el('li', 'customer-list-item');
  const info = el('div', 'customer-info');
  info.append(el('span', 'customer-name', name));
  const summary = formatClientProfileSummary(getCustomerProfile(name));
  if (summary) info.append(el('span', 'customer-profile-summary', summary));
  const actions = el('div', 'customer-actions');
  const historyBtn = el('button', 'btn btn-small', 'Historial');
  historyBtn.type = 'button';
  historyBtn.setAttribute('aria-label', `Ver historial de ${name}`);
  historyBtn.addEventListener('click', () => openClientHistory(name));
  const editBtn = el('button', 'btn btn-small', 'Editar');
  editBtn.type = 'button';
  editBtn.setAttribute('aria-label', `Editar ${name}`);
  editBtn.addEventListener('click', () => startCustomerEdit(name));
  const deleteBtn = el('button', 'btn btn-small btn-danger-soft', 'Borrar');
  deleteBtn.type = 'button';
  deleteBtn.setAttribute('aria-label', `Borrar ${name}`);
  deleteBtn.addEventListener('click', () => deleteCustomer(name, deleteBtn, editBtn));
  actions.append(historyBtn, editBtn, deleteBtn);
  item.append(info, actions);
  return item;
}

const CUSTOMER_EDIT_FIELDS = [
  ['phone', 'Teléfono', 40],
  ['email', 'Correo', 120],
  ['address', 'Dirección', 200],
  ['notes', 'Notas', 500],
];

function renderCustomerEditRow(name) {
  const item = el('li', 'customer-list-item customer-list-item-editing');
  const profile = getCustomerProfile(name) || {};
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'customer-name-input';
  input.value = name;
  input.maxLength = 100;
  input.setAttribute('aria-label', `Renombrar ${name}`);
  const profileInputs = {};
  const fields = el('div', 'customer-edit-fields');
  for (const [field, label, maxLength] of CUSTOMER_EDIT_FIELDS) {
    const fieldLabel = el('label', 'customer-edit-field', label);
    const profileInput = document.createElement('input');
    profileInput.type = 'text';
    profileInput.className = 'customer-profile-input';
    profileInput.maxLength = maxLength;
    profileInput.value = typeof profile[field] === 'string' ? profile[field] : '';
    profileInput.setAttribute('aria-label', `${label} de ${name}`);
    profileInput.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        cancelCustomerEdit();
      }
    });
    profileInputs[field] = profileInput;
    fieldLabel.append(profileInput);
    fields.append(fieldLabel);
  }
  const actions = el('div', 'customer-actions');
  const saveBtn = el('button', 'btn btn-small btn-primary', 'Guardar');
  saveBtn.type = 'button';
  const cancelBtn = el('button', 'btn btn-small', 'Cancelar');
  cancelBtn.type = 'button';
  saveBtn.addEventListener('click', () => commitCustomerEdit({
    name: input.value, phone: profileInputs.phone.value, email: profileInputs.email.value,
    address: profileInputs.address.value, notes: profileInputs.notes.value,
  }, saveBtn, cancelBtn));
  cancelBtn.addEventListener('click', cancelCustomerEdit);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      commitCustomerEdit({
        name: input.value, phone: profileInputs.phone.value, email: profileInputs.email.value,
        address: profileInputs.address.value, notes: profileInputs.notes.value,
      }, saveBtn, cancelBtn);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancelCustomerEdit();
    }
  });
  actions.append(saveBtn, cancelBtn);
  item.append(input, fields, actions);
  return item;
}

function startCustomerEdit(name) {
  state.customerEditName = name;
  renderCustomersList();
  const input = document.querySelector('#customersList .customer-name-input');
  if (input) input.focus();
}

function cancelCustomerEdit() {
  state.customerEditName = null;
  renderCustomersList();
}

async function commitCustomerEdit(rawInputs, saveBtn, cancelBtn) {
  const oldName = state.customerEditName;
  if (typeof oldName !== 'string') return;
  const inputs = rawInputs && typeof rawInputs === 'object' ? rawInputs : { name: rawInputs };
  const newName = String(inputs.name ?? '').trim();
  if (!newName || newName.length > 100) {
    showCustomerStatus('Escribí un nombre de hasta 100 caracteres.', 'failure');
    return;
  }
  const validated = normalizeClientProfile({
    phone: inputs.phone, email: inputs.email, address: inputs.address, notes: inputs.notes,
  });
  if (!validated.ok) {
    showCustomerStatus(validated.reason, 'failure');
    return;
  }
  // Solo se envían campos no vacíos; un campo se envía vacío únicamente si el
  // caché local ya tenía valor (borrado explícito), para no limpiar en el
  // servidor un perfil que este dispositivo no conoce.
  const cached = getCustomerProfile(oldName) || {};
  const profileToSend = {};
  let profileChanged = false;
  for (const field of ['phone', 'email', 'address', 'notes']) {
    const value = validated.profile[field];
    const cachedValue = typeof cached[field] === 'string' ? cached[field] : '';
    if (value !== cachedValue) profileChanged = true;
    if (value || cachedValue) profileToSend[field] = value;
  }
  if (newName === oldName && !profileChanged) {
    // Sin cambios de nombre ni de perfil: cerrar la edición sin pedir nada.
    state.customerEditName = null;
    renderCustomersList();
    return;
  }
  // Un cliente creado sin conexión aún vive en la bandeja local y no en el
  // servidor: editar su perfil/nombre actualiza la entrada pendiente en vez de
  // llamar a PUT (que respondería 404 y podría resucitarlo después).
  if (S.hasPendingClient(oldName)) {
    const collisionNames = [
      ...state.clients,
      ...state.clientProfiles.map((p) => p.name),
      ...S.listPendingClients().map((p) => p.name),
    ];
    if (hasClientNameCollision(collisionNames, oldName, newName)) {
      showCustomerStatus(`Ya hay un cliente guardado con el nombre "${newName}". Si es un duplicado, borrá ese cliente en vez de renombrar.`, 'failure');
      return;
    }
    const fullProfile = validated.profile;
    S.renameClient(oldName, newName);
    S.renameClientProfile(oldName, newName);
    S.rememberClientProfile({ name: newName, ...fullProfile });
    S.removePendingClient(oldName);
    S.queuePendingClient({ name: newName, ...fullProfile });
    state.customerEditName = null;
    state.clientProfiles = S.loadClientProfiles();
    state.clients = S.loadClients();
    renderCustomersList();
    showCustomerStatus('Cambios guardados; se sincronizarán con el servidor automáticamente.', 'success');
    flushPendingClients();
    return;
  }
  saveBtn.disabled = true;
  cancelBtn.disabled = true;
  try {
    const res = await Api.putClient(oldName, newName, profileToSend);
    if (!res.ok) {
      if (res.networkError) {
        showCustomerStatus('Necesitás conexión para editar clientes. Probá de nuevo cuando haya internet.', 'failure');
      } else if (res.status === 409) {
        showCustomerStatus(`Ya hay un cliente guardado con el nombre "${newName}". Si es un duplicado, borrá ese cliente en vez de renombrar.`, 'failure');
      } else if (res.status === 404) {
        S.forgetClient(oldName);
        state.customerEditName = null;
        state.clients = S.loadClients();
        renderCustomersList();
        showCustomerStatus('Ese cliente ya no estaba en la lista; lo quité de este dispositivo.', 'failure');
        S.forgetClientProfile(oldName);
      } else {
        showCustomerStatus(res.error?.message || 'No se pudo renombrar el cliente.', 'failure');
      }
      return;
    }
    const finalName = res.data?.name || newName;
    S.renameClient(oldName, finalName);
    S.renameClientProfile(oldName, finalName);
    S.rememberClientProfile({ name: finalName, ...profileToSend });
    state.customerEditName = null;
    state.clientProfiles = S.loadClientProfiles();
    state.clients = S.loadClients();
    renderCustomersList();
    showCustomerStatus('Cliente actualizado.', 'success');
    loadClientsList();
  } catch {
    showCustomerStatus('No se pudo renombrar el cliente.', 'failure');
  } finally {
    saveBtn.disabled = false;
    cancelBtn.disabled = false;
  }
}

async function deleteCustomer(name, deleteBtn, editBtn) {
  const confirmed = confirm(`¿Borrar a "${name}" del directorio? Las ventas y encargos ya registrados con ese nombre lo conservan tal cual.`);
  if (!confirmed) return;
  deleteBtn.disabled = true;
  editBtn.disabled = true;
  try {
    const res = await Api.deleteClient(name);
    if (!res.ok) {
      if (res.networkError) {
        showCustomerStatus('Necesitás conexión para borrar clientes. Probá de nuevo cuando haya internet.', 'failure');
      } else if (res.status === 404) {
        S.forgetClient(name);
        if (state.customerEditName === name) state.customerEditName = null;
        state.clients = S.loadClients();
        renderCustomersList();
        showCustomerStatus('Ese cliente ya no estaba en la lista; lo quité de este dispositivo.', 'failure');
        S.forgetClientProfile(name);
        S.removePendingClient(name);
      } else {
        showCustomerStatus(res.error?.message || 'No se pudo borrar el cliente.', 'failure');
      }
      return;
    }
    S.forgetClient(name);
    S.forgetClientProfile(name);
    S.removePendingClient(name);
    if (state.customerEditName === name) state.customerEditName = null;
    state.clientProfiles = S.loadClientProfiles();
    state.clients = S.loadClients();
    renderCustomersList();
    showCustomerStatus('Cliente borrado.', 'success');
    loadClientsList();
  } catch {
    showCustomerStatus('No se pudo borrar el cliente.', 'failure');
  } finally {
    deleteBtn.disabled = false;
    editBtn.disabled = false;
  }
}

async function createCustomer(event) {
  event.preventDefault();
  const name = $('customerNameInput').value.trim();
  if (!name || name.length > 100) {
    showCustomerStatus('Escribí un nombre de hasta 100 caracteres.', 'failure');
    return;
  }
  const validated = normalizeClientProfile({
    phone: $('customerPhoneInput').value,
    email: $('customerEmailInput').value,
    address: $('customerAddressInput').value,
    notes: $('customerNotesInput').value,
  });
  if (!validated.ok) {
    showCustomerStatus(validated.reason, 'failure');
    return;
  }
  const profile = validated.profile;
  const button = $('createCustomerBtn');
  button.disabled = true;
  try {
    const res = await Api.postClient(name, profile);
    if (!res.ok && !res.networkError) {
      showCustomerStatus(res.error?.message || 'No se pudo guardar el cliente.', 'failure');
      return;
    }
    const savedName = res.ok ? res.data?.name || name : name;
    S.rememberClient(savedName);
    S.rememberClientProfile({ name: savedName, ...profile });
    if (res.networkError) S.queuePendingClient({ name: savedName, ...profile });
    state.clientProfiles = S.loadClientProfiles();
    state.clients = S.loadClients();
    $('customerNameInput').value = '';
    $('customerPhoneInput').value = '';
    $('customerEmailInput').value = '';
    $('customerAddressInput').value = '';
    $('customerNotesInput').value = '';
    $('customerSearchInput').value = '';
    renderCustomersList();
    showCustomerStatus(res.ok ? 'Cliente guardado.' : 'Cliente guardado en este dispositivo. Se sincronizará automáticamente cuando haya conexión.', 'success');
    if (res.ok) loadClientsList();
  } catch {
    showCustomerStatus('No se pudo guardar el cliente.', 'failure');
  } finally {
    button.disabled = false;
  }
}

// ---------------- Historial de ventas por cliente ----------------

let clientHistoryRequest = 0;

function showClientHistoryStatus(message, type = 'saving') {
  const node = $('clientHistoryStatus');
  node.hidden = !message;
  node.className = `status-text ${type}`;
  node.textContent = message || '';
}

function renderClientHistoryProfile(name) {
  const profile = getCustomerProfile(name) || {};
  const parts = [];
  if (typeof profile.phone === 'string' && profile.phone) parts.push(`Teléfono: ${profile.phone}`);
  if (typeof profile.email === 'string' && profile.email) parts.push(`Correo: ${profile.email}`);
  if (typeof profile.address === 'string' && profile.address) parts.push(`Dirección: ${profile.address}`);
  if (typeof profile.notes === 'string' && profile.notes) parts.push(`Notas: ${profile.notes}`);
  $('clientHistoryProfile').textContent = parts.join(' · ') || 'Sin datos de contacto guardados para este cliente.';
}

function renderClientHistorySales(sales) {
  const list = $('clientHistoryList');
  list.replaceChildren();
  const frag = document.createDocumentFragment();
  for (const sale of sales) {
    const button = el('button', 'local-sale-button');
    button.type = 'button';
    const date = sale.serverTs ? new Date(sale.serverTs).toLocaleString('es') : '';
    button.append(
      el('span', 'local-sale-title', `Folio ${sale.folio}`),
      el('span', 'local-sale-meta', sale.status === 'voided' ? `${date} · Anulada` : date),
      el('span', 'local-sale-total', D.formatUSD(sale.totalCents)),
    );
    for (const item of Array.isArray(sale.items) ? sale.items : []) {
      button.append(el('span', 'client-history-item',
        `${item.productName} · Talla ${item.size} · ${item.quantity} × ${D.formatUSD(item.unitPriceCents)}`));
    }
    // Detalle completo en solo lectura (compartir/reimprimir incluidos).
    button.addEventListener('click', () => openSaleDetail(sale, { readOnly: true }));
    frag.append(button);
  }
  list.append(frag);
}

async function loadClientHistory(name) {
  const request = ++clientHistoryRequest;
  const isCurrent = () => request === clientHistoryRequest && $('clientHistoryDialog').open;
  const result = await readSellerSale((token) => Api.fetchClientSales(name, token), isCurrent);
  if (!isCurrent()) return;
  if (!result.ok) {
    showClientHistoryStatus(result.networkError
      ? 'Sin conexión al servidor. Conéctate para consultar el historial de este cliente.'
      : result.error?.message || 'No se pudo cargar el historial del cliente.', 'failure');
    return;
  }
  const sales = Array.isArray(result.data?.sales) ? result.data.sales : [];
  if (!sales.length) {
    $('clientHistoryList').replaceChildren();
    showClientHistoryStatus(`${name.trim()} todavía no tiene ventas registradas.`);
    return;
  }
  showClientHistoryStatus(null);
  // El servidor devuelve las ventas en folio DESC (más recientes primero).
  renderClientHistorySales(sales);
}

async function openClientHistory(name) {
  if (typeof name !== 'string' || !name.trim()) return;
  $('clientHistoryTitle').textContent = `Historial de ${name.trim()}`;
  renderClientHistoryProfile(name);
  $('clientHistoryList').replaceChildren();
  showClientHistoryStatus('Cargando ventas…');
  $('clientHistoryDialog').showModal();
  await loadClientHistory(name);
}

function showCustomerStatus(message, type) {
  const node = $('customerCreateStatus');
  node.hidden = false;
  node.className = `status-text ${type}`;
  node.textContent = message;
}

// ---------------- Carga inicial ----------------

async function loadCatalog() {
  const cached = S.loadCatalog();
  if (cached) {
    state.catalog = D.orderCatalogSizes(cached);
    renderCatalog();
  }
  const res = await Api.fetchCatalog();
  if (res.ok && Array.isArray(res.data?.catalog)) {
    state.catalog = D.orderCatalogSizes(res.data.catalog);
    S.saveCatalog(state.catalog);
    state.online = true;
    renderCatalog();
  } else {
    state.online = false;
    showError('cartError', cached ? null : 'No se pudo cargar el catálogo. Conéctate una vez para guardar los productos en este dispositivo.');
  }
  renderStatus();
}

const THEME_COLORS = Object.freeze({ light: '#f4f1ea', dark: '#161513', eink: '#ffffff' });
const THEME_ORDER = ['light', 'dark', 'eink'];
const THEME_LABELS = Object.freeze({ light: 'Claro', dark: 'Noche', eink: 'E-ink' });
const THEME_SYMBOLS = Object.freeze({ light: '☀️', dark: '🌙', eink: '📄' });

function applyTheme(theme) {
  const selectedTheme = Object.hasOwn(THEME_COLORS, theme) ? theme : 'light';
  const nextTheme = THEME_ORDER[(THEME_ORDER.indexOf(selectedTheme) + 1) % THEME_ORDER.length];
  document.documentElement.dataset.theme = selectedTheme;
  document.documentElement.classList.toggle('eink-mode', selectedTheme === 'eink');
  $('themeButton').textContent = THEME_SYMBOLS[selectedTheme];
  $('themeButton').setAttribute('aria-label', `Tema actual: ${THEME_LABELS[selectedTheme]}. Cambiar a ${THEME_LABELS[nextTheme]}`);
  $('themeStatus').textContent = `Tema activo: ${THEME_LABELS[selectedTheme]}`;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLORS[selectedTheme]);
}

function cycleTheme() {
  const currentTheme = document.documentElement.dataset.theme;
  const nextTheme = THEME_ORDER[(THEME_ORDER.indexOf(currentTheme) + 1) % THEME_ORDER.length];
  applyTheme(nextTheme);
  S.saveTheme(nextTheme);
}

// Instalación PWA: Chrome/Edge disparan beforeinstallprompt cuando la app es
// instalable; Safari iOS no, por eso ahí el botón muestra la instrucción manual.
// Una vez instalada (appinstalled o display-mode standalone) el botón desaparece.
let deferredInstallPrompt = null;
let installPromptDismissed = false;

function isStandaloneDisplay() {
  return window.matchMedia?.('(display-mode: standalone)').matches
    || window.navigator.standalone === true;
}

function isIosLike() {
  const ua = window.navigator.userAgent || '';
  return /iphone|ipad|ipod/i.test(ua)
    || (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1);
}

function updateInstallButton() {
  const btn = $('installAppBtn');
  if (!btn) return;
  if (isStandaloneDisplay()) {
    btn.hidden = true;
    return;
  }
  if (deferredInstallPrompt && !installPromptDismissed) {
    btn.hidden = false;
    btn.textContent = 'Instalar app';
    btn.removeAttribute('aria-describedby');
    return;
  }
  if (!deferredInstallPrompt && isIosLike()) {
    btn.hidden = false;
    btn.textContent = 'Instalar app';
    btn.setAttribute('aria-describedby', 'installHint');
    return;
  }
  btn.hidden = true;
}

async function init() {
  applyTheme(S.loadTheme());

  // Service worker (PWA)
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch((e) => console.error('SW:', e));
  }

  // Instalación PWA
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    updateInstallButton();
  });
  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    updateInstallButton();
  });
  $('installAppBtn')?.addEventListener('click', async () => {
    const hint = $('installHint');
    if (!deferredInstallPrompt) {
      if (hint) {
        hint.hidden = false;
        hint.focus({ preventScroll: true });
      }
      return;
    }
    const promptEvent = deferredInstallPrompt;
    deferredInstallPrompt = null;
    try {
      promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice?.outcome !== 'accepted') installPromptDismissed = true;
    } catch {
      installPromptDismissed = true;
    }
    updateInstallButton();
  });
  updateInstallButton();

  // Micro-interacción háptica sutil para dispositivos táctiles
  const triggerHaptic = (ms = 12) => {
    try {
      if (document.documentElement.classList.contains('eink-mode')) return;
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(ms);
      }
    } catch { /* soporte opcional */ }
  };

  // Eventos
  $('qtyMinus').addEventListener('click', () => {
    setQuantity(state.qty - 1);
    triggerHaptic(10);
  });
  $('qtyPlus').addEventListener('click', () => {
    setQuantity(state.qty + 1);
    triggerHaptic(10);
  });
  for (const preset of document.querySelectorAll('.qty-preset')) {
    preset.addEventListener('click', () => {
      setQuantity(Number(preset.dataset.quantity));
      triggerHaptic(10);
    });
  }
  $('manualLineToggle').addEventListener('change', () => {
    $('manualLineFields').hidden = !$('manualLineToggle').checked;
    $('sizeGuidance').hidden = true;
    updateAddPreview();
  });
  $('manualSizeInput').addEventListener('input', updateAddPreview);
  $('manualPriceInput').addEventListener('input', updateAddPreview);
  const addSelectedLine = (event) => {
    const button = event.currentTarget;
    const product = state.catalog.find((p) => p.name === state.selectedCategory);
    if (!product) {
      $('categoryList').querySelector('button')?.focus();
      return;
    }
    const manual = $('manualLineToggle').checked;
    const manualSize = usesManualSize();
    const size = manualSize ? D.normalizeSizeInput($('manualSizeInput').value) : state.selectedSize;
    if (size === null) {
      $('sizeGuidance').textContent = manualSize ? 'Escribí una talla válida antes de agregar.' : 'Elegí una talla antes de agregar.';
      $('sizeGuidance').hidden = false;
      if (!manualSize) $('sizeChips').setAttribute('aria-invalid', 'true');
      if (button.id === 'mobileAddLineBtn') {
        (manualSize ? $('manualSizeInput') : $('sizeChips').querySelector('button'))?.focus();
      }
      return;
    }
    const price = manual ? D.parseSalePriceInput($('manualPriceInput').value)
      : product.sizes.find((s) => s.size === size)?.priceCents;
    if (manual && price === null) {
      $('sizeGuidance').textContent = 'Escriba un precio válido de 0.00 a 10000.00 (máximo dos decimales).';
      $('sizeGuidance').hidden = false;
      $('manualPriceInput').focus();
      return;
    }
    const line = { product: product.name, size, quantity: state.qty, unitPriceCents: price,
      ...(manual ? { customPrice: true } : {}) };
    const v = D.validateLine(line);
    if (!v.ok) { showError('cartError', v.reason); return; }
    const existing = state.cart.find((l) => l.product === line.product && l.size === line.size
      && l.unitPriceCents === line.unitPriceCents && Boolean(l.customPrice) === manual);
    if (existing) {
      const updated = D.changeLineQuantity(existing, line.quantity);
      if (!updated) { showError('cartError', 'La cantidad máxima por línea es 99.'); return; }
      state.cart[state.cart.indexOf(existing)] = updated;
    } else state.cart.push(line);
    if (!state.correction) S.saveCart(state.cart);
    showError('cartError', null);
    if (manual) {
      $('manualSizeInput').value = '';
      $('manualPriceInput').value = '';
    }

    // Reset de cantidad para el siguiente producto y feedback táctil/visual
    setQuantity(1);
    $('sizeGuidance').hidden = true;
    button.classList.add('btn-pulse');
    setTimeout(() => button.classList.remove('btn-pulse'), 250);
    triggerHaptic(16);

    renderCart();
  };
  $('addLineBtn').addEventListener('click', addSelectedLine);
  $('mobileAddLineBtn').addEventListener('click', addSelectedLine);
  $('discountInput').addEventListener('focus', function() {
    this.select();
  });
  $('discountInput').addEventListener('input', () => {
    const cents = D.parseDiscountInput($('discountInput').value);
    state.discountCents = cents === null ? 0 : cents;
    renderCart();
  });
  $('finishBtn').addEventListener('click', finalizeSale);
  $('printReceiptBtn').addEventListener('click', printCurrentReceipt);
  $('shareReceiptBtn').addEventListener('click', shareCurrentReceipt);
  $('localReprintBtn').addEventListener('click', openLocalSalesDialog);
  $('closeLocalSalesBtn').addEventListener('click', () => $('localSalesDialog').close());
  $('closeLocalSalesXBtn').addEventListener('click', () => $('localSalesDialog').close());
  $('newSaleBtn').addEventListener('click', () => {
    state.receipt = null;
    state.receiptImageFile = null;
    state.receiptImageToken += 1;
    state.receiptImagePreparing = false;
    state.sharingReceipt = false;
    $('shareReceiptBtn').disabled = false;
    $('shareReceiptBtn').removeAttribute('aria-busy');
    showPrintStatus(null);
    showShareStatus(null);
    showSaleView();
  });
  // Solo se oculta el acceso al carrito cuando Finalizar venta ya está al alcance.
  if (typeof IntersectionObserver !== 'undefined') {
    const finishBtn = $('finishBtn');
    if (finishBtn) {
      const observer = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          state.finishBtnVisible = entry.intersectionRatio >= 0.5;
        }
        updateMobileCartBar();
      }, {
        rootMargin: '-72px 0px -118px 0px',
        threshold: 0.5,
      });
      observer.observe(finishBtn);
    }
  }

  $('mobileCartBtn')?.addEventListener('click', () => {
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    $('finishBtn')?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
  });
  $('togglePasswordBtn')?.addEventListener('click', () => {
    const input = $('adminPasswordInput');
    const btn = $('togglePasswordBtn');
    if (!input || !btn) return;
    const isPassword = input.type === 'password';
    input.type = isPassword ? 'text' : 'password';
    btn.querySelector('use')?.setAttribute('href', isPassword ? '#i-eye-off' : '#i-eye');
  });
  $('themeButton').addEventListener('click', cycleTheme);
  $('syncBtn').addEventListener('click', () => syncAll({ announce: true }));
  $('pricesBtn').addEventListener('click', openPricesDialog);
  $('pricesFilter').addEventListener('change', renderPricesList);
  $('closePricesBtn').addEventListener('click', () => $('pricesDialog').close());
  $('closePricesXBtn').addEventListener('click', () => $('pricesDialog').close());

  // Historial de ventas por cliente
  $('closeClientHistoryXBtn').addEventListener('click', () => $('clientHistoryDialog').close());
  $('closeClientHistoryBtn').addEventListener('click', () => $('clientHistoryDialog').close());

  // Admin
  $('adminLink').addEventListener('click', showAdminLogin);
  $('adminLogin').addEventListener('submit', async (event) => {
    event.preventDefault();
    const password = $('adminPasswordInput').value;
    if (!password) return;
    const res = await Api.adminLogin(password);
    if (res.ok) {
      const session = await Api.adminSession();
      if (session.ok && session.data?.authenticated && session.data.csrfToken) {
        state.admin.csrf = session.data.csrfToken;
        await enterAdminPanel();
      } else {
        requireAdminLogin('La contraseña fue aceptada, pero el navegador no conservó la sesión. Abre la aplicación desde su dirección original y vuelve a intentarlo.');
      }
    } else {
      showError('adminLoginError', res.error.message);
    }
  });
  $('adminLogoutBtn').addEventListener('click', async () => {
    await Api.adminLogout(state.admin.csrf);
    leaveSaleCorrection();
    state.admin.csrf = null;
    showSaleView();
  });
  $('adminBackBtn').addEventListener('click', showSaleView);
  document.querySelectorAll('#adminPanel .tabs .tab').forEach((tab) => {
    tab.addEventListener('click', () => switchAdminTab(tab.dataset.tab));
  });
  wireTablistKeyboard(document.querySelector('#adminPanel .tabs'), (tab) => switchAdminTab(tab.dataset.tab));
  $('salesFilter').addEventListener('change', loadAdminSales);
  $('catalogSaveBtn').addEventListener('click', saveCatalog);
  $('addProductBtn').addEventListener('click', openProductDialog);
  $('cancelProductBtn').addEventListener('click', () => $('productDialog').close());
  $('closeProductXBtn').addEventListener('click', () => $('productDialog').close());
  $('addCustomSizeBtn').addEventListener('click', addCustomProductSize);
  $('customSizeInput').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      addCustomProductSize();
    }
  });
  $('createProductBtn').addEventListener('click', createNewProduct);

  // Detalle de venta (diálogo)
  $('saleDetailCloseBtn').addEventListener('click', () => $('saleDetailDialog').close());
  $('saleDetailCloseXBtn').addEventListener('click', () => $('saleDetailDialog').close());
  $('saleDetailDialog').addEventListener('close', () => {
    if (!$('saleDetailDialog').open) saleDetailShare = null;
  });
  $('saleDetailReprintBtn').addEventListener('click', reprintFromDetail);
  $('saleDetailShareBtn').addEventListener('click', shareSavedReceipt);
  $('saleDetailEditBtn').addEventListener('click', () => {
    if (saleDetailCache && !saleDetailReadOnly) editCompletedSale(saleDetailCache);
  });
  $('cancelSaleCorrectionBtn').addEventListener('click', leaveSaleCorrection);

  // Estado de conexión
  window.addEventListener('online', () => { state.online = true; renderStatus(); syncAll(); });
  window.addEventListener('offline', () => { state.online = false; renderStatus(); });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) syncAll();
  });

  // Navegación principal; el menú móvil conserva Escape, foco y cierre exterior.
  $('navToggleBtn').addEventListener('click', () => {
    if (!$('sideNav').hidden) { closeNavigation(true); return; }
    $('sideNav').hidden = false;
    $('navBackdrop').hidden = false;
    $('navToggleBtn').setAttribute('aria-expanded', 'true');
    $('navToggleBtn').setAttribute('aria-label', 'Cerrar menú');
    $('navCloseBtn').focus();
  });
  $('navCloseBtn').addEventListener('click', () => closeNavigation(true));
  $('navBackdrop').addEventListener('click', () => closeNavigation(true));
  document.addEventListener('keydown', (event) => {
    if ($('navBackdrop').hidden) return;
    if (event.key === 'Escape') closeNavigation(true);
    if (event.key === 'Tab') {
      const items = [...$('sideNav').querySelectorAll('button')];
      const first = items[0];
      const last = items.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  });
  window.matchMedia?.('(min-width: 900px)').addEventListener?.('change', () => closeNavigation());
  closeNavigation();
  $('navSalesBtn').addEventListener('click', showSaleView);
  $('navHistoryBtn').addEventListener('click', showSaleHistory);
  $('saleHistoryBtn').addEventListener('click', showSaleHistory);
  $('saleHistoryMoreBtn').addEventListener('click', () => loadSaleHistory(historyNextBefore));
  $('navEncargosBtn').addEventListener('click', showEncargosView);
  $('navCustomersBtn').addEventListener('click', showCustomersView);
  $('createCustomerForm').addEventListener('submit', createCustomer);
  $('customerSearchInput').addEventListener('input', renderCustomersList);
  $('newEncargoBtn').addEventListener('click', () => enterEncargoMode());
  $('saveAsEncargoBtn').addEventListener('click', saveCurrentCartAsEncargo);
  $('cancelEncargoModeBtn').addEventListener('click', exitEncargoMode);
  $('printEncargosSummaryBtn').addEventListener('click', printEncargosSummaryTicketAction);

  // Subtabs de Encargos
  $('tabSummaryBtn').addEventListener('click', () => switchEncargosSubtab('summary'));
  $('tabClientsBtn').addEventListener('click', () => switchEncargosSubtab('clients'));
  $('tabDeliveredBtn').addEventListener('click', () => switchEncargosSubtab('delivered'));
  wireTablistKeyboard(document.querySelector('.encargos-tabs'), (tab) => switchEncargosSubtab(tab.dataset.subtab));

  // Directorio y selector de clientes
  $('pickClientBtn').addEventListener('click', openClientPicker);
  $('closeClientPickerBtn').addEventListener('click', () => $('clientPickerDialog').close());
  $('closeClientPickerXBtn').addEventListener('click', () => $('clientPickerDialog').close());

  // Respaldo progresivo para closedby="any" en navegadores sin soporte nativo.
  if (typeof HTMLDialogElement !== 'undefined' && !('closedBy' in HTMLDialogElement.prototype)) {
    const isBackdropPointer = (e, dialog) => {
      if (!dialog.open || e.target !== dialog || e.button !== 0) return false;
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => { pressedOutside = isBackdropPointer(e, dialog); });
      dialog.addEventListener('pointerup', (e) => {
        const shouldClose = pressedOutside && isBackdropPointer(e, dialog);
        pressedOutside = false;
        if (shouldClose) dialog.close();
      });
      dialog.addEventListener('pointercancel', () => { pressedOutside = false; });
      dialog.addEventListener('close', () => { pressedOutside = false; });
    }
  }
  $('useClientPickerBtn').addEventListener('click', () => {
    const val = $('clientPickerSearch').value.trim();
    if (val) chooseCustomer(val);
  });
  $('clientPickerSearch').addEventListener('input', () => {
    renderClientChips($('clientPickerSearch').value);
  });
  const clientInput = $('clientInput');
  const inlineSuggestions = $('inlineClientSuggestions');
  clientInput.addEventListener('focus', showInlineCustomerSuggestions);
  clientInput.addEventListener('pointerdown', showInlineCustomerSuggestions);
  clientInput.addEventListener('input', () => {
    clearClientSelectionStatus();
    renderInlineCustomerSuggestions();
  });
  clientInput.addEventListener('keydown', (event) => {
    if (shouldDismissCustomerSuggestions({ type: 'keydown', key: event.key })) hideInlineCustomerSuggestions();
  });
  const deferCustomerFocusDismissal = (event) => {
    const nextTarget = event.relatedTarget;
    setTimeout(() => {
      const relatedTarget = nextTarget || document.activeElement;
      if (shouldDismissCustomerSuggestions({
        type: 'focusout', relatedTarget, input: clientInput, suggestions: inlineSuggestions,
      })) hideInlineCustomerSuggestions();
    }, 0);
  };
  clientInput.addEventListener('focusout', deferCustomerFocusDismissal);
  inlineSuggestions.addEventListener('focusout', deferCustomerFocusDismissal);
  document.addEventListener('pointerdown', (event) => {
    if (shouldDismissCustomerSuggestions({
      type: 'pointerdown', target: event.target, input: clientInput, suggestions: inlineSuggestions,
    })) hideInlineCustomerSuggestions();
  });

  setQuantity(state.qty);
  renderCart();
  renderStatus();
  await Promise.allSettled([
    renderAppVersion(),
    refreshPendingCount(),
    loadCatalog(),
    loadClientsList(),
    loadEncargos({ badgeOnly: true }),
  ]);
  syncAll();
}

async function renderAppVersion() {
  const node = $('appVersion');
  let serverVersion = '';
  try {
    const res = await Api.fetchHealth();
    if (res.ok) serverVersion = res.data.version || '';
  } catch { /* sin conexión */ }
  const swVersion = 'v31';
  const parts = [];
  if (serverVersion) parts.push(`v${serverVersion}`);
  parts.push(`cache ${swVersion}`);
  node.textContent = parts.join(' · ');
}

init();
