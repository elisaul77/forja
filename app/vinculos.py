"""ADR 0058: enlaces de un solo uso para entrar en Forja desde otro navegador.

Un enlace ``{base}/#vincular=<codigo>`` abre UNA sesion de navegador, revocable desde
«Acceso». No contiene la clave ni sirve para obtenerla: con una sesion no se lee, y el
codigo deja de valer al usarse o a los ``CADUCA_S`` segundos.

Cada enlace pendiente es un archivo vacio de secretos en ``<directorio del secreto>/vinculos``:
el nombre es el sha256 del codigo y el contenido, cuando caduca. Gastarlo es borrar ese archivo,
asi que dos navegadores a la vez nunca entran con el mismo. Estar en disco permite crearlo desde
otro proceso (``python -m vinculos``, que usa ``scripts/vincular.sh``).

Este modulo no lee, registra ni imprime la clave, y nunca registra un codigo.
"""
from __future__ import annotations

import hashlib
import os
import re
import secrets
import sys
import time
from pathlib import Path
from urllib.parse import urlsplit

import auth

CADUCA_S = 15 * 60
MAXIMOS = 8
_RE_CODIGO = re.compile(r"[A-Za-z0-9_-]{32}")
_reloj = time.time  # las pruebas lo sustituyen


def directorio() -> Path:
    return auth.SECRET_FILE.parent / "vinculos"


def _caducidad(ruta: Path) -> float:
    """0 si falta o no se entiende: un archivo raro cuenta como caducado."""
    try:
        return float(ruta.read_text(encoding="ascii"))
    except (OSError, ValueError):
        return 0.0


def _pendientes() -> list[tuple[float, Path]]:
    """Los que aun valen, del mas viejo al mas nuevo; los caducados se borran."""
    vivos = []
    try:
        rutas = list(directorio().iterdir())
    except FileNotFoundError:
        return []
    for ruta in rutas:
        hasta = _caducidad(ruta)
        if hasta > _reloj():
            vivos.append((hasta, ruta))
        else:
            ruta.unlink(missing_ok=True)
    return sorted(vivos)


def crear() -> str:
    """Un codigo nuevo. Con ``MAXIMOS`` pendientes se olvida el mas viejo."""
    vivos = _pendientes()
    for _, ruta in vivos[: max(0, len(vivos) - MAXIMOS + 1)]:
        ruta.unlink(missing_ok=True)
    codigo = secrets.token_urlsafe(24)
    directorio().mkdir(mode=0o700, parents=True, exist_ok=True)
    fd = os.open(directorio() / _huella(codigo), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w", encoding="ascii") as f:
        f.write(repr(_reloj() + CADUCA_S))
    return codigo


def _huella(codigo: str) -> str:
    return hashlib.sha256(codigo.encode("ascii")).hexdigest()


def gastar(codigo: object) -> bool:
    """True una sola vez por codigo vigente. Gana quien borra el archivo."""
    if not isinstance(codigo, str) or not _RE_CODIGO.fullmatch(codigo):
        return False
    ruta = directorio() / _huella(codigo)
    hasta = _caducidad(ruta)
    try:
        ruta.unlink()
    except FileNotFoundError:
        return False
    return hasta > _reloj()


def olvidar() -> None:
    """Al rotar o restablecer la clave, o al cerrar sesiones: ningun enlace pendiente sobrevive."""
    try:
        rutas = list(directorio().iterdir())
    except FileNotFoundError:
        return
    for ruta in rutas:
        ruta.unlink(missing_ok=True)


def base_valida(texto: str) -> str | None:
    """``http(s)://equipo[:puerto]`` y nada mas; sin barra final."""
    try:
        u = urlsplit(texto.strip().rstrip("/"))
        u.port  # noqa: B018 - valida el puerto
    except ValueError:
        return None
    if u.scheme not in ("http", "https") or not u.hostname or u.path or u.query or u.fragment or u.username is not None:
        return None
    return f"{u.scheme}://{u.netloc}"


def main(argv: list[str] | None = None) -> int:
    """Imprime un enlace. A diferencia de ``python -m clave``, no exige terminal (ADR 0058)."""
    args = sys.argv[1:] if argv is None else argv
    base = base_valida(args[0]) if len(args) == 1 else None
    if base is None:
        print("Uso: python -m vinculos http://equipo:8710", file=sys.stderr)
        return 2
    if os.geteuid() == 0:
        print("No lo ejecutes como root: usa «sh scripts/vincular.sh».", file=sys.stderr)
        return 1
    if auth.fuente_clave() is None:
        print("Forja aún no está configurada.", file=sys.stderr)
        return 1
    print(f"{base}/#vincular={crear()}")
    print(f"Sirve una sola vez y caduca en {CADUCA_S // 60} minutos.", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
