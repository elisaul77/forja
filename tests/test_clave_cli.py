"""ADR 0041 (fase P3): `python -m clave restablecer|codigo`.

`restablecer` borra la clave, el archivo legado y las sesiones y escribe un
codigo de configuracion nuevo que solo aparece en la terminal de quien lo
pidio. Se niega (sin cambiar nada) sin una terminal real en la entrada y en la
salida, como root, con `FORJA_TOKEN` fijado o sin la confirmacion exacta.

Todo corre en un subproceso contra rutas temporales (nunca el contenedor
`forja` vivo); la terminal es un `pty.openpty()`. Como la suite corre como root
y el comando se niega con root, el subproceso corre con uid 1000, el usuario
del servidor. Las claves son inventadas y ningun mensaje de asercion las lleva.
"""
from __future__ import annotations

import hashlib
import os
import pty
import re
import select
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import pytest

import auth
import clave
import sesiones

APP = "/app"
CLAVE_FALSA = "CLAVE-FALSA-reconocible-ZX81-0000000001"  # nunca la real
LEGADO_FALSO = "LEGADO-FALSO-reconocible-ZX81-000000002"
SESIONES_FALSAS = '{"version": 1, "sesiones": []}'
_RE_CODIGO = re.compile(rb"#configurar=([0-9A-Z]{5}-[0-9A-Z]{5}) \(c\xc3\xb3digo \1\)")
UID_SERVIDOR = 1000


@pytest.fixture
def raiz():
    # Fuera de tmp_path: el directorio de pytest es 0700 de root y el uid 1000 no entraria.
    r = Path(tempfile.mkdtemp(prefix="forja-cli-"))
    (r / "secretos").mkdir(mode=0o700)
    (r / "datos").mkdir()
    if os.geteuid() == 0:
        for p in (r, r / "secretos", r / "datos"):
            os.chown(p, UID_SERVIDOR, UID_SERVIDOR)
    yield r
    shutil.rmtree(r)


def _env(raiz: Path, **extra: str) -> dict[str, str]:
    env = {k: v for k, v in os.environ.items() if k not in ("FORJA_TOKEN", "FORJA_TOKEN_VIVO")}
    env.update(FORJA_SECRET_FILE=str(raiz / "secretos" / "forja_token"),
               FORJA_SESIONES_FILE=str(raiz / "secretos" / "sesiones.json"),
               FORJA_DATA_DIR=str(raiz / "datos"), FORJA_PUBLIC_URL="http://localhost:8710",
               PYTHONDONTWRITEBYTECODE="1", PYTHONPATH=APP)
    env.update(extra)
    return env


def _como_servidor() -> dict:
    if os.geteuid() == 0:
        return {"user": UID_SERVIDOR, "group": UID_SERVIDOR, "extra_groups": []}
    return {}


def _configurada(raiz: Path) -> None:
    """Como en el volumen real: archivos del usuario del servidor."""
    for ruta, texto, modo in ((raiz / "secretos" / "forja_token", CLAVE_FALSA, 0o400),
                              (raiz / "secretos" / "sesiones.json", SESIONES_FALSAS, 0o600),
                              (raiz / "datos" / ".forja_token", LEGADO_FALSO, 0o600)):
        ruta.write_text(texto)
        ruta.chmod(modo)
        if os.geteuid() == 0:
            os.chown(ruta, UID_SERVIDOR, UID_SERVIDOR)


def _foto(raiz: Path) -> dict[str, str]:
    return {p.relative_to(raiz).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in sorted(raiz.rglob("*")) if p.is_file()}


def _con_tuberias(args: list[str], env: dict, entrada: bytes = b"RESTABLECER\n") -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, "-m", "clave", *args], cwd=APP, env=env, input=entrada,
                          capture_output=True, timeout=60, **_como_servidor())


def _con_terminal(args: list[str], env: dict, entrada: bytes | None) -> tuple[int, bytes, bytes]:
    """stdin y stdout en un pty; stderr en una tuberia aparte."""
    maestro, esclavo = pty.openpty()
    proc = subprocess.Popen([sys.executable, "-m", "clave", *args], cwd=APP, env=env, stdin=esclavo,
                            stdout=esclavo, stderr=subprocess.PIPE, **_como_servidor())
    os.close(esclavo)
    if entrada is not None:
        os.write(maestro, entrada)
    salida = b""
    fin = time.monotonic() + 60
    try:
        while time.monotonic() < fin:
            listos, _, _ = select.select([maestro], [], [], 0.2)
            if listos:
                try:
                    trozo = os.read(maestro, 4096)
                except OSError:  # EIO: el hijo cerro la terminal
                    break
                if not trozo:
                    break
                salida += trozo
            elif proc.poll() is not None:
                break
        rc = proc.wait(timeout=30)
        error = proc.stderr.read()
    finally:
        if proc.poll() is None:
            proc.kill()
        proc.stderr.close()
        os.close(maestro)
    return rc, salida, error


def _sin_secretos(*textos: bytes) -> bool:
    return not any(s.encode() in t for t in textos for s in (CLAVE_FALSA, LEGADO_FALSO))


# ------------------------------------------------------------------ restablecer

def test_restablecer_sin_terminal_se_niega_sin_cambiar_nada(raiz):
    _configurada(raiz)
    antes = _foto(raiz)
    r = _con_tuberias(["restablecer"], _env(raiz))
    assert r.returncode != 0
    assert "terminal" in r.stderr.decode()
    assert _foto(raiz) == antes
    assert _sin_secretos(r.stdout, r.stderr), "la salida lleva una clave"


def test_restablecer_con_terminal_borra_y_muestra_el_codigo_solo_ahi(raiz):
    _configurada(raiz)
    rc, salida, error = _con_terminal(["restablecer"], _env(raiz), b"RESTABLECER\n")
    assert rc == 0, error.decode(errors="replace")
    assert not (raiz / "secretos" / "forja_token").exists()
    assert not (raiz / "secretos" / "sesiones.json").exists()
    assert not (raiz / "datos" / ".forja_token").exists()
    archivo = raiz / "secretos" / "configuracion.codigo"
    assert archivo.exists() and (archivo.stat().st_mode & 0o777) == 0o600
    m = _RE_CODIGO.search(salida)
    assert m is not None, "la terminal no muestra el codigo nuevo"
    codigo = m.group(1).decode()
    assert b"http://localhost:8710/#configurar=" in salida
    huella_ok = archivo.read_text() == hashlib.sha256(clave.normalizar(codigo).encode()).hexdigest()
    assert huella_ok, "el archivo no guarda la huella del codigo mostrado"
    en_error = codigo.encode() in error or clave.normalizar(codigo).encode() in error
    assert not en_error, "el codigo aparece en stderr"
    assert _sin_secretos(salida, error), "la salida lleva una clave"


def test_restablecer_con_confirmacion_incorrecta_no_cambia_nada(raiz):
    _configurada(raiz)
    antes = _foto(raiz)
    rc, salida, error = _con_terminal(["restablecer"], _env(raiz), b"restablecer\n")
    assert rc != 0
    assert _foto(raiz) == antes
    assert b"#configurar=" not in salida
    assert _sin_secretos(salida, error), "la salida lleva una clave"


def test_restablecer_con_forja_token_se_niega(raiz):
    _configurada(raiz)
    antes = _foto(raiz)
    rc, salida, error = _con_terminal(["restablecer"], _env(raiz, FORJA_TOKEN=CLAVE_FALSA), b"RESTABLECER\n")
    assert rc != 0
    assert "FORJA_TOKEN" in error.decode()
    assert _foto(raiz) == antes
    assert _sin_secretos(salida, error), "la salida lleva una clave"


# ------------------------------------------------------------------ codigo

def test_codigo_con_forja_configurada_no_escribe(raiz):
    _configurada(raiz)
    antes = _foto(raiz)
    r = _con_tuberias(["codigo"], _env(raiz))
    assert r.returncode == 0
    assert "Forja ya está configurada." in r.stdout.decode()
    assert _foto(raiz) == antes
    assert _sin_secretos(r.stdout, r.stderr), "la salida lleva una clave"


def test_codigo_sin_configurar_con_terminal(raiz):
    rc, salida, error = _con_terminal(["codigo"], _env(raiz), None)
    assert rc == 0, error.decode(errors="replace")
    m = _RE_CODIGO.search(salida)
    assert m is not None, "la terminal no muestra el codigo"
    archivo = raiz / "secretos" / "configuracion.codigo"
    huella_ok = archivo.read_text() == hashlib.sha256(clave.normalizar(m.group(1).decode()).encode()).hexdigest()
    assert huella_ok, "el archivo no guarda la huella del codigo mostrado"
    assert not (raiz / "secretos" / "forja_token").exists()


def test_codigo_sin_terminal_se_niega(raiz):
    r = _con_tuberias(["codigo"], _env(raiz), b"")
    assert r.returncode != 0
    assert "terminal" in r.stderr.decode()
    assert _foto(raiz) == {}


def test_orden_desconocida_uso(raiz):
    r = _con_tuberias(["borrar"], _env(raiz), b"")
    assert r.returncode == 2
    assert "restablecer" in r.stderr.decode()
    assert _foto(raiz) == {}


# ------------------------------------------------------------------ root (en proceso)

@pytest.mark.parametrize("orden", ["restablecer", "codigo"])
def test_como_root_se_niega(orden, monkeypatch, tmp_path, capsys):
    monkeypatch.delenv("FORJA_TOKEN", raising=False)
    monkeypatch.setattr(auth, "SECRET_FILE", tmp_path / "secretos" / "forja_token")
    monkeypatch.setattr(auth, "TOKEN_FILE", tmp_path / "legado")
    monkeypatch.setenv("FORJA_SESIONES_FILE", str(tmp_path / "sesiones.json"))
    if orden == "restablecer":
        auth.SECRET_FILE.parent.mkdir(mode=0o700)
        auth.SECRET_FILE.write_text(CLAVE_FALSA)
        (tmp_path / "sesiones.json").write_text(SESIONES_FALSAS)
    antes = _foto(tmp_path)
    monkeypatch.setattr(os, "isatty", lambda fd: True)
    monkeypatch.setattr(os, "geteuid", lambda: 0)
    monkeypatch.setattr(sys, "stdin", None)  # no debe llegar a leer la confirmacion
    assert clave.main([orden]) != 0
    salida = capsys.readouterr()
    assert "root" in salida.err
    assert _foto(tmp_path) == antes
    assert sesiones.ruta_por_defecto() == tmp_path / "sesiones.json"
