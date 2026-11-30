// Pruebas del dominio puro del frontend (public/domain.js, cargable desde Node).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../public/domain.js';

test('las corbatas se agrupan en el selector y cada opción conserva su producto y precio', () => {
  const infantil = { name: 'Corbata Infantil', sizes: [{ size: 'Otro', priceCents: 200 }] };
  const juvenil = { name: 'Corbata Juvenil', sizes: [{ size: 'Otro', priceCents: 350 }] };
  const corbatin = { name: 'Corbatín', sizes: [{ size: 'Otro', priceCents: 225 }] };
  const choices = D.saleProductChoices([juvenil, corbatin, infantil]);
  assert.deepEqual(choices, [
    { name: 'Corbata', variants: [{ label: 'Infantil', product: infantil }, { label: 'Juvenil', product: juvenil }] },
    { name: 'Corbatín', product: corbatin },
  ]);
  assert.deepEqual(D.saleProductChoices([corbatin]), [{ name: 'Corbatín', product: corbatin }]);
  const legacy = { ...infantil, name: 'Corbata Infatil' };
  assert.equal(D.saleProductChoices([legacy, juvenil])[0].variants[0].product, legacy);
  assert.equal(D.saleProductLabel(legacy.name), 'Corbata Infantil');
});

test('el catálogo visible ordena tallas numéricas y letras sin alterar los precios ni el origen', () => {
  const sizes = ['10XL', 'XL', 'Otro', 12, '2', 'M', '2XL', 'S', '4XL', 'L', '3XL']
    .map((size, index) => ({ size, priceCents: 500 + index }));
  const [product] = D.orderCatalogSizes([{ name: 'Camisa', sizes }]);
  assert.deepEqual(product.sizes.map(({ size }) => size), ['2', 12, 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '10XL', 'Otro']);
  assert.equal(product.sizes.find(({ size }) => size === '4XL').priceCents, 508);
  assert.equal(sizes[0].size, '10XL');
});

test('cálculos de línea y totales', () => {
  assert.equal(D.computeLineTotal(650, 2), 1300);
  assert.equal(D.computeSubtotal([
    { unitPriceCents: 650, quantity: 2 },
    { unitPriceCents: 500, quantity: 1 },
  ]), 1800);
  assert.equal(D.computeTotal(1800, 300), 1500);
});

test('validateDiscount: descuento válido entre 0 y subtotal', () => {
  assert.deepEqual(D.validateDiscount(0, 1000), { ok: true });
  assert.deepEqual(D.validateDiscount(1000, 1000), { ok: true });
  const bad = D.validateDiscount(1001, 1000);
  assert.equal(bad.ok, false);
  assert.equal(D.validateDiscount(-1, 1000).ok, false);
  assert.equal(D.validateDiscount(1.5, 1000).ok, false);
  assert.equal(D.validateDiscount('50', 1000).ok, false);
});

test('validateLine: reglas de cantidad, precio y producto', () => {
  assert.deepEqual(
    D.validateLine({ product: 'Short', size: 10, quantity: 2, unitPriceCents: 650 }),
    { ok: true }
  );
  assert.equal(D.validateLine({ product: '', size: 10, quantity: 1, unitPriceCents: 650 }).ok, false);
  assert.equal(D.validateLine({ product: 'Short', size: 10, quantity: 0, unitPriceCents: 650 }).ok, false);
  assert.equal(D.validateLine({ product: 'Short', size: 10, quantity: -1, unitPriceCents: 650 }).ok, false);
  assert.equal(D.validateLine({ product: 'Short', size: 10, quantity: 1.5, unitPriceCents: 650 }).ok, false);
  assert.equal(D.validateLine({ product: 'Short', size: 10, quantity: 100, unitPriceCents: 650 }).ok, false);
  assert.equal(D.validateLine({ product: 'Short', size: 10, quantity: 1, unitPriceCents: -1 }).ok, false);
  assert.equal(D.validateLine({ product: 'Short', size: 10, quantity: 1, unitPriceCents: '650' }).ok, false);
  assert.deepEqual(
    D.validateLine({ product: 'Chaleco', size: 'XL', quantity: 1, unitPriceCents: 1200 }),
    { ok: true }
  );
  assert.equal(D.validateLine({ product: 'Chaleco', size: '', quantity: 1, unitPriceCents: 1200 }).ok, false);
});

test('línea manual normaliza talla, valida precio y serializa solo la excepción', () => {
  assert.equal(D.normalizeSizeInput(' 4 '), 4);
  assert.equal(D.parseSalePriceInput('12.50'), 1250);
  for (const bad of ['', '12.345', '-1', '10000.01', 'abc']) assert.equal(D.parseSalePriceInput(bad), null);
  const manual = { product: 'Short', size: 'A medida', quantity: 2, unitPriceCents: 1250, customPrice: true };
  const result = D.buildSalePayload({ cart: [manual], clientName: '', discountCents: 100,
    deviceId: 'dev-1', id: '123e4567-e89b-12d3-a456-426614174000' });
  assert.equal(result.ok, true);
  assert.deepEqual(result.payload.lines, [manual]);
  assert.equal(D.validateLine({ ...manual, customPrice: 'true' }).ok, false);
  assert.equal(D.validateLine({ ...manual, unitPriceCents: 1000001 }).ok, false);
});

test('vista previa y ajuste de línea conservan precio, respetan 1–99 y recalculan importes', () => {
  assert.equal(D.formatAddPreview('Pant.', null, 6), 'Elegí una talla para agregar');
  assert.equal(D.formatAddPreview('', 4, 6), 'Elegí una talla para agregar');
  assert.equal(D.formatAddPreview('Pant.', 4, 6), 'Pant. 6 # 4');
  assert.equal(D.formatAddPreview('Chaleco', 'XL', 2), 'Chaleco 2 # XL');
  const line = { product: 'Pant.', size: 4, quantity: 2, unitPriceCents: 1250, customPrice: true };
  const raised = D.changeLineQuantity(line, 1);
  assert.equal(D.computeSubtotal([raised]), 3750);
  assert.equal(D.computeTotal(D.computeSubtotal([raised]), 250), 3500);
  assert.equal(line.quantity, 2);
  assert.equal(D.changeLineQuantity({ ...line, quantity: 1 }, -1), null);
  assert.equal(D.changeLineQuantity({ ...line, quantity: 99 }, 1), null);
  assert.deepEqual(D.changeLineQuantity(line, -1), { ...line, quantity: 1 });
});

test('buildSalePayload construye el payload con snapshot de precios', () => {
  const r = D.buildSalePayload({
    cart: [{ product: 'Short', size: 10, quantity: 2, unitPriceCents: 650 }],
    clientName: '  María  ',
    discountCents: 100,
    deviceId: 'dev-1',
    id: '123e4567-e89b-12d3-a456-426614174000',
    clientTs: '2026-08-24T12:00:00.000Z',
  });
  assert.equal(r.ok, true);
  assert.equal(r.payload.id, '123e4567-e89b-12d3-a456-426614174000');
  assert.equal(r.payload.deviceId, 'dev-1');
  assert.equal(r.payload.clientName, 'María', 'recorta espacios');
  assert.equal(r.payload.discountCents, 100);
  assert.equal(r.payload.clientTs, '2026-08-24T12:00:00.000Z');
  assert.deepEqual(r.payload.lines, [{ product: 'Short', size: 10, quantity: 2, unitPriceCents: 650 }]);
});

test('groupLinesByProduct agrupa categorías y ordena tallas numéricas antes de letras', () => {
  const lines = [
    { product: 'Pantalones', size: 12, quantity: 1, unitPriceCents: 850 },
    { product: 'Camisas', size: 'M', quantity: 1, unitPriceCents: 600 },
    { product: 'Pantalones', size: 'XL', quantity: 1, unitPriceCents: 900 },
    { product: 'Pantalones', size: 4, quantity: 1, unitPriceCents: 700 },
    { product: 'Camisas', size: 'S', quantity: 1, unitPriceCents: 550 },
    { product: 'Pantalones', size: 10, quantity: 2, unitPriceCents: 800 },
  ];

  assert.deepEqual(D.groupLinesByProduct(lines), [lines[3], lines[5], lines[0], lines[2], lines[1], lines[4]]);
  assert.deepEqual(lines.map((line) => line.size), [12, 'M', 'XL', 4, 'S', 10], 'no muta el carrito original');
});

test('buildSalePayload guarda las líneas agrupadas por categoría', () => {
  const r = D.buildSalePayload({
    cart: [
      { product: 'Pantalones', size: 10, quantity: 1, unitPriceCents: 800 },
      { product: 'Camisas', size: 'M', quantity: 1, unitPriceCents: 600 },
      { product: 'Pantalones', size: 12, quantity: 1, unitPriceCents: 850 },
    ],
    clientName: '',
    discountCents: 0,
    deviceId: 'dev-1',
    id: '123e4567-e89b-12d3-a456-426614174009',
  });

  assert.equal(r.ok, true);
  assert.deepEqual(r.payload.lines.map((line) => `${line.product}:${line.size}`), [
    'Pantalones:10',
    'Pantalones:12',
    'Camisas:M',
  ]);
});

test('buildSalePayload: cliente vacío se envía como null y errores son explícitos', () => {
  const r = D.buildSalePayload({
    cart: [{ product: 'Short', size: 10, quantity: 1, unitPriceCents: 650 }],
    clientName: '   ',
    discountCents: 0,
    deviceId: 'dev-1',
    id: '123e4567-e89b-12d3-a456-426614174000',
  });
  assert.equal(r.ok, true);
  assert.equal(r.payload.clientName, null);

  const noCart = D.buildSalePayload({ cart: [], clientName: '', discountCents: 0, deviceId: 'dev-1', id: 'x' });
  assert.equal(noCart.ok, false);
  assert.ok(noCart.reason);

  const badDiscount = D.buildSalePayload({
    cart: [{ product: 'Short', size: 10, quantity: 1, unitPriceCents: 650 }],
    clientName: '',
    discountCents: 99999,
    deviceId: 'dev-1',
    id: '123e4567-e89b-12d3-a456-426614174000',
  });
  assert.equal(badDiscount.ok, false);
  assert.match(badDiscount.reason, /descuento/i);
});

test('parseDiscountInput: entrada de dólares a centavos o null', () => {
  assert.equal(D.parseDiscountInput('5.5'), 550);
  assert.equal(D.parseDiscountInput('0'), 0);
  assert.equal(D.parseDiscountInput(''), null);
  assert.equal(D.parseDiscountInput('abc'), null);
  assert.equal(D.parseDiscountInput('-3'), null);
  assert.equal(D.parseDiscountInput('5.555'), 556);
  assert.equal(D.parseDiscountInput('1,50'), null, 'solo punto decimal');
});

test('formatUSD del frontend coincide con el del servidor', () => {
  assert.equal(D.formatUSD(775), '$7.75');
  assert.equal(D.formatUSD(0), '$0.00');
});

test('formatUnitPriceSummary muestra cantidad antes de talla y precio unitario', () => {
  assert.equal(
    D.formatUnitPriceSummary({ size: 10, quantity: 2, unitPriceCents: 600 }),
    'Cantidad 2 · Talla 10 · Unitario $6.00'
  );
  assert.equal(
    D.formatUnitPriceSummary({ size: 'XL', quantity: 1, unitPriceCents: 1225 }),
    'Cantidad 1 · Talla XL · Unitario $12.25'
  );
});

test('formatShareTicket genera ticket sincronizado con producto antes de cantidad y talla', () => {
  const text = D.formatShareTicket({
    folio: 42,
    savedAt: '29/8/2026, 10:00:00',
    clientName: 'María',
    lines: [
      { product: 'Camisa escolar', size: 4, quantity: 5, unitPriceCents: 600 },
      { product: 'Chaleco', size: 'XL', quantity: 1, unitPriceCents: 1225 },
    ],
    subtotalCents: 4225,
    discountCents: 225,
    totalCents: 4000,
  });
  assert.match(text, /Creaciones Melvin/);
  assert.match(text, /Folio: 42/);
  assert.match(text, /Cliente: María/);
  assert.match(text, /Producto · Cantidad # Talla/);
  assert.match(text, /Camisa escolar\n  5 # 4 · Unitario \$6\.00 · Importe \$30\.00/);
  assert.match(text, /Chaleco\n  1 # XL/);
  assert.match(text, /Subtotal: \$42\.25/);
  assert.match(text, /Descuento: -\$2\.25/);
  assert.match(text, /Total: \$40\.00/);
});

test('texto compartido agrupa apariciones no contiguas preservando todos los detalles', () => {
  const lines = [
    { product: 'Pantalón', size: 4, quantity: 2, unitPriceCents: 600 },
    { product: 'Camisa', size: 'M', quantity: 1, unitPriceCents: 500 },
    { product: 'Pantalón', size: 6, quantity: 3, unitPriceCents: 750 },
  ];
  const text = D.formatShareTicket({ lines, folio: 1, subtotalCents: 3950, discountCents: 0, totalCents: 3950 });
  assert.equal(text.split('Pantalón').length - 1, 1);
  assert.ok(text.indexOf('Pantalón') < text.indexOf('3 # 6') && text.indexOf('3 # 6') < text.indexOf('Camisa'));
  assert.match(text, /2 # 4 · Unitario \$6\.00 · Importe \$12\.00/);
  assert.match(text, /3 # 6 · Unitario \$7\.50 · Importe \$22\.50/);
  assert.deepEqual(lines.map((line) => line.product), ['Pantalón', 'Camisa', 'Pantalón']);
});

test('formatShareTicket identifica recibo pendiente y omite cliente y descuento vacíos', () => {
  const text = D.formatShareTicket({
    folio: null,
    savedAt: '29/8/2026, 10:00:00',
    clientName: null,
    lines: [{ product: 'Pantalón', size: 'A medida', quantity: 2, unitPriceCents: 1500 }],
    subtotalCents: 3000,
    discountCents: 0,
    totalCents: 3000,
  });
  assert.match(text, /Estado: Pendiente de sincronizar/);
  assert.match(text, /Pantalón\n  2 # A medida/);
  assert.doesNotMatch(text, /Folio:/);
  assert.doesNotMatch(text, /Cliente:/);
  assert.doesNotMatch(text, /Descuento:/);
});

test('formatShareTicket conserva un producto largo antes de cantidad y talla', () => {
  const product = 'Camisa escolar manga larga edición especial sin abreviaturas';
  const text = D.formatShareTicket({
    folio: 7,
    lines: [{ product, size: 5, quantity: 4, unitPriceCents: 600 }],
    subtotalCents: 2400,
    discountCents: 0,
    totalCents: 2400,
  });
  assert.ok(text.includes(`${product}\n  4 # 5`));
  assert.ok(text.indexOf(product) < text.indexOf('4 # 5'));
});

test('priceRowsFromCatalog filtra por producto o devuelve todos sin mutar', () => {
  const catalog = [
    { name: 'Short', sizes: [{ size: 10, priceCents: 650 }, { size: 12, priceCents: 700 }] },
    { name: 'Camisas', sizes: [{ size: 3, priceCents: 500 }, { size: 'M', priceCents: 600 }] },
  ];
  const one = D.priceRowsFromCatalog(catalog, 'Short');
  assert.deepEqual(one, [{ name: 'Short', sizes: [{ size: 10, priceCents: 650 }, { size: 12, priceCents: 700 }] }]);
  assert.equal(D.priceRowsFromCatalog(catalog, '').length, 2, 'vacío = todos');
  assert.equal(D.priceRowsFromCatalog(catalog, 'NoExiste').length, 0);
  assert.deepEqual(catalog[0].sizes[0], { size: 10, priceCents: 650 }, 'no muta el catálogo');
  assert.equal(D.priceRowsFromCatalog(null, '').length, 0);
});

test('catalogToEditor: formato interno → formato productos.json (talla/precio)', () => {
  const out = D.catalogToEditor([
    { name: 'Short', sizes: [{ size: 10, priceCents: 650 }, { size: 12, priceCents: 700 }] },
  ]);
  assert.deepEqual(out, { Short: [{ talla: 10, precio: 6.5 }, { talla: 12, precio: 7 }] });
});

test('editorToCatalog: formato productos.json → formato interno con centavos', () => {
  const out = D.editorToCatalog({ Short: [{ talla: 10, precio: 6.5 }] });
  assert.deepEqual(out, [{ name: 'Short', sizes: [{ size: 10, priceCents: 650 }] }]);
});

test('editorToCatalog rechaza formato inválido', () => {
  assert.throws(() => D.editorToCatalog('no-es-objeto'));
  assert.throws(() => D.editorToCatalog({ Short: 'nada' }));
});

// ---- Editor de precios estructurado (UI admin) ----

test('priceEditorFromCatalog prepara modelo editable con precios en texto', () => {
  const out = D.priceEditorFromCatalog([
    { name: 'Short', sizes: [{ size: 10, priceCents: 650 }, { size: 12, priceCents: 700 }] },
  ]);
  assert.deepEqual(out, [
    { name: 'Short', sizes: [{ size: 10, priceCents: 650, priceInput: '6.50' }, { size: 12, priceCents: 700, priceInput: '7.00' }] },
  ]);
});

test('priceEditorToCatalog convierte ediciones válidas a centavos', () => {
  const editor = [
    { name: 'Short', sizes: [{ size: 10, priceCents: 650, priceInput: '6.50' }, { size: 12, priceCents: 700, priceInput: '7.25' }] },
    { name: 'Camisas', sizes: [{ size: 3, priceCents: 500, priceInput: '5' }] },
  ];
  const r = D.priceEditorToCatalog(editor);
  assert.equal(r.ok, true);
  assert.deepEqual(r.catalog, [
    { name: 'Short', sizes: [{ size: 10, priceCents: 650 }, { size: 12, priceCents: 725 }] },
    { name: 'Camisas', sizes: [{ size: 3, priceCents: 500 }] },
  ]);
});

test('priceEditorToCatalog rechaza precios inválidos con contexto producto/talla', () => {
  const bad = D.priceEditorToCatalog([
    { name: 'Short', sizes: [{ size: 10, priceCents: 650, priceInput: 'abc' }] },
  ]);
  assert.equal(bad.ok, false);
  assert.match(bad.reason, /Short/);
  assert.match(bad.reason, /talla 10/);

  const neg = D.priceEditorToCatalog([
    { name: 'Short', sizes: [{ size: 10, priceCents: 650, priceInput: '-2' }] },
  ]);
  assert.equal(neg.ok, false);

  const vacio = D.priceEditorToCatalog([
    { name: 'Short', sizes: [{ size: 10, priceCents: 650, priceInput: '' }] },
  ]);
  assert.equal(vacio.ok, false);
});

test('priceEditorToCatalog redondea a centavos y acepta decimales', () => {
  const r = D.priceEditorToCatalog([
    { name: 'X', sizes: [{ size: 4, priceCents: 0, priceInput: '7.755' }] },
  ]);
  assert.equal(r.ok, true);
  assert.equal(r.catalog[0].sizes[0].priceCents, 776);
});

test('createProductEditor crea productos con tallas numéricas y de letras', () => {
  const existing = [{ name: 'Camisas', sizes: [{ size: 10, priceInput: '5.00' }] }];
  const r = D.createProductEditor('  Chalecos  ', [1, 20, 'XS', '2XL', 'Otro'], existing);
  assert.equal(r.ok, true);
  assert.deepEqual(r.product, {
    name: 'Chalecos',
    sizes: [
      { size: 1, priceCents: 0, priceInput: '' },
      { size: 20, priceCents: 0, priceInput: '' },
      { size: 'XS', priceCents: 0, priceInput: '' },
      { size: '2XL', priceCents: 0, priceInput: '' },
      { size: 'Otro', priceCents: 0, priceInput: '' },
    ],
  });
});

test('createProductEditor exige nombre único y al menos una talla', () => {
  const existing = [{ name: 'Camisas', sizes: [] }];
  assert.equal(D.createProductEditor('', [1], existing).ok, false);
  assert.equal(D.createProductEditor('camisas', [1], existing).ok, false);
  assert.equal(D.createProductEditor('Corbatines', [], existing).ok, false);
});

test('deleteProductFromEditor elimina producto y exige al menos un producto restante', () => {
  const editor = [
    { name: 'Pantalón', sizes: [{ size: 30, priceCents: 1000, priceInput: '10.00' }] },
    { name: 'Camisa', sizes: [{ size: 'M', priceCents: 500, priceInput: '5.00' }] },
  ];
  const r = D.deleteProductFromEditor(editor, 'Pantalón');
  assert.equal(r.ok, true);
  assert.equal(r.editor.length, 1);
  assert.equal(r.editor[0].name, 'Camisa');

  // No permite dejar el catálogo vacío
  const last = D.deleteProductFromEditor(r.editor, 'Camisa');
  assert.equal(last.ok, false);
  assert.match(last.reason, /al menos un producto/);
});

test('renameProductInEditor renombra producto y valida duplicados y longitud', () => {
  const editor = [
    { name: 'Pantalón', sizes: [{ size: 30, priceCents: 1000, priceInput: '10.00' }] },
    { name: 'Camisa', sizes: [{ size: 'M', priceCents: 500, priceInput: '5.00' }] },
  ];
  const r = D.renameProductInEditor(editor, 'Pantalón', 'Pantalón de Vestir');
  assert.equal(r.ok, true);
  assert.equal(r.editor[0].name, 'Pantalón de Vestir');

  // Rechaza nombre duplicado
  const dup = D.renameProductInEditor(editor, 'Pantalón', 'camisa');
  assert.equal(dup.ok, false);
  assert.match(dup.reason, /Ya existe/);

  // Rechaza nombre vacío
  const empty = D.renameProductInEditor(editor, 'Pantalón', '   ');
  assert.equal(empty.ok, false);
});

test('deleteSizeFromProduct elimina talla y asegura que quede al menos una', () => {
  const editor = [
    {
      name: 'Camisa',
      sizes: [
        { size: 10, priceCents: 500, priceInput: '5.00' },
        { size: 12, priceCents: 600, priceInput: '6.00' },
      ],
    },
  ];
  const r = D.deleteSizeFromProduct(editor, 'Camisa', 10);
  assert.equal(r.ok, true);
  assert.equal(r.editor[0].sizes.length, 1);
  assert.equal(r.editor[0].sizes[0].size, 12);

  // No permite borrar la última talla restante
  const last = D.deleteSizeFromProduct(r.editor, 'Camisa', 12);
  assert.equal(last.ok, false);
  assert.match(last.reason, /al menos una talla/);
});

test('addSizeToProduct agrega talla normalizada y ordenada sin duplicados', () => {
  const editor = [
    {
      name: 'Camisa',
      sizes: [
        { size: 10, priceCents: 500, priceInput: '5.00' },
        { size: 'M', priceCents: 600, priceInput: '6.00' },
      ],
    },
  ];
  const r = D.addSizeToProduct(editor, 'Camisa', 12, '5.50');
  assert.equal(r.ok, true);
  assert.equal(r.editor[0].sizes.length, 3);
  // Tallas ordenadas: 10, 12, 'M'
  assert.equal(r.editor[0].sizes[0].size, 10);
  assert.equal(r.editor[0].sizes[1].size, 12);
  assert.equal(r.editor[0].sizes[1].priceCents, 550);
  assert.equal(r.editor[0].sizes[2].size, 'M');

  // Rechaza talla duplicada
  const dup = D.addSizeToProduct(r.editor, 'Camisa', '10');
  assert.equal(dup.ok, false);
  assert.match(dup.reason, /ya existe/);
});

test('aggregateEncargosByProductAndSize consolida prendas y tallas ordenadas para taller', () => {
  const sampleEncargos = [
    {
      id: 'e-1',
      clientName: 'Doña Carmen',
      status: 'pending',
      items: [
        { productName: 'Pantalón', size: 32, quantity: 2, unitPriceCents: 800 },
        { productName: 'Camisa Escolar', size: 10, quantity: 3, unitPriceCents: 600 },
      ],
    },
    {
      id: 'e-2',
      clientName: 'Don Roberto',
      status: 'pending',
      items: [
        { productName: 'Pantalón', size: 32, quantity: 1, unitPriceCents: 800 },
        { productName: 'Pantalón', size: 'M', quantity: 2, unitPriceCents: 850 },
        { productName: 'Camisa Escolar', size: 12, quantity: 1, unitPriceCents: 650 },
      ],
    },
    {
      id: 'e-3',
      clientName: 'Cliente Ya Entregado',
      status: 'delivered', // no debe sumarse
      items: [
        { productName: 'Pantalón', size: 32, quantity: 5, unitPriceCents: 800 },
      ],
    },
  ];

  const res = D.aggregateEncargosByProductAndSize(sampleEncargos);
  assert.equal(res.grandTotalQty, 9); // 2 + 3 + 1 + 2 + 1 = 9
  assert.equal(res.products.length, 2);

  // Orden alfabético: Camisa Escolar, Pantalón
  const camisa = res.products.find((p) => p.name === 'Camisa Escolar');
  assert.ok(camisa);
  assert.equal(camisa.subtotalQty, 4);
  assert.deepEqual(camisa.sizes, [
    { size: 10, quantity: 3 },
    { size: 12, quantity: 1 },
  ]);

  const pantalon = res.products.find((p) => p.name === 'Pantalón');
  assert.ok(pantalon);
  assert.equal(pantalon.subtotalQty, 5);
  // Talla numérica (32) antes que letra ('M')
  assert.deepEqual(pantalon.sizes, [
    { size: 32, quantity: 3 },
    { size: 'M', quantity: 2 },
  ]);

  // Manejo de encargos vacíos o inválidos
  assert.deepEqual(D.aggregateEncargosByProductAndSize([]), { grandTotalQty: 0, products: [] });
  assert.deepEqual(D.aggregateEncargosByProductAndSize(null), { grandTotalQty: 0, products: [] });
});

