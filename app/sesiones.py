"""ADR 0039: sesiones del navegador, separadas de la clave del agente.

Un navegador presenta la clave una vez (`POST /acceso/sesion`) y recibe la
cookie ``forja_sesion``: ``secrets.token_urlsafe(32)``, HttpOnly,
SameSite=Strict, Path=/, sin Domain, Max-Age de 400 dias y ``Secure`` solo si
la pagina llego por HTTPS. El servidor guarda de cada sesion solo
``sha256(valor)`` en hex, con id, nombre del dispositivo, origen y fechas.

Archivo (``ruta_por_defecto``): ``FORJA_SESIONES_FILE`` si esta definida; si no,
``sesiones.json`` junto al secreto de la clave (``/run/secrets``, el volumen
privado de ``forja``); si ese directorio no existe (arnes e2e, pruebas),
``.sesiones.json`` en el directorio de datos. Se escribe atomico (``mkstemp`` +
``fsync`` + ``os.replace``) con permisos 0600 y se relee cuando cambia su inodo,
mtime o tamano, asi que borrarlo cierra todas las sesiones sin reiniciar.

Inactividad: 90 dias sin uso la cierran. ``ultimo_uso`` se escribe como mucho
cada 10 minutos; una vez al dia la respuesta reenvia la cookie para que su
Max-Age se deslice (``RenovarCookie``). Como mucho 32 sesiones: se expulsa la
usada hace mas tiempo. El valor de la cookie nunca se registra ni se escribe.
"""
from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import secrets
import tempfile
import threading
import time
from collections.abc import Callable
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

log = logging.getLogger("forja.acceso")

COOKIE = "forja_sesion"
MAX_AGE_S = 400 * 86400  # 34 560 000: el tope de Chrome
INACTIVIDAD_S = 90 * 86400
ESCRITURA_USO_S = 600
RENOVAR_COOKIE_S = 86400
MAX_SESIONES = 32
NOMBRE_MAX = 40
_RE_TOKEN = re.compile(r"[A-Za-z0-9_-]{43}")
_RE_ID = re.compile(r"s_[0-9a-f]{16}")
_CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f  ]")


# ------------------------------------------------------------------ cookie

def es_https(request) -> bool:
    """La pagina llego por HTTPS: esquema propio, `X-Forwarded-Proto` de Caddy (8711)
    o `Origin` https. Ninguna de esas cabeceras da acceso: solo anaden `Secure`, y quien
    las falsee sobre HTTP solo consigue que su propio navegador descarte la cookie."""
    if request.url.scheme == "https":
        return True
    proto = request.headers.get("x-forwarded-proto", "")
    if proto.split(",")[0].strip().lower() == "https":
        return True
    origen = request.headers.get("origin")
    if origen:
        try:
            return urlsplit(origen).scheme.lower() == "https"
        except ValueError:
            return False
    return False


def cabecera_cookie(token: str, segura: bool) -> str:
    return f"{COOKIE}={token}; Max-Age={MAX_AGE_S}; Path=/; HttpOnly; SameSite=Strict" + ("; Secure" if segura else "")


def cabecera_borrar(segura: bool) -> str:
    return f"{COOKIE}=; Max-Age=0; Path=/; HttpOnly; SameSite=Strict" + ("; Secure" if segura else "")


def token_con_forma(valor: object) -> bool:
    return isinstance(valor, str) and _RE_TOKEN.fullmatch(valor) is not None


def id_con_forma(valor: object) -> bool:
    return isinstance(valor, str) and _RE_ID.fullmatch(valor) is not None


# ------------------------------------------------------- nombre del dispositivo

_NAVEGADORES = (("Edg/", "Edge"), ("OPR/", "Opera"), ("Firefox/", "Firefox"), ("FxiOS/", "Firefox"),
                ("CriOS/", "Chrome"), ("Chrome/", "Chrome"), ("Safari/", "Safari"))
_SISTEMAS = (("Android", "Android"), ("iPhone", "iOS"), ("iPad", "iOS"), ("CrOS", "ChromeOS"),
             ("Windows", "Windows"), ("Mac OS X", "macOS"), ("Linux", "Linux"))


def nombre_desde_agente(ua: str | None) -> str:
    """«Firefox · Linux», «Chrome · Android»…; «Navegador» si no se reconoce."""
    ua = ua or ""
    navegador = next((n for marca, n in _NAVEGADORES if marca in ua), None)
    sistema = next((s for marca, s in _SISTEMAS if marca in ua), None)
    if navegador and sistema:
        return f"{navegador} · {sistema}"
    return navegador or "Navegador"


def limpiar_nombre(valor: str) -> str:
    """Quita controles y espacios sobrantes (se pinta con textContent en el visor)."""
    return " ".join(_CONTROL.sub(" ", valor).split())


def iso(t: float) -> str:
    return datetime.fromtimestamp(t, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _huella(token: str) -> str:
    return hashlib.sha256(token.encode("ascii")).hexdigest()


# ------------------------------------------------------------------ almacen

def ruta_por_defecto() -> Path:
    propia = os.environ.get("FORJA_SESIONES_FILE")
    if propia:
        return Path(propia)
    secretos = Path(os.environ.get("FORJA_SECRET_FILE", "/run/secrets/forja_token")).parent
    if secretos.is_dir():
        return secretos / "sesiones.json"
    return Path(os.environ.get("FORJA_DATA_DIR", "/data/documentos")) / ".sesiones.json"


_CAMPOS = ("id", "huella", "nombre", "origen", "creada", "ultimo_uso", "renovada")


class AlmacenSesiones:
    def __init__(self, ruta: Path, reloj: Callable[[], float] = time.time) -> None:
        self.ruta = Path(ruta)
        self._reloj = reloj
        self._lock = threading.RLock()
        self._sello: tuple[int, int, int] | None = None
        self._sesiones: dict[str, dict[str, Any]] = {}  # huella -> registro

    # -- disco
    def _recargar_si_cambio(self) -> None:
        try:
            st = self.ruta.stat()
        except FileNotFoundError:
            self._sello = None
            self._sesiones = {}
            return
        sello = (st.st_ino, st.st_mtime_ns, st.st_size)
        if sello == self._sello:
            return
        self._sello = sello
        try:
            datos = json.loads(self.ruta.read_text(encoding="utf-8"))
            nuevas = {}
            for s in datos["sesiones"]:
                registro = {k: s[k] for k in _CAMPOS}
                if not (id_con_forma(registro["id"]) and re.fullmatch(r"[0-9a-f]{64}", str(registro["huella"]))):
                    raise ValueError("registro de sesion con forma invalida")
                nuevas[registro["huella"]] = registro
        except (OSError, ValueError, KeyError, TypeError) as exc:
            # Falla cerrado: ninguna sesion vale hasta que se reescriba o se borre el archivo.
            log.warning("[acceso] el archivo de sesiones no se puede leer (%s); no se acepta ninguna sesion", type(exc).__name__)
            self._sesiones = {}
            return
        self._sesiones = nuevas

    def _guardar(self) -> None:
        ahora = self._reloj()
        vivas = [s for s in self._sesiones.values() if not self._caducada(s, ahora)]
        vivas.sort(key=lambda s: s["ultimo_uso"], reverse=True)
        vivas = vivas[:MAX_SESIONES]
        self._sesiones = {s["huella"]: s for s in vivas}
        cuerpo = json.dumps({"version": 1, "sesiones": vivas}, ensure_ascii=False, indent=1).encode("utf-8")
        directorio = self.ruta.parent
        directorio.mkdir(mode=0o700, parents=True, exist_ok=True)
        fd, temporal = tempfile.mkstemp(prefix=".sesiones-", dir=directorio)
        try:
            os.fchmod(fd, 0o600)
            with os.fdopen(fd, "wb") as f:
                f.write(cuerpo)
                f.flush()
                os.fsync(f.fileno())
            os.replace(temporal, self.ruta)
        except BaseException:
            Path(temporal).unlink(missing_ok=True)
            raise
        st = self.ruta.stat()
        self._sello = (st.st_ino, st.st_mtime_ns, st.st_size)

    def _caducada(self, s: dict[str, Any], ahora: float) -> bool:
        return max(0.0, ahora - s["ultimo_uso"]) > INACTIVIDAD_S

    def _viva(self, token: object) -> dict[str, Any] | None:
        if not token_con_forma(token):
            return None
        self._recargar_si_cambio()
        s = self._sesiones.get(_huella(token))  # type: ignore[arg-type]
        if s is None or self._caducada(s, self._reloj()):
            return None
        return s

    # -- operaciones
    def crear(self, nombre: str, origen: str) -> tuple[str, dict[str, Any]]:
        token = secrets.token_urlsafe(32)
        ahora = self._reloj()
        registro = {"id": "s_" + secrets.token_hex(8), "huella": _huella(token), "nombre": nombre,
                    "origen": origen, "creada": ahora, "ultimo_uso": ahora, "renovada": ahora}
        with self._lock:
            self._recargar_si_cambio()
            self._sesiones[registro["huella"]] = registro
            self._guardar()
        return token, dict(registro)

    def buscar(self, token: object) -> dict[str, Any] | None:
        with self._lock:
            s = self._viva(token)
            return dict(s) if s else None

    def usar(self, token: object) -> tuple[dict[str, Any], bool] | None:
        """Sesion viva tras anotar el uso; el booleano dice si hay que reenviar la cookie."""
        with self._lock:
            s = self._viva(token)
            if s is None:
                return None
            ahora = self._reloj()
            renovar = ahora - s["renovada"] >= RENOVAR_COOKIE_S
            if renovar:
                s["renovada"] = ahora
            if renovar or ahora - s["ultimo_uso"] >= ESCRITURA_USO_S:
                s["ultimo_uso"] = max(s["ultimo_uso"], ahora)
                self._guardar()
            return dict(s), renovar

    def revocar(self, sesion_id: str) -> bool:
        with self._lock:
            self._recargar_si_cambio()
            huella = next((h for h, s in self._sesiones.items() if s["id"] == sesion_id), None)
            if huella is None or self._caducada(self._sesiones[huella], self._reloj()):
                return False
            del self._sesiones[huella]
            self._guardar()
            return True

    def revocar_todas(self, excepto: str | None = None) -> int:
        with self._lock:
            self._recargar_si_cambio()
            ahora = self._reloj()
            cerrar = [h for h, s in self._sesiones.items() if s["id"] != excepto and not self._caducada(s, ahora)]
            for h in cerrar:
                del self._sesiones[h]
            self._guardar()
            return len(cerrar)

    def listar(self) -> list[dict[str, Any]]:
        with self._lock:
            self._recargar_si_cambio()
            ahora = self._reloj()
            vivas = [dict(s) for s in self._sesiones.values() if not self._caducada(s, ahora)]
        return sorted(vivas, key=lambda s: s["ultimo_uso"], reverse=True)


_almacen: AlmacenSesiones | None = None
_lock_almacen = threading.Lock()


def almacen() -> AlmacenSesiones:
    global _almacen
    with _lock_almacen:
        if _almacen is None:
            _almacen = AlmacenSesiones(ruta_por_defecto())
        return _almacen


def usar_almacen(ruta: Path | None, reloj: Callable[[], float] = time.time) -> AlmacenSesiones | None:
    """Pruebas: fija el almacen (o vuelve al de por defecto, perezoso, con None)."""
    global _almacen
    with _lock_almacen:
        _almacen = None if ruta is None else AlmacenSesiones(ruta, reloj=reloj)
        return _almacen


# ------------------------------------------------------ renovacion de la cookie

ESTADO_RENOVAR = "forja_renovar_cookie"


class RenovarCookie:
    """Middleware ASGI: si `auth.requiere_token` anoto en el estado de la peticion
    que toca reenviar la cookie (una vez al dia), anade ese `Set-Cookie` a la
    respuesta. Hace falta porque FastAPI no fusiona las cabeceras que fija una
    dependencia cuando la ruta devuelve su propio `Response`."""

    def __init__(self, app_asgi) -> None:
        self.app = app_asgi

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        estado = scope.setdefault("state", {})

        async def enviar(mensaje) -> None:
            if mensaje["type"] == "http.response.start":
                valor = estado.pop(ESTADO_RENOVAR, None)
                if valor:
                    cabeceras = list(mensaje.get("headers") or [])
                    if not any(k.lower() == b"set-cookie" and v.startswith(COOKIE.encode() + b"=") for k, v in cabeceras):
                        cabeceras.append((b"set-cookie", valor.encode("latin-1")))
                    mensaje = {**mensaje, "headers": cabeceras}
            await send(mensaje)

        await self.app(scope, receive, enviar)
