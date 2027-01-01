"""ADR 0059: qué versión es esta Forja y si hay otra más nueva.

La versión es ``app/VERSION``: dentro del contenedor no hay repositorio. La más nueva son las
versiones publicadas en GitHub, que se preguntan como mucho dos veces al día y solo cuando
alguien tiene Forja abierta. La pregunta no lleva nada de esta instalación.

Forja avisa y deja el pedido; no se actualiza a sí misma. Quien cambia la versión es
``scripts/actualizar.sh`` en el equipo, a mano o porque la persona encendió el botón
(``--con-boton``), que atiende el archivo ``pedido()``. El pedido no dice nada: ni qué versión
ni qué hacer. Lo que cuenta el script llega por ``TABLON``, montado en solo lectura.
"""
from __future__ import annotations

import http.client
import json
import os
import re
import socket
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse

import auth
import origen

router = APIRouter()

REPO = "elisaul77/forja"
WEB = f"https://github.com/{REPO}"
FUENTE = os.environ.get("FORJA_VERSIONES_URL", f"https://api.github.com/repos/{REPO}/releases?per_page=30")
CADA_S = 12 * 3600
TRAS_FALLO_S = 30 * 60
ENTRE_BUSQUEDAS_S = 60
PLAZO_S = 6
TOPE_BYTES = 2_000_000
TOPE_NOTAS = 40_000
TABLON = Path(os.environ.get("FORJA_TABLON_DIR", "/actualizador"))
TEXTO_AL_DIA = "Forja ya está al día."
TEXTO_SIN_BOTON = "En este equipo la actualización se hace con «sh scripts/actualizar.sh»."
FASES = ("bajar", "construir", "ensayar", "respaldar", "cambiar", "comprobar", "lista", "fallo")
_SIN_CACHE = {"Cache-Control": "no-store"}
_RE = re.compile(r"v?(\d{1,4})\.(\d{1,4})\.(\d{1,4})")
_reloj = time.time


def numero(texto: object) -> tuple[int, int, int] | None:
    """``v1.2.3`` o ``1.2.3``. Lo demás, incluidas las versiones de prueba, no cuenta."""
    m = _RE.fullmatch(texto) if isinstance(texto, str) else None
    return tuple(int(x) for x in m.groups()) if m else None  # type: ignore[return-value]


def _leer_version() -> str:
    try:
        texto = (Path(__file__).parent / "VERSION").read_text(encoding="ascii").strip()
    except (OSError, UnicodeDecodeError):
        return "0.0.0"
    return texto if numero(texto) else "0.0.0"


# Se lee una vez: si el archivo cambia bajo un proceso en marcha, este sigue siendo el de antes.
VERSION = _leer_version()


def activo() -> bool:
    return os.environ.get("FORJA_AVISAR_VERSION", "1").strip() != "0"


class _Conexion(http.client.HTTPSConnection):
    """Pide respuestas en trozos pequeños. Si el equipo sale a internet por una VPN, los paquetes
    del tamaño que anuncia Docker no caben y GitHub parece no contestar."""

    def connect(self) -> None:
        fallo: OSError | None = None
        for familia, tipo, proto, _, destino in socket.getaddrinfo(self.host, self.port, type=socket.SOCK_STREAM):
            canal = socket.socket(familia, tipo, proto)
            try:
                canal.settimeout(self.timeout)
                canal.setsockopt(socket.IPPROTO_TCP, socket.TCP_MAXSEG, 1200)
                canal.connect(destino)
            except OSError as e:
                canal.close()
                fallo = e
                continue
            self.sock = canal
            if self._tunnel_host:
                self._tunnel()
            self.sock = self._context.wrap_socket(canal, server_hostname=self._tunnel_host or self.host)
            return
        raise fallo or OSError("sin dirección")


class _PorVpn(urllib.request.HTTPSHandler):
    def https_open(self, req: urllib.request.Request) -> Any:
        return self.do_open(_Conexion, req)


_abrir = urllib.request.build_opener(_PorVpn).open


def _publicadas(crudo: Any) -> list[dict[str, str]]:
    """De lo que dice GitHub, lo justo: número, fecha y notas. La dirección la pone Forja."""
    salen = []
    for r in crudo if isinstance(crudo, list) else []:
        if not isinstance(r, dict) or r.get("draft") or r.get("prerelease"):
            continue
        n = numero(r.get("tag_name"))
        if n is None:
            continue
        version = ".".join(map(str, n))
        salen.append({
            "version": version,
            "fecha": str(r.get("published_at") or "")[:10],
            "notas": str(r.get("body") or "")[:TOPE_NOTAS],
            "url": f"{WEB}/releases/tag/v{version}",
        })
    return sorted(salen, key=lambda v: numero(v["version"]), reverse=True)


class Buscador:
    """Pregunta a GitHub y recuerda la respuesta. Nunca hay dos preguntas a la vez."""

    def __init__(self) -> None:
        self.versiones: list[dict[str, str]] = []
        self.mirado = 0.0      # última respuesta buena
        self.intentado = 0.0   # último intento, bueno o malo
        self.fallo = False
        self._etag = ""
        self._cerrojo = threading.Lock()

    def _toca(self, ahora: bool) -> bool:
        hace = _reloj() - self.intentado
        if ahora:
            return hace >= ENTRE_BUSQUEDAS_S or self.fallo
        return hace >= (TRAS_FALLO_S if self.fallo else CADA_S)

    def _pedir(self) -> None:
        cab = {"User-Agent": "forja", "Accept": "application/vnd.github+json"}
        if self._etag:
            cab["If-None-Match"] = self._etag
        try:
            with _abrir(urllib.request.Request(FUENTE, headers=cab), timeout=PLAZO_S) as r:
                cuerpo = r.read(TOPE_BYTES + 1)
                if len(cuerpo) > TOPE_BYTES:
                    raise ValueError("respuesta demasiado larga")
                self.versiones = _publicadas(json.loads(cuerpo))
                self._etag = r.headers.get("ETag", "")
        except urllib.error.HTTPError as e:
            if e.code != 304:  # 304: sigue igual que la última vez
                raise

    def mirar(self, ahora: bool = False) -> None:
        if not activo() or not self._toca(ahora) or not self._cerrojo.acquire(blocking=False):
            return
        try:
            self.intentado = _reloj()
            try:
                self._pedir()
                self.mirado, self.fallo = self.intentado, False
            except (OSError, ValueError):  # sin red, sin GitHub o una respuesta rara: se sigue como si nada
                self.fallo = True
        finally:
            self._cerrojo.release()


buscador = Buscador()


def pedido() -> Path:
    return Path(os.environ.get("FORJA_DATA_DIR", "/data/documentos")) / ".actualizar"


def _progreso() -> dict[str, Any] | None:
    try:
        d = json.loads((TABLON / "estado.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(d, dict) or d.get("fase") not in FASES or numero(d.get("a")) is None:
        return None
    return {"fase": d["fase"], "a": d["a"], "paso": str(d.get("paso") or "")[:20],
            "motivo": str(d.get("motivo") or "")[:400], "hora": d.get("hora") if isinstance(d.get("hora"), int) else 0}


def resumen() -> dict[str, Any]:
    mia = numero(VERSION)
    nuevas = [v for v in buscador.versiones if numero(v["version"]) > mia]
    return {
        "version": VERSION,
        "avisa": activo(),
        "nuevas": nuevas,
        "esta": next((v for v in buscador.versiones if v["version"] == VERSION), None),
        "mirado_hace_s": int(_reloj() - buscador.mirado) if buscador.mirado else None,
        "sin_respuesta": buscador.fallo,
        "boton": (TABLON / "boton").is_file(),
        "pedida": pedido().exists(),
        "progreso": _progreso(),
    }


@router.get("/version")
def version() -> JSONResponse:
    buscador.mirar()
    return JSONResponse(resumen(), headers=_SIN_CACHE)


@router.post("/version/buscar", dependencies=[Depends(origen.solo_desde_forja)])
def buscar() -> JSONResponse:
    buscador.mirar(ahora=True)
    return JSONResponse(resumen(), headers=_SIN_CACHE)


@router.post("/version/actualizar", dependencies=[Depends(origen.host_permitido)])
def actualizar(sesion: dict = Depends(auth.requiere_sesion)) -> JSONResponse:
    """Solo la persona, desde un navegador con sesión: la clave del agente no vale."""
    if not (TABLON / "boton").is_file():
        return JSONResponse({"detail": TEXTO_SIN_BOTON}, status_code=409, headers=_SIN_CACHE)
    if not resumen()["nuevas"]:
        return JSONResponse({"detail": TEXTO_AL_DIA}, status_code=409, headers=_SIN_CACHE)
    pedido().touch(mode=0o600)
    return JSONResponse({"pedida": True}, status_code=202, headers=_SIN_CACHE)


@router.delete("/version/actualizar", dependencies=[Depends(origen.host_permitido)])
def retirar(sesion: dict = Depends(auth.requiere_sesion)) -> JSONResponse:
    """Nadie recogió el pedido: se quita para que no se cumpla por sorpresa más tarde."""
    pedido().unlink(missing_ok=True)
    return JSONResponse({"pedida": False}, headers=_SIN_CACHE)
