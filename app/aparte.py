"""Lecturas pesadas en un proceso aparte (ADR 0049).

OpenCascade no suelta el intérprete mientras calcula: leer un STEP de 80 MB o medir la
distancia entre dos piezas complicadas dejaba a Forja sin contestar a nadie durante
minutos. A partir de `DESDE_BYTES` esas lecturas se hacen aquí: un proceso por encargo,
con prioridad baja y tiempo límite. Al acabar, se va y devuelve toda su memoria.

`correr` va entregando las líneas JSON que escribe la tarea. Si se agota el tiempo lanza
`Agotado`, y lo entregado hasta entonces sigue siendo válido. Lo pequeño se queda en
`main`, porque arrancar un proceso cuesta unos 3 segundos.

    python aparte.py <tarea>      (encargo por la entrada estándar)
"""

from __future__ import annotations

import json
import os
import select
import subprocess
import sys
import threading
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any

DESDE_BYTES = 2 * 2**20
# Uno a la vez de cada clase: dos STEP grandes juntos no caben en la memoria del contenedor.
_turnos = {"version": threading.Lock(), "medidas": threading.Lock(),
           "colisiones": threading.Lock(), "colisiones_malla": threading.Lock(), "percibir": threading.Lock()}


class Agotado(TimeoutError):
    """La tarea no acabó en el tiempo que tenía."""


def pesa(tamano: int) -> bool:
    return tamano >= DESDE_BYTES


def correr(tarea: str, encargo: dict[str, Any], limite_s: float) -> Iterator[dict[str, Any]]:
    """Líneas de `tarea`, según llegan. El tiempo cuenta desde que le toca el turno."""
    with _turnos[tarea]:
        # Sin la clave del servidor: a la tarea no le hace falta.
        entorno = {k: v for k, v in os.environ.items() if not k.startswith("FORJA_TOKEN")}
        proceso = subprocess.Popen(
            [sys.executable, str(Path(__file__)), tarea],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, bufsize=0, env=entorno,
        )
        try:
            proceso.stdin.write(json.dumps(encargo).encode())
            proceso.stdin.close()
            yield from _lineas(proceso, time.monotonic() + limite_s)
            if proceso.wait() != 0:
                raise RuntimeError(f"la tarea «{tarea}» se interrumpió")
        finally:
            proceso.kill()
            proceso.wait()
            proceso.stdout.close()


def _lineas(proceso: subprocess.Popen, fin: float) -> Iterator[dict[str, Any]]:
    fd, resto = proceso.stdout.fileno(), b""
    while True:
        if not select.select([fd], [], [], max(0.0, fin - time.monotonic()))[0]:
            raise Agotado
        parte = os.read(fd, 1 << 16)
        if not parte:
            return
        *enteras, resto = (resto + parte).split(b"\n")
        for linea in enteras:
            yield json.loads(linea)


# ------------------------------------------------------------ dentro del proceso


def _version(encargo: dict[str, Any], emitir) -> None:
    import ramas_malla

    destino = Path(encargo["destino"])
    destino.write_bytes(ramas_malla.construir(Path(encargo["ruta"]), encargo["entradas"]))
    emitir({"ok": True})


def _medidas(encargo: dict[str, Any], emitir) -> None:
    import medidas
    from kernel import b123d_kernel

    medidas.recorrer(b123d_kernel.import_from_step(Path(encargo["ruta"])), encargo["entradas"], emitir)


def _colisiones(encargo: dict[str, Any], emitir) -> None:
    from checks import colisiones
    from kernel import b123d_kernel

    colisiones.recorrer(b123d_kernel.import_from_step(Path(encargo["ruta"])), encargo["entradas"],
                        encargo["tolerancia_mm3"], emitir)


def _colisiones_malla(encargo: dict[str, Any], emitir) -> None:
    from checks import colisiones
    from kernel import b123d_kernel

    colisiones.recorrer_por_malla(b123d_kernel.import_from_step(Path(encargo["ruta"])), encargo["entradas"],
                                  encargo["tolerancia_mm3"], encargo["pares"], emitir)


def _percibir(encargo: dict[str, Any], emitir) -> None:
    import percepcion
    from kernel import b123d_kernel

    try:
        texto, inciertos = percepcion.percibir_texto(
            b123d_kernel.import_from_step(Path(encargo["ruta"])), encargo["entradas"], **encargo["opciones"])
    except ValueError as exc:
        emitir({"rechazo": str(exc)})
        return
    emitir({"texto": texto, "inciertos": inciertos})


def _principal() -> None:
    # El núcleo escribe avisos en la salida estándar: se desvían y la buena queda para los datos.
    salida = os.fdopen(os.dup(1), "w", encoding="utf-8")
    os.dup2(2, 1)
    os.nice(10)

    def emitir(linea: dict[str, Any]) -> None:
        salida.write(json.dumps(linea) + "\n")
        salida.flush()

    {"version": _version, "medidas": _medidas, "colisiones": _colisiones,
     "colisiones_malla": _colisiones_malla, "percibir": _percibir}[sys.argv[1]](json.load(sys.stdin), emitir)


if __name__ == "__main__":
    _principal()
