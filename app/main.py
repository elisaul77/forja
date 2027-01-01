"""Forja FastAPI entrypoint (health check, document API, web viewer, and
the MCP Streamable HTTP endpoint at `/mcp`, ADR-0008)."""
from __future__ import annotations

import asyncio
import contextlib
import logging
import os
from collections.abc import AsyncIterator
from email.utils import parsedate
from importlib import metadata
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool
from starlette.routing import Route

import acceso
import agente
import assembly_routes
import bridges
import cabeza_viva
import charla
import claude_dentro
import clave
import cupon
import documents
import errores_cliente
import design_routes
import enlace
import eventos
import notes
import mezcla
import novedades
import objeto_real
import papelera
import papelera_routes
import perfiles
import ramas
import recortar_malla
import sesiones
import rutas_analisis
import fusion
import galeria_ejemplos
import historial_grafo
import incorporar
import versioning
from mcp_server.http_app import app_mcp_http

WEB_DIR = Path(__file__).resolve().parent / "web"
logger = logging.getLogger(__name__)


async def _barrido_periodico() -> None:
    """Sends expired drafts to the papelera every `FORJA_BARRIDO_MIN` minutes
    (galeria fase 2). A failed sweep is logged and retried on the next cycle."""
    while True:
        await asyncio.sleep(papelera.barrido_minutos() * 60)
        try:
            await run_in_threadpool(papelera_routes.barrer_borradores)
        except Exception:  # noqa: BLE001 - logged; the loop must survive
            logger.exception("barrido de borradores fallido; se reintenta en el proximo ciclo")


@contextlib.asynccontextmanager
async def _ciclo_de_vida(_app: FastAPI) -> AsyncIterator[None]:
    """Rebuild the document registry from disk (Phase 4: a restart must not
    orphan notes attached to a document that already exists under
    `DOCUMENTOS_DIR`), sweep expired drafts (fase 2), then run the periodic
    sweep and the MCP HTTP session manager for the whole lifetime of the app
    (ADR-0008: the SDK requires its task group to be running before `/mcp`
    can serve a request). ADR 0041: an unconfigured install gets its one-time
    setup code (one visible log line, repeated every 15 min while it stays
    unconfigured); a configured one only drops a stale code file."""
    documents.recargar_documentos()
    papelera_routes.barrer_borradores()
    clave.preparar_arranque()
    claude_dentro.preparar_llave()
    tarea_barrido = asyncio.create_task(_barrido_periodico())
    tarea_recordatorio = asyncio.create_task(clave.recordatorio_periodico())
    try:
        async with app_mcp_http.ciclo_de_vida():
            yield
    finally:
        for tarea in (tarea_barrido, tarea_recordatorio):
            tarea.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await tarea


app = FastAPI(title="Forja", lifespan=_ciclo_de_vida)
app.include_router(documents.router)
app.include_router(rutas_analisis.router)
app.include_router(design_routes.router)
app.include_router(notes.router)
app.include_router(assembly_routes.router)
app.include_router(bridges.router)
app.include_router(perfiles.router)
app.include_router(cupon.router)
app.include_router(recortar_malla.router)
app.include_router(fusion.router)
app.include_router(historial_grafo.router)
app.include_router(ramas.router)
app.include_router(incorporar.router)
app.include_router(papelera_routes.router)
app.include_router(galeria_ejemplos.router)
app.include_router(agente.router)
app.include_router(cabeza_viva.router)
app.include_router(charla.router)
app.include_router(claude_dentro.router)
app.include_router(objeto_real.router)
app.include_router(errores_cliente.router)
app.include_router(enlace.router)
app.include_router(acceso.router)
app.include_router(novedades.router)
app.include_router(mezcla.router)


class _OrigenDelCambio:
    """Pure ASGI middleware (G1): tags the request with who caused it, so
    the history commit gets a neutral author. ``X-Forja-Origen: agente``
    (sent by the MCP client) or ``humano`` wins; otherwise a browser
    (``Sec-Fetch-Site`` present) is ``humano``; anything else ``forja``.

    G2: for mutating requests it also collects the snapshots taken while
    handling it and, when the response starts with a status < 400, records
    the complete post-change state on each document's active branch
    BEFORE the response leaves (so the client's next request already sees
    the step)."""

    def __init__(self, app_asgi) -> None:
        self.app = app_asgi

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        cabeceras = dict(scope.get("headers") or [])
        origen = cabeceras.get(b"x-forja-origen", b"").decode("latin-1").strip().lower()
        if origen not in ("agente", "humano"):
            origen = "humano" if b"sec-fetch-site" in cabeceras else "forja"
        marca = versioning.autor_actual.set(origen)
        if scope.get("method") in ("GET", "HEAD", "OPTIONS"):
            try:
                await self.app(scope, receive, send)
            finally:
                versioning.autor_actual.reset(marca)
            return
        pendientes: list = []
        marca_p = versioning.cambios_pendientes.set(pendientes)

        async def enviar(mensaje) -> None:
            if mensaje["type"] == "http.response.start" and pendientes:
                lote = pendientes[:]
                pendientes.clear()
                if mensaje.get("status", 500) < 400:
                    await run_in_threadpool(ramas.registrar_pendientes, lote)
            await send(mensaje)

        try:
            await self.app(scope, receive, enviar)
        finally:
            versioning.cambios_pendientes.reset(marca_p)
            versioning.autor_actual.reset(marca)


app.add_middleware(_OrigenDelCambio)
# ADR 0039: daily re-send of the session cookie flagged by `auth.requiere_token`.
app.add_middleware(sesiones.RenovarCookie)


@app.get("/eventos")
async def eventos_en_vivo() -> StreamingResponse:
    try:
        suscriptor = eventos.hub.suscribir()
    except RuntimeError:
        from fastapi import HTTPException
        raise HTTPException(status_code=503, detail="demasiadas conexiones en vivo")
    return StreamingResponse(
        eventos.hub.flujo(estado_inicial=lambda: [
            {"id": doc_id, "revision": rev}
            for doc_id, rev in documents._revisiones.copy().items()
            if doc_id in documents._registry
        ], suscriptor=suscriptor),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
class _RevalidatedStaticFiles(StaticFiles):
    """Static files that the browser must revalidate on every use (ADR-0033).

    `no-cache` is not "do not store": the browser keeps the copy but asks with
    If-None-Match / If-Modified-Since, and the unchanged file answers 304.
    """

    def file_response(self, *args, **kwargs):
        response = super().file_response(*args, **kwargs)
        response.headers["Cache-Control"] = "no-cache"
        return response


app.mount("/static", _RevalidatedStaticFiles(directory=str(WEB_DIR / "static")), name="static")
# A plain Route (not a Mount) so `POST /mcp` is served as-is, without
# Starlette's `/mcp` -> `/mcp/` redirect. POST only (Phase 5C, ADR-0009):
# stateless mode offers no standalone GET SSE stream nor a session to
# DELETE, so Starlette answers 405 for any other method before the token
# check or the SDK ever run.
app.router.routes.append(Route("/mcp", endpoint=app_mcp_http, methods=["POST"]))


def _no_modificado(response_headers, request_headers) -> bool:
    """True when the request's validators match the response's (same semantics
    as Starlette's `StaticFiles.is_not_modified`): `If-None-Match` against the
    ETag, else `If-Modified-Since` against Last-Modified."""
    if if_none_match := request_headers.get("if-none-match"):
        return response_headers["etag"] in [tag.strip(" W/") for tag in if_none_match.split(",")]
    try:
        desde = parsedate(request_headers["if-modified-since"])
        modificado = parsedate(response_headers["last-modified"])
    except KeyError:
        return False
    return desde is not None and modificado is not None and desde >= modificado


@app.get("/")
def index(request: Request) -> Response:
    ruta = WEB_DIR / "index.html"
    response = FileResponse(str(ruta), stat_result=os.stat(ruta), headers={"Cache-Control": "no-cache"})
    # FileResponse never answers conditional requests (StaticFiles does that
    # itself), so answer 304 for index.html with the same check.
    if _no_modificado(response.headers, request.headers):
        return Response(status_code=304, headers={
            k: v for k, v in response.headers.items()
            if k in ("cache-control", "etag", "last-modified")
        })
    return response


def _version(package: str) -> str | None:
    try:
        return metadata.version(package)
    except metadata.PackageNotFoundError:
        return None


@app.get("/salud")
def salud() -> dict:
    versions = {
        "build123d": _version("build123d"),
        "ocp": _version("cadquery-ocp"),
        "manifold3d": _version("manifold3d"),
        "trimesh": _version("trimesh"),
        "fcl": _version("python-fcl"),
    }
    return {"ok": all(v is not None for v in versions.values()), "forja": novedades.VERSION, **versions}
