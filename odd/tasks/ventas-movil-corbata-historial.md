# Ventas móviles, catálogo e historial

Rama `feat/grouped-ticket-lines-quantity-ux`, base `8f80e56`. Entrega `single-pr` mediante unidades de trabajo locales, con `node:test` y `npm run check`. El despliegue depende del preflight del entorno. Estimación inicial de 450–650 líneas de código y pruebas.

## Specs

- S1. «Quiero que órdenes la parte de arriba se mira mucho desorden y ocupa mucho espacio».
- S2. «el el botón de  "agregar"quizás abrirá que agregar uno arriba también o incluso dejar uno flotante para siempre tenerlo a la mano mientras estemos en el apartado de ventas. Hay una opción que nos da como un acceso "ver venta" que podría chocar con el botón flotante revisa eso antes y siempre prioriza la experiencia del usuario y una fácil interfaz.»
- S3. «También quiero funcionar un producto "Corbata" y dentro tener "Infantil" y "Juvenil" como opciones.»
- S4. «Haz una revisión de las tallas cuando se muestras número y letras porque las tallas por letra no están en orden debe ir primero los números luego s, m, l, xl, 2xl, 3xl y asi.»
- S5. «Al ver una venta ya hecha tendría que tener el botón de compartir también en caso que se quiera volver a compartir».
- S6. «y quiero que el poder ventas no tenga restricción pro contraseña y sea facil de encontrar en el panel».
- S7. «y quiero que en el ticket se separen los productos con alguna linea o con algo para que visualmente sea más fácil separar todos los productos.»
- S8. «Y la opción que me das de usas Cloudflare access y tunnel con el sub dominio creaciones.elitefitnessgymarce.com podría ser para aprovechar el dominio que tenemos ya comprado. Haz esas mejoras y si es viable el despliegue en con cloudflare y que funcione por ambos lados tanto en mi servidor y cloudflare pues lo hacemos».

## Tasks

- [x] T1 · S1–S2 · Inline · Encabezado compacto y acciones móviles verificadas a 320 y 390 px.
- [x] T2 · S3–S4 · Inline · Corbata agrupada, variantes y precios conservados, tallas ordenadas en pantalla. Pruebas de dominio y navegador aprobadas.
- [x] T3 · S5–S7 · Inline, con verificación independiente · Historial de lectura, comprobantes compartidos y divisores. Pruebas de permisos, pantalla, PNG y bytes térmicos aprobadas.
- [x] T4 · S8 · Inline, con verificación independiente · Release `9493154` activo en LAN y HTTPS mediante Cloudflare Access. Manual en `docs/despliegue-v25-cloudflare.md`.

## Log

### L1 · Solicitud original

> Quiero que órdenes la parte de arriba se mira mucho desorden y ocupa mucho espacio, el el botón de  "agregar"quizás abrirá que agregar uno arriba también o incluso dejar uno flotante para siempre tenerlo a la mano mientras estemos en el apartado de ventas. Hay una opción que nos da como un acceso "ver venta" que podría chocar con el botón flotante revisa eso antes y siempre prioriza la experiencia del usuario y una fácil interfaz. También quiero funcionar un producto "Corbata" y dentro tener "Infantil" y "Juvenil" como opciones. Haz una revisión de las tallas cuando se muestras número y letras porque las tallas por letra no están en orden debe ir primero los números luego s, m, l, xl, 2xl, 3xl y asi. Al ver una venta ya hecha tendría que tener el botón de compartir también en caso que se quiera volver a compartir y quiero que el poder ventas no tenga restricción pro contraseña y sea facil de encontrar en el panel, y quiero que en el ticket se separen los productos con alguna linea o con algo para que visualmente sea más fácil separar todos los productos. Y la opción que me das de usas Cloudflare access y tunnel con el sub dominio creaciones.elitefitnessgymarce.com podría ser para aprovechar el dominio que tenemos ya comprado. Haz esas mejoras y si es viable el despliegue en con cloudflare y que funcione por ambos lados tanto en mi servidor y cloudflare pues lo hacemos

Se recibieron dos capturas de la vista móvil de Ventas, incluida la barra «Ver venta» de la versión instalada.

### L2 · Exploración

- Se interpreta «poder ventas» como consultar ventas ya registradas. El historial de ventas se expondrá en modo lectura desde el menú y la vista de ventas, con la misma política de vendedor de los comprobantes existentes. Las acciones administrativas conservan sus permisos.
- El agrupamiento de Corbata pertenece al selector. Cada variante conserva el nombre y precio original que valida el servidor y almacena el comprobante.
- El explorador independiente mapeó catálogo, permisos e impresión. El modelo de exploración configurado no estaba disponible y se utilizó el modelo Luna disponible en el runtime.
- `npm test` en el árbol inicial con los cambios locales previos pasó 209 pruebas. Se conservan los cambios ajenos en catálogo, pruebas y documentación.

### L3 · Implementación y pruebas

- Se observaron nueve fallos esperados de las pruebas nuevas y un fallo separado que reproducía la ausencia de divisores en PNG.
- `npm test` pasó 218 pruebas. `npm run check` y `git diff --check` terminaron con código 0.
- Se comprobó con Chromium y SQLite en memoria una venta con Corbata Juvenil y Pantalones. El encabezado midió 76 px a 320 y 390 px. Ambas acciones de la barra quedaron dentro de la pantalla y respondieron al toque. El historial abrió el ticket sin sesión de administración y la prueba recibió el PNG mediante Web Share simulado.
- El acceso dual preserva el mismo origen de datos y distingue cookies según el host HTTPS configurado. Las pruebas locales verificaron la sesión HTTP directa y las cookies de inicio y cierre de sesión para el host HTTPS simulado.
- Se conserva `SELLER_TOKEN` donde esté configurado. La publicación exige preflight con el operador, confirmación del acceso a Cloudflare y al servidor, y una política de Access antes de publicar la ruta.

### L4 · Verificación independiente

- En un workspace temporal, `npm test` pasó 218 pruebas, `npm run check` terminó con código 0 y las cuatro comprobaciones adicionales pasaron. No se reprodujeron bloqueos introducidos por el cambio.
- El hash de la base se mantuvo tras consultas rechazadas y mutaciones sin autorización. La compatibilidad anterior de las cookies y de los comprobantes de un producto se conservó. El comprobante guardado en el dispositivo es una copia histórica que puede preceder a una corrección o anulación en el servidor.
- La implementación local de S8 quedó verificada. El túnel, el control de acceso y la disponibilidad desde el dominio requieren el preflight real.

### L5 · Entrega local y estado del despliegue

- El commit `9493154` entrega T1–T3 y la preparación local de T4. Se incluyeron solo los cambios de esta iteración.
- La evaluación nativa del rango comprometido devolvió riesgo `medium`, `review_due=false` y `under_budget`. La comprobación de permisos se hizo de forma independiente.
- El despliegue de T4 quedó abierto hasta confirmar con el operador la sesión de Cloudflare y el acceso al servidor.

### L6 · Autorización de despliegue

> Ya tienes mi sesión de cloudflare y también ya sabes como conectarte a gym-node-02 via tailscale si puedes hacerlo hazlo si no deja todo listo y documentado para hacerlo

- La sesión de Cloudflare confirmó una zona activa y un nombre disponible. SSH por Tailscale confirmó `gym-node-02`, el release v24 y el volumen de producción.
- Se publicó `9493154` con el mismo volumen SQLite. El respaldo previo pasó el checksum y SQLite confirmó esquema v3 e integridad antes y después del despliegue.
- Cloudflare usa un túnel dedicado y una aplicación de Access con PIN limitada inicialmente a la cuenta autorizada. La ruta valida el JWT en el conector. La consulta anónima fue redirigida a Access.
- El shell, el servicio de salud, la caché v25 y el historial respondieron 200 en una prueba autorizada por HTTPS. Una consulta estable al historial coincidió con LAN. Administración respondió 401 sin sesión propia.
- Se retiraron la credencial y la política temporales de prueba. Guía de operación y rollback en `docs/despliegue-v25-cloudflare.md`.
- La comprobación independiente confirmó el contenedor saludable, el volumen persistente, el historial en LAN, la redirección pública a Access, la política de PIN, el JWT exigido en el túnel y el DNS con proxy.
