---
name: unslop-design
description: Usa al revisar, mejorar o rediseñar pantallas de Creaciones Melvin para quitar señales de UI generada por IA sin romper el flujo POS, la PWA offline ni el contrato de tests.
version: 1.0.0
license: CC-BY-4.0 (adaptación de unslop) con aportes MIT de unslop-anything
metadata:
  credits:
    - unslop by Damir Sokolovsky (https://github.com/heydamir/unslop), CC BY 4.0
    - unslop-anything by erkamyaman (https://github.com/erkamyaman/unslop-anything), MIT
  tags: [creaciones-melvin, diseno, unslop, ui, pwa]
---

# Unslop design para Creaciones Melvin

Adaptación project-local de `unslop` (método de dirección y pases) y `unslop-anything`
(reglas permanentes del proyecto y prioridad de usabilidad). Conserva los créditos de
licencia de arriba en cualquier copia o derivado.

## Cuándo usar

- Se pide revisar, pulir, rediseñar o "quitar lo de IA" de una pantalla.
- Se toca `public/styles.css`, `public/index.html` o el markup generado en `public/app.js`.
- Hay que decidir paleta, tipografía, radios, iconos, copy o movimiento.

No usar para cambios de lógica de negocio, dinero, sincronización o backend sin relación visual.

## Reglas que no se negocian (esencia del POS)

1. **Flujo primero:** vender es producto → cantidad → talla explícita → Agregar → carrito → Finalizar venta. Nada puede tapar, mover ni esconder esas acciones.
2. **Contrato de UI/tests:** no cambiar IDs, etiquetas, textos, `aria-label`, glifos de acciones primarias (`＋`, `↻`, `✓`) ni el emoji del botón de tema (`☀️`, `🌙`, `📄`) sin actualizar el contrato y las pruebas a propósito.
3. **PWA/offline:** sin fuentes externas, CDN, `@import` ni dependencias nuevas. Iconos = SVG inline con `currentColor`. Respetar `prefers-reduced-motion`, `forced-colors` e `eink-mode` (blanco/negro, bordes 2px, sin sombras ni animación).
4. **Táctil:** objetivos ≥44px (48–56px en la estación de venta tablet); etiquetas visibles; nunca solo icono cuando la acción importa.
5. **Renderizado:** mantener `[hidden]{display:none!important}`, `content-visibility` de listas largas y los anchos/columnas fijados por tests (`@media (min-width:768px)` dos columnas, `@media (min-width:900px)` sidebar 210px).
6. **Cero relleno:** no inventar datos, estadísticas, hero ni tarjetas decorativas. El "elemento brillante" del POS es el total y la acción primaria.

## Dirección fijada

Ver `references/creaciones-melvin-chart.md`: papel crudo cálido + tinta, teal de marca solo como acento, firma "etiqueta de talle" (radios de etiqueta, líneas punteadas de comprobante, cifras tabulares).

## Flujo de trabajo

1. **Mirar la pantalla real** (o correr la app y capturarla) antes de tocar CSS.
2. **Auditar** contra `references/signs.md`: emoji-icono, píldora universal, cards dentro de cards, glow, mayúsculas con tracking, copy genérico, sombras fuertes, animaciones decorativas.
3. **Elegir alcance:** slop pesado (rehacer pases), slop leve (pulir lo hallado) o sin slop (no tocar; sugerir como mucho 2–3 ajustes).
4. **Aplicar pases en orden:** espaciado (grilla 4px) → color (rampa neutra primero) → iconos (un set SVG 16–18px, stroke 1.5) → copy → tipografía → layout → detalles → visuales (solo si aporta) → movimiento (una curva, 120–180ms, press 0.97–0.98). Terminar un pase en toda la pantalla antes del siguiente.
5. **Verificar:** `npm test`, `npm run check`, `git diff --check` y render real en móvil/tablet con Claro, Noche y E-ink. Si algo del contrato se rompió, corregir el CSS/markup o actualizar el contrato de forma explícita y justificada.
6. **Reportar:** dirección, qué cambió por pase y qué quedó pendiente. Sin commit/push implícitos.

## Referencias

- `references/creaciones-melvin-chart.md` — esencia, decisiones y límites de este proyecto.
- `references/signs.md` — catálogo de señales de slop y su arreglo (de unslop).
- `references/tokens.md` — valores de arranque: espaciado, rampas, tipos, radios, profundidad y movimiento (de unslop).
