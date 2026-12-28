# Feature: Calidad UX/UI y solidez operativa (P0 + Unidad 1 + Unidad 2 + P2 + P3)

Diagnóstico P0 con pruebas reales en navegador y datos sintéticos sobre el POS de Creaciones Melvin, seguido de Unidad 1, Unidad 2 (accesibilidad de landmarks/diálogos/iconos/táctil), endurecimiento y QA P2 (offline, conflictos 409, errores 4xx/5xx, tickets PNG/ESC-POS y actualización real del Service Worker `v30 → v31`), revisión independiente de alto riesgo y cierre P3.

## Specs

S1. **Diagnóstico P0 real (sin datos/impresoras reales).** Ejecutar baseline (`npm test`, `npm run check`, `git diff --check`), servidor loopback aislado (`127.0.0.1`) con BD SQLite temporal y datos sintéticos, auditoría en Chrome real por viewports (`360/390/448/768/900/1280/1440`), temas (`Claro`, `Noche`, `E-ink`), teclado, contraste, offline y flujos completos.

S2. **Preservar identidad, contratos y cero dependencias.** Mantener el chart de `.hermes/skills/unslop-design/references/creaciones-melvin-chart.md` y `.agents/skills/deslop-ui/SKILL.md`, conservar IDs/textos/glifos/handlers fijados por contrato, dinero en centavos, ventas append-only, bandeja offline de clientes, tickets PNG/ESC-POS y no tocar `AGENTS.md`, `.agents/` ni despliegue/producción.

S3. **Unidad 1 — Correcciones P0 y P1 seguras verificadas.** Resolver los defectos comprobados sin rediseño mayor:
- P0-1: Eliminar colisión del selector global `.tab` entre Encargos y Administración (que dejaba el panel de Administración en blanco tras visitar Encargos).
- P0-2: Evitar que importes monetarios en `.receipt-line` se partan en dos líneas en móvil 360px (`$38.5` / `0`).
- P0-3: Evitar desbordamiento horizontal en Auditoría de Administración en móvil 360px (viewport forzado a 569px).
- P1-4: Limpiar `#clientSelectionStatus` al finalizar venta, guardar encargo, editar manualmente `#clientInput` o cambiar cliente programáticamente (corrección/encargo).
- P1-5: En móvil `<768px`, ocultar `#mobileAddLineBtn` cuando `#sizePicker` está oculto (incluyendo al refrescar catálogo si desaparece la categoría seleccionada) y alinear `.picker-add-row` a la izquierda para no tapar `#addLinePreview`.
- P1-6: Evitar corte a mitad de palabra en `.section-title` (`Product / os` en tablet 900px).
- P1-7: Completar ARIA (`role="tab"`, `aria-selected`, `role="tabpanel"`, `aria-labelledby`), navegación por flechas (`ArrowLeft`/`ArrowRight`/`Home`/`End`), `scrollIntoView` de pestaña activa, espaciado en `.encargo-actions` / `.workshop-summary-header` / `.encargo-total-row` y badges compactos.
- P1-8: Subir objetivos táctiles `<44px` a `≥44px` en controles clave de Ventas, Encargos, Diálogos y Administración (incluyendo `.btn-delete-size` de `34px → 44px`).
- P2-9/10/11: Placeholder preciso en `#customerSearchInput`, `overscroll-behavior: contain` y `closedby="any"` en diálogos de consulta (Modern Web Guidance), y `<h3>` en lista de precios para evitar salto `h2 → h4`.
- SW: Incrementar caché `cm-sales-v30 → cm-sales-v31` y versión visible `v31`.

S4. **Unidad 2 — Landmarks, diálogos unificados, iconos de navegación y táctil ≥44px (autorizada).**
- Promover `#receiptView` y `#adminView` a `<main>` para garantizar exactamente **1 landmark `<main>` visible** en las 6 vistas (`saleView`, `saleHistoryView`, `customersView`, `encargosView`, `receiptView`, `adminView`).
- Aplicar `.dialog-frame` + cabecera fija con `✕` (`44×44px`, `:focus-visible`, `aria-label`) + `.dialog-scroll` + `.dialog-footer` a los 4 diálogos restantes (`#localSalesDialog`, `#clientPickerDialog`, `#productDialog`, `#saleDetailDialog`), con `closedby="any"` en los 5 diálogos de consulta/selección (y respaldo progresivo endurecido para navegadores sin `HTMLDialogElement.prototype.closedBy`), manteniendo `#productDialog` sin cierre accidental por clic en backdrop.
- Añadir iconos SVG decorativos (`aria-hidden="true"`) a `#navHistoryBtn` (`#i-receipt`) y `#adminLink` (`#i-lock`) preservando IDs, nombres accesibles y acciones, con ajuste puntual del regex de contrato en `test/admin-ui-contract.test.js`.
- Elevar a `≥44px` los objetivos táctiles pendientes (`#addCustomSizeBtn`, `.cart-title-actions .btn`, `.cart-item-controls .btn`, `.cart-item .remove-btn`, `.encargo-card-actions .btn`), añadir `:focus-visible` en `.dialog-close-btn` / `.btn-icon` / `.remove-btn` y bordes `2px solid #000` en E-ink para `.product-dialog`, `.dialog-close-btn`, `.btn-icon` y `.tab`.

S5. **P2 — Solidez offline, tickets PNG/ESC-POS y actualización real del Service Worker `v30 → v31`.**
- Proteger `navigate` en `public/sw.js` con `if (res.ok)` para no envenenar el shell offline con respuestas `5xx/4xx`.
- Alinear los imports rezagados `./domain.js?v=27 → ./domain.js?v=31` en `public/printer.js` y `public/receipt-image.js` (hallazgo de severidad Alta en revisión independiente: impedía arranque offline en frío tras subir `v30 → v31`).
- Envolver a 32 columnas `Cliente:`, `Entrega:` y `Nota:` largos en `public/printer.js` (`buildTicketBytes`, `buildEncargosTicketBytes`, `buildSingleEncargoTicketBytes`) preservando formato existente y corte `GS V 0`.
- Agregar `test/sw-and-offline.test.js` (RED/GREEN) cubriendo actualización `v30 → v31`, completitud del grafo precacheado ES, sincronización offline contra API HTTP real (idempotencia, `409 price_changed`, `4xx`, `5xx`/red) y tickets PNG/ESC-POS extremos.

## Tasks

T1 | S1 | main | done | Diagnóstico P0 en Chrome headless CDP (`127.0.0.1`, SQLite temporal, 20 capturas antes, 7 viewports, 3 temas, offline y flujos)
T2 | S2, S3 | main | done | Unidad 1 en `public/index.html`, `public/styles.css`, `public/app.js`, `public/sw.js`, `test/admin-ui-contract.test.js`, `test/clients-ui.test.js`
T3 | S1, S2, S3 | main | done | Re-verificación Unidad 1: `npm run check`, `npm test` (283/283), `git diff --check` y Chrome CDP
T4 | S2, S4 | main | done | Unidad 2: `.dialog-frame` + `✕` fija en los 6 diálogos, `<main>` único visible en las 6 vistas, iconos SVG en `#navHistoryBtn`/`#adminLink`, objetivos ≥44px, foco/E-ink y respaldo `closedby`
T5 | S2, S5 | main | done | Unidad 3 (P2 QA móvil/offline): `test/sw-and-offline.test.js`, protección `if (res.ok)` en `sw.js`, wrap 32 cols en `printer.js`, alineación `domain.js?v=31` en `printer.js`/`receipt-image.js`, y prueba real Chrome CDP `v30 → v31` con arranque offline en frío
T6 | S1, S2, S4, S5 | main | done | Revisión independiente de alto riesgo (subagente efímero de solo lectura), corrección de los 4 hallazgos confirmados, auditoría final Chrome CDP (7 viewports × 3 temas) y cierre documental P3

## Log

L1 — Solicitud inicial (P0 + Unidad 1): diagnóstico real y mejoras mínimas verificadas sin rediseños mayores ni cambios de stack/despliegue.

L2 — Baseline y entorno (2026-12-27). Checkout `main` en `b2283a0`; preservados `AGENTS.md` modificado y `.agents/`, `docs/HANDOFF_UX_CALIDAD_2026-12-27.md`, `docs/REFERENCIAS_UX_CALIDAD_2026-12-27.md` sin tocar. Gates baseline: `npm run check` exit 0, `npm test` 281/281, `git diff --check` limpio. Engram: espejo pendiente (servidor MCP de Engram no disponible en esta sesión).

L3 — Diagnóstico P0 en navegador real y Unidad 1 aplicada/verificada (283/283, 0 errores consola, CLS 0, 0 fallos contraste AA).

L4 — Unidad 2 implementada y validada (RED → GREEN, 284/284):
- `public/index.html`: `<main>` en `#receiptView` y `#adminView`, `<symbol id="i-lock">` + iconos SVG decorativos en `#navHistoryBtn`/`#adminLink`, y `.dialog-frame` + cabecera `✕` + `.dialog-scroll` + `.dialog-footer` en `#localSalesDialog`, `#clientPickerDialog`, `#productDialog` y `#saleDetailDialog` (`closedby="any"` en los 5 diálogos de consulta/selección; `#productDialog` protegido contra cierre accidental por backdrop).
- `public/styles.css`: `≥44px` en `#addCustomSizeBtn`, `.cart-title-actions .btn`, `.cart-item-controls .btn`, `.cart-item .remove-btn`, `.encargo-card-actions .btn`; `:focus-visible` en `.dialog-close-btn`, `.btn-icon` y `.remove-btn`; bordes `2px solid #000` en E-ink para `.product-dialog`, `.dialog-close-btn`, `.btn-icon` y `.tab`; eliminada regla muerta `.dialog-content`.
- `public/app.js`: listeners de los 4 botones `✕` nuevos y respaldo progresivo de `closedby="any"` para navegadores sin `HTMLDialogElement.prototype.closedBy`.
- `test/admin-ui-contract.test.js`: ajuste puntual del regex de `#navHistoryBtn` para admitir SVG decorativo + suite de contrato Unidad 2.

L5 — P2 solidez, revisión independiente y correcciones (RED → GREEN, 288/288):
- `test/sw-and-offline.test.js` detectó en RED dos defectos reales: (1) `sw.js` sobrescribía `/` en caché si `navigate` recibía `503` (corregido con `if (res.ok)`), y (2) `printer.js` no envolvía `Cliente:` / `Entrega:` / `Nota:` largos a 32 columnas (corregido reutilizando `wrapText` y `formatWrappedProduct`).
- Revisión independiente de solo lectura sobre el diff completo confirmó 4 hallazgos adicionales:
  1. [Alto] `public/printer.js:6` y `public/receipt-image.js:4` importaban `./domain.js?v=27` (no precacheado en `cm-sales-v31`), causando fallo de arranque offline en frío tras subir `v30 → v31`. Corregido a `./domain.js?v=31` y cubierto con prueba automática de grafo ES en `test/sw-and-offline.test.js`.
  2. [Medio] Respaldo de `closedby="any"` en `public/app.js` endurecido con `dialog.open`, `e.target === dialog`, `e.button === 0` y reseteo de `pressedOutside` en `pointerup`/`pointercancel`/`close`.
  3. [Bajo] `renderCatalog()` sincroniza `updateMobileCartBar()` cuando oculta `#sizePicker`.
  4. [Bajo] `clearClientSelectionStatus()` invocado también al asignar `#clientInput` programáticamente (`leaveSaleCorrection`, `editCompletedSale`, `enterEncargoMode`, `convertEncargoToSale`).

L6 — Verificación final integral (2026-12-28):
- Gates locales: `npm run check` exit 0, `npm test` **288/288** (0 fallos), `git diff --check` limpio.
- Auditoría real Chrome CDP (`127.0.0.1` loopback, SQLite temporal, datos sintéticos):
  - Actualización real SW `v30 → v31`: inicia controlado por `cm-sales-v30` (`cache v30`), registra 1 venta offline en IndexedDB y 1 cliente offline en `cm_pending_clients`, actualiza SW a `cm-sales-v31` (purga `cm-sales-v30`, `16` assets precacheados, `0` URLs `/api/*` en caché), supera **arranque offline en frío inmediato** en `v31` (`catalogCount: 10`, iconos presentes, `cache v31`), y al reconectar sincroniza venta (`Folio 3`, sin duplicados) y vacía bandeja de cliente al servidor.
  - Landmarks y navegación: estrictamente **1 `<main>` visible** en las 6 vistas; los 5 botones del menú muestran icono SVG `aria-hidden="true"` con etiqueta visible y altura `≥48px`.
  - Diálogos (los 6): foco dentro al abrir, cierre por `✕` (`44×44px`) y `Escape` devolviendo foco al disparador, clic en backdrop cierra los 5 `closedby="any"` y mantiene abierto `#productDialog`, `0` objetivos `<44px`.
  - Matriz completa **7 viewports (`360/390/448/768/900/1280/1440`) × 3 temas (`Claro`, `Noche`, `E-ink`) = 21 corridas**: `0px` overflow horizontal, `0` fallos de contraste WCAG AA, `0` objetivos táctiles `<44px`, `CLS = 0`, `FCP = 44ms`, `0` errores de consola/página.
- Estado: implementado, probado y revisado localmente; **sin commit, push, PR, merge ni despliegue** hasta aprobación explícita.
