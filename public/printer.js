// printer.js — impresión térmica Bluetooth ESC/POS para 58 mm (MTP-II / PT-210).
// Construye comandos ESC/POS y los envía por Web Bluetooth (GATT serial).
// Cero dependencias. Compatible con Android Chrome/Edge (Web Bluetooth).
'use strict';

import { groupReceiptLines } from './domain.js?v=31';

// ---- Constantes ESC/POS ----

const ESC = 0x1b;
const GS = 0x1d;
const INIT = [ESC, 0x40]; // ESC @ inicializar
const LF = 0x0a;
const ALIGN_LEFT = [ESC, 0x61, 0x00];
const ALIGN_CENTER = [ESC, 0x61, 0x01];
const ALIGN_RIGHT = [ESC, 0x61, 0x02];
const BOLD_ON = [ESC, 0x45, 0x01];
const BOLD_OFF = [ESC, 0x45, 0x00];
const SIZE_NORMAL = [ESC, 0x21, 0x00];
const SIZE_DOUBLE_W = [ESC, 0x21, 0x10]; // doble ancho
const SIZE_DOUBLE_H = [ESC, 0x21, 0x01]; // doble alto
const CUT = [GS, 0x56, 0x00]; // corte parcial (GS V 0)

// 58 mm → 32 columnas en fuente normal (8 pts/punto, 384 pts/línea ÷ 12 = 32)
const COLS = 32;

// ---- Servicio Bluetooth SPP (serial) ----
// La mayoría de impresoras térmicas Bluetooth exponen este servicio.
const SPP_SERVICE = 0x1101; // Serial Port Profile
const SPP_TX = 0x1101;
const SPP_RX = 0x1101;
// Fallback: algunos fabricantes usan service UUID personalizado
const PRINTER_SERVICE_UUIDS = [
  '00001101-0000-1000-8000-00805f9b34fb', // SPP estándar
  '0000ff00-0000-1000-8000-00805f9b34fb', // genérico común
  '49535343-fe7d-4ae5-8fa9-9fafd205e455', // Nordic UART (algunas impresoras)
];

// ---- Construcción de comandos (puro, testeable) ----

/**
 * Codifica un texto a bytes UTF-8 con marca ESC/POS para codificación.
 * @param {string} text
 * @returns {number[]} bytes
 */
export function encodeText(text) {
  if (typeof text !== 'string') return [];
  const encoder = new TextEncoder();
  return [...encoder.encode(text)];
}

/**
 * Centra un texto recortándolo o rellenándolo con espacios a COLS columnas.
 * @param {string} text
 * @returns {string}
 */
export function centerLine(text) {
  if (typeof text !== 'string') return ' '.repeat(COLS);
  const clean = text.trim();
  if (clean.length >= COLS) return clean.slice(0, COLS);
  const pad = Math.floor((COLS - clean.length) / 2);
  return ' '.repeat(pad) + clean + ' '.repeat(COLS - pad - clean.length);
}

/**
 * Convierte un valor en centavos a string de dólares (sin símbolo).
 * @param {number} cents
 * @returns {string}
 */
export function centsToText(cents) {
  return (cents / 100).toFixed(2);
}

/**
 * Alinea dos textos a los extremos de una línea de COLS columnas.
 * @param {string} left
 * @param {string} right
 * @param {number} [cols=COLS]
 * @returns {string}
 */
export function formatTwoCols(left, right, cols = COLS) {
  const l = String(left || '');
  const r = String(right || '');
  const space = Math.max(1, cols - l.length - r.length);
  return l + ' '.repeat(space) + r;
}

/**
 * Formatea la talla para tickets impresos con espacio legible después del prefijo T.
 * @param {number|string} size
 * @returns {string}
 */
function formatSizeLabel(size) {
  return `T ${size}`;
}

/** Divide texto en líneas completas, respetando palabras y partiendo tokens mayores al ancho. */
function wrapText(text, width = COLS) {
  const words = String(text).trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';

  for (const originalWord of words) {
    let word = originalWord;
    while (word.length > width) {
      if (current) {
        lines.push(current);
        current = '';
      }
      lines.push(word.slice(0, width));
      word = word.slice(width);
    }
    if (!word) continue;
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= width) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function formatWrappedProduct(name, firstPrefix = '', continuationPrefix = firstPrefix) {
  const width = COLS - Math.max(firstPrefix.length, continuationPrefix.length);
  return wrapText(name, width)
    .map((line, index) => `${index === 0 ? firstPrefix : continuationPrefix}${line}`)
    .join('\n');
}

/**
 * Formatea una línea de producto con el nombre separado de la clave cantidad/talla.
 * @param {{product:string, size:(number|string), quantity:number, unitPriceCents:number, lineTotalCents:number}} line
 * @returns {string}
 */
export function formatItemLine(line) {
  if (!line || typeof line.product !== 'string' || line.product.trim() === '') return '';
  if (line.size == null || line.quantity == null || line.lineTotalCents == null) return '';
  const metadata = `${line.quantity} # ${line.size}`;
  const unit = `$${centsToText(line.unitPriceCents)} c/u`;
  const total = `$${centsToText(line.lineTotalCents)}`;
  return `${wrapText(line.product).join('\n')}\n${formatItemDetail(line)}`;
}

function formatItemDetail(line) {
  const metadata = `${line.quantity} # ${line.size}`;
  const unit = `$${centsToText(line.unitPriceCents)} c/u`;
  const total = `$${centsToText(line.lineTotalCents)}`;
  const prices = `${unit} ${total}`;
  if (metadata.length + 1 + prices.length <= COLS) return formatTwoCols(metadata, prices);
  return `${wrapText(metadata).join('\n')}\n${formatTwoCols(unit, total)}`;
}

/**
 * Construye los bytes ESC/POS del ticket completo.
 * @param {{title?:string, lines:Array, subtotalCents:number, discountCents:number, totalCents:number, folio?:number, clientName?:string, date?:string}} receipt
 * @returns {Uint8Array}
 */
export function buildTicketBytes(receipt) {
  const bytes = [];
  const push = (arr) => { for (const b of arr) bytes.push(b); };

  push(INIT);
  push(ALIGN_CENTER);

  // Encabezado de tienda en doble ancho y negrita
  push(BOLD_ON);
  push(SIZE_DOUBLE_W);
  push(encodeText('Creaciones Melvin'));
  push([LF]);
  push(SIZE_NORMAL);
  push(BOLD_OFF);

  push(encodeText('COMPROBANTE DE VENTA'));
  push([LF]);
  if (receipt.title && receipt.title !== 'Ticket' && !receipt.title.startsWith('Folio')) {
    push(encodeText(receipt.title));
    push([LF]);
  }

  push(encodeText('='.repeat(COLS)));
  push([LF]);
  push(ALIGN_LEFT);

  if (receipt.folio != null) {
    push(encodeText(`Folio: ${receipt.folio}`));
    push([LF]);
  }
  if (receipt.status === 'voided') {
    push(encodeText('VENTA ANULADA'));
    push([LF]);
  }
  if (receipt.date) {
    push(encodeText(`Fecha: ${receipt.date}`));
    push([LF]);
  }
  if (receipt.clientName) {
    push(encodeText(wrapText(`Cliente: ${receipt.clientName}`).join('\n')));
    push([LF]);
  }

  push(encodeText('-'.repeat(COLS)));
  push([LF]);
  push(encodeText(formatTwoCols('DESCRIPCION', 'TOTAL')));
  push([LF]);
  push(encodeText('CANT. # TALLA'));
  push([LF]);
  push(encodeText('-'.repeat(COLS)));
  push([LF]);

  let totalQty = 0;
  for (const [index, { product, items }] of groupReceiptLines(receipt.lines).entries()) {
    if (index > 0) {
      push(encodeText('-'.repeat(COLS)));
      push([LF]);
    }
    push(encodeText(wrapText(product).join('\n')));
    push([LF]);
    for (const line of items) {
      if (typeof line.quantity === 'number') totalQty += line.quantity;
      push(encodeText(formatItemDetail(line)));
      push([LF]);
    }
  }

  push(encodeText('-'.repeat(COLS)));
  push([LF]);

  // Resumen de prendas
  if (totalQty > 0) {
    push(encodeText(formatTwoCols('Prendas vendidas:', String(totalQty))));
    push([LF]);
  }

  // Subtotal perfectamente alineado a la derecha
  push(encodeText(formatTwoCols('Subtotal', `$${centsToText(receipt.subtotalCents)}`)));
  push([LF]);

  if (receipt.discountCents > 0) {
    push(encodeText(formatTwoCols('Descuento', `-$${centsToText(receipt.discountCents)}`)));
    push([LF]);
  }

  push(encodeText('='.repeat(COLS)));
  push([LF]);

  // Total en doble alto + negrita
  push(BOLD_ON);
  push(SIZE_DOUBLE_H);
  push(encodeText(formatTwoCols('TOTAL:', `$${centsToText(receipt.totalCents)}`)));
  push([LF]);
  push(SIZE_NORMAL);
  push(BOLD_OFF);

  push(encodeText('='.repeat(COLS)));
  push([LF]);

  push(ALIGN_CENTER);
  push(encodeText('¡Gracias por su compra!'));
  push([LF]);
  push(encodeText('Conserve este comprobante'));
  push([LF]);
  push([LF]);
  push([LF]);

  push(CUT);

  return new Uint8Array(bytes);
}

/**
 * Construye los bytes ESC/POS para el ticket de Taller y Alistado de Encargos.
 * Incluye el resumen consolidado por Producto/Talla y la lista por cliente con casillas [ ].
 * @param {{encargos:Array, summary:Object, date?:string}} params
 * @returns {Uint8Array}
 */
export function buildEncargosTicketBytes({ encargos = [], summary, date = '' }) {
  const bytes = [];
  const push = (arr) => { for (const b of arr) bytes.push(b); };

  push(INIT);
  push(ALIGN_CENTER);

  // Encabezado de tienda
  push(BOLD_ON);
  push(SIZE_DOUBLE_W);
  push(encodeText('Creaciones Melvin'));
  push([LF]);
  push(SIZE_NORMAL);
  push(BOLD_OFF);

  push(encodeText('PEDIDOS DE TALLER / ALISTADO'));
  push([LF]);
  if (date) {
    push(encodeText(`Fecha: ${date}`));
    push([LF]);
  }
  push(encodeText(`Total encargos activos: ${encargos.length}`));
  push([LF]);

  push(encodeText('='.repeat(COLS)));
  push([LF]);
  push(encodeText(centerLine('RESUMEN DE CONFECCION', COLS)));
  push([LF]);
  push(encodeText('='.repeat(COLS)));
  push([LF]);
  push(ALIGN_LEFT);

  if (summary && Array.isArray(summary.products) && summary.products.length > 0) {
    for (const prod of summary.products) {
      push(BOLD_ON);
      push(encodeText(formatWrappedProduct(prod.name, '[ ] ', '    ')));
      push([LF]);
      push(BOLD_OFF);
      for (const s of prod.sizes) {
        const sizeLabel = formatSizeLabel(s.size);
        push(encodeText(formatTwoCols(`    ${sizeLabel}`, `x ${s.quantity}`)));
        push([LF]);
      }
      push(encodeText(`    Subtotal: ${prod.subtotalQty} prendas`));
      push([LF]);
      push(encodeText('-'.repeat(COLS)));
      push([LF]);
    }

    push(BOLD_ON);
    push(encodeText(formatTwoCols('TOTAL PRENDAS A ALISTAR:', String(summary.grandTotalQty))));
    push([LF]);
    push(BOLD_OFF);
  } else {
    push(encodeText('No hay prendas pendientes.'));
    push([LF]);
  }

  // Sección 2: Desglose por cliente
  push([LF]);
  push(ALIGN_CENTER);
  push(encodeText('='.repeat(COLS)));
  push([LF]);
  push(encodeText(centerLine('DETALLE POR CLIENTE', COLS)));
  push([LF]);
  push(encodeText('='.repeat(COLS)));
  push([LF]);
  push(ALIGN_LEFT);

  for (const enc of encargos) {
    push(BOLD_ON);
    push(encodeText(formatWrappedProduct(`${enc.clientName} (E-${enc.folio})`, '[ ] ', '    ')));
    push([LF]);
    push(BOLD_OFF);

    if (enc.deliveryDate) {
      push(encodeText(formatWrappedProduct(`Entrega: ${enc.deliveryDate}`, '    ', '    ')));
      push([LF]);
    }
    if (enc.notes) {
      push(encodeText(formatWrappedProduct(`Nota: ${enc.notes}`, '    ', '    ')));
      push([LF]);
    }

    if (Array.isArray(enc.items)) {
      for (const it of enc.items) {
        const sizeLabel = formatSizeLabel(it.size);
        push(encodeText(formatWrappedProduct(it.productName, '    ', '    ')));
        push([LF]);
        push(encodeText(formatTwoCols(`    ${sizeLabel}`, `x${it.quantity}`)));
        push([LF]);
      }
    }
    push(encodeText(formatTwoCols('    Total est.:', `$${centsToText(enc.totalCents)}`)));
    push([LF]);
    push(encodeText('-'.repeat(COLS)));
    push([LF]);
  }

  push([LF]);
  push(ALIGN_CENTER);
  push(encodeText('Control de Confección Melvin'));
  push([LF]);
  push(encodeText('Conserve esta hoja de ruta'));
  push([LF]);
  push([LF]);
  push([LF]);
  push(CUT);

  return new Uint8Array(bytes);
}

/**
 * Construye los bytes ESC/POS de un encargo individual para el cliente o empaque.
 * @param {Object} encargo
 * @returns {Uint8Array}
 */
export function buildSingleEncargoTicketBytes(encargo) {
  const bytes = [];
  const push = (arr) => { for (const b of arr) bytes.push(b); };

  push(INIT);
  push(ALIGN_CENTER);

  push(BOLD_ON);
  push(SIZE_DOUBLE_W);
  push(encodeText('Creaciones Melvin'));
  push([LF]);
  push(SIZE_NORMAL);
  push(BOLD_OFF);

  push(encodeText('COMPROBANTE DE ENCARGO'));
  push([LF]);
  push(encodeText('='.repeat(COLS)));
  push([LF]);
  push(ALIGN_LEFT);

  push(encodeText(`Folio encargo: E-${encargo.folio}`));
  push([LF]);
  push(encodeText(wrapText(`Cliente: ${encargo.clientName}`).join('\n')));
  push([LF]);
  if (encargo.deliveryDate) {
    push(encodeText(wrapText(`Fecha de entrega: ${encargo.deliveryDate}`).join('\n')));
    push([LF]);
  }
  if (encargo.notes) {
    push(encodeText(wrapText(`Nota: ${encargo.notes}`).join('\n')));
    push([LF]);
  }

  push(encodeText('-'.repeat(COLS)));
  push([LF]);
  push(encodeText(formatTwoCols('DESCRIPCION', 'TOTAL')));
  push([LF]);
  push(encodeText('-'.repeat(COLS)));
  push([LF]);

  let totalQty = 0;
  if (Array.isArray(encargo.items)) {
    for (const it of encargo.items) {
      totalQty += it.quantity || 0;
      const lineTotalCents = (it.unitPriceCents || 0) * (it.quantity || 0);
      const unit = `$${centsToText(it.unitPriceCents || 0)} c/u`;
      const tot = `$${centsToText(lineTotalCents)}`;
      const space = Math.max(1, COLS - unit.length - tot.length);
      push(encodeText(formatWrappedProduct(it.productName)));
      push([LF]);
      push(encodeText(`${formatSizeLabel(it.size)} x${it.quantity}`));
      push([LF]);
      push(encodeText(`${unit}${' '.repeat(space)}${tot}`));
      push([LF]);
    }
  }

  push(encodeText('-'.repeat(COLS)));
  push([LF]);
  push(encodeText(formatTwoCols('Prendas encargadas:', String(totalQty))));
  push([LF]);
  push(encodeText('='.repeat(COLS)));
  push([LF]);

  push(BOLD_ON);
  push(SIZE_DOUBLE_H);
  push(encodeText(formatTwoCols('TOTAL ESTIMADO:', `$${centsToText(encargo.totalCents || 0)}`)));
  push([LF]);
  push(SIZE_NORMAL);
  push(BOLD_OFF);
  push(encodeText('='.repeat(COLS)));
  push([LF]);

  push(ALIGN_CENTER);
  push(encodeText('¡Gracias por su encargo!'));
  push([LF]);
  push(encodeText('Creaciones Melvin a su servicio'));
  push([LF]);
  push([LF]);
  push([LF]);
  push(CUT);

  return new Uint8Array(bytes);
}

// ---- Conexión Bluetooth (runtime, no testeable en Node) ----

/**
 * Estado de la conexión a la impresora.
 * @type {{device?:BluetoothDevice, characteristic?:BluetoothRemoteGATTCharacteristic, connected:boolean, name?:string}}
 */
export const printerState = {
  device: null,
  characteristic: null,
  connected: false,
  name: null,
};

/**
 * Comprueba si Web Bluetooth está disponible en este navegador.
 * @returns {boolean}
 */
export function isWebBluetoothAvailable() {
  // Web Bluetooth requiere un secure context: HTTPS o localhost.
  // En HTTP plano (p. ej. http://192.168.1.134:3002) navigator.bluetooth no existe.
  if (typeof window === 'undefined') return false;
  return window.isSecureContext === true && !!navigator.bluetooth && typeof navigator.bluetooth.requestDevice === 'function';
}

/**
 * Solicita al usuario que seleccione una impresora Bluetooth y se conecta.
 * Muestra el selector nativo del navegador (Android).
 * @returns {Promise<{ok:true, name:string}|{ok:false, reason:string}>}
 */
export async function connectPrinter() {
  if (!isWebBluetoothAvailable()) {
    return { ok: false, reason: 'Web Bluetooth requiere HTTPS o localhost. Abre la app desde https://gym-node-02.tail4a98b6.ts.net (con Tailscale activo en tu celular).' };
  }
  try {
    const device = await navigator.bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: PRINTER_SERVICE_UUIDS,
    });
    printerState.device = device;
    printerState.name = device.name || 'Impresora';

    const server = await device.gatt.connect();
    // Buscar el servicio SPP o el primero disponible
    let characteristic = null;
    for (const uuid of PRINTER_SERVICE_UUIDS) {
      try {
        const service = await server.getPrimaryService(uuid);
        const characteristics = await service.getCharacteristics();
        // Usar la primera característica con propiedad write
        for (const ch of characteristics) {
          if (ch.properties.write || ch.properties.writeWithoutResponse) {
            characteristic = ch;
            break;
          }
        }
        if (characteristic) break;
      } catch {
        // servicio no disponible, probar el siguiente
      }
    }

    if (!characteristic) {
      // Fallback: intentar sin filtro de servicio (algunas impresoras usan UUID personalizado)
      const services = await server.getPrimaryServices();
      for (const svc of services) {
        const chars = await svc.getCharacteristics();
        for (const ch of chars) {
          if (ch.properties.write || ch.properties.writeWithoutResponse) {
            characteristic = ch;
            break;
          }
        }
        if (characteristic) break;
      }
    }

    if (!characteristic) {
      printerState.connected = false;
      return { ok: false, reason: 'No se encontró un canal de escritura en la impresora. Verifica que sea compatible ESC/POS.' };
    }

    printerState.characteristic = characteristic;
    printerState.connected = true;

    device.addEventListener('gattserverdisconnected', () => {
      printerState.connected = false;
      printerState.characteristic = null;
    });

    return { ok: true, name: printerState.name };
  } catch (err) {
    if (err && err.name === 'NotFoundError') {
      return { ok: false, reason: 'No se seleccionó ninguna impresora.' };
    }
    return { ok: false, reason: err && err.message ? err.message : 'Error al conectar con la impresora.' };
  }
}

/**
 * Envía bytes a la impresora conectada. Reconecta si es necesario.
 * @param {Uint8Array} data
 * @returns {Promise<{ok:true}|{ok:false, reason:string}>}
 */
export async function sendToPrinter(data) {
  if (!printerState.device || !printerState.connected) {
    return { ok: false, reason: 'No hay impresora conectada.' };
  }
  try {
    const ch = printerState.characteristic;
    if (!ch) return { ok: false, reason: 'Canal de impresión no disponible.' };
    // ESC/POS: escribir en chunks pequeños (algunas impresoras limitan a 20-180 bytes por write)
    const CHUNK = 180;
    for (let i = 0; i < data.length; i += CHUNK) {
      const slice = data.slice(i, Math.min(i + CHUNK, data.length));
      if (ch.properties.writeWithoutResponse) {
        await ch.writeValueWithoutResponse(slice);
      } else {
        await ch.writeValueWithResponse(slice);
      }
    }
    return { ok: true };
  } catch (err) {
    printerState.connected = false;
    return { ok: false, reason: err && err.message ? err.message : 'Error al enviar a la impresora.' };
  }
}

/**
 * Desconecta la impresora.
 */
export function disconnectPrinter() {
  if (printerState.device && printerState.device.gatt) {
    try { printerState.device.gatt.disconnect(); } catch { /* */ }
  }
  printerState.connected = false;
  printerState.characteristic = null;
  printerState.device = null;
}

/**
 * Imprime un ticket completo: conecta (si no lo está) y envía.
 * @param {object} receipt - mismo formato que buildTicketBytes
 * @returns {Promise<{ok:true}|{ok:false, reason:string}>}
 */
export async function printReceipt(receipt) {
  if (!printerState.connected) {
    const conn = await connectPrinter();
    if (!conn.ok) return conn;
  }
  const data = buildTicketBytes(receipt);
  return sendToPrinter(data);
}

/**
 * Imprime el ticket de taller y alistado de encargos por Bluetooth.
 */
export async function printEncargosTicket(params) {
  if (!printerState.connected) {
    const conn = await connectPrinter();
    if (!conn.ok) return conn;
  }
  const data = buildEncargosTicketBytes(params);
  return sendToPrinter(data);
}

/**
 * Imprime un ticket de encargo individual por Bluetooth.
 */
export async function printSingleEncargo(encargo) {
  if (!printerState.connected) {
    const conn = await connectPrinter();
    if (!conn.ok) return conn;
  }
  const data = buildSingleEncargoTicketBytes(encargo);
  return sendToPrinter(data);
}
