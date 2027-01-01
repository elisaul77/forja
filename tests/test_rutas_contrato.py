"""Route-table contract for splitting the hub module `app/documents.py` (A1).

Characterization test: moving a route to another module must not change what
the app serves. For every route of `main.app` it pins the method, the path,
whether `auth.requiere_token` is in its dependency tree (`token`), whether
`auth.requiere_sesion` is (`sesion`, ADR 0039: browser session only), and whether
it is hidden from OpenAPI (`oculta`). The module that defines the handler is
deliberately not part of the snapshot. A split step must leave `TABLA`
untouched; a phase that really adds or removes a route updates it on purpose.

`test_ninguna_ruta_tapa_a_otra` makes the registration order safe to change:
each route is the first match for a sample of its own path, so moving a router
later in `app/main.py` cannot send a request to a different handler.
"""
from __future__ import annotations

import re

from fastapi.routing import iter_route_contexts

from main import app

TABLA = (
    "DELETE /acceso/dispositivos/{dispositivo_id} token origen:host_permitido",
    "DELETE /acceso/sesion origen:solo_desde_forja",
    "DELETE /documentos/{doc_id} token",
    "DELETE /documentos/{doc_id}/design/candidates/{key} token",
    "DELETE /documentos/{doc_id}/ensamble token",
    "DELETE /documentos/{doc_id}/hitos/{nombre} token",
    "DELETE /documentos/{doc_id}/notas/{nota_id} origen:solo_desde_forja",
    "DELETE /documentos/{doc_id}/ramas/{rama} token",
    "DELETE /documentos/{doc_id}/trazos/{trazo_id} origen:solo_desde_forja",
    "DELETE /papelera/{doc_id} token",
    "DELETE /taller/{entrada_id} token",
    "GET /",
    "GET /acceso/dispositivos token",
    "GET /acceso/estado",
    "GET /agente/cabeza token",
    "GET /agente/charla",
    # ADR 0056: el Claude de Forja. Las de /motor llevan su propia llave (`solo_el_motor`).
    "GET /agente/claude",
    "GET /agente/vivo",
    "PUT /agente/claude/ajustes token",
    "POST /agente/claude/parar token",
    "POST /agente/claude/cuenta token",
    "POST /agente/idea/{clave}/elegir token",
    "POST /documentos/{doc_id}/mezcla token",
    "POST /documentos/{doc_id}/mezcla/ensayo token",
    "POST /motor/latido",
    "POST /motor/vivo",
    "POST /motor/dice",
    "POST /motor/fin",
    "GET /agente/encargo/{clave}",
    "GET /agente/escucha",
    "GET /agente/presencia",
    "GET /agente/senal",
    "GET /design/capabilities",
    "GET /design/jobs/{key}",
    "GET /docs oculta",
    "GET /docs/oauth2-redirect oculta",
    "GET /documentos",
    "GET /documentos/{doc_id}",
    "GET /documentos/{doc_id}/captura",
    "GET /documentos/{doc_id}/caras",
    "GET /documentos/{doc_id}/caras_triangulos",
    "GET /documentos/{doc_id}/colisiones",
    "GET /documentos/{doc_id}/comparar",
    "GET /documentos/{doc_id}/comparar/malla",
    "GET /documentos/{doc_id}/cotas",
    "GET /documentos/{doc_id}/descarga/{archivo:path}",
    "GET /documentos/{doc_id}/deshacer",
    "GET /documentos/{doc_id}/design",
    "GET /documentos/{doc_id}/design/candidates",
    "GET /documentos/{doc_id}/design/candidates/{key}/preview",
    "GET /documentos/{doc_id}/design/export/{fmt}",
    "GET /documentos/{doc_id}/design/images/{key}",
    "GET /documentos/{doc_id}/design/referencias",
    "GET /documentos/{doc_id}/design/topologia",
    "GET /documentos/{doc_id}/desviacion",
    "GET /documentos/{doc_id}/ensamble",
    "GET /documentos/{doc_id}/ensamble/captura-choque",
    "GET /documentos/{doc_id}/ensamble/comprobar-posicion",
    "GET /documentos/{doc_id}/ensamble/escenas",
    "GET /documentos/{doc_id}/ensamble/movimiento",
    "GET /documentos/{doc_id}/exportar",
    "GET /documentos/{doc_id}/fdm",
    "GET /documentos/{doc_id}/grafo",
    "GET /documentos/{doc_id}/historial",
    "GET /documentos/{doc_id}/hitos",
    "GET /documentos/{doc_id}/malla",
    "GET /documentos/{doc_id}/materiales",
    "GET /documentos/{doc_id}/medidas",
    "GET /documentos/{doc_id}/mezcla",
    "GET /documentos/{doc_id}/montaje",
    "GET /documentos/{doc_id}/notas",
    "GET /documentos/{doc_id}/parametros",
    "GET /documentos/{doc_id}/pasos/{sha}/miniatura.png",
    "GET /documentos/{doc_id}/percibir",
    "GET /documentos/{doc_id}/ramas",
    "GET /documentos/{doc_id}/ramas/{rama}/pasos",
    "GET /documentos/{doc_id}/ramas/{rama}/pasos_curados",
    "GET /documentos/{doc_id}/rasgos",
    "GET /documentos/{doc_id}/resistencia",
    "GET /ejemplos",
    "GET /ejemplos/{ejemplo_id}/codigo",
    "GET /enlace/{clave}/{lado}/eventos",
    "GET /eventos",
    "GET /openapi.json oculta",
    "GET /papelera token",
    "GET /perfiles",
    "GET /perfiles/{nombre}",
    "GET /puentes",
    "GET /puentes/blender/escena",
    "GET /puentes/kybercore/salud",
    "GET /puentes/suspension/config",
    "GET /redoc oculta",
    "GET /salud",
    "GET /taller",
    "GET /version",
    "HEAD /docs oculta",
    "HEAD /docs/oauth2-redirect oculta",
    "HEAD /documentos/{doc_id}/descarga/{archivo:path}",
    "HEAD /openapi.json oculta",
    "HEAD /redoc oculta",
    "Mount /static",
    "PATCH /documentos/{doc_id}/notas/{nota_id} origen:solo_desde_forja",
    "PATCH /documentos/{doc_id}/trazos/{trazo_id} origen:solo_desde_forja",
    "POST /acceso/clave/rotar sesion origen:host_permitido",
    "POST /acceso/configurar origen:solo_desde_forja",
    "POST /acceso/dispositivos/cerrar-todas sesion origen:host_permitido",
    "POST /acceso/sesion origen:solo_desde_forja",
    "POST /acceso/vinculo sesion origen:host_permitido",
    "POST /acceso/vinculo/usar origen:solo_desde_forja",
    "POST /agente/cabeza origen:solo_desde_forja",
    "POST /agente/cabeza/olvidar origen:solo_desde_forja",
    "POST /agente/charla/vaciar origen:solo_desde_forja",
    "POST /agente/charla/visto origen:solo_desde_forja",
    "POST /agente/encargo origen:solo_desde_forja",
    "POST /agente/encargo/{clave}/respuesta token",
    "POST /agente/encargos/recoger token",
    "POST /agente/paso token",
    "POST /agente/plan token",
    "POST /agente/presencia origen:solo_desde_forja",
    "POST /agente/objeto origen:solo_desde_forja",
    "POST /agente/probar token",
    "POST /agente/senal token",
    "POST /cliente/errores oculta",
    "POST /design/jobs/{key}/cancel token",
    "POST /documentos origen:solo_desde_forja",
    "POST /documentos/desde_ruta token",
    "POST /documentos/script token",
    "POST /documentos/{doc_id}/conservar token",
    "POST /documentos/{doc_id}/cotas/aplicar token",
    "POST /documentos/{doc_id}/cupon token",
    "POST /documentos/{doc_id}/deshacer token",
    "POST /documentos/{doc_id}/design/candidates token",
    "POST /documentos/{doc_id}/design/candidates/{key}/apply token",
    "POST /documentos/{doc_id}/design/images token",
    "POST /documentos/{doc_id}/design/ensayo origen:solo_desde_forja",
    "POST /documentos/{doc_id}/design/intents origen:solo_desde_forja",
    "POST /documentos/{doc_id}/design/intents/{iid}/agent token",
    "POST /documentos/{doc_id}/design/intents/{iid}/user origen:solo_desde_forja",
    "POST /documentos/{doc_id}/design/query token",
    "POST /documentos/{doc_id}/ensamble token",
    "POST /documentos/{doc_id}/ensamble/barrido",
    "POST /documentos/{doc_id}/ensamble/comprobar-escena",
    "POST /documentos/{doc_id}/ensamble/comprobar-recorrido",
    "POST /documentos/{doc_id}/ensamble/pose token",
    "POST /documentos/{doc_id}/hitos token",
    "POST /documentos/{doc_id}/incorporar token",
    "POST /documentos/{doc_id}/incorporar_archivo token",
    "POST /documentos/{doc_id}/materiales token",
    "POST /documentos/{doc_id}/notas origen:solo_desde_forja",
    "POST /documentos/{doc_id}/papelera token",
    "POST /documentos/{doc_id}/parametros token",
    "POST /documentos/{doc_id}/pasos/ocultar token",
    "POST /documentos/{doc_id}/pasos/{sha}/restaurar token",
    "POST /documentos/{doc_id}/piezas/{pieza}/restaurar token",
    "POST /documentos/{doc_id}/ramas token",
    "POST /documentos/{doc_id}/ramas/fusionar token",
    "POST /documentos/{doc_id}/ramas/{rama}/activar token",
    "POST /documentos/{doc_id}/ramas/{rama}/renombrar token",
    "POST /documentos/{doc_id}/rehacer token",
    "POST /documentos/{doc_id}/restaurar token",
    "POST /documentos/{doc_id}/trazos origen:solo_desde_forja",
    "POST /ejemplos/{ejemplo_id}/abrir token",
    "POST /enlace origen:solo_desde_forja",
    "POST /enlace/{clave}/{lado} origen:solo_desde_forja",
    "POST /mallas/recortar origen:solo_desde_forja",
    "POST /mcp",
    "POST /papelera/{doc_id}/restaurar token",
    "POST /perfiles token",
    "POST /perfiles/probeta token",
    "POST /puentes/suspension/pose token",
    "POST /puentes/suspension/punto token",
    "POST /taller token",
    "POST /version/actualizar sesion origen:host_permitido",
    "DELETE /version/actualizar sesion origen:host_permitido",
    "POST /version/buscar origen:solo_desde_forja",
    "PUT /documentos/{doc_id}/design token",
)


def _requiere_token(dependant) -> bool:
    return any(
        (getattr(dep.call, "__module__", None) == "auth" and getattr(dep.call, "__name__", None) == "requiere_token")
        or _requiere_token(dep)
        for dep in dependant.dependencies
    )


def _requiere_sesion(dependant) -> bool:
    """ADR 0039: solo la sesion del navegador (cookie + mismo origen), sin la clave del agente."""
    return any(
        (getattr(dep.call, "__module__", None) == "auth" and getattr(dep.call, "__name__", None) in ("requiere_sesion", "requiere_sesion_visor"))
        or _requiere_sesion(dep)
        for dep in dependant.dependencies
    )


def _guardas_de_origen(dependant) -> list[str]:
    """Dependencias de `app/origen.py` (ADR 0040), por nombre: perder una rompe la tabla."""
    return sorted(
        d.call.__name__ for d in dependant.dependencies if getattr(d.call, "__module__", None) == "origen"
    )


def _filas() -> list[str]:
    filas = []
    for ruta in iter_route_contexts(app.routes):
        if ruta.methods is None:  # Mount
            filas.append(f"{type(ruta.original_route).__name__} {ruta.path}")
            continue
        dependant = getattr(ruta, "dependant", None)
        for metodo in sorted(ruta.methods):
            fila = f"{metodo} {ruta.path}"
            if dependant is not None and _requiere_token(dependant):
                fila += " token"
            if dependant is not None and _requiere_sesion(dependant):
                fila += " sesion"
            if dependant is not None:
                fila += "".join(f" origen:{n}" for n in _guardas_de_origen(dependant))
            if not getattr(ruta, "include_in_schema", True):
                fila += " oculta"
            filas.append(fila)
    return sorted(filas)


def test_tabla_de_rutas_sin_cambios():
    assert _filas() == sorted(TABLA)


def test_ninguna_ruta_tapa_a_otra():
    rutas = [r for r in iter_route_contexts(app.routes) if r.methods is not None]
    tapadas = []
    for ruta in rutas:
        muestra = re.sub(r"\{[^}]+\}", "x1", ruta.path)
        for metodo in sorted(ruta.methods):
            primera = next(r for r in rutas if metodo in r.methods and r.path_regex.match(muestra))
            if primera.original_route is not ruta.original_route:
                tapadas.append(f"{metodo} {ruta.path} -> {primera.path}")
    assert tapadas == []
