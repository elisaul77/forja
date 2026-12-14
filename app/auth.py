"""Shared-secret token guard for Forja's code-execution routes.

`POST /documentos/script` runs arbitrary Python (via `scripts_runner`) and
`POST /documentos/desde_ruta` reads an arbitrary path off disk into the
registry — both are dangerous by design and must not be reachable by
anyone who can merely reach the LAN-exposed web viewer
(`0.0.0.0:8710`, opened from the user's phone at `192.168.1.50:8710`).
Rather than binding loopback (which would also cut off the phone), only
these routes require a shared token, via the `requiere_token` FastAPI
dependency below.

Token source (checked in this order, so a container restart never
invalidates a token already handed to the MCP client):

1. The server secret `SECRET_FILE` (F0.2, ADR-0013; default
   `/run/secrets/forja_token`, a named volume private to the `forja`
   container, 0400 and owned by uvicorn's uid 1000). `app/entrypoint.sh`
   moved the legacy token there once, without printing it.
2. Env var `FORJA_TOKEN`, if set (tests pin a throwaway token this way and
   point `FORJA_SECRET_FILE` at a path that does not exist).
3. The legacy `.forja_token` inside `documentos_data` (`TOKEN_FILE`), if it
   still exists (an install the entrypoint has not migrated yet).
4. Otherwise there is NO key: Forja is `sin_configurar` (ADR 0041). Nothing
   here ever generates or writes a key; every key route and `/mcp` answer 401
   until the person claims the one-time setup code (`app/clave.py`,
   `POST /acceso/configurar`), which publishes the key in `SECRET_FILE` only.

The token's value is never logged or printed by this module.

ADR 0039 (browser sessions): `requiere_token` also accepts the `forja_sesion`
cookie of `app/sesiones.py` together with a strict same-origin request; keys
are compared over sha256 digests and wrong values are rate-limited
(`app/limitador.py`). `/mcp` never accepts the cookie (`mcp_server/http_app.py`
reads headers only).

`mcp_server/client.py` imports this same module (both live under `/app` on
`PYTHONPATH`, see `Dockerfile`) so the MCP client and the web backend always
agree on the token without duplicating the logic.
"""
from __future__ import annotations

import hashlib
import hmac
import os
from dataclasses import dataclass
from pathlib import Path

from fastapi import Header, HTTPException, Request

import limitador
import origen
import sesiones

# See `app/documents.py`'s `DOCUMENTOS_DIR` for the `FORJA_DATA_DIR`
# override contract. `TOKEN_FILE` is only READ (legacy installs) and deleted by
# `python -m clave restablecer`; since ADR 0041 nothing writes it. Tests set
# `FORJA_TOKEN` (see `tests/conftest.py`) and point both paths at tmp.
TOKEN_FILE = Path(os.environ.get("FORJA_DATA_DIR", "/data/documentos")) / ".forja_token"
SECRET_FILE = Path(os.environ.get("FORJA_SECRET_FILE", "/run/secrets/forja_token"))


def _leer_si_existe(ruta: Path) -> str | None:
    try:
        return ruta.read_text().strip() or None
    except FileNotFoundError:
        return None


def obtener_token() -> str | None:
    """Return the shared key (see the module docstring for the order): the
    server secret, then `FORJA_TOKEN`, then the legacy file; None when Forja
    is not configured yet. Never generates one (ADR 0041)."""
    secreto = _leer_si_existe(SECRET_FILE)
    if secreto:
        return secreto
    env_token = os.environ.get("FORJA_TOKEN")
    if env_token:
        return env_token
    return _leer_si_existe(TOKEN_FILE)


def fuente_clave() -> str | None:
    """Where the current key comes from, WITHOUT generating one: "secreto",
    "entorno" (`FORJA_TOKEN`), "legado" or None (no key configured yet)."""
    if _leer_si_existe(SECRET_FILE):
        return "secreto"
    if os.environ.get("FORJA_TOKEN"):
        return "entorno"
    if _leer_si_existe(TOKEN_FILE):
        return "legado"
    return None


def clave_existente() -> str | None:
    """Alias of `obtener_token` (which no longer generates, ADR 0041). Used
    where an unconfigured install must answer 409."""
    return obtener_token()


def _huella(valor: str) -> bytes:
    # surrogatepass: a lone surrogate from a JSON body must not raise (it just never matches)
    return hashlib.sha256(valor.encode("utf-8", "surrogatepass")).digest()


def _coincide(candidato: str, clave: str) -> bool:
    """ADR 0039: constant time over fixed-length (32-byte) digests, so neither
    the content nor the length of the key leaks through timing."""
    return hmac.compare_digest(_huella(candidato), _huella(clave))


def token_coincide(candidato: str | None) -> bool:
    """Constant-time comparison of a presented token against
    `obtener_token()`, over sha256 digests. Not rate-limited: the request
    paths use `verificar_clave`. False when there is no key."""
    actual = obtener_token()
    if not candidato or actual is None:
        return False
    return _coincide(candidato, actual)


# ADR 0039: wrong keys are rate-limited. `agente`: `X-Forja-Token` on REST and
# `X-Forja-Token`/Bearer on `/mcp`; `acceso`: the key typed to open a session.
limitador_agente = limitador.Limitador()
limitador_acceso = limitador.Limitador()

TEXTO_401 = "token requerido"
TEXTO_LIMITE = "Demasiados intentos. Espera {n} segundos."


@dataclass(frozen=True)
class Veredicto:
    ok: bool
    espera: int | None = None  # set: bucket empty, nothing was evaluated


def verificar_clave(
    candidato: str | None, ip: str, limite: limitador.Limitador, clave: str | None = None
) -> Veredicto:
    """Compare FIRST (constant time over digests). A correct key is never
    throttled and never touches the bucket. No candidate: not ok, never
    counted. Wrong value: with an empty bucket `espera` (429, not counted);
    otherwise counted once per distinct value. `clave` defaults to
    `obtener_token()` (the agent path keeps today's semantics). No key at all
    (`sin_configurar`, ADR 0041): not ok, and the limiter is neither consulted
    nor charged (there is nothing to guess)."""
    if not candidato:
        return Veredicto(ok=False)
    actual = obtener_token() if clave is None else clave
    if actual is None:
        return Veredicto(ok=False)
    if _coincide(candidato, actual):
        return Veredicto(ok=True)
    espera = limite.espera(ip)
    if espera is not None:
        return Veredicto(ok=False, espera=espera)
    limite.fallo(ip, candidato)
    return Veredicto(ok=False)


def ip_de(request: Request) -> str:
    return request.client.host if request.client else "?"


def error_limite(espera: int) -> HTTPException:
    return HTTPException(status_code=429, detail=TEXTO_LIMITE.format(n=espera), headers={"Retry-After": str(espera)})


def _no_autorizado(request: Request, borrar_cookie: bool) -> HTTPException:
    cabeceras = {"Cache-Control": "no-store", "Pragma": "no-cache"}
    if borrar_cookie:
        cabeceras["Set-Cookie"] = sesiones.cabecera_borrar(sesiones.es_https(request))
    return HTTPException(status_code=401, detail=TEXTO_401, headers=cabeceras)


def sesion_de(request: Request) -> tuple[dict | None, bool]:
    """(session, cookie_is_invalid) for the browser-session path.

    The session counts only with a strict same-origin request
    (`origen.mismo_origen_estricto`: cookies ignore ports, so another local
    port is same-site and would get the SameSite=Strict cookie). A cookie
    that is absent from the store (forged, revoked, expired, garbage) is
    reported so the caller can clear it; a valid cookie on a foreign request
    is just not accepted (and not cleared). Use is recorded only when the
    session is accepted; the daily cookie refresh goes through
    `sesiones.RenovarCookie`."""
    token = request.cookies.get(sesiones.COOKIE)
    if token is None:
        return None, False
    almacen = sesiones.almacen()
    if almacen.buscar(token) is None:
        return None, True
    try:
        origen.mismo_origen_estricto(request)  # Host allowlist + Sec-Fetch-Site/Origin
    except HTTPException:
        return None, False  # foreign request: the cookie is simply not a credential here
    uso = almacen.usar(token)
    if uso is None:  # revoked between the two lookups
        return None, True
    registro, renovar = uso
    if renovar:
        setattr(request.state, sesiones.ESTADO_RENOVAR, sesiones.cabecera_cookie(token, sesiones.es_https(request)))
    request.state.forja_sesion = registro
    return registro, False


def requiere_token(
    request: Request,
    x_forja_token: str | None = Header(default=None, alias="X-Forja-Token"),
) -> None:
    """FastAPI dependency guarding write/exec routes (ADR 0005, ADR 0039).

    1. `X-Forja-Token` present -> only that counts: constant-time compare over
       digests; a correct key is never throttled. A wrong value counts in the
       agent limiter (429 + Retry-After once the bucket is empty).
    2. Else the `forja_sesion` cookie, valid AND with a strict same-origin
       request (`sesion_de`). A cookie the store does not know -> 401 plus a
       clearing `Set-Cookie`.
    3. Else 401 `{"detail": "token requerido"}` (text unchanged).
    """
    request.state.forja_sesion = None
    if x_forja_token:
        veredicto = verificar_clave(x_forja_token, ip_de(request), limitador_agente)
        if veredicto.espera is not None:
            raise error_limite(veredicto.espera)
        if veredicto.ok:
            return
        raise _no_autorizado(request, borrar_cookie=False)
    registro, invalida = sesion_de(request)
    if registro is not None:
        return
    raise _no_autorizado(request, borrar_cookie=invalida)


def requiere_sesion(request: Request) -> dict:
    """Browser session only (strict same-origin); the agent key is ignored.
    For actions on the browsers themselves (`cerrar-todas`)."""
    registro, invalida = sesion_de(request)
    if registro is None:
        raise _no_autorizado(request, borrar_cookie=invalida)
    return registro


TEXTO_SOLO_VISOR = "La clave solo se rota desde el visor, con una sesión abierta."


def requiere_sesion_visor(request: Request) -> dict:
    """Browser session only, like `requiere_sesion`, but a request that carries an
    `X-Forja-Token` header and no valid session gets 403 (the agent key can never
    rotate itself). The header value is not evaluated and no limiter is charged."""
    registro, invalida = sesion_de(request)
    if registro is not None:
        return registro
    if request.headers.get("x-forja-token"):
        raise HTTPException(status_code=403, detail=TEXTO_SOLO_VISOR, headers={"Cache-Control": "no-store", "Pragma": "no-cache"})
    raise _no_autorizado(request, borrar_cookie=invalida)
