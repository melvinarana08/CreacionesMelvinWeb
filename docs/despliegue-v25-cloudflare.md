# Creaciones Melvin v25 en LAN y Cloudflare

El 29 de noviembre de 2026 se desplegó el commit `9493154` en `gym-node-02`. Los dos accesos sirven la misma aplicación y la misma base de ventas.

| Acceso | Dirección |
| --- | --- |
| Red local | [POS por LAN](http://192.168.1.134:3002/) |
| Remoto | [POS por Cloudflare](https://creaciones.elitefitnessgymarce.com/) |

El subdominio usa Cloudflare Access con PIN de un solo uso para la cuenta autorizada inicialmente. Para incorporar a otro operador, agregue su correo a la política reutilizable **Creaciones Melvin - Cuenta autorizada**. Si un dispositivo instalado por LAN va a usar el subdominio, sincronice primero sus ventas pendientes desde la dirección anterior. El navegador mantiene una cola local por origen.

## Configuración aplicada

| Recurso | Valor |
| --- | --- |
| Release | `/home/operator1/releases/creaciones-melvin-v25-9493154` |
| Configuración Compose | `.env` del stack y `https-host.env` del release |
| Volumen SQLite | `creaciones-melvin_sales-data`, montado en `/app/data` |
| Respaldo previo | `/home/operator1/backups/sales-2026-11-30T04-14-00-774Z.db` y su archivo `.sha256` |
| App Access | **Creaciones Melvin**, para todo el subdominio |
| Túnel dedicado | `gym-node-02-creaciones-melvin` |
| Conector | `creaciones-melvin-cloudflared`, versión 2026.11.2 y reinicio automático |
| DNS | CNAME con proxy al túnel dedicado |

El túnel dirige el subdominio a `http://192.168.1.134:3002`, conserva el encabezado `Host` y valida el JWT de Access contra la audiencia de la aplicación. La regla de cierre responde 404. El POS usa `COOKIE_SECURE=false` en LAN y fija la cookie segura para el subdominio mediante `SECURE_COOKIE_HOST`. [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/) · [Validación del token en el origen](https://developers.cloudflare.com/tunnel/reference/origin-parameters/)

El conector lee su credencial desde `/home/operator1/stacks/creaciones-melvin/cloudflare/tunnel.token`, montada en modo de solo lectura. Usa la imagen `cloudflare/cloudflared@sha256:55c7e3e8d89d5e8d20b75a82f3602cbf98e06db406e73e282073cfdc5a9a3af6`.

## Verificación

- En LAN, `/api/health` respondió `ok`, el service worker sirvió `cm-sales-v25`, el historial respondió 200 y Administración respondió 401 sin sesión.
- En el subdominio, HTTP redirigió a HTTPS. La portada y el historial por HTTPS redirigieron a Cloudflare Access al consultar sin credenciales.
- Una prueba autorizada por HTTPS recibió la página, el service worker v25 y el historial con HTTP 200. Una consulta del historial devolvió la misma respuesta en LAN y por HTTPS. Administración siguió exigiendo una sesión propia. La credencial y la política temporales de la prueba fueron retiradas.
- `PRAGMA quick_check` confirmó la integridad de SQLite. El esquema v3 y los conteos de 137 ventas y 35 clientes coincidieron con el respaldo previo durante el despliegue.

Para repetir la comprobación de LAN desde el servidor:

```sh
curl -fsS http://192.168.1.134:3002/api/health
curl -fsS http://192.168.1.134:3002/sw.js | grep -F "cm-sales-v25"
docker inspect -f '{{.State.Health.Status}}' creaciones-melvin-sales-1
docker inspect -f '{{.State.Status}}' creaciones-melvin-cloudflared
```

Para repetir la prueba remota, abra el subdominio en una ventana privada, inicie sesión con el correo autorizado y confirme que abre **Historial de ventas**. Sin esa sesión, el punto de venta debe redirigir a Access.

## Rollback a v24

1. Detenga el conector `creaciones-melvin-cloudflared` y retire en Cloudflare DNS el CNAME de `creaciones.elitefitnessgymarce.com` que apunta al túnel dedicado.
2. En `gym-node-02`, vuelva a activar el release anterior con su configuración de Compose. El comando vuelve a montar el volumen de ventas existente.

```sh
prev=/home/operator1/releases/creaciones-melvin-v24-1ad9aca-20260930-1705
stack=/home/operator1/stacks/creaciones-melvin
docker compose --project-directory "$prev" --env-file "$stack/.env" \
  -f "$prev/compose.yaml" up -d --build --wait --wait-timeout 55 sales
curl -fsS http://192.168.1.134:3002/api/health
curl -fsS http://192.168.1.134:3002/sw.js | grep -F "cm-sales-v24"
```

Para reactivar el subdominio después del rollback, active v25, inicie el conector dedicado con `docker start creaciones-melvin-cloudflared` y compruebe la ruta protegida y el estado del túnel antes de volver a crear el CNAME.
