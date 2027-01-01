"""HTTP client used by the MCP tools to reach the FastAPI backend.

The MCP server and the `uvicorn` web process are separate OS processes
inside the same `forja` container (see `mcp_server/__init__.py`), so the
document registry is only reachable over the loopback HTTP API — this keeps
documents created via MCP visible in `GET /documentos` and the web viewer,
and vice versa.

Every function here returns a small, already-compact ``dict``/``list`` (the
same shapes the REST API returns) — no raw geometry ever crosses this
boundary (token-economy contract).
"""
from __future__ import annotations

import logging
import os
import math
import re
import time
import urllib.parse
from contextvars import ContextVar
from functools import wraps
from typing import Any

import httpx

import auth

logger = logging.getLogger(__name__)

BASE_URL = os.environ.get("FORJA_HTTP_BASE_URL", "http://localhost:8000")
_TIMEOUT = 30.0
# Exact geometry and software rendering can exceed the lightweight API
# budget. This is a read timeout; connection failures still surface quickly.
_HEAVY_TIMEOUT = float(os.environ.get("FORJA_HEAVY_TIMEOUT", "180"))
if not math.isfinite(_HEAVY_TIMEOUT) or _HEAVY_TIMEOUT <= 0:
    raise ValueError("FORJA_HEAVY_TIMEOUT debe ser un numero positivo y finito")
# Extra headroom over the script's own timeout, so the HTTP client doesn't
# give up before the backend's subprocess sandbox does.
_SCRIPT_TIMEOUT_MARGIN = 10.0


def _heavy_operation(fn):
    @wraps(fn)
    def wrapped(*args, **kwargs):
        try:
            return fn(*args, **kwargs)
        except httpx.TimeoutException:
            return {
                "error": True,
                "mensaje": (
                    f"{fn.__name__}: el backend no respondio dentro del plazo "
                    f"(lectura: {_HEAVY_TIMEOUT:g} s; conexion: 10 s). "
                    "Puede seguir calculando. Prueba un subconjunto de solidos "
                    "si la herramienta lo permite o aumenta FORJA_HEAVY_TIMEOUT."
                ),
            }
    return wrapped


def _heavy_timeout() -> httpx.Timeout:
    return httpx.Timeout(_HEAVY_TIMEOUT, connect=10.0)


# G1 (ADR-0014): history commits caused through the MCP are authored "agente".
_ORIGEN = {"X-Forja-Origen": "agente"}


def _headers_con_token() -> dict[str, str]:
    """`X-Forja-Token` for the key routes, reusing `app/auth.py`'s
    `obtener_token()` so the MCP client and the web backend always agree on
    the same key (server secret, env `FORJA_TOKEN` or the legacy file).
    Empty while Forja has no key (`sin_configurar`, ADR 0041): the backend
    then answers 401, and a `None` header is never sent."""
    token = auth.obtener_token()
    return {"X-Forja-Token": token} if token else {}


def _finito(valor: Any) -> bool:
    """Número real y finito (un `bool` no cuenta como número aquí)."""
    return isinstance(valor, (int, float)) and not isinstance(valor, bool) and math.isfinite(valor)


def _detalle(resp: httpx.Response) -> str:
    try:
        return str(resp.json().get("detail", resp.text))
    except ValueError:
        return resp.text


def estado() -> dict[str, Any]:
    with httpx.Client(base_url=BASE_URL, headers=_ORIGEN, timeout=_TIMEOUT) as c:
        salud = c.get("/salud").json()
        documentos = c.get("/documentos").json()
    return {
        "ok": bool(salud.get("ok", False)),
        "num_documentos": len(documentos),
        "versiones": {k: v for k, v in salud.items() if k != "ok"},
    }


def listar_documentos(incluir_borradores: bool = False) -> list[dict[str, Any]]:
    params = {"borradores": "true"} if incluir_borradores else None
    with httpx.Client(base_url=BASE_URL, headers=_ORIGEN, timeout=_TIMEOUT) as c:
        resp = c.get("/documentos", params=params)
    resp.raise_for_status()
    return resp.json()


@_heavy_operation
def abrir_archivo(
    ruta: str, documento_id: str | None = None, nombre_solido: str | None = None
) -> dict[str, Any]:
    # nombre_solido nombra el solido o cuerpo de malla dentro de un documento
    # existente: sin documento_id no tiene sentido, se rechaza antes de pedir nada.
    if nombre_solido is not None and documento_id is None:
        return {"error": True, "mensaje": "nombre_solido requiere documento_id: el archivo se importa dentro de ese documento"}
    cuerpo: dict[str, Any] = {"ruta": ruta}
    if documento_id is not None:
        cuerpo["documento_id"] = documento_id
    if nombre_solido is not None:
        cuerpo["nombre_solido"] = nombre_solido
    # Importing a large STEP (30 MB+) easily exceeds the light 30 s budget.
    with httpx.Client(base_url=BASE_URL, headers=_ORIGEN, timeout=_heavy_timeout()) as c:
        resp = c.post(
            "/documentos/desde_ruta", json=cuerpo, headers=_headers_con_token()
        )
    if resp.status_code >= 400:
        return {"error": True, "mensaje": _detalle(resp)}
    data = resp.json()
    if documento_id is not None:
        return data  # importado dentro de un documento existente: {id, anadidos, ...}
    return {"id": data["id"], "nombre": data["nombre"]}


@_heavy_operation
def _en(disposicion: str | None) -> dict[str, str]:
    """ADR-0043: only sent when asked for, so default requests stay the same."""
    return {"disposicion": disposicion} if disposicion else {}


def resumen_documento(
    doc_id: str, tope_solidos: int = 30, umbral_astilla_mm3: float = 1.0
) -> dict[str, Any]:
    with httpx.Client(base_url=BASE_URL, headers=_ORIGEN, timeout=_heavy_timeout()) as c:
        resp = c.get(
            f"/documentos/{doc_id}",
            params={"tope_solidos": tope_solidos, "umbral_astilla_mm3": umbral_astilla_mm3},
        )
    if resp.status_code >= 400:
        return {"error": True, "mensaje": _detalle(resp)}
    data = resp.json()
    data.pop("revision", None)  # browser cache token; keep the MCP summary compact
    data.pop("formato", None)  # same compact contract: the MCP summary keeps its key set
    return data


def _detalle_estructurado(resp: httpx.Response) -> dict[str, Any]:
    """Like `_detalle`, but preserves a dict-shaped `detail` instead of
    flattening it to a string — `ejecutar_script`'s errors (Phase 5A) carry
    `linea`/`codigo_linea` alongside `mensaje` when the failure could be
    attributed to a specific line in the user's script."""
    try:
        cuerpo = resp.json()
    except ValueError:
        return {"mensaje": resp.text}
    if isinstance(cuerpo, dict) and isinstance(cuerpo.get("mensaje"), str):
        # F23a (ADR-0023): `{error: true, mensaje}` answers (cota que no sigue al parámetro).
        return {"mensaje": cuerpo["mensaje"]}
    detalle = cuerpo.get("detail", resp.text) if isinstance(cuerpo, dict) else resp.text
    if isinstance(detalle, dict):
        return detalle
    return {"mensaje": str(detalle)}


def _nombre_comparable(nombre: str) -> str:
    """Nombre para comparar nombres de documento: sin `.step`/`.stp` y sin
    mayusculas. El servidor guarda `nombre + ".step"`, asi que comparar el
    nombre crudo nunca casaba (fase 2, bug de reutilizacion)."""
    base = nombre.strip().casefold()
    for extension in (".step", ".stp"):
        if base.endswith(extension):
            return base[: -len(extension)]
    return base


def ejecutar_script(
    codigo: str | None = None,
    ruta: str | None = None,
    timeout: float = 30.0,
    nombre: str | None = None,
    variables: dict[str, Any] | None = None,
    documento_id: str | None = None,
    actualizar_si_existe: bool = True,
    permanente: bool = False,
    motivo: str | None = None,
    ensayo: bool = False,
    referencia_id: str | None = None,
) -> dict[str, Any]:
    reutilizado = False
    if documento_id is None and nombre and actualizar_si_existe and not permanente and not ensayo:
        # Editing keeps one document (history + live view), not spawn copies:
        # reuse the newest document with the same name, drafts included. The
        # listing is newest-first, so with 2+ matches the first one wins.
        try:
            with httpx.Client(base_url=BASE_URL, headers=_ORIGEN, timeout=_TIMEOUT) as c:
                resp = c.get("/documentos", params={"borradores": "true"})
            resp.raise_for_status()
            docs = resp.json()
        except (httpx.HTTPError, ValueError) as exc:
            return {"error": True, "mensaje": f"no se pudo consultar la galeria para reutilizar '{nombre}': {exc}"}
        clave = _nombre_comparable(nombre)
        iguales = [d["id"] for d in docs if _nombre_comparable(d.get("nombre") or "") == clave]
        if iguales:
            documento_id, reutilizado = iguales[0], True
    payload: dict[str, Any] = {"timeout": timeout}
    if permanente:
        payload["permanente"] = True
    if codigo is not None:
        payload["codigo"] = codigo
    if ruta is not None:
        payload["ruta"] = ruta
    if nombre:
        payload["nombre"] = nombre
    if variables is not None:
        payload["variables"] = variables
    if documento_id is not None:
        payload["documento_id"] = documento_id
    if motivo:
        payload["motivo"] = motivo
    if ensayo:
        payload["ensayo"] = True
    if referencia_id:
        payload["referencia_id"] = referencia_id
    http_timeout = timeout + _SCRIPT_TIMEOUT_MARGIN
    with httpx.Client(base_url=BASE_URL, headers=_ORIGEN, timeout=http_timeout) as c:
        resp = c.post("/documentos/script", json=payload, headers=_headers_con_token())
    if resp.status_code >= 400:
        return {"error": True, **_detalle_estructurado(resp)}
    data = resp.json()
    if reutilizado and isinstance(data, dict):
        data["actualizado_por_nombre"] = True
    return data


def conservar_documento(doc_id: str) -> dict[str, Any]:
    """Promote a draft to a permanent document (token-protected)."""
    with httpx.Client(base_url=BASE_URL, headers=_ORIGEN, timeout=_TIMEOUT) as c:
        resp = c.post(f"/documentos/{urllib.parse.quote(doc_id, safe='')}/conservar", headers=_headers_con_token())
    if resp.status_code >= 400:
        return {"error": True, "mensaje": _detalle(resp)}
    return resp.json()


PUBLIC_URL_DEFAULT = "http://localhost:8710"
_HOST_RE = re.compile(r"[A-Za-z0-9.\-]+(:[0-9]{1,5})?|\[[0-9A-Fa-f:.]+\](:[0-9]{1,5})?")
# `/documentos/<id>/descarga/<slug>.<stl|3mf>` -- nothing after the extension.
_DESCARGA_RE = re.compile(r"/documentos/[A-Za-z0-9_-]+/descarga/[A-Za-z0-9_-]+\.(?:stl|3mf)")


def _base_publica() -> str:
    """`FORJA_PUBLIC_URL` (read at call time) as `scheme://host[:port]`, no
    trailing slash. Anything that is not exactly that (other scheme, userinfo,
    path, query, fragment, whitespace/control chars, non-string) degrades to
    the default instead of raising. The fallback logs a fixed message and
    never the value, since a rejected value may carry credentials."""
    crudo = os.environ.get("FORJA_PUBLIC_URL", PUBLIC_URL_DEFAULT)
    base = _validar_base(crudo)
    if base is None:
        logger.warning("FORJA_PUBLIC_URL invalida (valor omitido del log); se usa %s", PUBLIC_URL_DEFAULT)
        return PUBLIC_URL_DEFAULT
    return base


def _validar_base(crudo: Any) -> str | None:
    if not isinstance(crudo, str) or not crudo.isascii():
        return None
    if any(ord(ch) <= 32 or ord(ch) == 127 for ch in crudo) or "\\" in crudo:
        return None
    try:
        partes = urllib.parse.urlsplit(crudo)
        if partes.scheme not in ("http", "https") or not partes.netloc:
            return None
        if "?" in crudo or "#" in crudo or partes.path not in ("", "/"):
            return None
        if partes.query or partes.fragment or "@" in partes.netloc:
            return None
        if not _HOST_RE.fullmatch(partes.netloc) or not partes.hostname:
            return None
        partes.port  # noqa: B018 - raises ValueError when out of range
    except ValueError:
        return None
    return f"{partes.scheme}://{partes.netloc}"


def _enlace_orca(descarga: Any) -> dict[str, str]:
    """`{url_descarga, enlace_orca}` from the backend's relative `descarga`
    path, or `{}` when it is not exactly a plain download path (a query,
    fragment or trailing junk would end up in the filename Orca saves).
    Pure string work: no network call, no token."""
    if not isinstance(descarga, str) or _DESCARGA_RE.fullmatch(descarga) is None:
        return {}
    url = _base_publica() + descarga
    return {
        "url_descarga": url,
        # Encoded exactly once: Orca decodes `file=` once (curl_easy_unescape).
        "enlace_orca": "orcaslicer://open?file=" + urllib.parse.quote(url, safe=""),
    }


_FORMATOS_PLANO_MCP = ("svg", "pdf", "dxf")


@_heavy_operation
def exportar(
    doc_id: str,
    formato: str,
    por_solido: bool = False,
    vistas: str | None = None,
    escala: str | None = None,
    papel: str | None = None,
    proyeccion: str | None = None,
    detalle: bool = False,
    disposicion: str | None = None,
) -> dict[str, Any]:
    params: dict[str, Any] = {"formato": formato, "por_solido": str(por_solido).lower(), **_en(disposicion)}
    if formato in _FORMATOS_PLANO_MCP:
        # F22 (ADR-0021): drawing options only travel for plano formats.
        params["detalle"] = str(detalle).lower()
        for nombre, valor in (("vistas", vistas), ("escala", escala), ("papel", papel), ("proyeccion", proyeccion)):
            if valor is not None:
                params[nombre] = valor
    with httpx.Client(base_url=BASE_URL, headers=_ORIGEN, timeout=_heavy_timeout()) as c:
        resp = c.get(f"/documentos/{doc_id}/exportar", params=params)
    if resp.status_code >= 400:
        return {"error": True, "mensaje": _detalle(resp)}
    resultado = resp.json()
    if formato in ("stl", "3mf") and not por_solido and isinstance(resultado, dict):
        resultado.update(_enlace_orca(resultado.get("descarga")))
    return resultado


@_heavy_operation
def check_colisiones(doc_id: str, tolerancia_mm3: float = 0.5, disposicion: str | None = None) -> dict[str, Any]:
    with httpx.Client(base_url=BASE_URL, headers=_ORIGEN, timeout=_heavy_timeout()) as c:
        resp = c.get(
            f"/documentos/{doc_id}/colisiones", params={"tolerancia_mm3": tolerancia_mm3, **_en(disposicion)}
        )
    if resp.status_code >= 400:
        return {"error": True, "mensaje": _detalle(resp)}
    return resp.json()


@_heavy_operation
def cupon(
    doc_id: str,
    pieza: str | None = None,
    holgura_max: float | None = None,
    margen: float | None = None,
    caja: dict[str, list[float]] | None = None,
) -> dict[str, Any]:
    cuerpo = {k: v for k, v in (
        ("pieza", pieza), ("holgura_max", holgura_max), ("margen", margen), ("caja", caja),
    ) if v is not None}
    with httpx.Client(base_url=BASE_URL, headers=_ORIGEN, timeout=_heavy_timeout()) as c:
        resp = c.post(f"/documentos/{doc_id}/cupon", json=cuerpo, headers=_headers_con_token())
    if resp.status_code >= 400:
        return {"error": True, "mensaje": _detalle(resp)}
    resultado = resp.json()
    if isinstance(resultado, dict):
        resultado.update(_enlace_orca(resultado.get("descarga")))
    return resultado


@_heavy_operation
def percibir(
    doc_id: str,
    capas: str = "contactos",
    cortes_z: list[float] | None = None,
    eje: str = "z",
    resolucion: int = 40,
    solidos: list[str] | None = None,
    proximidad_mm: float = 5.0,
    disposicion: str | None = None,
) -> dict[str, Any]:
    params: dict[str, Any] = {
        **_en(disposicion),
        "capas": capas,
        "eje": eje,
        "resolucion": resolucion,
        "proximidad_mm": proximidad_mm,
    }
    if cortes_z:
        params["cortes_z"] = cortes_z
    if solidos:
        params["solidos"] = solidos
    with httpx.Client(base_url=BASE_URL, headers=_ORIGEN, timeout=_heavy_timeout()) as c:
        resp = c.get(f"/documentos/{doc_id}/percibir", params=params)
    if resp.status_code >= 400:
        return {"error": True, "mensaje": _detalle(resp)}
    return resp.json()


@_heavy_operation
def parametros(
    doc_id: str, valores: dict[str, Any] | None = None, materiales: dict[str, Any] | None = None,
    confirmar_script: bool = False, cotas: dict[str, Any] | None = None, revision: str | None = None,
    motivo: str | None = None,
) -> dict[str, Any]:
    """`None` -> read the schema + current values (token-free GET); a dict
    -> apply them (token-protected POST, re-runs the stored script).
    `materiales` (fdm-D) -> POST /materiales first (no re-run); the answer
    then carries `materiales` (and, alone, also the read of the schema).
    `cotas` (F23a, ADR-0023) -> live dimensions `{id_cota: valor}` applied
    through POST /cotas/aplicar; `revision` is the one the ids were read at
    (default: the current one). Exclusive with `valores`."""
    if cotas is not None and valores is not None:
        return {"error": True, "mensaje": "usa `valores` o `cotas`, no ambos"}
    resultado_materiales: dict[str, Any] | None = None
    aviso_materiales: str | None = None
    if materiales is not None:
        with httpx.Client(base_url=BASE_URL, headers=_ORIGEN, timeout=_TIMEOUT) as c:
            resp = c.post(
                f"/documentos/{doc_id}/materiales",
                json={"materiales": materiales},
                headers=_headers_con_token(),
            )
        if resp.status_code >= 400:
            return {"error": True, **_detalle_estructurado(resp)}
        cuerpo_materiales = resp.json()
        resultado_materiales = cuerpo_materiales["materiales"]
        aviso_materiales = cuerpo_materiales.get("aviso")  # E4: same materials as before
    if cotas is not None:
        respuesta = _aplicar_cotas(doc_id, cotas, revision, confirmar_script)
    else:
        respuesta = _parametros(doc_id, valores, confirmar_script, motivo)
    if resultado_materiales is not None and not respuesta.get("error"):
        respuesta["materiales"] = resultado_materiales
        if aviso_materiales:
            respuesta["aviso"] = (f"{respuesta['aviso']} · {aviso_materiales}"
                                  if respuesta.get("aviso") else aviso_materiales)
    return respuesta


def _parametros(doc_id: str, valores: dict[str, Any] | None = None,
                confirmar_script: bool = False, motivo: str | None = None) -> dict[str, Any]:
    with httpx.Client(
        base_url=BASE_URL, headers=_ORIGEN, timeout=_TIMEOUT if valores is None else _heavy_timeout()
    ) as c:
        if valores is None:
            resp = c.get(f"/documentos/{doc_id}/parametros")
        else:
            resp = c.post(
                f"/documentos/{doc_id}/parametros",
                json={"valores": valores, **({"confirmar_script": True} if confirmar_script else {}),
                      **({"motivo": motivo} if motivo else {})},
                headers=_headers_con_token(),
            )
    if resp.status_code >= 400:
        return {"error": True, **_detalle_estructurado(resp)}
    return resp.json()


def _aplicar_cotas(doc_id: str, cotas: dict[str, Any], revision: str | None,
                   confirmar_script: bool) -> dict[str, Any]:
    """F23a: POST /cotas/aplicar. Without `revision` the current one is read
    first (GET /cotas), so the call applies to what the server holds now."""
    with httpx.Client(base_url=BASE_URL, headers=_ORIGEN, timeout=_heavy_timeout()) as c:
        if revision is None:
            leido = c.get(f"/documentos/{doc_id}/cotas")
            if leido.status_code >= 400:
                return {"error": True, **_detalle_estructurado(leido)}
            revision = leido.json()["revision"]
        resp = c.post(
            f"/documentos/{doc_id}/cotas/aplicar",
            json={"revision": revision, "cotas": cotas, **({"confirmar_script": True} if confirmar_script else {})},
            headers=_headers_con_token(),
        )
    if resp.status_code >= 400:
        return {"error": True, **_detalle_estructurado(resp)}
    return resp.json()


@_heavy_operation
def check_fdm(
    doc_id: str, boquilla: float = 0.4, cama: str = "220x220x250", angulo_max: float = 45.0,
    disposicion: str | None = None, muestras: int | None = None,
) -> dict[str, Any]:
    with httpx.Client(base_url=BASE_URL, headers=_ORIGEN, timeout=_heavy_timeout()) as c:
        resp = c.get(
            f"/documentos/{doc_id}/fdm",
            params={"boquilla": boquilla, "cama": cama, "angulo_max": angulo_max, **_en(disposicion), **({"muestras": muestras} if muestras else {})},
        )
    if resp.status_code >= 400:
        return {"error": True, "mensaje": _detalle(resp)}
    return resp.json()


@_heavy_operation
def captura(
    doc_id: str,
    azimut: float = 45.0,
    elevacion: float = 25.0,
    ancho: int = 512,
    alto: int = 512,
    colores_por_solido: bool = True,
    solidos: list[str] | None = None,
    explosion: float = 0.0,
    foco: list[float] | None = None,
    radio: float | None = None,
    disposicion: str | None = None,
) -> dict[str, Any]:
    """Fetch the rendered PNG bytes + the `X-Forja-Captura` caption header;
    the caller (`mcp_server.tools.captura`) wraps the bytes as an MCP
    `Image` content block. `explosion` (F19) se envía solo si es distinto de
    0, así la petición por defecto no cambia. `foco` + `radio` (F20) encuadran
    un punto en mm; van juntos y se validan aquí antes de la petición."""
    params: dict[str, Any] = {
        "azimut": azimut,
        "elevacion": elevacion,
        "ancho": ancho,
        "alto": alto,
        "colores_por_solido": str(colores_por_solido).lower(),
        **_en(disposicion),
    }
    if solidos:
        params["solidos"] = solidos
    if explosion:
        params["explosion"] = explosion
    if foco is not None or radio is not None:
        if foco is None or radio is None:
            return {"error": True, "mensaje": "foco y radio van juntos: radio solo aplica con foco y foco pide radio"}
        if not isinstance(foco, (list, tuple)) or len(foco) != 3 or not all(_finito(v) for v in foco):
            return {"error": True, "mensaje": "foco debe ser una lista de tres números x,y,z finitos (mm)"}
        if not _finito(radio):
            return {"error": True, "mensaje": "radio debe ser un número finito en mm"}
        params["foco"] = ",".join(repr(float(v)) for v in foco)
        params["radio"] = float(radio)
    with httpx.Client(base_url=BASE_URL, headers=_ORIGEN, timeout=_heavy_timeout()) as c:
        resp = c.get(f"/documentos/{doc_id}/captura", params=params)
    if resp.status_code >= 400:
        return {"error": True, "mensaje": _detalle(resp)}
    return {
        "png": resp.content,
        "caption": resp.headers.get("x-forja-captura", ""),
    }


# ---------------------------------------------------------------- Phase 4:
# notes/strokes ("notas"/"trazos") and history/versioning — thin wrappers
# over the same compact backend endpoints the web UI uses (ADR-0005:
# snapshot/rollback/naming logic lives server-side, never here).


def leer_notas(doc_id: str, detalle: bool = False) -> Any:
    with httpx.Client(base_url=BASE_URL, headers=_ORIGEN, timeout=_TIMEOUT) as c:
        resp = c.get(f"/documentos/{doc_id}/notas", params={"detalle": str(detalle).lower()})
    if resp.status_code >= 400:
        return {"error": True, "mensaje": _detalle(resp)}
    return resp.json()["resumen"]


def crear_nota(doc_id: str, comentario: str, referencia: dict[str, Any]) -> dict[str, Any]:
    with httpx.Client(base_url=BASE_URL, headers=_ORIGEN, timeout=_TIMEOUT) as c:
        resp = c.post(
            f"/documentos/{doc_id}/notas",
            json={"comentario": comentario, "referencia": referencia},
        )
    if resp.status_code >= 400:
        return {"error": True, "mensaje": _detalle(resp)}
    return resp.json()


def borrar_nota(doc_id: str, nota_id: str) -> dict[str, Any]:
    with httpx.Client(base_url=BASE_URL, headers=_ORIGEN, timeout=_TIMEOUT) as c:
        resp = c.delete(f"/documentos/{doc_id}/notas/{nota_id}")
    if resp.status_code >= 400:
        return {"error": True, "mensaje": _detalle(resp)}
    return resp.json()


def leer_historial(doc_id: str) -> Any:
    with httpx.Client(base_url=BASE_URL, headers=_ORIGEN, timeout=_TIMEOUT) as c:
        resp = c.get(f"/documentos/{doc_id}/historial")
    if resp.status_code >= 400:
        return {"error": True, "mensaje": _detalle(resp)}
    return resp.json()


def restaurar(doc_id: str, snapshot: str) -> dict[str, Any]:
    with httpx.Client(base_url=BASE_URL, headers=_ORIGEN, timeout=_TIMEOUT) as c:
        resp = c.post(
            f"/documentos/{doc_id}/restaurar",
            json={"snapshot": snapshot},
            headers=_headers_con_token(),
        )
    if resp.status_code >= 400:
        return {"error": True, "mensaje": _detalle(resp)}
    return resp.json()


_ACCIONES_RAMA = ("listar", "crear", "cambiar", "renombrar", "borrar", "pasos", "comparar",
                  "fusionar", "traer_pieza", "hito", "hitos", "restaurar_pieza", "incorporar")


def rama(doc_id: str, accion: str, nombre: str | None = None, desde: str | None = None,
         a: str | None = None, piezas: list[str] | None = None, estrategia: str | None = None,
         forzar: bool = False, simular: bool = False) -> Any:
    """G2/G3: thin wrapper over `app/ramas.py`'s REST routes; mutations
    carry the token. Path segments are URL-quoted; the server validates
    every branch name and sha."""
    from urllib.parse import quote

    if accion not in _ACCIONES_RAMA:
        return {"error": True, "mensaje": f"accion desconocida: {accion!r} (usa {'|'.join(_ACCIONES_RAMA)})"}
    base = f"/documentos/{urllib.parse.quote(doc_id, safe='')}/ramas"
    q = (lambda v: quote(v or "", safe=""))
    timeout = _heavy_timeout() if accion in ("cambiar", "comparar", "fusionar", "traer_pieza", "restaurar_pieza", "incorporar") else _TIMEOUT
    doc_base = f"/documentos/{urllib.parse.quote(doc_id, safe='')}"
    with httpx.Client(base_url=BASE_URL, headers=_ORIGEN, timeout=timeout) as c:
        if accion == "listar":
            resp = c.get(base)
        elif accion in ("fusionar", "traer_pieza"):
            if not desde:
                return {"error": True, "mensaje": f"{accion} necesita desde (rama o sha_corto del paso)"}
            if accion == "traer_pieza" and not piezas:
                return {"error": True, "mensaje": "traer_pieza necesita piezas (lista de nombres)"}
            resp = c.post(f"{base}/fusionar", json={
                "desde": desde, "piezas": piezas if accion == "traer_pieza" else None,
                "estrategia": estrategia, "forzar": forzar, "simular": simular}, headers=_headers_con_token())
        elif accion == "incorporar":
            if not desde:
                return {"error": True, "mensaje": "incorporar necesita desde (id del documento origen)"}
            resp = c.post(f"{doc_base}/incorporar", json={"desde": desde, "piezas": piezas or None},
                          headers=_headers_con_token())
        elif accion == "restaurar_pieza":
            if not desde or not piezas or len(piezas) != 1:
                return {"error": True, "mensaje": "restaurar_pieza necesita desde (sha_corto del paso) y piezas con UN nombre"}
            resp = c.post(f"{doc_base}/piezas/{q(piezas[0])}/restaurar",
                          json={"desde": desde, "forzar": forzar, "simular": simular}, headers=_headers_con_token())
        elif accion == "hitos":
            resp = c.get(f"{doc_base}/hitos")
        elif accion == "hito":
            if not nombre:
                return {"error": True, "mensaje": "hito necesita nombre"}
            resp = c.post(f"{doc_base}/hitos", json={"nombre": nombre, "paso": desde, "descripcion": a},
                          headers=_headers_con_token())
        elif accion == "pasos":
            if nombre is None:
                actual = c.get(base)
                if actual.status_code >= 400:
                    return {"error": True, "mensaje": _detalle(actual)}
                nombre = actual.json().get("activa", "main")
            resp = c.get(f"{base}/{q(nombre)}/pasos")
        elif accion == "comparar":
            if not desde:
                return {"error": True, "mensaje": "comparar necesita desde (A) y opcionalmente a (B, por defecto la rama activa)"}
            destino = a
            if not destino:
                actual = c.get(base)
                if actual.status_code >= 400:
                    return {"error": True, "mensaje": _detalle(actual)}
                destino = actual.json().get("activa", "main")
            resp = c.get(f"/documentos/{urllib.parse.quote(doc_id, safe='')}/comparar", params={"a": desde, "b": destino})
        elif not nombre:
            return {"error": True, "mensaje": f"{accion} necesita nombre"}
        elif accion == "crear":
            resp = c.post(base, json={"nombre": nombre, "desde": desde}, headers=_headers_con_token())
        elif accion == "cambiar":
            resp = c.post(f"{base}/{q(nombre)}/activar", headers=_headers_con_token())
        elif accion == "renombrar":
            if not a:
                return {"error": True, "mensaje": "renombrar necesita a (nombre nuevo)"}
            resp = c.post(f"{base}/{q(nombre)}/renombrar", json={"a": a}, headers=_headers_con_token())
        else:  # borrar
            resp = c.delete(f"{base}/{q(nombre)}", headers=_headers_con_token())
    if resp.status_code >= 400:
        return {"error": True, "mensaje": _detalle(resp)}
    datos = resp.json()
    if accion == "cambiar":
        compacto = {k: datos.get(k) for k in ("rama", "sha_corto", "revision", "volumen", "solidos", "valido", "avisos")}
        if "aviso" in datos:  # E4: only when the switch changed nothing
            compacto["aviso"] = datos["aviso"]
        return compacto
    return datos


def eliminar_documento(doc_id: str) -> dict[str, Any]:
    """Permanently delete a document (file + notes + history). Token-
    protected (ADR-0005); not an MCP tool — used by tests/tooling that
    create throwaway documents against the live backend (see `tests/
    test_mcp_tools.py`'s cleanup fixture) so they never pollute the real
    `documentos_data/`."""
    with httpx.Client(base_url=BASE_URL, headers=_ORIGEN, timeout=_TIMEOUT) as c:
        resp = c.delete(f"/documentos/{doc_id}", headers=_headers_con_token())
    if resp.status_code >= 400:
        return {"error": True, "mensaje": _detalle(resp)}
    return resp.json()


# ---------------------------------------------------------------- galeria:
# papelera (fase 1). Mover a la papelera es reversible; el borrado definitivo
# no es herramienta MCP (solo REST, con el boton de la galeria y los tests).

_ACCIONES_PAPELERA = ("listar", "restaurar")


def borrar_documento(doc_id: str) -> dict[str, Any]:
    """Send a document to the papelera (reversible: nothing is deleted)."""
    with httpx.Client(base_url=BASE_URL, headers=_ORIGEN, timeout=_TIMEOUT) as c:
        resp = c.post(f"/documentos/{urllib.parse.quote(doc_id, safe='')}/papelera", headers=_headers_con_token())
    if resp.status_code >= 400:
        return {"error": True, "mensaje": _detalle(resp)}
    return resp.json()


def papelera(accion: str, doc_id: str | None = None) -> Any:
    """`listar` the documents in the papelera, or `restaurar` one by id."""
    if accion not in _ACCIONES_PAPELERA:
        return {"error": True, "mensaje": "accion desconocida: usa 'listar' o 'restaurar'"}
    if accion == "listar" and doc_id is not None:
        return {"error": True, "mensaje": "'listar' no lleva id"}
    if accion == "restaurar" and not doc_id:
        return {"error": True, "mensaje": "'restaurar' necesita el id del documento"}
    with httpx.Client(base_url=BASE_URL, headers=_ORIGEN, timeout=_TIMEOUT) as c:
        if accion == "listar":
            resp = c.get("/papelera", headers=_headers_con_token())
        else:
            resp = c.post(f"/papelera/{urllib.parse.quote(doc_id, safe='')}/restaurar", headers=_headers_con_token())
    if resp.status_code >= 400:
        return {"error": True, "mensaje": _detalle(resp)}
    return resp.json()


def purgar_papelera(doc_id: str) -> dict[str, Any]:
    """Permanent delete of a document already in the papelera. REST only, not
    an MCP tool: used by the live tests' cleanup (`tests/test_papelera.py`)."""
    with httpx.Client(base_url=BASE_URL, headers=_ORIGEN, timeout=_TIMEOUT) as c:
        resp = c.delete(f"/papelera/{urllib.parse.quote(doc_id, safe='')}", headers=_headers_con_token())
    if resp.status_code >= 400:
        return {"error": True, "mensaje": _detalle(resp)}
    return resp.json()


# ---------------------------------------------------------------- Phase 6:
# assemblies ("ensamble") and the read-only local-service bridges
# ("puentes") — thin wrappers over `app/assembly_routes.py` and
# `app/bridges.py`, the two REST surfaces that own the assembly
# transaction/snapshot logic and the bridge allowlist (ADR-0005: nothing
# here re-implements or widens either one).


def _error_red(contexto: str, exc: Exception) -> dict[str, Any]:
    """Network failure is itself an answer: `{error: true, mensaje}`, the
    client-side twin of `app/bridges.py`'s 502 wording, so no httpx
    exception ever escapes a tool as a traceback."""
    return {"error": True,
            "mensaje": f"{contexto}: no se pudo consultar el backend ({type(exc).__name__})"}


@_heavy_operation
def ensamble(
    doc_id: str,
    articulaciones: list[dict[str, Any]] | None = None,
    valores: dict[str, float] | None = None,
    quitar: bool = False,
    barrido: str | list[str] | None = None,
    detalle: bool = False,
    captura_en_choque: bool = False,
) -> dict[str, Any]:
    """Read (`None`), define (`articulaciones`), pose (`valores`), clear
    (`quitar=True`) or sweep (`barrido`, read-only) a document's assembly,
    one mode at a time. The GET and the sweep are token-free; the three
    mutations carry `X-Forja-Token`. `captura_en_choque` (F20) pide, tras el
    barrido, UNA imagen de la pose del primer choque (`imagenes` 0|1) en
    `png`; el tool la devuelve como imagen."""
    modos = [nombre for nombre, activo in (
        ("articulaciones", articulaciones is not None),
        ("valores", valores is not None),
        ("quitar", bool(quitar)),
        ("barrido", barrido is not None),
    ) if activo]
    if len(modos) > 1:
        return {"error": True, "mensaje": "un solo modo a la vez: " + " y ".join(modos)}
    if articulaciones is not None and not isinstance(articulaciones, list):
        return {"error": True, "mensaje": "articulaciones debe ser una lista de articulaciones"}
    if articulaciones is not None and not articulaciones:
        return {"error": True, "mensaje": "articulaciones esta vacio; define al menos una"}
    if valores is not None and not isinstance(valores, dict):
        return {"error": True, "mensaje": "valores debe ser un objeto {articulacion: numero}"}
    if valores is not None and not valores:
        return {"error": True, "mensaje": "valores esta vacio; indica al menos una articulacion"}
    if barrido is not None and barrido != "todas" and (
            not isinstance(barrido, list) or not barrido or not all(isinstance(j, str) for j in barrido)):
        return {"error": True, "mensaje": 'barrido debe ser "todas" o una lista de identificadores de articulacion'}
    if detalle and barrido is None:
        return {"error": True, "mensaje": "detalle solo aplica con barrido"}
    if captura_en_choque and barrido is None:
        return {"error": True, "mensaje": "captura_en_choque solo aplica con barrido"}

    ruta = f"/documentos/{doc_id}/ensamble"
    extra: dict[str, Any] = {}
    try:
        # The pose rebuilds the document through the kernel (de/hacia STEP +
        # reimport), so it gets the heavy budget like `percibir`/`exportar`.
        with httpx.Client(base_url=BASE_URL, headers=_ORIGEN, timeout=_heavy_timeout()) as c:
            if articulaciones is not None:
                resp = c.post(ruta, json={"articulaciones": articulaciones}, headers=_headers_con_token())
            elif valores is not None:
                resp = c.post(f"{ruta}/pose", json={"valores": valores}, headers=_headers_con_token())
            elif quitar:
                resp = c.delete(ruta, headers=_headers_con_token())
            elif barrido is not None:
                cuerpo: dict[str, Any] = {"detalle": bool(detalle)}
                if barrido != "todas":
                    cuerpo["articulaciones"] = list(barrido)
                resp = c.post(f"{ruta}/barrido", json=cuerpo)
                if captura_en_choque and resp.status_code < 400:
                    extra = _captura_del_primer_choque(c, ruta, resp.json())
            else:
                resp = c.get(ruta)
    except httpx.HTTPError as exc:
        return _error_red("ensamble", exc)
    if resp.status_code >= 400:
        # `_detalle_estructurado` keeps a dict-shaped `detail` intact; the
        # 409 format refusal (`assemblies.MENSAJE_FORMATO`) travels as its
        # own Spanish sentence, verbatim.
        return {"error": True, **_detalle_estructurado(resp)}
    return {**resp.json(), **extra}


def _captura_del_primer_choque(c: httpx.Client, ruta: str, barrido: dict[str, Any]) -> dict[str, Any]:
    """Una sola imagen: la pose del primer choque del barrido (por orden de
    articulaciones), solo el par. Sin choque, `imagenes: 0` con el motivo. Un
    fallo de la captura queda en `captura_error`: el veredicto del barrido se
    conserva, nunca se pierde en silencio."""
    for articulacion, resultado in barrido.get("barrido", {}).items():
        choque = resultado.get("primer_choque")
        if choque is None:
            continue
        a, b = choque["par"]
        datos = {"articulacion": articulacion, "valor": choque["valor"], "par": [a, b], "tipo": choque["tipo"]}
        resp = c.get(f"{ruta}/captura-choque",
                     params={"articulacion": articulacion, "valor": choque["valor"], "a": a, "b": b})
        if resp.status_code >= 400:
            return {"imagenes": 0, "captura_error": _detalle(resp), **datos}
        return {"imagenes": 1, "png": resp.content,
                "caption": resp.headers.get("x-forja-captura", ""), **datos}
    return {"imagenes": 0,
            "motivo": "sin choque confirmado en el barrido: no hay pose de choque que mostrar"}


_MENSAJE_POSE = "respuesta inesperada del puente de suspension (/pose)"
_MENSAJE_CONFIG = "respuesta inesperada del puente de suspension (/config)"

# The three cases a `/pose` table can carry, with the row key that holds the
# value: `subida_rueda` rows are millimetres, the other two degrees.
_CASOS_POSE = (("subida_rueda", "mm"), ("cabeceo_sobre_eje_ruedas", "grados"),
               ("articulacion", "grados"))


def _numero_del_puente(valor: Any) -> float:
    """A FINITE number out of the `/pose` table, or a clean refusal.

    A numeric *string* is refused on purpose: the table documents numbers, and
    coercing `"4"` (or worse, a number with an unknown unit baked into it) is
    how a wrong value would slip through as if it had been measured. So is a
    non-finite one: `Infinity`/`NaN` are not measurements, and the backend
    cannot even serialise them (its own 500 is what the agent would read)."""
    if isinstance(valor, bool) or not isinstance(valor, (int, float)) or not math.isfinite(valor):
        raise TypeError(_MENSAJE_POSE)
    return float(valor)


def _signo_del_puente(datos: dict[str, Any]) -> bool | None:
    """The simulator's own verdict on the compression sign, or `None` when it
    did not give one. The absence is reported by OMITTING the key, never as an
    invented `false`: "the sign is wrong" and "nobody measured it" are
    different answers and an agent acts on the difference."""
    if "signo_correcto_al_subir" not in datos:
        return None
    valor = datos["signo_correcto_al_subir"]
    if not isinstance(valor, bool):
        raise TypeError(_MENSAJE_POSE)
    return valor


def _proyeccion_pose(datos: dict[str, Any], limites: list[float]) -> dict[str, Any]:
    """Compact, exception-first projection of a suspension-sim `/pose` table
    (Phase 6.4, decision D3): one row per requested value and case, `dentro`
    dropped, and the value-0 row — the march length, the baseline
    `compresion` is measured against — reported once as `marcha` instead of
    once per case.

    Every shape it walks is validated first (payload object, case list, row
    object, value key, side object with numeric `L`/`compresion`): a payload
    that is not the documented table raises `TypeError` with the `(/pose)`
    wording rather than being half-read, because a half-read table is how an
    upstream surprise would reach the agent as a traceback — or worse, as
    invented numbers.

    `fuera_de_carrera` is decided by the EVIDENCE, not by a flag alone: a
    side is out of range when its observed `L` violates `limites`, or when
    the simulator's own `dentro` says so (a secondary signal — belt and
    braces in that direction, never a way to hide an `L` that is out of
    range). `limites` is therefore load-bearing: an agent that never sees
    `mensaje` numbers cannot read a bottomed-out shock absorber as inside."""
    if not isinstance(datos, dict):
        raise TypeError(_MENSAJE_POSE)
    fuera_de_carrera: list[dict[str, Any]] = []
    marcha: dict[str, Any] = {}
    proyectado: dict[str, Any] = {}
    for caso, clave in _CASOS_POSE:
        filas = datos.get(caso)
        if filas is None:
            continue
        if not isinstance(filas, list):
            raise TypeError(_MENSAJE_POSE)
        compactas = []
        for fila in filas:
            if not isinstance(fila, dict) or clave not in fila:
                raise TypeError(_MENSAJE_POSE)
            valor = _numero_del_puente(fila[clave])
            lados: dict[str, Any] = {}
            for lado, medida in fila.items():
                if lado in ("mm", "grados"):
                    continue
                if not isinstance(medida, dict):
                    raise TypeError(_MENSAJE_POSE)
                try:
                    largo = _numero_del_puente(medida["L"])
                    compresion = _numero_del_puente(medida["compresion"])
                except KeyError as exc:
                    raise TypeError(_MENSAJE_POSE) from exc
                dentro = medida.get("dentro", True)
                if not isinstance(dentro, bool):
                    raise TypeError(_MENSAJE_POSE)
                lados[lado] = {"L": largo, "compresion": compresion}
                if not limites[0] <= largo <= limites[1] or not dentro:
                    fuera_de_carrera.append({"caso": caso, "valor": valor, "lado": lado, "L": largo})
            if valor == 0:
                marcha = marcha or lados
                continue
            compactas.append({clave: valor, **lados})
        if compactas:
            proyectado[caso] = compactas
    return {"marcha": marcha, **proyectado, "fuera_de_carrera": fuera_de_carrera}


@_heavy_operation
def suspension(
    subida_mm: float | None = None,
    cabeceo_deg: float | None = None,
    articulacion_deg: float | None = None,
    crudo: bool = False,
) -> dict[str, Any]:
    """Query the mostertruck suspension simulator through Forja's read-only
    bridge: the shock lengths and compressions at one lift / pitch /
    articulation pose. Omitted anchors and geometry come from the
    simulator's own `/config` (the backend fills them); nothing is ever
    persisted there — `/pose` is pure computation, and `app/bridges.py`'s
    allowlist refuses every mutating route by construction."""
    casos = {"subida_mm": subida_mm, "cabeceo_deg": cabeceo_deg, "articulacion_deg": articulacion_deg}
    if all(valor is None for valor in casos.values()):
        casos["subida_mm"] = 4.0  # the case that verifies the sign, 4 mm up
    pedido: dict[str, list[float]] = {}
    for clave, valor in casos.items():
        if valor is None:
            # Always send every case: an omitted one would make the
            # simulator fall back to its own 5-value sweep, and the agent
            # would get rows (and `fuera_de_carrera` entries) for poses it
            # never asked about. A lone 0 is the march row: no row, no
            # violation, and it is what `marcha` is read from.
            pedido[clave] = [0.0]
            continue
        try:
            numero = float(valor)
        except (TypeError, ValueError):
            return {"error": True, "mensaje": f"{clave} debe ser un numero (mm o grados)"}
        # 0 always rides along: it is the march row (`marcha` in the compact
        # answer) and the baseline every `compresion` is measured against.
        pedido[clave] = [0.0] if numero == 0 else sorted({0.0, numero})

    try:
        with httpx.Client(base_url=BASE_URL, headers=_ORIGEN, timeout=_TIMEOUT) as c:
            config = c.get("/puentes/suspension/config")
        if config.status_code >= 400:
            return {"error": True, "mensaje": _detalle(config)}
        try:
            geo = config.json()["geo"]
            limites = [float(geo["L_min"]), float(geo["L_max"])]
            if not all(math.isfinite(limite) for limite in limites):
                raise ValueError("limites no finitos")
        except (KeyError, TypeError, ValueError):
            return {"error": True, "mensaje": _MENSAJE_CONFIG}
        start = time.perf_counter()
        with httpx.Client(base_url=BASE_URL, headers=_ORIGEN, timeout=_TIMEOUT) as c:
            resp = c.post("/puentes/suspension/pose", json=pedido, headers=_headers_con_token())
        ms = round(1000 * (time.perf_counter() - start))
    except httpx.HTTPError as exc:
        return _error_red("suspension", exc)
    if resp.status_code >= 400:
        return {"error": True, **_detalle_estructurado(resp)}

    datos = resp.json()
    if not isinstance(datos, dict):
        return {"error": True, "mensaje": _MENSAJE_POSE}
    if crudo:
        return {**datos, "limites": limites, "ms": ms}
    try:
        proyectado = _proyeccion_pose(datos, limites)
        signo = _signo_del_puente(datos)
    except (AttributeError, KeyError, TypeError, ValueError):
        # `_proyeccion_pose` and `_signo_del_puente` validate every shape they
        # walk and raise `TypeError` with this same wording; the wider catch is
        # the belt to that braces, so an unforeseen shape still lands as
        # `{error, mensaje}` instead of a traceback on the MCP wire.
        return {"error": True, "mensaje": _MENSAJE_POSE}
    respuesta: dict[str, Any] = {"limites": limites, **proyectado, "ms": ms}
    if signo is not None:
        # First key, as documented — and absent, not `false`, when the
        # simulator gave no verdict at all.
        respuesta = {"signo_correcto_al_subir": signo, **respuesta}
    return respuesta


def puentes() -> dict[str, Any]:
    """Readiness of Forja's three local-service bridges: `{suspension:
    {habilitado, disponible}[, mensaje], blender: {...}, kybercore: {...}}`.
    `habilitado` = the bridge is switched on by configuration; `disponible`
    = it also answers right now. A disabled or unreachable service is a
    `false` (plus its Spanish `mensaje` when it was enabled), never an
    exception — the same answer the web panel reads."""
    try:
        with httpx.Client(base_url=BASE_URL, headers=_ORIGEN, timeout=_TIMEOUT) as c:
            resp = c.get("/puentes")
    except httpx.HTTPError as exc:
        return _error_red("puentes", exc)
    if resp.status_code >= 400:
        return {"error": True, "mensaje": _detalle(resp)}
    return resp.json()


@_heavy_operation
def design_request(method: str, path: str, payload: dict | None = None) -> dict:
    """Internal fixed-route adapter; no arbitrary URL is exposed as a tool."""
    try:
        with httpx.Client(base_url=BASE_URL, headers=_ORIGEN, timeout=_heavy_timeout()) as c:
            response = c.request(method, path, json=payload,
                                 headers=_headers_con_token() if method != 'GET' else {})
        if response.status_code >= 400:
            return {'error': True, 'status': response.status_code, 'message': _detalle(response)}
        return response.json()
    except httpx.HTTPError as exc:
        return _error_red('design', exc)


@_heavy_operation
def responder_indicacion(doc_id: str, indicacion_id: str, payload: dict[str, Any]) -> dict:
    """Agent route (token): interpretation/question/message of one intent."""
    path = (f"/documentos/{urllib.parse.quote(doc_id, safe='')}/design/intents/"
            f"{urllib.parse.quote(indicacion_id, safe='')}/agent")
    return design_request('POST', path, payload)


@_heavy_operation
def design_image(doc_id: str, image_id: str):
    with httpx.Client(base_url=BASE_URL, headers=_ORIGEN, timeout=_TIMEOUT) as c:
        response=c.get(f'/documentos/{urllib.parse.quote(doc_id,safe="")}/design/images/{urllib.parse.quote(image_id,safe="")}')
    response.raise_for_status()
    return response.content


# ------------------------------------------------------------ colaboración (agente)
def _doc(doc_id: str) -> str:
    return urllib.parse.quote(doc_id, safe="")


def _pedir(metodo: str, ruta: str, *, params: dict | None = None, cuerpo: dict | None = None,
           pesado: bool = False, con_clave: bool = False) -> Any:
    """GET sin token (salvo `con_clave`); lo demás con token. Errores como `{error, mensaje}`."""
    try:
        with httpx.Client(base_url=BASE_URL, headers=_ORIGEN,
                          timeout=_heavy_timeout() if pesado else _TIMEOUT) as c:
            resp = c.request(metodo, ruta, params=params, json=cuerpo,
                             headers=_headers_con_token() if con_clave or metodo != "GET" else {})
    except httpx.HTTPError as exc:
        return _error_red(ruta, exc)
    if resp.status_code >= 400:
        return {"error": True, **_detalle_estructurado(resp)}
    return resp.json()


_ATIENDE_AGENTE = ("waiting_agent",)


def _indicaciones_pendientes(contexto: dict[str, Any]) -> list[dict[str, Any]]:
    return [
        {"id": i["id"], "texto": i["text"], "pieza": i.get("piece"), "marcas": len(i.get("marks") or []),
         "fotos": len(i.get("images") or []),
         "ultimo_mensaje": (i["messages"][-1]["text"] if i.get("messages") else None)}
        for i in contexto.get("intents_view", []) if i.get("attention") in _ATIENDE_AGENTE
    ]


# El encargo de quien llama, si lo dice (ADR 0056): con tres Claudes a la vez, cada paso va con el suyo.
ENCARGO: ContextVar[str | None] = ContextVar("encargo", default=None)


def anotar_paso(cuerpo: dict[str, Any]) -> dict[str, Any]:
    """Cuenta un paso en la conversacion. Si no se puede, no pasa nada: devuelve ``{}``."""
    cuerpo = {**cuerpo, "encargo": ENCARGO.get()}
    try:
        with httpx.Client(base_url=BASE_URL, headers=_ORIGEN, timeout=3.0) as c:
            r = c.post("/agente/paso", json={k: v for k, v in cuerpo.items() if v is not None}, headers=_headers_con_token())
        d = r.json() if r.status_code == 200 else {}
    except Exception:  # noqa: BLE001
        return {}
    return d if isinstance(d, dict) else {}


def plan(pasos: list[str] | None, van: int) -> dict[str, Any]:
    return _pedir("POST", "/agente/plan", cuerpo={"pasos": pasos, "van": van, "encargo": ENCARGO.get()})


def vista_usuario() -> dict[str, Any]:
    return _pedir("GET", "/agente/presencia")


def mostrar_al_usuario(doc_id: str, pieza: str | None, vista: str | None, mensaje: str | None) -> dict[str, Any]:
    return _pedir("POST", "/agente/senal", cuerpo={"documento_id": doc_id, "pieza": pieza,
                                                   "vista": vista, "mensaje": mensaje})


def cabeza() -> dict[str, Any]:
    return _pedir("GET", "/agente/cabeza", con_clave=True)


def probar_en_cabeza(doc_id: str, sitio: str, mensaje: str | None) -> dict[str, Any]:
    return _pedir("POST", "/agente/probar", pesado=True, cuerpo={"documento_id": doc_id, "probar": sitio, "mensaje": mensaje})


def probar_con_objeto(doc_id: str, objeto_id: str | None, uso: str, mensaje: str | None) -> dict[str, Any]:
    return _pedir("POST", "/agente/probar", pesado=True,
                  cuerpo={"documento_id": doc_id, "probar": "objeto", "objeto_id": objeto_id,
                          "uso": uso, "mensaje": mensaje})


def responder_encargo(encargo: str, mensaje: str, doc_id: str | None, hecho: bool) -> dict[str, Any]:
    if not re.fullmatch(r"[0-9a-f]{12}", encargo):
        return {"error": True, "mensaje": "encargo inválido: usa el `id` que dio esperar_indicacion"}
    return _pedir("POST", f"/agente/encargo/{encargo}/respuesta",
                  cuerpo={"mensaje": mensaje, "documento_id": doc_id, "hecho": hecho})


def esperar_indicacion(doc_id: str | None, espera_s: float, dormir=time.sleep, reloj=time.monotonic) -> dict[str, Any]:
    """Sondea hasta que haya una indicación esperando al agente o venza el plazo.
    Sin `doc_id` sigue al documento que el usuario tiene delante."""
    espera_s = max(0.0, min(float(espera_s), 50.0))
    limite = reloj() + espera_s
    while True:
        encargos = _pedir("POST", "/agente/encargos/recoger")
        if isinstance(encargos, list) and encargos:
            return {"documento_id": doc_id, "indicaciones": [], "encargos": encargos}
        objetivo = doc_id
        if objetivo is None:
            presencia = vista_usuario()
            objetivo = presencia.get("documento_id") if isinstance(presencia, dict) else None
        if objetivo:
            contexto = design_request("GET", f"/documentos/{_doc(objetivo)}/design")
            if contexto.get("error"):
                return contexto
            pendientes = _indicaciones_pendientes(contexto)
            if pendientes:
                return {"documento_id": objetivo, "revision": contexto.get("revision"),
                        "state_revision": contexto.get("state_revision"), "indicaciones": pendientes}
        if reloj() >= limite:
            return {"documento_id": objetivo, "indicaciones": [],
                    "mensaje": "sin indicaciones nuevas; vuelve a llamar para seguir esperando"
                    if objetivo else "ningún visor abierto con un documento: pasa `id` o espera a que abran uno"}
        dormir(2.0)


def ponerse_al_dia(doc_id: str | None) -> dict[str, Any]:
    """Todo lo necesario para empezar a trabajar en un documento, en compacto."""
    presencia = vista_usuario()
    if doc_id is None:
        doc_id = presencia.get("documento_id") if isinstance(presencia, dict) else None
        if not doc_id:
            return {"error": True, "mensaje": "no hay un documento a la vista: pasa `id` (listar_documentos)"}
    contexto = design_request("GET", f"/documentos/{_doc(doc_id)}/design")
    if contexto.get("error"):
        return contexto
    diseno = contexto.get("design", {})
    resumen = _pedir("GET", f"/documentos/{_doc(doc_id)}")
    params = _pedir("GET", f"/documentos/{_doc(doc_id)}/parametros")
    pasos = _pedir("GET", f"/documentos/{_doc(doc_id)}/ramas")
    activa = pasos.get("activa") if isinstance(pasos, dict) else None
    ultimos = _pedir("GET", f"/documentos/{_doc(doc_id)}/ramas/{urllib.parse.quote(activa, safe='')}/pasos",
                     params={"limite": 6}) if activa else {}
    taller = _pedir("GET", "/taller")
    notas = contexto.get("annotations")
    return {
        "documento_id": doc_id,
        "nombre": resumen.get("nombre") if isinstance(resumen, dict) else None,
        "revision": contexto.get("revision"),
        "state_revision": contexto.get("state_revision"),
        "medidas": ([round(resumen["bbox"][i + 1] - resumen["bbox"][i], 2) for i in (0, 2, 4)]
                    if isinstance(resumen, dict) and resumen.get("bbox") else None),
        "objetivo": diseno.get("objective") or None,
        "piezas": [{"nombre": p["name"], "rol": (diseno.get("parts", {}).get(p["name"]) or {}).get("role", "design"),
                    "bloqueada": (diseno.get("parts", {}).get(p["name"]) or {}).get("locked", False)}
                   for p in contexto.get("pieces", [])][:80],
        **{k: resumen[k] for k in ("disposiciones", "aviso_disposiciones")
           if isinstance(resumen, dict) and k in resumen},
        "requisitos": [{"id": r["id"], "tipo": r["kind"], "pieza": r["piece"], "descripcion": r.get("description")}
                       for r in diseno.get("requirements", [])],
        "indicaciones_pendientes": _indicaciones_pendientes(contexto),
        "indicaciones_total": len(contexto.get("intents_view", [])),
        "notas": notas if not isinstance(notas, list) else len(notas),
        "parametros": params.get("valores") if isinstance(params, dict) and not params.get("error") else None,
        "rama": activa,
        "ultimos_pasos": [{"sha": p.get("sha_corto"), "autor": p.get("autor"), "mensaje": p.get("mensaje")}
                          for p in ultimos.get("pasos", [])] if isinstance(ultimos, dict) and not ultimos.get("error") else None,
        "usuario": presencia if isinstance(presencia, dict) and presencia.get("documento_id") == doc_id
        else {"mirando_este_documento": False},
        "taller": ({"entradas": taller["entradas"][-12:], "desvios": taller.get("desvios"),
                    "perfil_activo": taller.get("perfil_activo")}
                   if isinstance(taller, dict) and not taller.get("error") else None),
    }


def resistencia(doc_id: str, a: list[float], p: list[float], kg: float, direccion: str,
                material: str, pieza: str | None) -> dict[str, Any]:
    params: dict[str, Any] = {"a": ",".join(str(float(v)) for v in a), "p": ",".join(str(float(v)) for v in p),
                              "kg": kg, "direccion": direccion, "material": material}
    if pieza:
        params["pieza"] = pieza
    return _pedir("GET", f"/documentos/{_doc(doc_id)}/resistencia", params=params, pesado=True)


def rasgos_malla(doc_id: str) -> dict[str, Any]:
    return _pedir("GET", f"/documentos/{_doc(doc_id)}/rasgos", pesado=True)


def comparar_con_referencia(doc_id: str, referencia_id: str, tolerancia: float) -> dict[str, Any]:
    return _pedir("GET", f"/documentos/{_doc(doc_id)}/desviacion",
                  params={"referencia": referencia_id, "tolerancia": tolerancia}, pesado=True)


def montaje(doc_id: str) -> dict[str, Any]:
    return _pedir("GET", f"/documentos/{_doc(doc_id)}/montaje", pesado=True)


def ejemplo(ejemplo_id: str | None) -> Any:
    if ejemplo_id is None:
        return _pedir("GET", "/ejemplos")
    return _pedir("GET", f"/ejemplos/{urllib.parse.quote(ejemplo_id, safe='')}/codigo")


def taller(accion: str, campos: dict[str, Any]) -> Any:
    if accion == "leer":
        return _pedir("GET", "/taller")
    if accion == "anotar":
        return _pedir("POST", "/taller", cuerpo=campos)
    if accion == "borrar":
        if not campos.get("entrada"):
            return {"error": True, "mensaje": "borrar necesita `entrada` (id)"}
        return _pedir("DELETE", f"/taller/{urllib.parse.quote(str(campos['entrada']), safe='')}")
    return {"error": True, "mensaje": "accion debe ser leer, anotar o borrar"}


def verificar_requisitos(doc_id: str) -> dict[str, Any]:
    contexto = design_request("GET", f"/documentos/{_doc(doc_id)}/design")
    if contexto.get("error"):
        return contexto
    if not contexto.get("design", {}).get("requirements"):
        return {"requisitos": 0, "mensaje": "este documento no tiene requisitos: añádelos con guardar_diseno"}
    resultado = design_request("POST", f"/documentos/{_doc(doc_id)}/design/query",
                               {"revision": contexto["revision"], "queries": [{"kind": "evaluate"}], "background": False})
    if resultado.get("error"):
        return resultado
    filas = _filas_de_evaluacion(resultado)
    return {"revision": contexto["revision"], "requisitos": len(filas),
            "cumplen": sum(f.get("status") == "pass" for f in filas),
            "fallan": [f for f in filas if f.get("status") == "fail"],
            "sin_comprobar": [f for f in filas if f.get("status") == "not_checked"]}


def _filas_de_evaluacion(resultado: Any) -> list[dict[str, Any]]:
    """Busca la lista de filas `{id, status, ...}` dentro de la respuesta de la consulta."""
    if isinstance(resultado, list):
        if resultado and all(isinstance(f, dict) and "status" in f and "id" in f for f in resultado):
            return resultado
        for item in resultado:
            filas = _filas_de_evaluacion(item)
            if filas:
                return filas
    elif isinstance(resultado, dict):
        for valor in resultado.values():
            filas = _filas_de_evaluacion(valor)
            if filas:
                return filas
    return []


_GRAVEDAD_FDM = {"cama": 5, "base": 4, "pared_fina": 3, "diminuto": 3, "voladizo": 2}


def _problemas_del_plato(doc_id: str, cama: str) -> tuple[list[dict[str, Any]], dict[str, Any] | None]:
    """ADR-0043: a plate larger than the bed, and pieces that are missing from it
    or differ from the assembled arrangement."""
    resumen = _pedir("GET", f"/documentos/{_doc(doc_id)}")
    if not isinstance(resumen, dict) or not resumen.get("disposiciones"):
        aviso = resumen.get("aviso_disposiciones") if isinstance(resumen, dict) else None
        return ([{"gravedad": 4, "tipo": "sin_disposiciones", "detalle": aviso}] if aviso else []), None
    informe = resumen["disposiciones"]
    problemas = [{"gravedad": 4, "tipo": "pieza_distinta_entre_disposiciones", "pieza": d["pieza"], "detalle": d}
                 for d in informe["desajustes"]]
    plato = next((f for f in informe["disposiciones"] if f["nombre"] == informe["impresion"]), None)
    if plato is None:
        return problemas, None
    try:
        limites = [float(v) for v in cama.lower().split("x")]
    except ValueError:
        limites = []
    if len(limites) == 3:
        (x, y, z), (cx, cy, cz) = plato["medidas"], limites
        if z > cz or not (x <= cx and y <= cy or x <= cy and y <= cx):
            problemas.append({"gravedad": 5, "tipo": "plato_no_cabe",
                              "detalle": {"medidas": plato["medidas"], "cama": limites}})
    ficha = {"disposicion": plato["nombre"], "medidas": plato["medidas"], "no_se_imprimen": plato["ausentes"]}
    if not plato["principal"]:
        ficha["sin_revisar"] = f"los choques en «{informe['principal']}»: check_colisiones(id)"
    return problemas, ficha


def revisar_impresion(doc_id: str, boquilla: float, cama: str) -> dict[str, Any]:
    """Una pasada: imprimibilidad, choques y requisitos, con los problemas más graves primero."""
    fdm = check_fdm(doc_id, boquilla=boquilla, cama=cama)
    requisitos = verificar_requisitos(doc_id)
    problemas, plato = _problemas_del_plato(doc_id, cama)
    # What gets printed is the plate; the assembled arrangement is a separate question.
    choques = check_colisiones(doc_id, disposicion=plato["disposicion"] if plato else None)
    if isinstance(choques, dict) and not choques.get("error"):
        for par in (choques.get("choques") or [])[:20]:
            problemas.append({"gravedad": 5, "tipo": "choque", "detalle": par})
        for partida in (choques.get("partidas") or [])[:10]:
            problemas.append({"gravedad": 4, "tipo": "pieza_partida", "detalle": partida})
    if isinstance(fdm, dict) and not fdm.get("error"):
        for pieza, fallos in (fdm.get("problemas") or {}).items():
            for clave, dato in fallos.items():
                problemas.append({"gravedad": _GRAVEDAD_FDM.get(clave, 1), "tipo": clave, "pieza": pieza, "detalle": dato})
    for fila in requisitos.get("fallan", []) if isinstance(requisitos, dict) else []:
        problemas.append({"gravedad": 5, "tipo": "requisito", "detalle": fila})
    problemas.sort(key=lambda x: -x["gravedad"])
    errores = {n: r.get("mensaje") or r.get("message") for n, r in
               (("fdm", fdm), ("colisiones", choques), ("requisitos", requisitos))
               if isinstance(r, dict) and r.get("error")}
    return {
        "veredicto": ("no se pudo revisar del todo" if errores and not problemas else
                      "listo para laminar" if not problemas else
                      "hay que corregir antes de imprimir" if problemas[0]["gravedad"] >= 4 else
                      "imprimible con reservas"),
        "problemas": len(problemas),
        "los_mas_graves": problemas[:3],
        "resto": [{"tipo": x["tipo"], "pieza": x.get("pieza")} for x in problemas[3:23]],
        "sugerencias": fdm.get("sugerencias") if isinstance(fdm, dict) else None,
        **({"plato": plato} if plato else {}),
        **({"sin_revisar": errores} if errores else {}),
    }


def variantes(doc_id: str, opciones: list[dict[str, Any]], prefijo: str) -> dict[str, Any]:
    """Una rama por variante (otros números o, con `codigo`, otra forma), medida igual, y vuelta a la rama de partida."""
    if not 2 <= len(opciones) <= 4:
        return {"error": True, "mensaje": "pasa entre 2 y 4 variantes"}
    listado = rama(doc_id, "listar")
    if not isinstance(listado, dict) or listado.get("error"):
        return listado
    origen = listado.get("activa")
    base = _parametros(doc_id)
    if any(not o.get("codigo") for o in opciones) and (base.get("error") or not base.get("esquema")):
        return {"error": True, "mensaje": "el documento no tiene parámetros: da a cada variante su `codigo` (el script entero)"}
    existentes = {r["nombre"] for r in listado.get("ramas", [])}
    filas: list[dict[str, Any]] = []
    try:
        for i, opcion in enumerate(opciones, 1):
            nombre = f"{prefijo}-{opcion.get('nombre') or i}"
            fila: dict[str, Any] = {"rama": nombre, "porque": opcion.get("porque"),
                                    **({"forma": "otro script"} if opcion.get("codigo") else {"valores": opcion.get("valores")})}
            filas.append(fila)
            if nombre in existentes:
                fila["error"] = "ya existe una rama con ese nombre"
                continue
            for accion in ("crear", "cambiar"):
                r = rama(doc_id, accion, nombre=nombre, desde=origen if accion == "crear" else None)
                if isinstance(r, dict) and r.get("error"):
                    fila["error"] = r.get("mensaje")
                    break
            if "error" in fila:
                continue
            motivo = f"variante {opcion.get('nombre') or i}: {opcion.get('porque') or 'explorar'}"[:200]
            r = (ejecutar_script(opcion["codigo"], documento_id=doc_id, motivo=motivo) if opcion.get("codigo")
                 else _parametros(doc_id, opcion.get("valores") or {}, motivo=motivo))
            if r.get("error"):
                fila["error"] = r.get("mensaje")
                # Una versión que no salió no se queda como una copia de la de partida.
                rama(doc_id, "cambiar", nombre=origen)
                rama(doc_id, "borrar", nombre=nombre)
                continue
            fdm = check_fdm(doc_id, muestras=250)  # para comparar basta; la elegida se revisa a fondo
            fila.update({
                "volumen": round(r.get("volumen", 0), 1),
                "medidas": [round(r["bbox"][k + 1] - r["bbox"][k], 2) for k in (0, 2, 4)] if r.get("bbox") else None,
                "problemas_fdm": (sorted({c for f in (fdm.get("problemas") or {}).values() for c in f})
                                  if isinstance(fdm, dict) and not fdm.get("error") else None),
            })
    finally:
        vuelta = rama(doc_id, "cambiar", nombre=origen) if origen else None
    return {"rama_de_partida": origen, "variantes": filas,
            "vuelta": "el documento vuelve a estar en la rama de partida"
            if not (isinstance(vuelta, dict) and vuelta.get("error")) else f"NO se pudo volver a {origen}: {vuelta.get('mensaje')}",
            "siguiente": "el usuario ya las ve en la conversación con su foto; ahí elige una o las mezcla. Dile en qué se diferencian y no fusiones sin que lo pida"}
