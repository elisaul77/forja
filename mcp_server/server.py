"""Forja MCP server: one tool registry, served only over HTTP (ADR-0035).

`crear_servidor()` is the single source of truth for the server metadata and
the tool registrations (47 since the collaboration tools). The only transport
is **Streamable HTTP** (ADR-0008): `mcp_server/http_app.py` builds a fresh
instance with `crear_servidor()` inside the FastAPI lifespan and serves it at
`POST /mcp` on the existing port (8710 on the host), stateless, so a container
restart is invisible to the client beyond one failed request.

The stdio transport (`python -m mcp_server.server` via `docker exec -i`) is
retired: `main()` starts nothing and exits with an error (ADR-0035).

The tool table registered below MUST stay in sync with the tool table in
`~/.claude/skills/forja/SKILL.md` (Phase 3 contract: no drift). `captura`
(Phase 5B) is a real headless render, no longer a stub; `percibir`
(Phase 5E) is spatial perception as compact text -- prefer it over
`captura` as the default way to "see" a scene; `parametros` and `check_fdm`
(Phase 5C) iterate a parametric script by numbers and flag FDM print
problems before slicing; `ensamble`, `suspension` and `puentes` (Phase 6)
expose assemblies and the read-only local-service bridges.
"""
from __future__ import annotations

import sys
from typing import Any

from mcp.server.mcpserver import MCPServer

import novedades
from mcp_server import tools
from mcp_server.pasos import contada


def crear_servidor() -> MCPServer:
    """Build a new `MCPServer` with Forja's metadata and all its tools
    registered. Used for the module-level `mcp` (imported by tests) and
    once per FastAPI lifespan for HTTP (a `StreamableHTTPSessionManager`
    can only `run()` once, so each lifespan needs its own instance)."""
    servidor = MCPServer(
        name="forja",
        version=novedades.VERSION,
        instructions=(
            "Forja es un editor CAD 3D nativo para IA (build123d/OpenCascade). "
            "EMPIEZA con ponerse_al_dia (una llamada: piezas, requisitos, indicaciones "
            "pendientes, ultimos pasos, que mira el usuario y la memoria de taller). "
            "Al modificar pasa SIEMPRE `motivo` (una linea con el porque): es lo que el "
            "usuario lee en el historial. Prueba ideas con ejecutar_script(ensayo=true) "
            "antes de aplicarlas. vista_usuario dice que tiene delante y seleccionado; "
            "mostrar_al_usuario le ensena una pieza o una vista en su visor; "
            "esperar_indicacion te deja a la escucha de lo que marque en la pieza y de lo que "
            "escriba en la conversacion de Forja. Alli ve cada herramienta que usas; contestale con "
            "responder_encargo, y si un resultado trae `mensajes_de_la_persona`, es ella hablandote ahora: "
            "tenlo en cuenta antes de seguir. Antes de exportar: "
            "verificar_requisitos y revisar_impresion; `resistencia` estima si aguanta una "
            "carga; `taller` guarda y lee lo aprendido al imprimir (holguras reales, "
            "medidas con calibre); `variantes` explora opciones en ramas; `ejemplo` da "
            "scripts de referencia (uniones clip, cola de milano, bisagra). "
            "STL de terceros: ejecutar_script con documento_id del STL lo edita (el script "
            "recibe la malla como referencia() y usa unir/restar); rasgos_malla dice donde "
            "estan sus caras y agujeros; para volverlo parametrico, remodelalo con "
            "referencia_id y mide con comparar_con_referencia hasta que coincida. "
            "Cascos, gafas, mascaras: `cabeza` da la cabeza medida de la persona (en el script, "
            "`cabeza()`), y probar_en_cabeza se la pone, en vivo en la camara de su telefono, y comprueba "
            "que entre y deje ver. Para algo de verdad que la persona escaneo (un soporte, un accesorio): "
            "ejecutar_script con `referencia_id` y `objeto()`, y probar_con_objeto, que comprueba si encaja. "
            "Antes de editar, consulta capacidades_diseno y contexto_diseno para "
            "respetar intencion, roles y requisitos. Indicaciones del usuario: "
            "contexto_diseno -> responder_indicacion (interpretacion o pregunta) -> "
            "preparar_candidato con indicacion y resumen -> espera al usuario; "
            "solo el usuario marca una indicacion como resuelta. Usa consultar_diseno para "
            "mediciones por revision y preparar_candidato para cambios verificables; "
            "candidato_diseno aplica tras revisar resultados. exportar_diseno excluye "
            "referencias y usa la postura de impresion sin mover el montaje. "
            "referencia_visual muestra fotos adjuntas por el usuario. "
            "Ejemplos de referencia (scripts con PARAMETROS y construir, listados en "
            "GET /ejemplos; abrirlos es solo del visor web): ejemplos/ en el repo. "
            "Flujo tipico: abrir_archivo -> resumen_documento -> ejecutar_script "
            "(con PARAMETROS + construir(params) si la pieza se va a iterar) "
            "-> percibir (contactos) -> cortes solo si hace falta ver una forma "
            "-> check_colisiones para el detalle -> parametros(id, valores) para "
            "iterar cambiando numeros sin reenviar el script -> check_fdm antes "
            "de laminar -> cupon (imprimir solo las zonas de encaje) -> exportar (3mf: un objeto con nombre por solido). "
            "'captura' (imagen) "
            "solo para estetica o para mostrarle algo al usuario -- 'percibir' "
            "da numeros exactos (que toca a que, a cuanto) por una fraccion de "
            "los tokens de una imagen, que ademas es ambigua en profundidad. "
            "Notas/pines y pizarra: crear_nota/leer_notas sobre un documento; "
            "cada cambio aceptado queda en leer_historial y se puede revertir "
            "con restaurar; 'rama' crea/cambia/compara ramas de diseño "
            "(cada cambio deja un paso con el estado completo). Piezas moviles: 'ensamble' define articulaciones "
            "(fijo|giro|deslizamiento) entre solidos con nombre, aplica una "
            "pose absoluta (valores) o quita las articulaciones conservando la "
            "posicion; 'suspension' consulta el simulador del mostertruck por "
            "el puente de solo lectura y 'puentes' dice que servicios locales "
            "estan encendidos y respondiendo. "
            "Galeria: ejecutar_script sin documento_id crea un BORRADOR (oculto, caduca "
            "en 24 h); conservar_documento lo deja, listar_documentos(incluir_borradores=true) "
            "los muestra. borrar_documento manda un documento a la papelera (reversible: "
            "papelera con accion restaurar lo devuelve; no borra archivos); no hay "
            "borrado definitivo por MCP. "
            "Todas las unidades son milimetros. Las respuestas "
            "son compactas (ids, numeros, mensajes cortos); pedir 'captura' "
            "solo cuando de verdad haga falta ver la geometria."
        ),
    )

    def herramienta(name: str, **opciones: Any) -> Any:
        """Registra una herramienta contando sus pasos en la conversacion de Forja (ADR 0055)."""
        return lambda f: servidor.tool(name=name, **opciones)(contada(name, f))

    herramienta(name="estado")(tools.estado)
    herramienta(name="listar_documentos")(tools.listar_documentos)
    herramienta(name="abrir_archivo")(tools.abrir_archivo)
    herramienta(name="resumen_documento")(tools.resumen_documento)
    herramienta(name="ejecutar_script")(tools.ejecutar_script)
    herramienta(name="exportar")(tools.exportar)
    # Image wrappers are MCP content, not JSON structured output.
    herramienta(name="captura", structured_output=False)(tools.captura)
    herramienta(name="check_colisiones")(tools.check_colisiones)
    herramienta(name="percibir")(tools.percibir)
    herramienta(name="cupon")(tools.cupon)
    herramienta(name="parametros")(tools.parametros)
    herramienta(name="check_fdm")(tools.check_fdm)
    herramienta(name="leer_notas")(tools.leer_notas)
    herramienta(name="crear_nota")(tools.crear_nota)
    herramienta(name="borrar_nota")(tools.borrar_nota)
    herramienta(name="leer_historial")(tools.leer_historial)
    herramienta(name="restaurar")(tools.restaurar)
    herramienta(name="rama")(tools.rama)
    herramienta(name="ensamble")(tools.ensamble)
    herramienta(name="suspension")(tools.suspension)
    herramienta(name="puentes")(tools.puentes)
    for name in ("capacidades_diseno", "contexto_diseno", "guardar_diseno", "consultar_diseno",
                 "responder_indicacion", "preparar_candidato", "candidato_diseno", "trabajo_diseno",
                 "exportar_diseno"):
        herramienta(name=name)(getattr(tools, name))
    herramienta(name="referencia_visual", structured_output=False)(tools.referencia_visual)
    herramienta(name="borrar_documento")(tools.borrar_documento)
    herramienta(name="papelera")(tools.papelera)
    herramienta(name="conservar_documento")(tools.conservar_documento)
    for name in ("ponerse_al_dia", "vista_usuario", "mostrar_al_usuario", "esperar_indicacion",
                 "resistencia", "montaje", "ejemplo", "taller", "verificar_requisitos",
                 "revisar_impresion", "variantes", "rasgos_malla", "comparar_con_referencia",
                 "cabeza", "probar_en_cabeza", "probar_con_objeto", "responder_encargo", "plan"):
        herramienta(name=name)(getattr(tools, name))
    return servidor


mcp = crear_servidor()


MENSAJE_STDIO_RETIRADO = (
    "transporte stdio retirado: registra forja-http "
    "(ver guia docs/wiki/guia/conectar-agente.md). "
    "Si lo registraste con `docker exec`, quita ese registro en tu terminal: "
    "`claude mcp remove forja`."
)


def main() -> None:
    """Stdio is retired (ADR-0035): start no transport, read no secret, fail."""
    print(MENSAJE_STDIO_RETIRADO, file=sys.stderr)
    raise SystemExit(1)


if __name__ == "__main__":
    main()
