# Chart del proyecto — Creaciones Melvin

Documento permanente para que cada pasada de diseño respete la esencia. Si el usuario
pide una excepción, se registra acá y en `docs/DECISIONS.md`.

## Producto y flujo

PWA offline-first para vender ropa por talle en mostrador (celular/tablet), con carrito,
comprobante con impresión térmica Bluetooth, historial, clientes guardados y encargos a taller.
Flujo principal: producto → cantidad → talla explícita (o manual solo para esa venta) →
Agregar → ajustar carrito → Finalizar venta → comprobante. El menú lateral navega a Ventas,
Historial, Encargos, Clientes y Administración. En tablet ≥768px la venta tiene 2 columnas y
desde 900px hay sidebar fija de 210px.

## Dirección visual aprobada (2026-12-20)

- **Carácter:** práctica, cálida, de mostrador.
- **Mundo:** tienda de ropa y mercería; papel crudo, etiqueta de talle, recibo térmico.
- **Paleta clara:** fondo `#f4f1ea`, tarjeta `#fffdf9`, superficie elevada `#efeae0`,
  texto `#201c17`, secundario `#6a6155`, hairlines `rgba(32,28,23,.12)`.
  Acento = teal de marca profundo `#0f5b54` (texto blanco encima).
- **Paleta noche:** fondo `#161513`, tarjeta `#1c1a18`, elevada `#262421`, texto `#efe9de`,
  secundario `#a9a194`, acento de selección `#175f58` y texto de acento `#8fd8cf`.
  Primario en oscuro = botón claro de la rampa con texto oscuro.
- **E-ink:** blanco/negro puro, bordes 2px, sin sombras, color ni animación (se conserva tal cual).
- **Firma:** "etiqueta de talle": chips/pestañas/radios de etiqueta (6–10px), líneas punteadas
  de comprobante, cifras tabulares alineadas y total como único número protagonista.
- **Acento escaso:** teal solo en acción primaria, selección, foco y totales; header y chrome
  neutros con hairline. El ámbar queda como secundario suave (solo `.badge` y `.btn-encargo`
  conservan texto oscuro `var(--amber-foreground)` por contrato de tests).

## Contrato a preservar

- IDs y textos usados por `test/admin-ui-contract.test.js`, `test/ui-interactions.test.js`
  y `test/frontend-domain.test.js` (ver el archivo de tests antes de renombrar algo).
- Símbolos: `＋ Agregar`, `↻ Sincronizar`, `✓ Finalizar venta`; botón de tema con
  `☀️`/`🌙`/`📄` y `aria-label="Tema actual: … Cambiar a …"`.
- Reglas CSS pinneadas: `[hidden]{display:none!important}`, `.header-main{align-items:center}`,
  `.sync-status:not(:empty)`, `.status-text.success`, `@media (min-width:900px) … .side-nav { width: 210px}`,
  `@media (min-width:768px) … grid-template-columns: minmax(0,1fr) minmax(320px,380px)`,
  `.header-actions .btn { min-width:44px; min-height:44px }`, `.qty-btn`/`.qty-preset`/`.receipt-actions .btn`
  con sus mínimos táctiles, `--amber-foreground: #111827;`.
- Cero dependencias, cero fuentes externas, Service Worker/IndexedDB/API intactos.

## Qué NO traer de los repos originales

- Generación paga de imágenes, videos "story", instalación global de plugins o dependencias
  (`npx`, Playwright, ffmpeg) dentro del proyecto.
- Detector automático o reglas para SwiftUI/Android/React Native (el proyecto es HTML/CSS/JS puro).
- Hero, secciones de marketing, tarjetas de métricas o animaciones decorativas: el POS no es landing.
- Reescrituras de flujo o de copy que rompan tests/contratos sin pedido explícito.
