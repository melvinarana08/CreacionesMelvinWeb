# Unslop visual: identidad cálida sin romper el flujo POS

## Specs

- **S1** — «Quiero que revises estos 2 proyectos para mejorar diseño de paginas y remover el diseño ai slot.»
- **S2** — «Quiero que las instales pero me ayudes siempre a mantener la escencia del proyecto tomando nada más lo que nos sirve y dejando afuera lo que nos podría romper el flujo que ya se tiene, recuerdo que buscando siempre un flujo fácil que la experiencia del usuario sea muy intuitiva.»
- **S3** — «Son 2 repos decide si usamos las 2 o usamos la mejor o tomamos un poco de ambas y luego implementalas.»
- **S4** — «Puedes cambiar colores sin problema.» Repos revisados: `https://github.com/erkamyaman/unslop-anything` y `https://github.com/heydamir/unslop`.

## Decisions

- **Método:** `unslop` (heydamir) como guía principal de dirección visual, pases de 9 capas y tokens; de `unslop-anything` (erkamyaman) se toma el espíritu de "chart" (reglas permanentes del proyecto) y su prioridad de usabilidad (controles etiquetados, estados claros, objetivos táctiles, foco visible, no mover acciones que la gente ya conoce). Se descarta todo lo específico de apps móviles nativas y el detector como dependencia (cero dependencias).
- **Instalación:** una skill project-local adaptada en `.hermes/skills/unslop-design/` con `SKILL.md` + `references/signs.md` + `references/tokens.md` + `references/creaciones-melvin-chart.md`, con crédito a ambos autores (unslop CC BY 4.0, unslop-anything MIT). Se indexa en `.atl/skill-registry.md`.
- **Dirección visual:** mundo de mostrador de tienda de ropa y mercería. Superficies neutras cálidas tipo papel crudo (`#f4f1ea` fondo, `#fffdf9` tarjeta, `#efeae0` elevada) con tinta marrón-oscura (`#201c17`); el teal de marca queda solo como acento (`#0f5b54`) en acciones primarias, selección y totales. Modo noche con rampa cálida oscura (`#161513`, `#1c1a18`, `#262421`) y primario claro sobre oscuro. E-ink se conserva blanco/negro con bordes de 2px.
- **Firma del producto:** "etiqueta de talle" — chips y pestañas con radio de etiqueta (6–10px, nada de píldoras globales), líneas punteadas de comprobante/recibo y cifras tabulares alineadas.
- **Flujo intacto:** no se tocan IDs, etiquetas, textos, atajos, persistencia offline, Service Worker, IndexedDB, IPC/API, ni los glifos fijados por contrato (`＋`, `↻`, `✓`, emoji del botón de tema). Sin dependencias nuevas, sin fuentes externas, sin CDN.
- **No commit/push:** entrega de árbol de trabajo con pruebas; la entrega/publicación queda en manos del humano (regla del workflow del repo).

## Existing-code findings

- `public/styles.css` (1.137 líneas) concentra todo el sistema visual con tokens slate/teal (`--bg #f8fafc`, `--teal #0f766e`) y valores ad hoc de espaciado, radios 999px en botones/chips/badges, sombras de glow y `text-transform: uppercase` en `.receipt-key`.
- `public/index.html` usa emoji como iconos de navegación, acciones y pestañas; `public/app.js` también genera emoji en encargos/mensajes. Contrato de tests fija IDs, textos, símbolos del botón de tema y algunas reglas CSS (`.header-main`, `.sync-status:not(:empty)`, `.status-text.success`, `[hidden]`, `@media (min-width:900px) ... .side-nav { width: 210px }`, `--amber-foreground: #111827`, etc.).
- `public/manifest.webmanifest` y `THEME_COLORS` en `public/app.js` usan slate/teal actuales.
- Unslop detectó ausencia de slop clásico (sin gradientes púrpura ni glass), pero sí plantilla "default sereno" y varios tells: emoji-iconos, píldoras universales, cards dentro de cards, etiquetas mayúsculas, glow en foco/selección, sombra de diálogo muy fuerte.

## Tasks

- [x] **UD-1 — Instalar skill de diseño adaptada** (S2, S3)
  - Crear `.hermes/skills/unslop-design/` con SKILL.md, references y chart del proyecto; agregar fila en `.atl/skill-registry.md`.
  - Check: frontmatter válido, créditos de licencia, `grep` en registro.
- [x] **UD-2 — Sistema visual cálido y chrome silencioso en CSS** (S1, S4)
  - Reemplazar tokens de color/radio/sombra/espaciado; header neutro; acento teal escaso; botones y controles con radios por tamaño; números tabulares; etiquetas sin mayúsculas; sombras neutras suaves; foco visible con `--focus-ring`; modo noche cálido; e-ink intacto.
  - Check: tests de contrato CSS + `npm test`.
- [x] **UD-3 — Iconografía y markup sin emoji decorativo** (S1, S2)
  - Sprite SVG inline en `public/index.html`; reemplazar emojis decorativos por iconos de línea o texto; conservar glifos y emoji fijados por contrato; limpiar emojis en `public/app.js`; actualizar `theme-color`/manifest a la nueva paleta.
  - Check: `npm test` y `npm run check`.
- [x] **UD-4 — Verificación funcional y visual** (S2)
  - `npm test`, `npm run check`, `git diff --check`; render en navegador headless a ancho móvil/tablet en Claro/Noche/E-ink con captura revisada; corregir hallazgos.
  - Check: suite verde, sin errores de consola, capturas revisadas.
- [x] **UD-5 — Cierre documental y reporte** (S1-S4)
  - Actualizar `CHANGELOG.md`, `docs/DECISIONS.md` (nueva decisión) y README solo si aplica; reportar en español sin commit/push.
  - Check: docs consistentes con el árbol final.

## Log

- **L1 (2026-12-20, usuario):** «Quiero que revises estos 2 proyectos para mejorar diseño de paginas y remover el diseño ai slot. Quiero que las instales pero me ayudes siempre a mantener la escencia del proyecto tomando nada más lo que nos sirve y dejando afuera lo que nos podría romper el flujo que ya se tiene, recuerdo que buscando siempre un flujo fácil que la experiencia del usuario sea muy intuitiva. Son 2 repos decide si usamos las 2 o usamos la mejor o tomamos un poco de ambas y luego implementalas. Puedes cambiar colores sin problema. https://github.com/erkamyaman/unslop-anything https://github.com/heydamir/unslop»
- **L2 (2026-12-20, exploración):** baseline `npm test` 223/223 y `npm run check` OK; git en `main` (`d51dbd9`) con 4 runbooks `docs/despliegue-*.md` sin seguimiento que no se tocan. Explorador `gentle-ai-explore` mapeó HTML/CSS/JS, contrato de tests y ambos repos; `gentle-design list` sin `design/system.md` (no se generan artboards: se implementa en el stack real).
- **L3 (2026-12-20):** plan de trabajo UD-1..UD-5 fijado en este documento y en el `todo` nativo.
- **L4 (2026-12-20, UD-1/UD-2/UD-3):** skill instalada en `.hermes/skills/unslop-design/` (SKILL.md + references signs/tokens/creaciones-melvin-chart) y registrada en `.atl/skill-registry.md`. Worker `gentle-ai-worker` reescribió `public/styles.css` (tokens cálidos claro/noche/e-ink, header neutro, radios 10/8/6/14, tipografía 400–600, tabular-nums, grilla 4px, sin glows, cards anidadas planas) y actualizó `public/index.html` (sprite SVG inline de 13 símbolos, emojis decorativos reemplazados), `public/app.js` (helper `iconEl`, limpieza de emojis en mensajes, `THEME_COLORS` `#f4f1ea`/`#161513`/`#ffffff`), `public/manifest.webmanifest` y solo las 4 expectativas hex de `test/admin-ui-contract.test.js`. Glifos pinneados, emoji de tema, IDs, textos, versiones y SW intactos.
- **L5 (2026-12-20, UD-4):** verificación observada: `npm test` 223/223, `npm run check` OK, `git diff --check` OK (solo warnings CRLF del entorno), `grep 999px public/styles.css` = 0. QA en Chromium headless con servidor local temporal (`DB_PATH=/tmp/cm-design-qa.db`, puerto 3100): 10 productos cargados, 0 errores de consola, 0 requests fallidos, 0 `<use>` sin símbolo, sin overflow horizontal en tablet 1024px; capturas revisadas en móvil 390px Claro/Noche/E-ink (E-ink con clase activa, fondo blanco, borde 2px, icono negro) y tablet 1024px Claro. Contraste calculado de pares clave: muted/bg 5.39, muted/card 5.98, blanco/teal 7.94, teal-dark/card 10.52, muted oscuro/bg 7.14, texto oscuro/bg 15.10, primario oscuro 15.10; todos ≥4.5:1.
- **L6 (2026-12-20, UD-5):** `CHANGELOG.md` (sección Unreleased "Sistema visual cálido y sin slop") y `docs/DECISIONS.md` (decisión 25) actualizados. Sin commit, push ni despliegue; los 4 runbooks `docs/despliegue-*.md` sin seguimiento quedan intactos. Siguiente paso humano: revisar el árbol y decidir commit/push y bump de caché para desplegar.
- **L7 (2026-12-20, entrega y despliegue autorizados):** el usuario pidió «despliega, deja todo commiteado con merge a main y corriendo en produccion». Se creó la rama `feat/unslop-visual-redesign` con 3 commits (`856fb20` feat(ui), `f979955` chore(pwa) bump `cm-sales-v29` / `?v=29`, `e31876e` chore(design) skill + ODD), merge `--no-ff` a `main` como `f517354` y push a `origin/main`. Despliegue en `gym-node-02`: tarball del commit `f517354` verificado por SHA-256 (`f5bfda5e…49c27`), respaldo fresco verificado `/home/operator1/backups/sales-2026-12-20T19-17-43-608Z.db`, release nuevo `/home/operator1/creaciones-melvin-releases/creaciones-melvin-v29-f517354`. Incidente y recuperación: la primera invocación de Compose con `--project-directory "$stack"` construyó el contexto viejo del stack (esquema 2) y el contenedor quedó unhealthy por base v3; se hizo rollback inmediato al release v28 (healthy, `cm-sales-v28`) y se reaplicó v29 con `--project-directory "$release"` y el archivo de entorno del stack pasado a Compose (sin abrirlo ni copiarlo). Verificación post-despliegue: `/api/health` ok, contenedor `healthy`, `creaciones-melvin-cloudflared` running, LAN sirve `cm-sales-v29`, `/app.js?v=29`, `/domain.js?v=29`, styles, api, ui-interactions, receipt-image, printer y manifest HTTP 200, CSS con `#f4f1ea`, sprite SVG presente, `cache v29` en HTML, SQLite `quick_check=ok` esquema 3 con 159 ventas / 40 clientes / 4 encargos (mismo volumen `creaciones-melvin_sales-data /app/data`), variables de cookie/trust sin cambios y HTTPS responde 302 hacia Cloudflare Access. Rollback disponible: release v28 `/home/operator1/creaciones-melvin-releases/creaciones-melvin-v28-a46f206`. Los 4 manuales `docs/despliegue-*.md` siguen sin seguimiento por instrucción previa; no se tocaron ni commitearon.
- **L8 (2026-12-20, cierre):** el usuario pidió «ok termina lo pendiente»; se escanearon los 4 manuales sin encontrar secretos (solo referencias a rutas/guías) y se commitearon en `main` junto con este registro. `docs/comandos-despliegue-v21.txt` ya estaba versionado.
