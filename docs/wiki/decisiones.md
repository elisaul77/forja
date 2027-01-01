---
tipo: indice
titulo: Índice de decisiones (ADR)
estado: vigente
revisado: 2026-12-08
---
# Decisiones

Los ADR viven en `docs/decisions/`, no se mueven y no se editan: si una decisión cambia, se escribe un ADR nuevo que la sustituye. Esta tabla los lista todos con el estado tal como lo declara cada archivo (el idioma y el vocabulario son los de su época). Los ADR nuevos usan la [plantilla de decisión](plantillas/decision.md).

| N.º | Título | Estado |
|---|---|---|
| 0001 | [Geometry kernel — build123d + OpenCascade (cadquery-ocp)](../decisions/0001-geometry-kernel.md) | Accepted |
| 0002 | [Frontend stack — vanilla ES modules + vendored three.js](../decisions/0002-frontend-stack.md) | Accepted |
| 0003 | [Topological naming and versioning](../decisions/0003-topological-naming-and-versioning.md) | Accepted |
| 0004 | [MCP process model — runs inside the Docker container](../decisions/0004-mcp-process-model.md) | Superseded in part by ADR-0005; sustituida en parte por 0035 |
| 0005 | [MCP-backend HTTP boundary, real process model, and shared-token auth](../decisions/0005-mcp-backend-http-boundary.md) | Accepted |
| 0006 | [Plain-directory snapshot store for versioning (not git)](../decisions/0006-snapshot-storage.md) | Accepted |
| 0007 | [Naming ambiguity policy — never guess between tied candidates](../decisions/0007-naming-ambiguity-policy.md) | Accepted |
| 0008 | [MCP over Streamable HTTP, served in-process at `/mcp`](../decisions/0008-mcp-http-transport.md) | Accepted; sustituida en parte por 0035 |
| 0009 | [`/mcp` is POST-only; MCP tools share the anyio threadpool](../decisions/0009-mcp-http-get-and-threadpool.md) | Accepted |
| 0010 | [Assembly persistence, the schema refusal, and the read-only service bridges](../decisions/0010-assembly-persistence-and-bridges.md) | Accepted |
| 0011 | [Opening a document in OrcaSlicer from the browser, and the token-free download route behind it](../decisions/0011-orca-handoff-and-token-free-download.md) | Accepted |
| 0012 | [revisión de geometría y eventos del visor](../decisions/0012-live-view-events.md) | sin estado declarado |
| 0013 | [Sandbox en contenedor propio sin red y token como secreto](../decisions/0013-sandbox-y-secretos.md) | Aceptado |
| 0014 | [Git como backend del historial (sustituye a ADR-0006)](../decisions/0014-git-como-historial.md) | Aceptado — sustituye a ADR-0006 |
| 0015 | [Fusión verificada, traer pieza e hitos (Plan G · G4/G5)](../decisions/0015-fusion-verificada-e-hitos.md) | Aceptado — amplía ADR-0014 (no lo sustituye) |
| 0016 | [Exportación estanca (STL/3MF)](../decisions/0016-exportacion-estanca.md) | Aceptado — no altera ADR-0001 a 0015 |
| 0017 | [Named mesh regions without B-rep conversion](../decisions/0017-named-mesh-parts.md) | accepted, 2026-10-14 |
| 0018 | [Shared human/agent design workspace](../decisions/0018-agent-workspace.md) | implemented |
| 0019 | [Unified intents: notes as the marks of an indicación](../decisions/0019-unified-intents.md) | implemented |
| 0020 | [Continuous joint sweep: what "continua" proves and does not](../decisions/0020-barrido-continuo.md) | implemented (phase 18, branch `phase-18-barrido-continuo`) |
| 0021 | [Planos técnicos: una hoja con vistas, cotas automáticas y descriptores](../decisions/0021-planos-tecnicos.md) | implemented (F22, branch `phase-22-planos`) |
| 0022 | [Deshacer y rehacer con cursor en el servidor](../decisions/0022-deshacer-cursor.md) | implemented (F24a2, branch `phase-24a2-deshacer`) |
| 0023 | [Cotas vivas (F23a): editar una cota de un script editando su parámetro](../decisions/0023-cotas-vivas.md) | implemented in F23a, revisión 1 (branch `phase-23a-cotas-vivas`) |
| 0024 | [Medidas vivas: pares más cercanos por revisión](../decisions/0024-medidas-vivas.md) | implemented (F21, branch `phase-21-medidas-vivas`) |
| 0025 | [Cotas vivas de documentos importados (F23b): editar la medida reconocida](../decisions/0025-cotas-importadas.md) | implemented in F23b (branch `phase-23b-cotas-mallas`) |
| 0026 | [Transformar, primitivas y booleanas con otra pieza desde la barra](../decisions/0026-transformar-primitivas.md) | implemented (F24b, branch `phase-24b-transformar-primitivas`) |
| 0027 | [Vista explosionada (F19): separar las piezas solo para mirar](../decisions/0027-vista-explosionada.md) | implemented in F19 (branch `phase-19-explosionado`) |
| 0028 | [Captura enfocada (F20) y captura del primer choque](../decisions/0028-captura-enfocada.md) | implemented in F20 (branch `phase-20-captura-foco`) |
| 0029 | [Rasgos de modificación (fase 24d)](../decisions/0029-rasgos-modificacion.md) | implemented in phase 24d (branch `phase-24d-modificar`) |
| 0030 | [Vista explosionada: el `giro` se aleja perpendicular al eje](../decisions/0030-explosion-giro-perpendicular.md) | accepted |
| 0031 | [Registro de errores del navegador](../decisions/0031-registro-errores-cliente.md) | Accepted |
| 0032 | [Aviso cuando una operación no cambia nada](../decisions/0032-aviso-sin-efecto.md) | Accepted |
| 0033 | [El visor se revalida siempre y cada módulo tiene una sola URL](../decisions/0033-revalidar-archivos-del-visor.md) | Accepted |
| 0034 | [El plazo del trabajo cuenta desde que corre, no desde que llega](../decisions/0034-plazo-desde-que-corre.md) | Accepted |
| 0035 | [El MCP de Forja se sirve solo por HTTP; el transporte stdio se retira](../decisions/0035-mcp-solo-http.md) | Accepted |
| 0036 | [Sandbox propio para las pruebas, suite en paralelo y límites de recursos](../decisions/0036-sandbox-de-pruebas-y-limites.md) | Aceptado |
| 0037 | [Sandbox precalentado con las mismas protecciones por trabajo](../decisions/0037-sandbox-precalentado.md) | aceptada; sustituye en parte a 0013 |
| 0038 | [Caché en memoria de la forma importada, una por revisión del documento](../decisions/0038-cache-de-formas-por-revision.md) | Aceptada |
| 0039 | [Clave del agente, sesiones del navegador y primer arranque](../decisions/0039-clave-sesiones-y-primer-arranque.md) | aceptada; sustituye en parte a 0005, 0008 y 0013 |
| 0040 | [Las rutas abiertas que modifican solo aceptan la propia página de Forja](../decisions/0040-mismo-origen-rutas-abiertas.md) | Accepted; sustituye en parte a 0005 y 0031 |
| 0041 | [Primer arranque con código de configuración y restablecer desde la terminal](../decisions/0041-primer-arranque-y-restablecer.md) | aceptada; detalla 0039 (D-A) |
| 0042 | [Rotar la clave del agente y gestionar los navegadores con sesión desde el visor](../decisions/0042-rotacion-clave-y-dispositivos.md) | aceptada; detalla 0039 (D-B) y 0041 |
| 0043 | [Varias disposiciones de las mismas piezas en un documento](../decisions/0043-disposiciones.md) | aceptada |
| 0044 | [Metal vivo, el visor muestra lo recién forjado](../decisions/0044-metal-vivo.md) | aceptada |
| 0045 | [Simular la impresión en el visor](../decisions/0045-simular-impresion.md) | aceptada |
| 0046 | [Poner a prueba una pieza en el visor](../decisions/0046-poner-a-prueba.md) | aceptada |
| 0047 | [La cinta enseña resultados, no nombres de herramientas](../decisions/0047-cinta-viva.md) | aceptada |
| 0048 | [La Forja es un lugar](../decisions/0048-la-forja-es-un-lugar.md) | aceptada |
| 0049 | [Las lecturas pesadas van en un proceso aparte](../decisions/0049-lecturas-pesadas-aparte.md) | aceptada |
| 0050 | [Aligerar: quitar de la pieza lo que no trabaja](../decisions/0050-aligerar.md) | aceptada |
| 0051 | [Dar vida: el conjunto se mueve por contacto, sin definir articulaciones](../decisions/0051-dar-vida.md) | aceptada |
| 0052 | [Esbozar a mano y adivinar el siguiente paso](../decisions/0052-adivinar-el-siguiente-paso.md) | aceptada |
| 0053 | [A tu medida: medir una cabeza con el teléfono y diseñar sobre ella](../decisions/0053-a-tu-medida.md) | aceptada |
| 0054 | [Tu agente diseña para el mundo real: tu cabeza y tus objetos](../decisions/0054-tu-agente-y-el-mundo-real.md) | aceptada |
| 0055 | [Hablar con tu agente: una conversación que se ve trabajar](../decisions/0055-hablar-con-tu-agente.md) | aceptada |
| 0056 | [Forja con su propio Claude: limpio, al día y con el modelo justo](../decisions/0056-forja-con-su-propio-claude.md) | aceptada |
| 0057 | [En la mano: Forja en el teléfono](../decisions/0057-en-la-mano.md) | aceptada |
| 0058 | [Entrar desde otro navegador con un enlace de un solo uso](../decisions/0058-entrar-con-un-enlace.md) | aceptada |
| 0059 | [Avisar de una versión nueva y que la persona decida](../decisions/0059-avisar-y-actualizar.md) | aceptada |
| 0060 | [Dar vida con articulaciones definidas: se mueven las articulaciones, no las piezas](../decisions/0060-dar-vida-articulada.md) | aceptada |
| 0061 | [Cada diseño tiene su propia conversación](../decisions/0061-una-conversacion-por-diseno.md) | aceptada |
| 0062 | [Mezclar las versiones de un diseño](../decisions/0062-mezclar-versiones.md) | aceptada |
| 0063 | [Un conjunto con posturas se mueve solo](../decisions/0063-posturas-que-se-mueven.md) | aceptada |

## Ver también

- [Protocolo de documentación](protocolo.md)
