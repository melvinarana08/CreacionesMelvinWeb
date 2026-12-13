---
name: creaciones-change-workflow
description: Usa al cambiar Creaciones Melvin con ODD proporcional.
version: 0.2.0
author: Melvin Arana, Hermes Agent
license: MIT
platforms: [linux, macos, windows]
metadata:
  hermes:
    tags: [creaciones-melvin, odd, pwa, node, verification]
    related_skills: [odd-development, odd-review, engram-memory]
---

# Workflow de cambios de Creaciones Melvin (ODD)

Aplica ODD proporcional (`odd-development`) a una PWA pequeña, offline-first y con dinero
real. Este workflow **no** define etapas fijas ni routing por número de archivos: el riesgo
decide cuánta verificación y qué revisión se necesitan, no la ceremonia.

## Cuándo usar

Usa este workflow cuando ocurra al menos una condición:

- El cambio afecta dinero, ventas, anulaciones, correcciones, catálogo, clientes,
  sesiones/autenticación, seguridad o la cola offline y el service worker.
- Hay una decisión de diseño, API, datos o despliegue que debe quedar registrada.
- La implementación cruza `server/`, `public/` y `test/`, y una lista verificable reduce omisiones.
- El usuario pide propuesta, plan, especificación o revisión explícita.

No lo uses para consultas o diagnósticos de solo lectura, para un cambio mecánico en un
archivo ya entendido, ni para documentación pasiva sin decisión de diseño.

## Prerrequisitos

1. Leer completos `README.md`, `docs/DECISIONS.md` y `CHANGELOG.md` antes de modificar nada.
2. Confirmar el checkout canónico (`git status`, rama y HEAD) y dejar intactos los cambios
   ajenos o sin seguimiento. No cambiar de rama, commitear ni publicar sin autorización explícita.
3. Engram con **proyecto explícito** `creaciones-melvin` en cada búsqueda y escritura.
   `mem_current_project` muestra el default del servidor, no demuestra la identidad del checkout.
4. **Cero dependencias:** no ejecutar `npm install` ni introducir dependencias nuevas sin
   decisión explícita del usuario. `node:test`, `node:sqlite` y el navegador bastan.
5. **Dinero en centavos enteros** en almacenamiento, cálculo y API; conversión solo en los bordes.
6. **Ventas append-only:** nunca editar ni borrar ventas. Solo anulación con motivo
   (terminal, conserva historial) y corrección auditada de ventas activas con revisión y snapshots.
7. **Aislamiento de Gym OS:** no mezclar código, datos, endpoints ni despliegues de Gym OS.

## Clasificación por recuperación

| Situación | Ruta |
|---|---|
| Cambio entendido, riesgo contenido, recuperable con la solicitud y el diff | Trabajar inline, sin documento. |
| Decisiones, dependencias o estado que se perderían entre sesiones | Documento ODD `odd/tasks/<feature>.md` + espejo Engram. |

Los archivos, las escrituras o las líneas tocadas **no** deciden la clasificación ni la
delegación. Delegar solo para incertidumbre acotada, contexto pesado, revisión independiente
o unidades realmente paralelizables; no crear un perfil o bot por rol.

## Procedimiento

1. **Explorar y autorizar.** Confirmar objetivo y estado Git; leer solo la evidencia pertinente
   (`README.md`, decisiones, pruebas existentes, módulos implicados). Resolver con evidencia la
   incertidumbre concreta que cambie la acción segura; no lanzar cuestionarios fijos.
2. **Registrar solo si es grande.** Antes de la primera escritura funcional, crear
   `odd/tasks/<feature>.md` con las secciones que ya usa este repo: objetivo, intención del
   usuario (fragmentos literales, sin secretos), decisiones, hallazgos del código existente,
   tareas con IDs estables y su comprobación, y progreso con evidencia real y siguiente paso.
   Informarlo en una línea. Espejar el documento **completo** más el locator relativo en Engram
   (`project=creaciones-melvin`, `scope=project`, `topic_key=odd/<feature>/tasks`). El todo nativo
   es una proyección, no otra autoridad.
3. **Implementar por unidades coherentes.** La sesión principal conserva decisiones e
   integración; trabajo pequeño inline. Cada unidad deja el árbol coherente y verificable.
4. **Probar siempre.** `npm test` y `npm run check` son los gates de todo cambio funcional, con
   el runner real (`node:test`, `npm run check`); no canalizar la salida ni ocultar exit codes.
   Se conserva la política TDD previa para dinero, anulaciones, catálogo, sesiones y seguridad:
   RED observado por comportamiento faltante → GREEN → REFACTOR, con el runner real del repo.
   Para otros cambios, resolver modo/fuente desde las reglas vigentes o una elección explícita;
   tener tests no activa TDD y no se inventa una decisión del usuario para desactivarlo.
   En cualquier modo se comprueba el comportamiento, incluido error y regresión, y se conserva
   la revisión de riesgo del paso siguiente.
5. **Revisar según riesgo.** Para dinero, seguridad/permisos, sesiones, migraciones SQLite o
   concurrencia, hacer revisión independiente con `odd-review` sobre el candidato exacto
   (diff capturado o base/head). Un revisor efímero de solo lectura basta; varios solo si hay
   riesgos distintos. Valida sus hallazgos contra código y ejecución antes de corregir.
6. **Cerrar con evidencia.** Actualizar `CHANGELOG.md` y, si hubo decisión, `docs/DECISIONS.md`
   (respetando numeración y casing). Distinguir con precisión diseñado, implementado, probado,
   revisado y desplegado; solo marcar tareas cuya aceptación se observó. Sin commit, push,
   PR ni despliegue implícitos.

## Invariantes del proyecto

- **Dinero:** centavos enteros, `Math.round` solo al convertir desde dólares; descuento no
  negativo y ≤ subtotal; precios snapshot por línea validados contra el catálogo vigente
  (`409 price_changed`), salvo línea manual explícita de la venta actual.
- **Ventas:** append-only. `status`, `void_reason` y `voided_at` son la única mutación de
  anulación; una venta anulada es terminal. Folio central secuencial; idempotencia por UUID
  del cliente (replay 200, sin duplicar).
- **PWA/offline/SW:** la venta se persiste en IndexedDB **antes** de limpiar el carrito; la API
  nunca se cachea; al cambiar cualquier asset del frontend se incrementa `CACHE` en
  `public/sw.js` y la versión visible, o los clientes instalados seguirán con el `app.js` viejo.
- **Privacidad y secretos:** `ADMIN_PASSWORD`, `SELLER_TOKEN`, cookies, `.env` reales, datos de
  ventas/clientes y respaldos no entran en el repo, en Engram ni en evidencia compartida.
- **Dependencias:** cero. Una dependencia nueva requiere decisión explícita y actualización
  documental; si no hay aprobación, se implementa con built-ins.

## Memoria: Engram y artefactos previos

- Una sola identidad: proyecto explícito `creaciones-melvin`, validada contra
  `.engram/config.json`; no renombrar ni consolidar por intuición.
- `topic_key` estable por tema; actualizar reutilizando la misma clave, sin duplicados por fecha.
  Después de guardar, releer el ID y confirmar proyecto, tema y contenido completo.
- **La memoria anterior se preserva.** Los artefactos de las cuatro etapas retiradas
  (`cm/{change}/proposal`, `/contract`, `/tasks`, `/verify`, `/state`) siguen siendo legibles y
  recuperables; no se borran ni se reescriben para aparentar el workflow nuevo. Ante conflicto
  entre una observación vieja y el código o el documento nuevo, conservar ambas versiones y
  reconciliar con evidencia antes de decidir.
- Si Engram no responde, declarar `espejo pendiente` y continuar el trabajo seguro: la
  observación no inventada no bloquea el código. Git, `docs/DECISIONS.md` y las pruebas siguen
  siendo la fuente durable.

## Despliegue

No hay procedimiento de despliegue autorizado dentro de esta skill. La versión anterior
describía un acceso SSH con `root`, un empaquetado en `/tmp` y rutas de stack de un servidor
concreto como "procedimiento verificado (2026-08-29)": eso es un **snapshot histórico** que
permanece en el historial de git, **no** una autorización vigente y **no** debe ejecutarse
tal cual. No reproducir de memoria endpoints, usuarios, IPs ni rutas de producción.

Para desplegar hace falta un **preflight explícito** con el operador: confirmar host y método
de acceso vigentes, usuario, ruta del stack, `.env`, respaldo previo, rollback y ventana. La
referencia documental actual es la sección de despliegue del `README.md` (configuración
`BIND_ADDRESS`/`PORT`, `COOKIE_SECURE`, verificación por `/api/health`) más los manuales
locales de despliegue no versionados; ninguna de esas notas sustituye la confirmación del
operador. Si el preflight no se hizo, el estado correcto es "requiere preflight", no
"desplegado". `.hermes/skills/creaciones-change-workflow/references/gym-node-02-operations.md`
se conserva como referencia histórica con el mismo estatus.

## Pitfalls

- No reintroducir las cuatro etapas, el contrato obligatorio ni el routing 1–3/4+ archivos.
- No crear una flota de agentes o perfiles por rol (infraestructura, seguridad, writer/mapper):
  los perfiles retirados no se recrean y la revisión es efímera y de solo lectura.
- No proclamar RDD nativo, `gentle_review`, receipts ni un orquestador que este repo no tiene.
- No forzar documento ODD por tamaño: si el cambio es pequeño y recuperable, trabaja inline.
- No cambiar el esquema SQLite sin migración probada ni re-sembrar datos sin respaldo.
- No confundir una memoria guardada con una respuesta al usuario, ni "diseñado" con "desplegado".
- No afirmar que una suite se ejecutó si no se ejecutó; en cambios solo de docs/skill basta
  `git diff --check` y la revisión de coherencia documental.
- En el preview pane, los elementos `position: fixed` del footer del webview pueden no recibir
  clics en modo background: verificar por API/DOM antes de culpar a la app.

## Verificación

Antes de declarar terminado:

- `description` del frontmatter ≤ 60 caracteres y el skill carga sin errores.
- `git status` muestra solo los archivos previstos; lo ajeno y lo no versionado sigue intacto.
- `git diff --check` limpio (sin espacios sobrantes ni marcadores de conflicto).
- Para cambios funcionales: `npm test` y `npm run check` ejecutados completos, con su resultado real.
- Cada criterio de aceptación tiene evidencia observada o queda explícitamente pendiente.
- `CHANGELOG.md` y `docs/DECISIONS.md` describen el mismo estado que el código.
- La respuesta final distingue qué se diseñó, implementó, probó, revisó y desplegó.

## Procedencia

Workflow original adaptado para Creaciones Melvin. Inspirado en Organic Routing, SDD y Engram
de Gentle AI (MIT, Gentleman Programming), y migrado a ODD proporcional según `odd-development`,
`odd-review` y `engram-memory` de Hermes. No incorpora la persona, el RDD nativo, el
orquestador completo ni la flota de bots de Gentle AI.
