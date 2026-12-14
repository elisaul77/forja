"""ADR 0040: las rutas abiertas que modifican solo aceptan la propia pagina de Forja.

Una pagina cualquiera que la persona visite puede mandar peticiones a
``localhost:8710`` o a la IP del equipo. Las rutas con clave se defienden solas
(la cabecera propia exige un preflight CORS que falla); las que modifican y no
piden clave (subida, notas, trazos, indicaciones, presencia, errores del
cliente) usan ``solo_desde_forja``:

1. ``Host`` ha de ser una IP, ``localhost``, ``forja.lan``, el equipo de
   ``FORJA_PUBLIC_URL`` o un nombre de ``FORJA_NOMBRES`` (anti DNS rebinding).
2. ``Sec-Fetch-Site`` presente: solo vale ``same-origin``.
3. Sin ``Sec-Fetch-Site`` pero con ``Origin``: ha de ser ``scheme://host[:puerto]``
   y su ``host[:puerto]`` igual al ``Host`` (puertos 80/443 normalizados; el
   esquema se ignora porque Caddy termina el TLS).
4. Ninguna de las dos (curl, el cliente MCP por loopback, ``fetch`` de Node):
   pasa; es el modelo de confianza de la red local (ADR 0005).

Los textos de error son fijos: no repiten ningun valor recibido ni se registra
nada. ``mismo_origen_estricto`` es la variante para el camino con cookie.
"""
from __future__ import annotations

import ipaddress
import os
import re
from urllib.parse import urlsplit

from fastapi import HTTPException, Request

TEXTO_ORIGEN = "Esta acción solo se acepta desde la página de Forja."
TEXTO_HOST = (
    "Forja no reconoce el nombre de equipo de esta dirección. "
    "Entra por la IP del equipo o añade el nombre a FORJA_NOMBRES."
)

_NOMBRES_FIJOS = frozenset({"localhost", "forja.lan"})
_AUTORIDAD = r"(\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9._-]+)(?::([0-9]{1,5}))?"
_RE_HOST = re.compile(rf"^{_AUTORIDAD}$")
_RE_ORIGIN = re.compile(rf"^[A-Za-z][A-Za-z0-9+.-]*://{_AUTORIDAD}$")
_RE_SOLO_IPV4 = re.compile(r"^[0-9.]+$")
_PUERTOS_POR_DEFECTO = (80, 443)


def _canon(nombre: str) -> str:
    nombre = nombre.lower()
    return nombre[:-1] if nombre.endswith(".") else nombre


def _autoridad(patron: re.Pattern[str], texto: str | None) -> tuple[str, int | None] | None:
    """(nombre en minusculas sin punto final, puerto o None si es el de por defecto)."""
    if texto is None:
        return None
    m = patron.fullmatch(texto)
    if m is None:
        return None
    nombre, puerto = m.group(1), m.group(2)
    if puerto is not None:
        puerto_n = int(puerto)
        if puerto_n > 65535:
            return None
        puerto = None if puerto_n in _PUERTOS_POR_DEFECTO else puerto_n
    return _canon(nombre), puerto


def _es_ip(nombre: str) -> bool:
    candidato = nombre[1:-1] if nombre.startswith("[") and nombre.endswith("]") else nombre
    try:
        ipaddress.ip_address(candidato)
    except ValueError:
        return False
    return True


def _nombres_permitidos() -> set[str]:
    nombres = set(_NOMBRES_FIJOS)
    publica = os.environ.get("FORJA_PUBLIC_URL", "")
    try:
        partes = urlsplit(publica)
        if partes.scheme in ("http", "https") and partes.hostname:
            nombres.add(_canon(partes.hostname))
    except ValueError:
        pass  # URL publica invalida: se ignora (mcp_server/client.py ya la avisa)
    for crudo in os.environ.get("FORJA_NOMBRES", "").split(","):
        if crudo.strip():
            nombres.add(_canon(crudo.strip()))
    return nombres


def _host_valido(host: str | None) -> tuple[str, int | None] | None:
    auto = _autoridad(_RE_HOST, host)
    if auto is None:
        return None
    nombre = auto[0]
    if nombre.startswith("[") or _RE_SOLO_IPV4.match(nombre):
        return auto if _es_ip(nombre) else None
    return auto if nombre in _nombres_permitidos() else None


def motivo_rechazo(host: str | None, sec_fetch_site: str | None, origin: str | None) -> str | None:
    """None si pasa; si no, el texto fijo del 403. Funcion pura (sin Request)."""
    anfitrion = _host_valido(host)
    if anfitrion is None:
        return TEXTO_HOST
    if sec_fetch_site is not None:
        return None if sec_fetch_site.strip().lower() == "same-origin" else TEXTO_ORIGEN
    if origin is None:
        return None
    return None if _autoridad(_RE_ORIGIN, origin) == anfitrion else TEXTO_ORIGEN


def motivo_rechazo_estricto(host: str | None, metodo: str, sec_fetch_site: str | None, origin: str | None) -> str | None:
    """Camino con cookie: sin Sec-Fetch-Site, GET/HEAD pasan y el resto exige Origin igual al Host."""
    anfitrion = _host_valido(host)
    if anfitrion is None:
        return TEXTO_HOST
    if sec_fetch_site is not None:
        return None if sec_fetch_site.strip().lower() == "same-origin" else TEXTO_ORIGEN
    if metodo.upper() in ("GET", "HEAD"):
        return None
    if origin is None:
        return TEXTO_ORIGEN
    return None if _autoridad(_RE_ORIGIN, origin) == anfitrion else TEXTO_ORIGEN


SIN_CACHE = {"Cache-Control": "no-store", "Pragma": "no-cache"}


def _host_unico(request: Request) -> str | None:
    hosts = request.headers.getlist("host")
    return hosts[0] if len(hosts) == 1 else None  # ausente o repetido: ambiguo, se rechaza


def motivo_rechazo_peticion(request: Request) -> str | None:
    return motivo_rechazo(
        _host_unico(request), request.headers.get("sec-fetch-site"), request.headers.get("origin")
    )


def host_permitido(request: Request) -> None:
    """Dependencia: solo el filtro de Host (rutas de /acceso, ADR 0040)."""
    if _host_valido(_host_unico(request)) is None:
        raise HTTPException(status_code=403, detail=TEXTO_HOST, headers=SIN_CACHE)


def solo_desde_forja(request: Request) -> None:
    """Dependencia de las rutas abiertas que modifican."""
    motivo = motivo_rechazo_peticion(request)
    if motivo is not None:
        raise HTTPException(status_code=403, detail=motivo, headers=SIN_CACHE)


def mismo_origen_estricto(request: Request) -> None:
    """Dependencia del camino con cookie (aun sin usar)."""
    motivo = motivo_rechazo_estricto(
        _host_unico(request), request.method, request.headers.get("sec-fetch-site"), request.headers.get("origin")
    )
    if motivo is not None:
        raise HTTPException(status_code=403, detail=motivo, headers=SIN_CACHE)
