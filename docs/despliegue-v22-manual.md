# Despliegue manual de POS v22

Este procedimiento está pensado para que el operador ejecute cada etapa y revise su resultado antes de continuar. No es un script para copiar de una vez.

## Estado y artefactos preparados

- Commit publicado en GitHub: `8a2a3204c06bb3357da60d6113fb5acfb4dd0c8b` (`feat(pos): improve sales and customer workflows`).
- Archivo ya copiado al servidor: `/tmp/creaciones-melvin-v22-8a2a320.tar.gz`.
- SHA-256 esperado del archivo: `1b55052f227c69ed2ffe65569259c460ea5951e272aacf9e0ba540d13b6be492`.
- Respaldo previo verificado: `/home/operator1/backups/sales-2026-09-30T03-14-09-333Z.db`.
- SHA-256 esperado del respaldo: `fefad77c79991ca73abe8e660234319fe36414c68de3d2e6c40e1b8c6e926709`.
- El respaldo contiene 88 ventas y esquema v2. La app nueva migra la base a esquema v3 al iniciar.
- Destino previsto: `/home/operator1/releases/creaciones-melvin-v22-8a2a320-20260930-0315`.
- Producción: `http://192.168.1.134:3002`; servicio Docker: `creaciones-melvin-sales-1`.

El despliegue se ejecutó manualmente el 2026-09-30. La revisión posterior de solo lectura confirmó health HTTP 200, contenedor saludable, caché `cm-sales-v22`, schema SQLite v3, 88 ventas y el volumen persistente montado. Se mantienen los pasos siguientes como registro reproducible del procedimiento. Las comprobaciones de navegador/PWA instalada todavía requieren validación manual.

## 1. Conectarse al servidor

Desde una terminal local con acceso Tailscale:

```sh
ssh root@100.97.20.79
```

Ejecutá los pasos siguientes dentro de la sesión del servidor. No copies secretos ni el contenido de `.env` al repositorio o al chat.

## 2. Definir rutas y validar precondiciones

```sh
archive=/tmp/creaciones-melvin-v22-8a2a320.tar.gz
release=/home/operator1/releases/creaciones-melvin-v22-8a2a320-20260930-0315
stack=/home/operator1/stacks/creaciones-melvin
backup_dir=/home/operator1/backups
base=http://192.168.1.134:3002
```

Verificá el artefacto y el respaldo. Ambos checksums tienen que coincidir:

```sh
printf '%s  %s\n' '1b55052f227c69ed2ffe65569259c460ea5951e272aacf9e0ba540d13b6be492' "$archive" | sha256sum -c -
(cd "$backup_dir" && sha256sum -c sales-2026-09-30T03-14-09-333Z.db.sha256)
```

Confirmá que siguen disponibles la configuración y el procedimiento de rollback, que el destino es nuevo, y que el servicio actual está saludable:

```sh
test -f "$stack/.env"
test -x "$stack/rollback.sh"
test ! -e "$release"
curl -fsS "$base/api/health"
docker ps --filter name=creaciones-melvin-sales-1 --format '{{.Names}} {{.Status}}'
docker inspect creaciones-melvin-sales-1 --format '{{range .Mounts}}{{println .Name .Destination}}{{end}}'
```

Antes del despliegue, el último comando debe mostrar `creaciones-melvin_sales-data /app/data`. Si falla un checksum, el healthcheck, la verificación de rutas o el volumen, **pará y no sigas**.

## 3. Preparar un release nuevo

No extraigas sobre el release anterior ni sobre el directorio del stack. Si el directorio de destino ya existe, detenete y no lo sobrescribas.

```sh
mkdir "$release"
tar -xzf "$archive" -C "$release"
chown -R operator1:operator1 "$release"
```

Confirmá que Compose acepta la configuración usando el `.env` existente, sin imprimir sus valores:

```sh
docker compose --project-directory "$release" --env-file "$stack/.env" -f "$release/compose.yaml" config -q
```

Si cualquiera de estos pasos falla, detenete. No borres el release ni ejecutes rollback automáticamente.

## 4. Aplicar el release

Este paso reemplaza el contenedor en ejecución y arranca la migración v2→v3. El nombre de proyecto de Compose conserva el volumen nombrado existente. Ejecutalo solo si el respaldo, sus checksums, el release nuevo y `config -q` pasaron:

```sh
docker compose --project-directory "$release" --env-file "$stack/.env" -f "$release/compose.yaml" up -d --build
```

Esperá a que el servicio quede saludable. Si el comando falla o el servicio no recupera salud, **no ejecutes más pasos ni borres nada**; guardá el error exacto y pedí revisión antes de decidir un rollback.

## 5. Verificar producción

```sh
curl -fsS "$base/api/health"
docker compose --project-directory "$release" --env-file "$stack/.env" -f "$release/compose.yaml" ps
curl -fsS "$base/sw.js" | grep -F 'cm-sales-v22'
```

Comprobá que los recursos principales respondan HTTP 200:

```sh
for asset in app.js api.js domain.js ui-interactions.js styles.css; do
  code=$(curl -sS -o /dev/null -w '%{http_code}' "$base/$asset")
  printf '%s %s\n' "$asset" "$code"
  test "$code" = 200
done
```

Confirmá que la migración terminó y que no se perdieron ventas. El conteo puede ser superior a 88 si hubo ventas nuevas durante la ventana; nunca debería ser menor que el respaldo:

```sh
docker exec creaciones-melvin-sales-1 node --input-type=module -e 'import {DatabaseSync} from "node:sqlite"; const db=new DatabaseSync("/app/data/sales.db",{readOnly:true}); const schema=db.prepare("SELECT value FROM meta WHERE key=?").get("schema_version")?.value; const sales=db.prepare("SELECT COUNT(*) AS n FROM sales").get().n; console.log(JSON.stringify({schema,sales})); db.close(); if(schema!=="3" || sales<88) process.exit(1);'
```

Verificá otra vez el volumen persistente:

```sh
docker inspect creaciones-melvin-sales-1 --format '{{range .Mounts}}{{println .Name .Destination}}{{end}}' | grep -F 'creaciones-melvin_sales-data /app/data'
```

Si todas las comprobaciones pasan, registrá la fecha, el release y el resultado. No elimines el release anterior, el `.env`, el volumen ni el respaldo.

## 6. Prueba manual de la interfaz

Desde un navegador de escritorio y un dispositivo móvil, comprobá:

- Agregar una talla/precio manual y confirmar que no se modifica el catálogo.
- Ver el resumen junto a **Agregar** y ajustar cantidades desde la revisión del carrito.
- Corregir una venta activa desde su detalle y confirmar que una venta anulada no se puede editar.
- Crear un cliente, probar una búsqueda con error tipográfico y recorrer el menú lateral.
- Ciclar Claro → Noche → E-ink → Claro.
- Si usás una PWA instalada, confirmar que actualiza al shell `cm-sales-v22` y probarla sin conexión.

No uses este procedimiento para cambiar secretos, limpiar datos, eliminar releases o ejecutar rollback. Ante cualquier resultado inesperado, detenete y solicitá revisión antes de continuar.
