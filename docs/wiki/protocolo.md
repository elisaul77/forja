---
tipo: protocolo
titulo: Protocolo de documentación de Forja
estado: vigente
revisado: 2026-12-08
---
# Protocolo de documentación

Esta página es la norma. La comprueba `tests/web/wiki.test.mjs` (se ejecuta con `scripts/test.sh web`) y la aplica el agente documentador `docs-agent` (`.claude/agents/docs-agent.agent.md`). Si el agente y esta página discrepan, manda esta página.

## Idioma y nombres

- Las páginas para personas (todo `docs/wiki/`, `README.md`, entradas del CHANGELOG, ADR nuevos) van en español, con tuteo y sin voseo. Los identificadores, nombres de herramientas, rutas y comandos se quedan tal cual, entre comillas invertidas.
- Los archivos para agentes (`AGENTS.md`, `.claude/**`, definiciones de agentes) van en inglés. Las instrucciones del servidor MCP y los docstrings de las herramientas siguen en español sin tildes, porque el agente de quien usa Forja los lee en su idioma.
- Los nombres de archivo van en minúsculas ASCII con guiones, sin tildes. Los registros con fecha llevan el prefijo `AAAA-MM-DD-`.
- Los ADR existentes conservan el idioma de su época y no se editan: se sustituyen.
- Una página trata un tema y se llama como ese tema (`editar-stl.md`, no `fase-24d.md`). Nunca pongas en el nombre ni en un encabezado una fase o una versión: eso es historia y vive en `CHANGELOG.md`.
- Tamaño orientativo: 250 líneas como máximo. La comprobación avisa, no falla.
- Los diagramas son bloques Mermaid dentro del `.md`. Las páginas de `arquitectura/` llevan al menos uno. Nada de PNG.

## Frontmatter

Líneas planas `clave: valor` entre dos líneas `---`. Las listas van separadas por comas en una sola línea. Sin anidar, sin YAML avanzado: así basta un analizador de 20 líneas y no hace falta ninguna dependencia.

| Campo | Obligatorio en | Valores |
|---|---|---|
| `tipo` | todas | `indice`, `guia`, `referencia`, `arquitectura`, `decision`, `operacion`, `bitacora`, `iniciativa`, `producto`, `protocolo`, `redireccion` |
| `titulo` | todas | texto libre en español |
| `estado` | todas | `vigente`, `borrador`, `obsoleta` (en `decision`: `propuesta`, `aceptada`, `sustituida`) |
| `revisado` | todas salvo `redireccion` | `AAAA-MM-DD`: el día en que alguien comprobó la página contra sus fuentes |
| `fuentes` | `referencia`, `arquitectura`, `operacion`, `guia` | rutas del repo que la página describe (deben existir) |
| `destino` | `redireccion` | ruta relativa de la página nueva (debe existir) |
| `fecha`, `agente`, `detectado_por`, `severidad`, `regla_en` | `bitacora` | ver la plantilla de bitácora |
| `sustituye`, `sustituida_por` | `decision` (ADR 0031 en adelante) | nombres de archivo de ADR |

## Tipos de página y secciones obligatorias

Cada tipo tiene una plantilla en `plantillas/`. La plantilla tiene exactamente las secciones obligatorias de su tipo, y la comprobación lo verifica.

| `tipo` | Lector | Secciones `##` obligatorias | Plantilla |
|---|---|---|---|
| `guia` | quien usa Forja | Para qué sirve, Antes de empezar, Pasos, Qué puede salir mal, Ver también | [guia](plantillas/guia.md) |
| `referencia` | agente o desarrollador | Qué es, Contrato (tabla: nombre, parámetros, respuesta, errores), Límites, Ejemplo, Ver también | [referencia](plantillas/referencia.md) |
| `arquitectura` | desarrollador | Resumen, Diagrama (Mermaid), Piezas y responsabilidades, Invariantes, Ver también | [arquitectura](plantillas/arquitectura.md) |
| `decision` (ADR nuevos) | desarrollador | Contexto, Decisión, Alternativas consideradas, Consecuencias | [decision](plantillas/decision.md) |
| `operacion` | quien ejecuta Forja | Síntoma, Diagnóstico (comandos), Acción, Comprobación | [operacion](plantillas/operacion.md) |
| `bitacora` | agentes constructores | Qué pasó, Causa, Cómo se detectó, Regla que deja, Evidencia | [bitacora](plantillas/bitacora.md) |
| `iniciativa` | cualquiera | Qué se pidió, Qué se entregó, Qué se descartó y por qué, Lecciones | [iniciativa](plantillas/iniciativa.md) |
| `producto` | cualquiera | libre, sin narrar historia | [producto](plantillas/producto.md) |
| `indice` | cualquiera | una línea por página hija: enlace y propósito en una frase | |
| `redireccion` | quien sigue un enlace viejo | una línea: «Esta página se movió a» seguido del enlace a la página nueva | |

Cada directorio de sección tiene un `README.md` de tipo `indice`.

## Cuándo se documenta (definición de hecho)

Quien lo aplica es `docs-agent` en modo `update`, que lanza el Conductor cuando la revisión de una fase queda aprobada.

| Cambio de la fase | Trabajo documental obligatorio |
|---|---|
| Herramienta MCP añadida, quitada o renombrada, o cambian sus parámetros o su respuesta | `referencia/mcp-herramientas.md` y el docstring de la herramienta. Si afecta al flujo de trabajo, una frase en las `instructions` del servidor |
| Ruta HTTP nueva o cambiada | `referencia/api-http.md` |
| Archivo nuevo en el directorio de datos | `referencia/formatos-de-datos.md` |
| Variable de entorno, servicio de compose o puerto | `referencia/configuracion.md` y `arquitectura/despliegue.md` |
| Función visible de la interfaz o cambio de un flujo visible | la página de `guia/` correspondiente (créala si ninguna encaja) |
| Elección entre alternativas reales, costosa de revertir | ADR nuevo con la plantilla `decision`, enlazado desde `decisiones.md` |
| Corrección de un fallo | solo CHANGELOG, más una entrada de bitácora si la causa fue un error de un agente constructor |
| Error de un agente constructor detectado por revisión, prueba, la persona o el propio agente | entrada de bitácora |
| Iniciativa cerrada | página en `iniciativas/` y una fila en el índice privado de planes |
| Publicación de versión | CHANGELOG; el README solo si cambia lo que Forja *es* (reescribe la sección, nunca añadas «Novedades de vX») |

Una fase no está terminada hasta que `tests/web/wiki.test.mjs` pasa en su rama.

## Enlaces e índices

- Solo enlaces relativos dentro del repo. Los ADR se enlazan por su ruta (`../decisions/0019-unified-intents.md`).
- Toda página está enlazada desde el `README.md` de su sección (comprobación de huérfanas). Todo `README.md` de sección está enlazado desde la portada `docs/wiki/README.md`. Las plantillas quedan fuera de los índices y se enlazan desde esta página.
- `decisiones.md` enlaza todos los archivos de `docs/decisions/`.
- Las páginas públicas no enlazan a `plans/`: es privado y está fuera de git, así que esos enlaces están rotos en GitHub. Los ADR antiguos que lo hacen están exentos porque son inmutables.
- La primera vez que una página usa un término del glosario, lo enlaza a `producto/glosario.md#termino`.
- Mover una página es `git mv` más una página `tipo: redireccion` en la ruta vieja, porque hay enlaces entrantes que no se pueden editar (ADR inmutables, historial, la skill externa). Las redirecciones se quedan para siempre.

## Cómo se detecta lo caduco

1. `tests/web/wiki.test.mjs` (falla la suite). Lo ejecuta `scripts/test.sh web`: contenedor `node:22`, sin dependencias, con el repo montado en solo lectura. Comprueba:
   - frontmatter presente, campos obligatorios por `tipo`, valores del vocabulario, `revisado` con fecha válida y no futura;
   - secciones obligatorias por `tipo` (las plantillas también);
   - enlaces relativos de `docs/wiki/**`, `README.md` y `AGENTS.md`: existen y ninguno apunta a `plans/`;
   - destino de cada redirección;
   - páginas huérfanas;
   - `decisiones.md` contra `docs/decisions/`;
   - deriva de contrato: las herramientas de `referencia/mcp-herramientas.md` coinciden con las registradas en `mcp_server/server.py` y con las que fija `tests/test_mcp_http.py`, y todo «N herramientas» de la wiki coincide con esa cuenta;
   - bitácora: los cinco campos y las cinco secciones, y `regla_en` dentro del vocabulario.
2. `sh scripts/docs-caducos.sh` (informe, nunca falla). Para cada página compara `revisado` con la fecha del último commit de cada ruta de `fuentes` y lista las que quedaron atrás. Necesita `git`, que el contenedor de node no tiene; por eso no está dentro del test.

Se comprueba la deriva y no la edad porque una página está caduca cuando cambió el código que describe, no cuando pasó el calendario.

## Qué no se documenta en la wiki

- Historia («en la fase X se añadió…»): va al CHANGELOG y a los ADR.
- Lo que el código ya dice a nivel de función (firmas, ayudantes internos): va en los docstrings.
- Instrucciones transitorias («recarga con Ctrl+Shift+R») y capturas de estados pasajeros.
- Ids de documentos reales, nombres de equipo o IP del propietario, usuarios, rutas bajo `/home/`, el token o cualquier cosa con forma de secreto, datos personales. Los ids de los fixtures de pruebas sí valen.
- Planes, borradores, rondas de revisión y expedientes de agentes: se quedan en `plans/` (privado).
- Comportamiento sin verificar. Si una página no puede citar una fuente o un comando, esa afirmación se omite.

## Ver también

- [Portada de la wiki](README.md)
- [Índice de decisiones](decisiones.md)
