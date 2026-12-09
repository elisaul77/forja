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
4. Otherwise, a fresh `secrets.token_urlsafe(32)`, created 0400 in
   `SECRET_FILE` when its directory exists, else 0600 in `TOKEN_FILE`.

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
import secrets
from dataclasses import dataclass
from pathlib import Path

from fastapi import Header, HTTPException, Request

import limitador
import origen
import sesiones

# See `app/documents.py`'s `DOCUMENTOS_DIR` for the `FORJA_DATA_DIR`
# override contract. In practice tests set `FORJA_TOKEN` directly (see
# `tests/conftest.py`), which short-circuits `obtener_token()` below before
# this path is ever touched — this override exists so a stray direct call
# to `_cargar_o_crear_token()` during tests never writes into the real
# bind-mounted `documentos_data/.forja_token`.
TOKEN_FILE = Path(os.environ.get("FORJA_DATA_DIR", "/data/documentos")) / ".forja_token"
SECRET_FILE = Path(os.environ.get("FORJA_SECRET_FILE", "/run/secrets/forja_token"))


def _leer_si_existe(ruta: Path) -> str | None:
    try:
        return ruta.read_text().strip() or None
    except FileNotFoundError:
        return None


def _cargar_o_crear_token() -> str:
    """Atomically claim creating the token file (the secret when its
    directory exists, else the legacy `TOKEN_FILE`); if another
    process/request already created it, just read it back (avoids two
    different generated tokens racing to overwrite each other)."""
    if SECRET_FILE.parent.is_dir():
        destino, modo = SECRET_FILE, 0o400
    else:
        destino, modo = TOKEN_FILE, 0o600
        destino.parent.mkdir(parents=True, exist_ok=True)
    try:
        fd = os.open(destino, os.O_CREAT | os.O_EXCL | os.O_WRONLY, modo)
    except FileExistsError:
        return destino.read_text().strip()
    token = secrets.token_urlsafe(32)
    with os.fdopen(fd, "w") as f:
        f.write(token)
    return token


def obtener_token() -> str:
    """Return the shared token (see the module docstring for the order):
    the server secret, then `FORJA_TOKEN`, then the legacy file, else a
    freshly generated one."""
    secreto = _leer_si_existe(SECRET_FILE)
    if secreto:
        return secreto
    env_token = os.environ.get("FORJA_TOKEN")
    if env_token:
        return env_token
    legado = _leer_si_existe(TOKEN_FILE)
    if legado:
        return legado
    return _cargar_o_crear_token()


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
    """The current key if one is configured (same order as `obtener_token`),
    never generating one. Used where an unconfigured install must answer 409."""
    return _leer_si_existe(SECRET_FILE) or os.environ.get("FORJA_TOKEN") or _leer_si_existe(TOKEN_FILE)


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
    paths use `verificar_clave`."""
    if not candidato:
        return False
    return _coincide(candidato, obtener_token())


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
    `obtener_token()` (the agent path keeps today's semantics)."""
    if not candidato:
        return Veredicto(ok=False)
    if _coincide(candidato, obtener_token() if clave is None else clave):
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
    cabeceras = {"Set-Cookie": sesiones.cabecera_borrar(sesiones.es_https(request))} if borrar_cookie else None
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
