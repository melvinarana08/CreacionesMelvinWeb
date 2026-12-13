# PWA instalable y UX tablet 10.1" — venta en pocos pasos

## Objetivo
Que Creaciones Melvin se instale como app en celular y PC (móvil y escritorio), y que en una
tablet de 10.1" la venta se complete en pocos pasos, con lectura de un vistazo y controles
claros. El flujo de venta no cambia de semántica: mismas líneas, mismos precios snapshot,
mismo guardado offline-first.

## Intención del usuario (literal)
> "quiero saber si tengo la PWA instalable para dispositivos moviles y PC porque quiero
> poder instalarla en mi celular como app para usar mas facilmente la herramienta.
> tambien quiero que hagas una revision de UX/UI para un uso optimizado para tablet
> especialmente para tablet 10.1 pulgadas que es la tablet donde principalmente se usara
> la app. revisa y optimiza todo si encuentras cosas que mejorar lo haces, la experiencia
> del usuario es muy importante debe ser intuitivo, facil de usar con cosas claras,
> de pocos pasos para completar la venta"

## Especificaciones
- S1 — **Instalable en móvil y PC.** La PWA debe ser instalable en Android/Chrome y en
  escritorio (Chrome/Edge): manifiesto válido con iconos `any` y `maskable`, `display:
  standalone`, `start_url`/`scope` en `/`. Cuando el navegador ofrezca instalar
  (`beforeinstallprompt`), la app muestra un botón **«Instalar app»** visible que dispara
  el prompt nativo; si el usuario lo rechaza, no vuelve a insistir en esa sesión. En
  iOS/Safari (sin `beforeinstallprompt`) el botón muestra la instrucción
  «Compartir → Agregar a pantalla de inicio». Una vez instalada (`appinstalled` o
  `display-mode: standalone`), el botón desaparece.
- S2 — **Navegación visible en tablet, sin hamburguesa.** En una tablet 10.1" la
  navegación principal (Ventas, Historial, Encargos, Clientes, Administración) debe
  estar en un riel lateral permanente desde 900px, no escondida tras el botón de menú.
  El riel no debe tapar el área de venta: el contenido se desplaza, no se superpone.
  En celular y tablet vertical (< 900px) se conserva el cajón con hamburguesa.
- S3 — **Estación de venta en dos columnas que aprovecha el ancho.** Desde ~768px el
  catálogo y el carrito van lado a lado (ya existe) y el contenedor usa el ancho real de
  la tablet en vez de quedar centrado en 1040px dejando franjas vacías. El carrito
  permanece fijo mientras se explora el catálogo (`sticky`), salvo en paisaje de poca
  altura (≤620px) para evitar bloqueos de scroll; su total se lee de un vistazo.
- S4 — **Venta en pocos pasos.** El camino principal es: producto → cantidad → talla →
  Agregar → (cliente opcional) → Finalizar venta. Cada agregado da confirmación visual
  inmediata y deja el selector listo para la línea siguiente sin pasos extra. Los
  botones secundarios (Consultar precios, Historial, Sincronizar, Tema) no compiten
  visualmente con **Agregar** ni con **Finalizar venta**.
- S5 — **Táctil y legible en tablet.** Objetivos táctiles ≥ 44px (preferible 48px en la
  estación de venta): productos, cantidades, presets, tallas, Agregar y Finalizar.
  Texto principal ≥ 1rem; el total en el carrito destacado. Sin scroll horizontal en
  800px ni en 1280px.
- S6 — **Sin regresión.** Dinero en centavos, ventas append-only, offline-first (guardar
  en IndexedDB antes de limpiar el carrito), la API nunca se cachea, cero dependencias
  nuevas. Al cambiar assets del frontend se incrementa `CACHE` en `public/sw.js` y la
  versión visible (v27 → v28) en el mismo corte. Gates: `npm test` y `npm run check`.

## Verificación de instalabilidad (evidencia previa, 2026-12-13)
- `public/manifest.webmanifest`: `name`, `short_name: CM Ventas`, `display: standalone`,
  `start_url: /`, `scope: /`, `lang: es`, tema `#0f766e`. Iconos existentes:
  `icon-192.png` (192×192) e `icon-512.png` (512×512), ambos `purpose: any`.
- **Faltaba:** icono `maskable` (Android recorta el adaptativo y puede verse mal/default),
  `id` explícito del manifiesto y botón/prompt de instalación propio. Sin icono
  `maskable`, Chrome igual instala, pero el icono de inicio puede salir con bordes
  deformes. Chrome exige además un service worker con handler `fetch` (ya existe) y
  HTTPS o `localhost` (LAN HTTP no instala; por el subdominio HTTPS sí).
- `public/sw.js` registra el shell completo en precache y nunca cachea `/api/`.
- El servidor sirve el manifiesto como `application/manifest+json` sin caché
  (`server/app.js:61`) y CSP permite `manifest-src 'self'`.
- `public/app.js` registra el SW (`navigator.serviceWorker.register('/sw.js')`, línea 2155)
  pero **no** escucha `beforeinstallprompt` ni `appinstalled`.
- Medición en vivo (CDP, 2026-12-13) sobre `http://localhost:3000`:
  - Celular 390×844: catálogo y carrito apilados, barra móvil visible, hamburguesa visible.
  - Tablet vertical 800×1280: dos columnas (catálogo 368px + carrito sticky 380px),
    hamburguesa visible (nav permanente recién a ≥1100px).
  - Tablet horizontal 1280×800: riel permanente (desde 1100px) + dos columnas, pero el
    contenido queda centrado en 1040px con franjas laterales vacías (catálogo x=250).
  - Conclusión: en la tablet real (10.1", ~800–960px CSS en horizontal según DPI) la app
    cae en el tramo 768–1099px: dos columnas sí, pero navegación escondida y ancho
    infrautilizado.

## Tareas
- [x] **T1 — Manifiesto instalable completo** (S1)
  - Agregué `id: "/"`, orientación libre e iconos `maskable` 192/512 con zona segura del 20%, conservando los iconos `any`. El generador usa Node built-ins; `server/app.js` sirve las rutas nuevas.
  - Check: manifiesto parseado y los 4 PNG existen con dimensiones 192×192/512×512; las 4 URL respondieron 200 en el servidor local.
- [x] **T2 — Prompt de instalación propio** (S1)
  - Botón **«Instalar app»** en header, `beforeinstallprompt`, `appinstalled`, `display-mode: standalone`, no insiste tras rechazo; instrucción manual para Safari iOS.
  - Check: test de contrato pasa y navegador local ofreció el evento de instalación (el botón apareció); probada una simulación del evento.
- [x] **T3 — Riel lateral desde 900px y ancho pleno en tablet** (S2, S3)
  - Umbral 900px: la emulación de 960px solicitada reportó 945px CSS, por lo que 960 dejaba la tablet horizontal con el riel oculto. El contenido descuenta los 226px del riel: `width: min(calc(100% - 226px), 1280px)`, sin desbordamiento.
  - Check: test de contrato actualizado; carga inicial en navegador: 800px conserva drawer, 945px y 1280px muestran riel, `scrollWidth === clientWidth` en todos.
- [x] **T4 — Estación de venta de pocos pasos y táctil grande** (S4, S5)
  - En ≥768px: producto 52px; cantidad 52px; presets/tallas 48px; **Agregar** 52px; **Finalizar venta** 56px. Total 1.45rem. En ≤620px de altura el carrito deja sticky para evitar encierro/solapamiento.
  - Check: CDP en tablet horizontal midió esas alturas y flujo existente producto → cantidad → talla → Agregar → Finalizar; vista 945px sin scroll horizontal. El flujo de agregar conserva el reset de cantidad y el feedback existentes.
- [x] **T5 — Bump de caché v27 → v28 en un solo corte** (S6)
  - `CACHE`, precache (incluye dos iconos maskable), `app.js?v=28`, `domain.js?v=28`, script, footer y `swVersion` alineados; el test de contrato ahora cubre `v28`.
  - Check: `npm test` y `npm run check` pasan; no queda `v27` activo en los assets públicos (solo referencias negativas en tests que impiden regresión).
- [x] **T6 — Cierre documental y entrega autorizada**
  - DECISIONS #24, CHANGELOG y README actualizados; este documento registra mediciones, commit/PR y despliegue.
  - Check: `git diff --check` limpio, PR #7 mergeado y release v28 healthy (ver Log L5). Espejo Engram pendiente porque las herramientas `mem_*` no están disponibles en esta sesión; ese espejo queda como único pendiente administrativo y no bloqueó commit/PR/despliegue autorizados.

## Log
- L1 (2026-12-13): pedido original del usuario (ver «Intención del usuario» arriba).
- L2 (2026-12-13): exploración completa — manifiesto, SW, servidor, HTML/CSS/JS y tests;
  medición CDP en 390×844, 800×1280, 960×600 y 1280×800. Línea base: `npm test` 221/221.
  Clasificación: **grande** (varias superficies: manifiesto, prompt de instalación,
  layout tablet y flujo de venta; no recuperable solo con el diff si la sesión se corta).
  Ruta: inline (una sola unidad coherente, sin writers paralelos).
- L3 (2026-12-13): implementado localmente. Browser: viewport 945px CSS (emulación 960px)
  activa el riel desde el umbral actualizado a 900px; 800px mantiene drawer; 1280px tiene
  riel. `scrollWidth === clientWidth` en todas las cargas. Controles medidos: producto
  52px, cantidad 52px, preset/talla 48px, Agregar 52px, Finalizar 56px. Manifiesto e
  iconos maskable responden HTTP 200. Verificación: `npm test` 223/223; `npm run check`
  y `git diff --check` pasan. Sin instalar en hardware, desplegar, commit ni publicar;
  mirror Engram pendiente por falta de herramientas `mem_*` en runtime.
- L4 (2026-12-13): el usuario autorizó expresamente desplegar y mergear todo el trabajo
  para no dejar nada cerrado. Antes de publicar se verificó que no hubiera PRs abiertos
  ni ramas remotas distintas de `main`; los manuales locales de despliegue vigentes
  confirman release nuevo en `gym-node-02`, backup SQLite verificado, volumen persistente
  y rollback explícito. El espejo Engram permanece pendiente por indisponibilidad de
  herramientas `mem_*` en esta sesión y no bloquea la entrega autorizada.
- L5 (2026-12-13): entrega completada. Commit `59cef6e`, PR #7 mergeado como `a46f206`
  con CI verde; rama remota eliminada por GitHub. Despliegue v28 en
  `gym-node-02:/home/operator1/creaciones-melvin-releases/creaciones-melvin-v28-a46f206`:
  backup previo verificado `sales-2026-12-13T19-36-32-252Z.db` (152 ventas), contenedor
  healthy, LAN sirve `cm-sales-v28`, manifiesto e iconos maskable HTTP 200, SQLite
  `quick_check=ok` con 152 ventas / 38 clientes / 4 encargos y el mismo volumen. El
  subdominio HTTPS redirige a Cloudflare Access (`302`) sin credenciales. Rollback:
  reactivar `creaciones-melvin-v27-2d14ddb` con el mismo Compose y volumen. Quedan sin
  seguimiento local los cuatro manuales `docs/despliegue-v*.md`, deliberadamente fuera
  de este commit.
