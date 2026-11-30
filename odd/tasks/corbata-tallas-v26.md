# Corbata con tallas Infantil y Juvenil

Base desplegada y fusionada `9493154`. Rama `feat/grouped-ticket-lines-quantity-ux`, estrategia `single-pr`. Pruebas con `node:test` y `npm run check`.

## Specs

- S1. «corbata tendría sus opciones de Talla como Infantil y Juvenil» y «no vayas a ponerle Infantil S o Juvenil M deja únicamente Infantil y Juvenil como opción de Corbata».
- S2. «Haz ese pequeño cambio y haz el despliego luego cierra todo en merge te autorizo».

## Tasks

- [x] T1 · S1 · Inline con verificación independiente · Corbata usa las tallas directas y recibe ventas pendientes del formato anterior. Pasaron 221 pruebas en `c81ac80`.
- [x] T2 · S2 · Inline con verificación independiente · Versión `c81ac80` desplegada, catálogo convertido y verificado por LAN y Cloudflare.

## Log

### L1 · Solicitud original

> Acabo de revisar y quiero un último ajuste, olvide decirte que corbata tendría sus opciones de Talla como Infantil y Juvenil y debe perder la otra opción extra de S y M únicamente el producto es Corbata y su "talla" se va manejar como Infantil o Juvenil nada más dado que implícitamente ya queda sabido que son, no vayas a ponerle Infantil S o Juvenil M deja únicamente Infantil y Juvenil como opción de Corbata. Haz ese pequeño cambio y haz el despliego luego cierra todo en merge te autorizo

### L2 · Estado inicial

- El catálogo de producción tiene `Corbata Infatil` con S y `Corbata Juvenil` con M. La conversión utiliza los precios en centavos del catálogo activo.
- La vista usará el selector de talla común. La entrada de una venta conserva la validación de precios, acepta las referencias anteriores en cola y registra con la identidad canónica. Las ventas históricas se conservan como snapshots.
- La conversión persistente se ejecutará explícitamente en el despliegue, con respaldo y transacción. El catálogo se puede leer en ambos formatos durante la transición.

### L3 · Pruebas de v26

- Las pruebas reprodujeron la falta de la opción directa, la incompatibilidad de las ventas en cola y la precarga sin las rutas versionadas. Después del cambio pasaron `npm test` con 221 pruebas y `npm run check`.
- Chromium cargó v26 sobre la caché de v25 y mostró exclusivamente Infantil y Juvenil con y sin red. Los módulos modificados tienen rutas versionadas y el Service Worker precarga las respuestas vigentes.
- La verificación independiente pasó 115 pruebas enfocadas y confirmó la correspondencia entre HTML, módulos y precarga. La conversión persistente se comprobará en el servidor.

### L4 · Despliegue v26

- El servidor construyó la imagen desde el paquete del commit `c81ac80`, con checksum verificado. Antes de activarla, se respaldó SQLite y se validó que el respaldo contenía 138 ventas.
- La conversión persistente dejó Corbata con Infantil a $1.85 y Juvenil a $2.00. Se comprobó que conserva el resto del catálogo, mantiene el historial disponible y se puede volver a ejecutar sin cambios. SQLite pasó la verificación de integridad.
- Por LAN y HTTPS autenticado, la aplicación, el catálogo y la caché v26 respondieron correctamente. La verificación independiente confirmó el catálogo de LAN y la redirección del subdominio a Cloudflare Access.
- Se revocó la credencial de prueba de HTTPS y se verificó que la regla de acceso por correo siguiera activa. GitHub registra las comprobaciones y el cierre del PR de esta entrega.
