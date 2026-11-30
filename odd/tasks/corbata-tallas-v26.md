# Corbata con tallas Infantil y Juvenil

Base desplegada y fusionada `9493154`. Rama `feat/grouped-ticket-lines-quantity-ux`, estrategia `single-pr`. Pruebas con `node:test` y `npm run check`.

## Specs

- S1. «corbata tendría sus opciones de Talla como Infantil y Juvenil» y «no vayas a ponerle Infantil S o Juvenil M deja únicamente Infantil y Juvenil como opción de Corbata».
- S2. «Haz ese pequeño cambio y haz el despliego luego cierra todo en merge te autorizo».

## Tasks

- [x] T1 · S1 · Inline con verificación independiente · Corbata usa las tallas directas y recibe ventas pendientes del formato anterior. La suite pasó con 221 pruebas.
- [ ] T2 · S2 · Inline con verificación independiente · Desplegar la versión, convertir el catálogo persistido y verificar LAN y Cloudflare antes del merge.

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
