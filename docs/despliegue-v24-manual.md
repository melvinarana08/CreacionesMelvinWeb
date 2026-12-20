# Despliegue manual de POS v24

Este procedimiento está pensado para que el operador ejecute cada etapa y revise su resultado antes de continuar. No es un script para copiar de una vez.

v24 agrega **editar y borrar clientes guardados** desde la vista Clientes. No cambia el esquema de la base.

## Estado y artefactos (verificados)

- Commit desplegado: `1ad9aca` (`feat(pos): rename and delete saved customers` + evidencia ODD).
- Archivo en el servidor: `/tmp/creaciones-melvin-v24-1ad9aca.tar.gz` (160.650 bytes).
- SHA-256 esperado del archivo: `76b7e3a94576cb89bed1e8ce0aa86729b8beeda25e7bcefb75fea708a85c451d`.
- Respaldo previo verificado: `/home/operator1/backups/sales-2026-09-30T23-04-56-156Z.db` (229.376 bytes; su `.sha256` está al lado).
- El respaldo contiene 89 ventas, 27 clientes y esquema v3. v24 **no cambia el esquema**.
- Release aplicado: `/home/operator1/releases/creaciones-melvin-v24-1ad9aca-20260930-1705`.
- Release anterior (rollback): `/home/operator1/releases/creaciones-melvin-v23-324f0ef-20260930-1626`.
- Stack: `/home/operator1/stacks/creaciones-melvin` (contiene `.env` y `rollback.sh`).
- Producción: `http://192.168.1.134:3002`; proyecto Compose `creaciones-melvin`; contenedor `creaciones-melvin-sales-1`.

El despliegue se ejecutó el 2026-09-30 a las 17:05 (hora del servidor). La verificación posterior confirmó health `ok`, contenedor saludable, caché `cm-sales-v24`, assets HTTP 200, esquema v3 con 89 ventas y 27 clientes, y el volumen persistente montado. Se mantienen los pasos siguientes como registro reproducible.

## 1. Conectarse al servidor

```sh
ssh root@100.97.20.79
```

Tailscale puede pedir una verificación adicional la primera vez. Completala en el navegador y reintentá el `ssh`.

## 2. Definir rutas y validar precondiciones

```sh
archive=/tmp/creaciones-melvin-v24-1ad9aca.tar.gz
release=/home/operator1/releases/creaciones-melvin-v24-1ad9aca-20260930-1705
stack=/home/operator1/stacks/creaciones-melvin
backup_dir=/home/operator1/backups
backup_name=sales-2026-09-30T23-04-56-156Z.db
base=http://192.168.1.134:3002
```

Verificá el artefacto y el respaldo. Ambos checksums tienen que coincidir:

```sh
printf '%s  %s\n' '76b7e3a94576cb89bed1e8ce0aa86729b8beeda25e7bcefb75fea708a85c451d' "$archive" | sha256sum -c -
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

Notas: el host no tiene `node`, por eso el respaldo corre dentro del contenedor. Usá `docker exec cat` y no `docker cp`: `/tmp` del contenedor es `tmpfs` y `docker cp` no lo puede leer.

## 3. Preparar un release nuevo

No extraigas sobre el release anterior ni sobre el directorio del stack. Si el destino ya existe, detenete.

```sh
mkdir "$release"
tar -xzf "$archive" -C "$release"
```

No hace falta `chown`: Docker construye y lee el directorio del proyecto como root.

Confirmá que el release trae v24 y que Compose acepta la configuración usando el `.env` existente, sin imprimir sus valores:

```sh
grep -F 'cm-sales-v24' "$release/public/sw.js"
grep -E "swVersion = .v24" "$release/public/app.js"
grep -cF 'renameClient' "$release/server/store.js"
grep -cF 'putClient' "$release/public/api.js"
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
curl -fsS "$base/sw.js" | grep -F 'cm-sales-v24'
```

Comprobá que los recursos principales respondan HTTP 200:

```sh
for asset in app.js api.js domain.js ui-interactions.js styles.css storage.js; do
  code=$(curl -sS -o /dev/null -w '%{http_code}' "$base/$asset")
  printf '%s %s\n' "$asset" "$code"
  test "$code" = 200
done
```

Confirmá el esquema y que no se perdieron ventas ni clientes. Los conteos pueden ser mayores a los del respaldo si hubo movimientos nuevos; nunca deberían ser menores:

```sh
docker exec creaciones-melvin-sales-1 node --input-type=module -e 'import {DatabaseSync} from "node:sqlite"; const db=new DatabaseSync("/app/data/sales.db",{readOnly:true}); const schema=db.prepare("SELECT value FROM meta WHERE key=?").get("schema_version")?.value; const sales=db.prepare("SELECT COUNT(*) AS n FROM sales").get().n; const clients=db.prepare("SELECT COUNT(*) AS n FROM clients").get().n; console.log(JSON.stringify({schema,sales,clients})); db.close(); if(schema!=="3" || sales<89 || clients<27) process.exit(1);'
```

### Prueba funcional de los endpoints nuevos

Esta prueba crea dos clientes de prueba, ejercita renombrar, conflicto y borrado, y **los elimina al final**, así que no deja residuos. Corré los seis comandos seguidos y después volvé a contar clientes: debe quedar igual que antes.

```sh
curl -fsS -X POST "$base/api/clients" -H 'Content-Type: application/json' -d '{"name":"ZZ Smoke Uno"}'; echo
curl -fsS -X PUT  "$base/api/clients" -H 'Content-Type: application/json' -d '{"from":"ZZ Smoke Uno","to":"ZZ Smoke Dos"}'; echo
curl -fsS -X POST "$base/api/clients" -H 'Content-Type: application/json' -d '{"name":"ZZ Smoke Tres"}'; echo
printf 'conflicto esperado 409: '
curl -sS -o /dev/null -w '%{http_code}\n' -X PUT "$base/api/clients" -H 'Content-Type: application/json' -d '{"from":"ZZ Smoke Dos","to":"ZZ Smoke Tres"}'
printf '404 esperado: '
curl -sS -o /dev/null -w '%{http_code}\n' -X DELETE "$base/api/clients?name=NoExisteZZ"
curl -fsS -X DELETE "$base/api/clients?name=ZZ%20Smoke%20Dos"; echo
curl -fsS -X DELETE "$base/api/clients?name=ZZ%20Smoke%20Tres"; echo
```

Resultado esperado: dos nombres creados, un rename con el nombre nuevo, `409` en el conflicto, `404` en el borrado inexistente y dos borrados correctos. Si el `409` o el `404` no aparecen, detenete: los endpoints no se comportan como se espera.

Volvé a contar para confirmar que no quedó nada de prueba:

```sh
docker exec creaciones-melvin-sales-1 node --input-type=module -e 'import {DatabaseSync} from "node:sqlite"; const db=new DatabaseSync("/app/data/sales.db",{readOnly:true}); console.log(db.prepare("SELECT COUNT(*) AS n FROM clients").get().n); db.close();'
```

Verificá otra vez el volumen persistente:

```sh
docker inspect creaciones-melvin-sales-1 --format '{{range .Mounts}}{{println .Name .Destination}}{{end}}' | grep -F 'creaciones-melvin_sales-data /app/data'
```

Si todas las comprobaciones pasan, registrá la fecha, el release y el resultado. No elimines el release anterior, el `.env`, el volumen ni el respaldo.

## 6. Prueba manual de la interfaz

Desde un navegador de escritorio y un dispositivo móvil, comprobá:

- Abrir **Clientes** y ver que cada nombre tiene **Editar** y **Borrar**.
- Editar un nombre con tilde mal escrita: Enter guarda, Escape cancela, y el cambio persiste al recargar.
- Intentar renombrar a un nombre ya existente: debe avisar del duplicado y sugerir borrarlo en vez de renombrar.
- Borrar un cliente: debe pedir confirmación y aclarar que las ventas y encargos ya registrados conservan el nombre.
- Confirmar que una venta o un encargo viejo de ese cliente sigue mostrando el nombre original.
- Si usás una PWA instalada, confirmar que actualiza al shell `cm-sales-v24` y probarla sin conexión.

## Rollback

Si el release nuevo falla y decidís volver atrás, volvé a levantar el release anterior:

```sh
prev=/home/operator1/releases/creaciones-melvin-v23-324f0ef-20260930-1626
stack=/home/operator1/stacks/creaciones-melvin
docker compose --project-directory "$prev" --env-file "$stack/.env" -f "$prev/compose.yaml" up -d --build
curl -fsS http://192.168.1.134:3002/api/health
```

El volumen `creaciones-melvin_sales-data` se conserva: el rollback no toca los datos. No uses `$stack/rollback.sh` salvo emergencia total: ese script hace `docker compose down` y resetea `tailscale serve`.

## Notas operativas

- Al pegar un bloque en la terminal del servidor, evitá comillas simples anidadas si el bloque viene dentro de un `ssh '...'`: una comilla interna corta el script y no se ejecuta nada.
- Si el despliegue lo lanza un agente, conviene separar la preparación del release (crear y extraer) de `docker compose config -q` y de `up -d --build`, porque los comandos combinados pueden quedar bloqueados por la política de seguridad.
- No uses este procedimiento para cambiar secretos, limpiar datos, eliminar releases ni restaurar respaldos sobre producción. Ante cualquier resultado inesperado, detenete y solicitá revisión antes de continuar.
