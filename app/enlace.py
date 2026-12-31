"""Enlace entre el teléfono y la mesa para «A tu medida» (ADR 0053).

El teléfono mira una cara; el ordenador la enseña y diseña sobre ella. Aquí solo se pasan recados
de un lado al otro. Cada enlace guarda en memoria el último recado de cada tipo, y se olvida solo:
nada de esto toca el disco ni los registros. El número del enlace es aleatorio y viaja en el QR.

- ``POST /enlace`` abre uno y devuelve su número.
- ``POST /enlace/{id}/{lado}`` deja un recado ``{"tipo": …}`` para el otro lado.
- ``GET /enlace/{id}/{lado}/eventos`` escucha lo que el otro lado deja (Server-Sent Events).

Como la presencia, no pide clave (ADR 0005); escribir solo se admite desde la propia página de Forja
(ADR 0040) y para escuchar hace falta el número.
"""
from __future__ import annotations

import asyncio
import json
import re
import secrets
import time
from collections.abc import AsyncIterator
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse

import eventos
import origen

router = APIRouter()

Lado = Literal["movil", "mesa"]
OTRO: dict[str, str] = {"movil": "mesa", "mesa": "movil"}
CADUCA_S = 1200.0
MAXIMO = 8
OYENTES_MAXIMOS = 4  # por lado: una página recargada convive un momento con la anterior
TIPOS_MAXIMOS = 8
BYTES_MAXIMOS = 96 * 1024
LATIDO_S = 10.0
_TIPO = re.compile(r"[a-z]{1,16}")
_SIN_CACHE = {"Cache-Control": "no-store", "X-Accel-Buffering": "no"}


class _Oyente:
    """Lo que falta por entregar a una página: de cada tipo, solo lo último."""

    def __init__(self) -> None:
        self.pendiente: dict[str, str] = {}
        self.aviso = asyncio.Event()

    def poner(self, tipo: str, texto: str) -> None:
        self.pendiente.pop(tipo, None)
        self.pendiente[tipo] = texto
        self.aviso.set()


class _Enlace:
    def __init__(self) -> None:
        self.visto = time.monotonic()
        self.recados: dict[str, dict[str, str]] = {"movil": {}, "mesa": {}}
        self.oyentes: dict[str, set[_Oyente]] = {"movil": set(), "mesa": set()}


# Todas las rutas son corrutinas del mismo bucle: no hace falta cerrojo.
_enlaces: dict[str, _Enlace] = {}


def _limpiar() -> None:
    ahora = time.monotonic()
    for clave, e in list(_enlaces.items()):
        if ahora - e.visto > CADUCA_S and not any(e.oyentes.values()):
            del _enlaces[clave]


def _buscar(clave: str) -> _Enlace:
    _limpiar()
    e = _enlaces.get(clave)
    if e is None:
        raise HTTPException(404, "Ese enlace ya no existe: vuelve a abrir «A tu medida» en el ordenador.", headers=_SIN_CACHE)
    e.visto = time.monotonic()
    return e


@router.post("/enlace", dependencies=[Depends(origen.solo_desde_forja)])
async def abrir() -> dict[str, str]:
    _limpiar()
    if len(_enlaces) >= MAXIMO:
        # Se va el que lleva más tiempo callado, si no hay nadie escuchándolo.
        libres = [(e.visto, clave) for clave, e in _enlaces.items() if not any(e.oyentes.values())]
        if not libres:
            raise HTTPException(429, "Hay demasiados teléfonos enlazados a la vez.")
        del _enlaces[min(libres)[1]]
    clave = secrets.token_urlsafe(16)
    _enlaces[clave] = _Enlace()
    return {"id": clave}


@router.post("/enlace/{clave}/{lado}", status_code=204, dependencies=[Depends(origen.solo_desde_forja)])
async def dejar(clave: str, lado: Lado, request: Request) -> None:
    e = _buscar(clave)
    crudo = bytearray()
    async for trozo in request.stream():
        crudo += trozo
        if len(crudo) > BYTES_MAXIMOS:
            raise HTTPException(413, "Ese recado es demasiado grande.")
    try:
        recado = json.loads(crudo)
    except (ValueError, RecursionError):
        raise HTTPException(422, "El recado no se entiende.") from None
    tipo = recado.get("tipo") if isinstance(recado, dict) else None
    if not isinstance(tipo, str) or not _TIPO.fullmatch(tipo):
        raise HTTPException(422, "El recado no dice de qué tipo es.")
    guardados = e.recados[lado]
    if tipo not in guardados and len(guardados) >= TIPOS_MAXIMOS:
        raise HTTPException(422, "Demasiados tipos de recado.")
    try:
        # Se vuelve a escribir en una sola línea: un recado nunca puede romper el formato del flujo.
        texto = json.dumps(recado, ensure_ascii=True, allow_nan=False)
    except (ValueError, RecursionError):
        raise HTTPException(422, "El recado no se entiende.") from None
    guardados[tipo] = texto
    for oyente in e.oyentes[OTRO[lado]]:
        oyente.poner(tipo, texto)


@router.get("/enlace/{clave}/{lado}/eventos")
async def escuchar(clave: str, lado: Lado) -> StreamingResponse:
    e = _buscar(clave)
    if len(e.oyentes[lado]) >= OYENTES_MAXIMOS:
        raise HTTPException(429, "Este enlace ya se está escuchando en otra parte.")
    return StreamingResponse(_flujo(e, lado), media_type="text/event-stream", headers=_SIN_CACHE)


async def _flujo(e: _Enlace, lado: str) -> AsyncIterator[str]:
    oyente = _Oyente()
    for tipo, texto in e.recados[OTRO[lado]].items():
        oyente.poner(tipo, texto)
    e.oyentes[lado].add(oyente)
    try:
        yield "retry: 2000\n: conectado\n\n"
        while True:
            pendiente, oyente.pendiente = oyente.pendiente, {}
            oyente.aviso.clear()
            for texto in pendiente.values():
                yield f"data: {texto}\n\n"
            e.visto = time.monotonic()
            try:
                await asyncio.wait_for(oyente.aviso.wait(), timeout=LATIDO_S)
            except asyncio.TimeoutError:
                yield eventos.LATIDO
    finally:
        e.oyentes[lado].discard(oyente)
        e.visto = time.monotonic()
