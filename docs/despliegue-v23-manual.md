# Despliegue manual de POS v23

Este procedimiento está pensado para que el operador ejecute cada etapa y revise su resultado antes de continuar. No es un script para copiar de una sola vez.

## Estado y artefactos (verificados)

- Commit desplegado: `324f0ef` (`feat(pos): polish sync, theme, and sales controls` + evidencia ODD).
- Archivo en el servidor: `/tmp/creaciones-melvin-v23-324f0ef.tar.gz`.
- SHA-256 esperado del archivo: `e344a6d2d64aade92b99b1858b049adfe0b16a4dde3beb42b89686157314e51a`.
- Respaldo previo verificado: `/home/operator1/backups/sales-2026-09-30T22-26-01-546Z.db` (su `.sha256` está al lado).
- El respaldo contiene 89 ventas y esquema v3. v23 **no cambia el esquema**: v22 ya migró a v3.
- Release aplicado: `/home/operator1/releases/creaciones-melvin-v23-324f0ef-20260930-1626`.
- Release anterior (rollback): `/home/operator1/releases/creaciones-melvin-v22-8a2a320-20260930-0315`.
- Stack: `/home/operator1/stacks/creaciones-melvin` (contiene `.env` y `rollback.sh`).
- Producción: `http://192.168.1.134:3002`; proyecto Compose `creaciones-melvin`; contenedor `creaciones-melvin-sales-1`.
- Definición del proyecto de despliegue: `docs/despliegue-v23-manual.md`.

El despliegue se ejecutó el 2026-09-30 a las 16:27 (hora del servidor). La verificación posterior confirmó health `ok`, contenedor saludable, caché `cm-sales-v23`, siete assets HTTP 200, esquema v3 con 89 ventas y el volumen persistente montado. Se mantienen los pasos siguientes como registro reproducible.

## 1. Conectarse al servidor

```sh
ssh root@100.97.20.79
```

Tailscale puede pedir una verificación adicional la primera vez. Completala en el navegador y reintentá el `ssh`.

## 2. Definir rutas y validar precondiciones

```sh
archive=/tmp/creaciones-melvin-v23-324f0ef.tar.gz
release=/home/operator1/releases/creaciones-melvin-v23-324f0ef-20260930-1626
stack=/home/operator1/stacks/creaciones-melvin
backup_dir=/home/operator1/backups
backup_name=sales-2026-09-30T22-26-01-546Z.db
base=http://192.168.1.134:3002
```

Verificá el artefacto y el respaldo. Ambos checksums tienen que coincidir:

```sh
printf '%s  %s\n' 'e344a6d2d64aade92b99b1858b049adfe0b16a4dde3beb42b89686157314e51a' "$archive" | sha256sum -c -
(cd "$backup_dir" && sha256sum -c "$backup_name.sha256")
```

Confirmá configuración, rollback, destino libre y salud actual:

```sh
test -f "$stack/.env"
test -x "$stack/rollback.sh"
test ! -e "$release"        # solo si vas a desplegar de nuevo
curl -fsS "$base/api/health"
docker ps --filter name=creaciones-melvin-sales-1 --format '{{.Names}} {{.Status}}'
docker inspect creaciones-melvin-sales-1 --format '{{range .Mounts}}{{println .Name .Destination}}{{end}}'
```

El último comando debe mostrar `creaciones-melvin_sales-data /app/data`. Si falla un checksum, el healthcheck, la verificación de rutas o el volumen, **pará y no sigas**.

Si el respaldo listado ya no existe o querés uno fresco, generá uno nuevo antes de continuar:

```sh
docker exec creaciones-melvin-sales-1 sh -c 'rm -rf /tmp/bkp && mkdir -p /tmp/bkp && node /app/scripts/backup.mjs /tmp/bkp'
name=$(docker exec creaciones-melvin-sales-1 sh -c 'ls /tmp/bkp | grep -v sha256')
docker exec creaciones-melvin-sales-1 cat "/tmp/bkp/$name" > "$backup_dir/$name"
docker exec creaciones-melvin-sales-1 cat "/tmp/bkp/$name.sha256" > "$backup_dir/$name.sha256"
docker exec creaciones-melvin-sales-1 rm -rf /tmp/bkp
(cd "$backup_dir" && sha256sum -c "$name.sha256")
```

Nota: el host no tiene `node`, por eso el respaldo corre dentro del contenedor. Usá `docker exec cat` y no `docker cp`: `/tmp` del contenedor es `tmpfs` y `docker cp` no lo puede leer.

## 3. Preparar un release nuevo

No extraigas sobre el release anterior ni sobre el directorio del stack. Si el destino ya existe, detenete.

```sh
mkdir "$release"
tar -xzf "$archive" -C "$release"
```

No hace falta `chown`: Docker construye y lee el directorio del proyecto como root.

Confirmá que el release trae v23 y que Compose acepta la configuración usando el `.env` existente, sin imprimir sus valores:

```sh
grep -F 'cm-sales-v23' "$release/public/sw.js"
grep -F "swVersion = 'v23'" "$release/public/app.js"
docker compose --project-directory "$release" --env-file "$stack/.env" -f "$release/compose.yaml" config -q
```

Si cualquiera de estos pasos falla, detenete. No borres el release ni ejecutes rollback automáticamente.

## 4. Aplicar el release

Este paso reemplaza el contenedor en ejecución. Ejecutalo solo si el respaldo, sus checksums, el release nuevo y `config -q` pasaron:

```sh
docker compose --project-directory "$release" --env-file "$stack/.env" -f "$release/compose.yaml" up -d --build
```

Esperá a que el servicio quede saludable. Si el comando falla o el servicio no recupera salud, **no ejecutes más pasos ni borres nada**; guardá el error exacto y pedí revisión antes de decidir un rollback.

## 5. Verificar producción

```sh
curl -fsS "$base/api/health"
docker compose --project-directory "$release" --env-file "$stack/.env" -f "$release/compose.yaml" ps
curl -fsS "$base/sw.js" | grep -F 'cm-sales-v23'
```

Comprobá que los recursos principales respondan HTTP 200:

```sh
for asset in app.js api.js domain.js ui-interactions.js styles.css receipt-image.js printer.js; do
  code=$(curl -sS -o /dev/null -w '%{http_code}' "$base/$asset")
  printf '%s %s\n' "$asset" "$code"
  test "$code" = 200
done
```

Confirmá el esquema, que no se perdieron ventas y que tampoco se inventaron correcciones. El conteo puede ser mayor al del respaldo si hubo ventas nuevas; nunca debería ser menor:

```sh
docker exec creaciones-melvin-sales-1 node --input-type=module -e 'import {DatabaseSync} from "node:sqlite"; const db=new DatabaseSync("/app/data/sales.db",{readOnly:true}); const schema=db.prepare("SELECT value FROM meta WHERE key=?").get("schema_version")?.value; const sales=db.prepare("SELECT COUNT(*) AS n FROM sales").get().n; const corr=db.prepare("SELECT COUNT(*) AS n FROM sale_corrections").get().n; console.log(JSON.stringify({schema,sales,corrections:corr})); db.close(); if(schema!=="3" || sales<89) process.exit(1);'
```

Verificá otra vez el volumen persistente y los cambios de v23 servidos:

```sh
docker inspect creaciones-melvin-sales-1 --format '{{range .Mounts}}{{println .Name .Destination}}{{end}}' | grep -F 'creaciones-melvin_sales-data /app/data'
curl -fsS "$base/domain.js" | grep -A1 'export function formatAddPreview' | tail -1
curl -fsS "$base/" | grep -o 'id="themeButton"[^>]*>[^<]*<'
curl -fsS "$base/" | grep -o 'id="syncStatus"'
```

La vista previa debe devolver `` `${product} ${quantity} # ${size}` `` (producto, cantidad, talla). Si todas las comprobaciones pasan, registrá la fecha, el release y el resultado. No elimines el release anterior, el `.env`, el volumen ni el respaldo.

## 6. Prueba manual de la interfaz

Desde un navegador de escritorio y un dispositivo móvil, comprobá:

- Agregar un ítem y confirmar que el resumen junto a **Agregar** muestra Producto, Cantidad y Talla en ese orden.
- Tocar **Sincronizar** sin ventas pendientes, y después con una venta pendiente (modo avión), verificando que informa progreso y resultado.
- Ciclar el tema con el botón: ☀️ → 🌙 → 📄 → ☀️, y confirmar que el nombre accesible y el anuncio cambian.
- Continuar una venta hasta **Finalizar venta** y verificar que el icono no reemplaza al texto.
- Si usás una PWA instalada, confirmar que actualiza al shell `cm-sales-v23` y probarla sin conexión.

## Rollback

Si el release nuevo falla y decidís volver atrás, volvé a levantar el release anterior:

```sh
prev=/home/operator1/releases/creaciones-melvin-v22-8a2a320-20260930-0315
stack=/home/operator1/stacks/creaciones-melvin
docker compose --project-directory "$prev" --env-file "$stack/.env" -f "$prev/compose.yaml" up -d --build
curl -fsS http://192.168.1.134:3002/api/health
```

El volumen `creaciones-melvin_sales-data` se conserva: el rollback no toca los datos. No uses `$stack/rollback.sh` salvo emergencia total: ese script hace `docker compose down` y resetea `tailscale serve`.

No uses este procedimiento para cambiar secretos, limpiar datos, eliminar releases ni restaurar respaldos sobre producción. Ante cualquier resultado inesperado, detenete y solicitá revisión antes de continuar.
