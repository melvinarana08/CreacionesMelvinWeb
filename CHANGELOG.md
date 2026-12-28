# Changelog

Todas las fechas en hora local del autor. Formato inspirado en [Keep a Changelog](https://keepachangelog.com/).

## [Unreleased]

### Pulido UX/UI, accesibilidad y solidez offline (caché v31)
- **Navegación, pestañas y vistas:** eliminada la colisión de `.tab` entre Encargos y Administración (que dejaba Ventas de Administración en blanco tras visitar Encargos); completados ARIA (`role="tab"`, `aria-selected`, `role="tabpanel"`, `aria-labelledby`) y teclado (`ArrowLeft`/`ArrowRight`/`Home`/`End`) en ambos tablists; promovidos `#receiptView` y `#adminView` a `<main>` para garantizar un único landmark `<main>` visible por vista; añadidos iconos SVG decorativos en `#navHistoryBtn` (`#i-receipt`) y `#adminLink` (`#i-lock`) preservando IDs y nombres accesibles.
- **Diálogos y ergonomía táctil:** unificados los 6 `<dialog>` con `.dialog-frame`, cabecera fija con `✕` (`44×44px`, `:focus-visible`), cuerpo desplazable y pie fijo; añadido `overscroll-behavior: contain` y `closedby="any"` en los 5 diálogos de consulta/selección (con respaldo progresivo para navegadores sin `closedBy`, dejando `#productDialog` protegido contra cierre accidental); elevados a `≥44px` todos los objetivos táctiles restantes (incluidos `.btn-delete-size`, `#addCustomSizeBtn` y controles del carrito); añadidos bordes E-ink `2px solid #000` en diálogos y botones de cierre.
- **Reflow móvil y estado de venta:** corregidos los importes partidos en dos líneas en comprobantes a 360px, el desbordamiento horizontal de Auditoría a 360px, el corte de `Productos` en tablet 900px, la visibilidad de `#mobileAddLineBtn` cuando `#sizePicker` está oculto y la limpieza de `#clientSelectionStatus` al finalizar/cancelar/cambiar cliente.
- **Solidez PWA, Service Worker e impresión ESC/POS:** protegida la estrategia `navigate` en `public/sw.js` con `if (res.ok)` para evitar envenenar el shell offline con respuestas `5xx/4xx`; alineados los imports `./domain.js?v=31` en `public/printer.js` y `public/receipt-image.js` (evitando fallos en arranque offline frío tras actualizar `v30 → v31`); envueltos a 32 columnas `Cliente:`, `Entrega:` y `Nota:` largos en tickets térmicos ESC/POS; agregada suite `test/sw-and-offline.test.js` y caché PWA actualizada a `cm-sales-v31` (`cache v31`).

### Clientes con perfil, historial por cliente y persistencia real
- La vista Clientes guarda cada cliente en el servidor SQLite (esquema v4 aditivo) con nombre,
  teléfono, correo, dirección y notas opcionales; se mantiene la compatibilidad con el directorio
  local `cm_clients` y se agrega una caché de perfiles (`cm_client_profiles`) resistente a JSON
  malformado, junto con una bandeja acotada (`cm_pending_clients`) para clientes creados sin
  conexión que se sincronizan solos al reconectar (arranque, Sincronizar, `visibilitychange` y
  evento `online`); un 4xx definitivo descarta la entrada y la red/5xx la conserva para
  reintentar, mientras editar o borrar un pendiente actualiza/limpia la bandeja para no
  resucitarlo. Un cierre de la bandeja refresca solo los perfiles con un GET directo
  (`refreshClientProfilesFromServer`), sin volver a disparar `syncAll` ni `loadClientsList`.
- La lista de clientes muestra el resumen del perfil (teléfono/correo/dirección), preserva el
  orden de recencia del servidor en la fusión (corrige el orden invertido al mezclar con el
  directorio local), agrega los clientes solo locales al final y la búsqueda también coincide
  por teléfono, correo, dirección y notas sin perder coincidencias de nombre.
- Edición inline extendida a nombre + perfil completo (Guardar/Cancelar, Enter/Escape, foco
  conservado) vía `PUT /api/clients` con `{ from, to, ...perfil }`; borrado con la confirmación
  existente (las ventas/encargos conservan el nombre) y olvido del perfil local. Las mutaciones
  de cliente quedan auditadas en el servidor sin valores de perfil.
- Nuevo diálogo de historial por cliente (accesible desde cada fila): perfil visible, ventas
  asignadas de la más reciente a la más antigua con folio, fecha, estado Anulada, total y líneas
  de producto, con detalle de venta en solo lectura, token de vendedor cuando aplica, protección
  contra carreras entre aperturas y cierre por X de cabecera, botón Cerrar y Escape.
- Diálogo Consultar precios ahora se cierra con una X visible en su cabecera (objetivo táctil
  de 44px, etiqueta "Cerrar consulta de precios") sin desplazarse: cabecera y pie fijos con la
  lista desplazable en el medio, y se abre de inmediato con el catálogo cacheado refrescando
  desde la red después (antes esperaba la red antes de mostrarse).
- Caché PWA actualizada a `cm-sales-v30` (`/app.js?v=30`, `/domain.js?v=30`, footer `cache v30`);
  la API sigue sin caché. Deuda, pagos/abonos y tickets de deuda quedan explícitamente para el
  próximo lanzamiento.

### Sistema visual cálido y sin slop
- Rediseño visual completo de la PWA: superficies neutras cálidas tipo papel crudo (`#f4f1ea` / `#fffdf9`) con tinta marrón oscura y el teal de marca como único acento escaso (`#0f5b54`); modo noche con rampa cálida oscura y botón primario claro; E-ink sigue en blanco/negro con bordes de 2px.
- Cabecera y chrome neutros con hairline en lugar de relleno teal; radios por tamaño (controles 10px, etiquetas 6px, tarjetas 14px, sin píldoras globales), tipografía 400–600 con cifras tabulares, espaciado en grilla de 4px, sombras neutras suaves y sin glows; tarjetas anidadas de Encargos/Catálogo aplanadas y firma de "etiqueta de talle" en chips, recibo punteado y total protagonista.
- Emoji decorativo reemplazado por sprite SVG inline (line icons 18px, `currentColor`, sin CDN ni fuentes externas) en navegación, consultar precios, guardar encargo, impresión y encargos; se conservan los glifos fijados por contrato (`＋`, `↻`, `✓`, `☰`, `✕`) y el emoji del botón de tema. `theme-color` y manifiesto actualizados a `#f4f1ea`.
- Skill project-local `unslop-design` instalada en `.hermes/skills/unslop-design/` (método de `unslop` + guardrails de `unslop-anything`, con créditos CC BY 4.0 / MIT) y registrada en `.atl/skill-registry.md`.
- Sin cambios de flujo, IDs, textos, backend, Service Worker ni dependencias; `npm test` 223/223, `npm run check` y `git diff --check` verdes; render verificado en móvil/tablet Claro-Noche-E-ink sin errores de consola ni overflow horizontal.
- Caché de la PWA actualizada a `cm-sales-v29` (`/app.js?v=29`, `/domain.js?v=29`, `swVersion = 'v29'` y footer `cache v29`) para propagar el rediseño a los dispositivos instalados.

### PWA instalable y venta optimizada para tablet
- Manifiesto PWA con `id`, orientación libre e iconos adaptativos `maskable` 192×192/512×512, además de los iconos estándar existentes.
- Botón **Instalar app** que invoca la instalación nativa de Chrome/Edge cuando el navegador la ofrece; en Safari iOS indica **Compartir → Agregar a pantalla de inicio**. El botón desaparece al instalar.
- En tablets, navegación lateral permanente desde 900px CSS y estación de venta de dos columnas; en celular y tablet vertical se conserva el menú desplegable.
- Aumentados los objetivos táctiles de selección a 48–56px y destacado el total del carrito para lectura rápida. El layout medido no tiene scroll horizontal.
- Service worker actualizado a `cm-sales-v28` con los iconos maskable en precache; la API sigue fuera de caché. Sin nuevas dependencias y sin cambios a las reglas de venta offline-first.

### Catálogo local sincronizado con producción
- `productos.json` actualizado desde `GET http://192.168.1.134:3002/api/catalog`, snapshot `2026-12-13T18:27:15Z`: 10 productos y 86 variantes, frente a 5 productos y 57 variantes anteriores; 38 precios corregidos y 29 variantes añadidas, sin eliminaciones.
- Incluye Chalecos, Corbata, Corbatín, Traje Policia y Traje Soldado, además de Faldas talla 17 y Pantalones talla 16. Nombres y tallas conservados exactamente como en el servidor; `Corbata` presenta Infantil y Juvenil como variantes de una entrada.
- Regresiones del seed actualizadas para precios vigentes y tallas numéricas, letras y Unitalla; `toPublicCatalog` acepta tallas enteras o de letras no vacías. La API/SQLite sigue siendo la autoridad: esta copia no se actualiza automáticamente desde el panel.
- Solo sincronización del archivo local autorizada por el usuario: sin resembrar SQLite, modificar producción ni desplegar. La extensión puede importar el seed actualizado o una exportación de la respuesta API con su formato correspondiente.

### Ventas móviles e historial

- Cabecera compacta y barra móvil con **Agregar** y **Ver venta**.
- Selector **Corbata** con variantes Infantil y Juvenil. Se conserva la identidad de catálogo de cada variante y se ordenan las tallas en la interfaz.
- **Historial de ventas** disponible desde Ventas y el menú con acceso de lectura. Los comprobantes guardados se pueden compartir o reimprimir, con separación entre productos.
- Caché de la PWA actualizada a `cm-sales-v25`. Configuración de cookie segura por host para combinar LAN y HTTPS.

### Directorio de clientes: editar y borrar
- **Editar** y **Borrar** por cliente en la vista Clientes: renombrar en línea (con Guardar/Cancelar, Enter/Escape y foco en el campo) y borrado con confirmación explícita que informa que las ventas y encargos ya registrados conservan ese nombre.
- Alcance limitado al directorio: solo cambian la tabla `clients` y la lista local `cm_clients`; el historial de ventas y encargos nunca se reescribe para satisfacer una edición del directorio.
- Mutaciones confirmadas por el servidor antes de tocar el estado local (`PUT /api/clients` con `{ from, to }` y `DELETE /api/clients?name=`): sin conexión se informa el problema y no se cambia nada; renombrar sobre un nombre ya guardado es un conflicto (409) con mensaje para borrar el duplicado en lugar de mezclar.
- Mensajes de resultado (actualizado, borrado, sin conexión, cliente ya inexistente) por la región de estado existente de la vista; botones de la fila bloqueados mientras la petición está en curso.
- Caché PWA actualizada a `cm-sales-v24` para propagar el shell cambiado a los dispositivos instalados.

### Mejoras del punto de venta
- Talla y precio manuales por línea solo para la venta actual, vista previa junto a **Agregar** y cantidades ajustables en el carrito con totales actualizados.
- Corrección administrativa de ventas finalizadas activas con revisiones y snapshots anterior/posterior; las anuladas no admiten cambios. Esquema SQLite v3 y `POST /api/admin/sales/:id/correct` con sesión y CSRF.
- Alta manual de clientes guardados por nombre y sugerencias que priorizan coincidencias exactas y toleran errores de escritura acotados; sin teléfono ni dirección.
- Menú lateral adaptable para ventas, encargos, clientes y administración; un botón recorre Claro → Noche → E-ink y muestra el modo activo.
- Caché PWA actualizada a `cm-sales-v22`.

### Ajustes de tickets y venta
- Los tickets de venta térmicos, PNG y de texto agrupan productos intercalados en orden de primera aparición, con nombre único y cada fila de cantidad/talla, unitario e importe conservada. No cambia el formato de taller/encargos ni los datos guardados.
- Atajos de cantidad 3, 6, 9 y 12; −/+ mantienen el rango 1–99. Intentar agregar sin talla muestra una guía inline accesible junto al selector.
- Confirmar un cliente cierra selector/sugerencias sin volver a enfocar el teclado, anuncia el nombre y desplaza hacia Finalizar venta; el campo sigue siendo libre y opcional.
- Caché del frontend actualizada a `cm-sales-v21` y regresiones ejecutables para los tres tickets y los controles.

### Añadido
- **Control anterior de tema Claro/Noche/E-ink (reemplazado arriba por un botón)**: persiste una única preferencia `light|dark|eink`, migra el legado e-ink, actualiza el color del navegador y mantiene Noche coloreado e independiente de las restricciones monocromas, hápticas y de movimiento de E-ink.
- **Clientes recientes inline**: foco o toque en el cliente opcional muestra hasta ocho nombres recientes como botones táctiles, con filtro por subcadena, selección anunciada y cierres seguros por Escape, foco o interacción exterior; el directorio completo sigue disponible.
- **Ticket visual PNG sin dependencias**: el comprobante se compone de forma determinista desde el modelo de venta y se dibuja con Canvas 2D en blanco y negro, con texto Unicode, nombres largos, tallas personalizadas, cantidades hasta 99, alto dinámico y límites de tamaño/DPR.
- **Compartir imagen primero con respaldo privado**: el PNG se prepara antes del toque y solo se entrega a Web Share cuando `navigator.canShare({ files })` lo admite. Sin soporte o ante un fallo no cancelado, se descarga la imagen y se copia el texto; sin portapapeles se ofrece copia manual. `AbortError` no dispara descarga, copia ni diálogo.
- **Cantidades rápidas anteriores 1, 3, 5 y 12**: selección de un toque, además de −/+ y el límite existente de 1–99; elegir talla no modifica la cantidad.
- **Modo e-ink persistido**: control visible con blanco/negro, bordes sólidos, estados no dependientes del color y movimiento desactivado; también se respetan reducción de movimiento y colores forzados del sistema.
- **Cliente opcional optimizado para móvil**: semántica de nombre, ayuda breve, búsqueda separada de clientes guardados, objetivos táctiles de 44 px, anuncio accesible de la selección (sin retorno de foco tras confirmar).
- **Flujo de venta cantidad primero**: la selección sigue producto → cantidad → talla explícita → agregar, y elegir una talla conserva la cantidad indicada.
- **Confirmación de venta anónima**: finalizar con el cliente vacío o compuesto solo por espacios exige confirmación; cancelar conserva el carrito y no guarda ni sincroniza la venta.
- **Compartir ticket digital**: el comprobante terminado abre la hoja nativa de Web Share (con WhatsApp como posible destino del sistema) y, si no está disponible o falla sin cancelación del usuario, copia el texto para compartirlo manualmente; sin API de portapapeles, lo presenta para copia manual. Los tickets pendientes se identifican como tales y los sincronizados usan su folio real.
- **Módulo `public/ui-interactions.js`**: concentra y permite probar las interacciones de selección de talla y el flujo Web Share/portapapeles.
- **Reimpresión local para vendedores sin admin**: botón *Reimprimir venta* en ventas, con diálogo de ventas recientes guardadas en el dispositivo. Imprime el snapshot del servidor cuando existe y la copia local cuando aún está pendiente de sincronizar.
- **Seguridad contra duplicados de impresión**: después de una impresión exitosa, el mismo ticket pide confirmación antes de imprimir otra copia; los controles se bloquean mientras la impresión está en curso.
- **Módulo de Encargos (Pedidos a futuro) y Gestión de Taller**:
  - **Navegación principal de cabecera**: selector rápido entre *🛒 Ventas* y *📦 Encargos* con insignia numérica de pedidos pendientes.
  - **Toma de pedidos ágil**: botón *"📦 Guardar como Encargo"* integrado directamente en el carrito móvil de venta para registrar prendas y tallas sin duplicar pantallas.
  - **Modo Encargo**: soporte para notas especiales (ej. "Para el viernes / tela azul"), folio secuencial asignado y vinculación automática con el cliente.
  - **Resumen consolidado de taller**: pestaña *🧵 Resumen de Taller* con agrupación automática por prenda y desglose ordenado por tallas para corte, costura y alistado.
  - **Ticket térmico físico para taller (58 mm Bluetooth)**: comando de impresión de hoja de ruta con casillas de verificación `[ ]` tanto para el consolidado de confección como para el desglose por cliente.
  - **Conversión de encargo a venta en 1 toque**: al entregar pedidos en la siguiente ruta semanal, *"🛒 Convertir a Venta"* carga todas las prendas al carrito, permitiendo ajustes rápidos y cerrando el encargo como entregado al cobrar.
  - **Directorio y selector táctil de clientes**:
    - Memoria local (`cm_clients`) y tabla SQLite (`clients`) para recordar clientes frecuentes.
    - Campo principal con autocompletado semántico de nombre y botón **Elegir cliente guardado** con diálogo de búsqueda y chips táctiles; el selector propio es autoritativo y evita el `datalist` duplicado en móviles.
  - **Migración de esquema SQLite a versión 2**: tablas `clients`, `encargos` y `encargo_items` con soporte de migración automática sin pérdida de datos.
  - **Caché PWA actualizada a `cm-sales-v15`** para propagación instantánea a dispositivos móviles.
- **Prevención de solapamiento en botón "Finalizar venta"**: la barra flotante móvil (`#mobileCartBar`) ahora se oculta de forma dinámica e instantánea con `IntersectionObserver` cuando el botón *"Finalizar venta"* entra en el campo de visión del usuario, evitando cualquier interferencia táctil al momento de cobrar. Si el usuario sube a revisar productos, la barra reaparece automáticamente.
- **Margen inferior ampliado en `#cartSection` y `body`**: mayor separación física contra el footer para garantizar que *"Finalizar venta"* tenga espacio libre completo y nunca se corte ni quede tapado.
- **Caché PWA actualizada a `cm-sales-v14`** para actualización inmediata en todos los celulares y tablets conectados.
- **Edición completa del catálogo en administración**:
  - **Borrado de productos**: botón *"🗑️ Borrar"* por producto con confirmación segura para eliminar prendas creadas por error.
  - **Renombrado de productos**: botón *"✏️ Renombrar"* para corregir nombres de productos directamente en la interfaz.
  - **Gestión individual de tallas**: botón *"✕"* en cada fila de talla para quitar tallas no deseadas (garantizando que el producto conserve al menos una talla).
  - **Agregar talla a producto existente**: botón *"+ Talla"* en cada tarjeta de producto para incorporar tallas adicionales fácilmente.
- **Rediseño del ticket térmico ESC/POS (58 mm)**:
  - Nueva función de alineación a 2 columnas `formatTwoCols` para alinear limpiamente subtotales, descuentos y total a la derecha.
  - Título `Creaciones Melvin` centrado y en doble ancho (`SIZE_DOUBLE_W` + `BOLD_ON`).
  - Cabecera de columnas `DESCRIPCION` y `TOTAL` con separadores estructurados.
  - Resumen explícito de volumen: `Prendas vendidas: N` antes de los totales monetarios.
  - Cierre con `¡Gracias por su compra!` y `Conserve este comprobante`.
- **Layout adaptativo para tablets y pantallas medianas (≥ 768px)**: diseño de 2 columnas estilo estación POS de mostrador, manteniendo el catálogo y selector a la izquierda y el carrito con totales anclado de forma fija (*sticky*) a la derecha.
- **Barra flotante inferior en celulares**: resumen rápido visible cuando hay prendas en el carrito, con contador de prendas, monto total y botón de desplazamiento suave directo al cobro.
- **Micro-interacciones y ergonomía táctil**: zonas de toque mínimas de 48×48px en selector de cantidad, vibración háptica sutil en dispositivos compatibles y animación visual de pulso al agregar prendas al carrito.
- **Reset automático de cantidad a 1** tras presionar *Agregar*, evitando compras accidentales con cantidades previas.
- **Auto-selección en campo de descuento**: enfocar el input de descuento selecciona todo el texto para escribir un nuevo monto sin borrar dígito a dígito en teclado móvil.
- **Alternar visibilidad de contraseña**: botón con icono (ojo) para mostrar u ocultar la clave en el login de administración.
- Memoria operativa por proyecto con Engram: `.engram/config.json` fija la identidad `creaciones-melvin` para consultas, decisiones y contexto recuperable entre sesiones.
- Workflow de agentes `creaciones-change-workflow` (`.hermes/skills/`): routing orgánico y cuatro etapas (propuesta, contrato, tareas/implementación, verificación/cierre) con carga bajo demanda. Inspirado en Organic Routing y SDD de Gentle AI; no incorpora la persona, RDD ni el orquestador completo.
- Regla documentada en `docs/DECISIONS.md`: Git, decisiones y pruebas siguen siendo la fuente durable; Engram no guarda secretos, `.env` reales ni datos de ventas.
- Botón **Consultar Precios** en la vista de venta (reemplaza al obsoleto "Actualizar precios"): abre un diálogo con la lista de precios vigentes y un filtro sencillo por producto o "Todos los productos". Refresca el catálogo desde el servidor cuando hay conexión; sin conexión muestra la caché local.
- Botón **Volver a ventas** en la pantalla de login de administración, para salir del login sin recargar la página.
- **Impresión térmica Bluetooth de tickets (58 mm ESC/POS)**: botón "Imprimir ticket" en el comprobante de venta. Usa Web Bluetooth API (Chrome/Edge Android) para conectar la impresora (MTP-II / PT-210) y enviar comandos ESC/POS directamente. Módulo `public/printer.js` con funciones puras testeables (`encodeText`, `formatItemLine`, `buildTicketBytes`) y conexión GATT.
- **Diálogo de detalle de venta en administración**: botón "Ver" en cada venta abre un diálogo con el detalle completo (folio, fecha, cliente, líneas, totales) y un botón "🖨️ Reimprimir" que reimprime el ticket por Bluetooth. Las ventas anuladas muestran el motivo pero no permiten anular de nuevo.
- **Web Bluetooth requiere HTTPS**: `isWebBluetoothAvailable` verifica `window.isSecureContext` y el mensaje de error guía a la URL HTTPS de Tailscale Serve (`gym-node-02.tail4a98b6.ts.net`), que es el secure context necesario.

### Cambiado
- **Compartir con producto primero (formato anterior)**: las líneas del PNG y del respaldo en texto usaban `Producto · Cantidad # Talla`; el nuevo formato de venta agrupa bajo una cabecera única.
- **Mitigación de autocompletado de credenciales**: el cliente opcional usa `autocomplete="off"` y un nombre específico de venta; el password admin queda dentro de un formulario de login con `current-password`. Son indicaciones estándar y no garantizan que Chrome ignore sus propias heurísticas.
- **Formato térmico sin pérdida**: los nombres largos se envuelven dentro de las 32 columnas en tickets de venta, resúmenes de taller, detalles por cliente y encargos individuales.
- **Caché PWA `cm-sales-v20`**: distribuye de forma alineada los tres temas, el orden de compartición y las sugerencias inline dentro del shell offline.

### Corregido
- `createSale` devuelve una venta existente por UUID antes de revalidar precios contra el catálogo vigente, para que un replay idempotente siga funcionando tras cambios de precio.
- El historial de encargos entregados usa la clase `.encargo-card.delivered`, alineada con el CSS existente.
- La documentación ya no presenta la impresión térmica Bluetooth como pendiente; ahora describe la implementación actual.
- El producto seleccionado ahora queda resaltado y anuncia su estado con `aria-pressed`.
- Dentro de cada producto, las tallas numéricas se ordenan de menor a mayor y aparecen antes
  que las tallas de letras, sin mutar el carrito original.
- **Consultar precios** usa un botón rectangular con icono y estilo propio para no confundirse
  con los botones redondos de productos.
- El ticket térmico separa el prefijo de las tallas de letras (`T M` en vez de `TM`).
- Carrito, comprobante, detalle administrativo y ticket térmico muestran explícitamente el
  precio unitario (`c/u`) además del total de cada línea.
- Al pulsar **Salir** en el panel de administración, la sesión se cierra y la app regresa al panel principal de venta. Antes quedaba atrapada en la pantalla de login del admin, sin forma de volver a la venta.
- La caché PWA sube a `cm-sales-v5` para distribuir los cambios del frontend (el service worker es cache-first para los assets; sin el bump, los clientes ejecutan el `app.js` anterior).
- La caché PWA sube a `cm-sales-v6` para distribuir el módulo de impresión y el botón del comprobante.
- La caché PWA sube a `cm-sales-v10` para distribuir la presentación explícita del precio unitario.
- La caché PWA sube a `cm-sales-v11` para distribuir las mejoras de selección, orden y presentación.

### Compatibilidad de datos
- Para el ajuste de idempotencia descrito arriba no se modificaron los contratos de API ni el esquema SQLite; las mejoras posteriores de este Unreleased sí agregan correcciones administrativas y esquema v3. El catálogo persistido no se modifica por tallas o precios manuales.

## [0.1.0] — 2026-08-24

Primera versión completa y pequeña de la calculadora de ventas de Creaciones Melvin
(rama `feat/mobile-sales-pwa`). Reemplaza la app estática anterior.

### Añadido
- **Backend Node 24 sin dependencias** (`http`, `node:sqlite`, `crypto`, `node:test`).
  - Venta idempotente por UUID, folio central secuencial, snapshots por línea
    (nombre/talla/precio), timestamps cliente/servidor, `deviceId`, estado.
  - Descuento manual validado (no negativo, ≤ subtotal).
  - Catálogo en SQLite, seed desde `productos.json` (incluye Short), reemplazo admin.
  - En la versión inicial, anulación con motivo sin edición ni eliminación de ventas; las correcciones auditadas de ventas activas se añadieron después.
  - Login admin con scrypt + sesiones + CSRF token + `Origin` check + rate-limit.
  - Cookie `HttpOnly; SameSite=Strict; Secure` configurable.
  - `SELLER_TOKEN` opcional para el endpoint de ventas (`X-Seller-Token`).
  - Audit log de acciones administrativas.
  - CSP estricta (sin inline), `nosniff`, `no-referrer`, body ≤ 64 KB, queries parametrizadas.
- **PWA frontend mobile-first en español**: producto → talla → cantidad, carrito,
  descuento, cliente opcional, comprobante, modo offline (IndexedDB), indicador de
  conexión y pendientes, sincronización automática, panel admin (ventas/catálogo/auditoría).
  - `domain.js` con lógica pura testeada por separado.
- **Operaciones**: `Dockerfile` (no root, cap_drop ALL, healthcheck), `compose.yaml`
  (volumen persistente, sin docker.sock), `.env.example`, `scripts/backup.mjs`
  (respaldo consistente VACUUM INTO + sha256), `scripts/seed.js`, `scripts/gen-icons.mjs`.
- **CI** GitHub Actions (`npm test` + `npm run check` en Node 24).
- **Despliegue:** versión activa en `gym-node-02` por `192.168.1.134:3002`, limitada a
  LAN/subnet router, con volumen SQLite persistente, respaldo verificado e imagen de rollback.
- **Documentación**: README completo, `docs/DECISIONS.md`, este changelog.
- **Restore drill automatizado** (`test/backup.test.js`): respaldo → borrado →
  restauración → verificación de integridad.

### Cambiado
- Reemplazada la app estática anterior (HTML/CSS/JS + productos.json) por la PWA con backend.
- El panel de catálogo ahora permite agregar productos con tallas numéricas, tallas en
  letras y tallas personalizadas, además de editar precios.
- El carrito, el payload de venta y el comprobante agrupan automáticamente las líneas por
  categoría/producto aunque se seleccionen intercaladas.

### Corregido
- El guardado del catálogo muestra estado de progreso, éxito o error junto al botón y
  actualiza inmediatamente la vista de ventas y la caché local.
- Las vistas con el atributo `hidden` se ocultan correctamente aunque tengan estilos
  `display`, evitando que venta y administración aparezcan al mismo tiempo.
- La caché PWA sube a `cm-sales-v3` para entregar la interfaz corregida.
- El login admin comprueba inmediatamente que el navegador conservó la cookie de sesión;
  las llamadas API envían credenciales same-origin de forma explícita y un 401 obliga a
  volver a identificarse con un mensaje claro, sin afirmar que el catálogo fue guardado.
- Las sesiones admin ahora persisten en SQLite (solo se guarda SHA-256 del token) y siguen
  siendo válidas después de reiniciar el servidor o al compartir la BD entre instancias.
- La caché PWA sube a `cm-sales-v4` para distribuir estos cambios.

### No incluido en esta versión
- En v0.1.0 no había edición/eliminación de ventas; Unreleased incorpora corrección auditada de ventas activas, no eliminación.
- Restauración manual con verificación en vivo (solo drill automatizado).
- Impresión térmica Bluetooth de tickets de 53 mm u 80 mm (próxima implementación de este
  proyecto; independiente de la Epson TM usada por Gym OS).
