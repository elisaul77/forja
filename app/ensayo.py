"""Ensayos (ADR 0047): qué quedaría si se aplicara una operación, sin guardar nada.

`topologia` describe una pieza B-rep como la señala una persona (caras y aristas con
su huella, su forma y por dónde pasan). `ensayar` ejecuta las mismas operaciones que
`design_operations.prepare`, en memoria, y devuelve la pieza resultante con sus
superficies nuevas marcadas. Ninguna de las dos escribe en disco, crea candidatos ni
publica eventos: el cambio de verdad sigue pasando por candidato y `apply`.

La geometría la calcula `ensayo_obrero` en otro proceso, con tiempo límite."""

from __future__ import annotations

import atexit
import json
import os
import select
import struct
import subprocess
import sys
import threading
import time
from pathlib import Path

from fastapi import HTTPException

import design_operations as ops
import design_state
import documents, incorporar, mesh_parts, solids

MAX_BYTES = 40 * 2**20
ARRANQUE_S = 60
LIMITE_S = 6
_CAIDO = "El núcleo geométrico no pudo con este cambio"
_LENTO = "Este cambio tarda demasiado para enseñarlo sobre la marcha"


class _Obrero:
    """Un proceso y un encargo cada vez. Se arranca al primer uso y se va solo si nadie
    lo usa; si se cae o se pasa de tiempo, el siguiente encargo arranca otro."""

    def __init__(self) -> None:
        self._turno = threading.Lock()
        self._proceso: subprocess.Popen | None = None

    def pedir(self, encargo: dict) -> bytes:
        datos = json.dumps(encargo).encode()
        with self._turno:
            for intento in (1, 2):
                nuevo = self._asegurar()
                try:
                    self._proceso.stdin.write(struct.pack("<I", len(datos)) + datos)
                    self._proceso.stdin.flush()
                    break
                except (BrokenPipeError, OSError):
                    # Se fue por inactividad justo ahora: se arranca otro, una vez.
                    self.parar()
                    if nuevo or intento == 2:
                        raise ValueError(_CAIDO) from None
            estado, respuesta = self._respuesta(LIMITE_S)
        if estado == b"N":
            raise ValueError(respuesta.decode())
        return respuesta

    def _asegurar(self) -> bool:
        if self._proceso is not None and self._proceso.poll() is None:
            return False
        self.parar()
        self._proceso = subprocess.Popen(
            [sys.executable, str(Path(__file__).with_name("ensayo_obrero.py"))],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, bufsize=0,
        )
        self._respuesta(ARRANQUE_S)
        return True

    def _respuesta(self, limite: float) -> tuple[bytes, bytes]:
        fin = time.monotonic() + limite
        estado, n = struct.unpack("<cI", self._leer(5, fin))
        return estado, self._leer(n, fin)

    def _leer(self, n: int, fin: float) -> bytes:
        fd, partes = self._proceso.stdout.fileno(), []
        while n:
            if not select.select([fd], [], [], max(0.0, fin - time.monotonic()))[0]:
                self.parar()
                raise ValueError(_LENTO)
            parte = os.read(fd, min(n, 1 << 20))
            if not parte:
                self.parar()
                raise ValueError(_CAIDO)
            partes.append(parte)
            n -= len(parte)
        return b"".join(partes)

    def parar(self) -> None:
        proceso, self._proceso = self._proceso, None
        if proceso is None:
            return
        proceso.kill()
        proceso.wait()
        proceso.stdin.close()
        proceso.stdout.close()


_obrero = _Obrero()
atexit.register(_obrero.parar)


def _encargo(doc_id: str, accion: str) -> dict:
    ruta = incorporar._ruta_doc(doc_id)
    datos = ruta.stat()
    if datos.st_size > MAX_BYTES:
        raise ValueError("Documento demasiado grande para ensayar cambios sobre la marcha")
    es_step = incorporar._es_step(ruta)
    revision = documents.calcular_revision(doc_id)
    entradas = solids.cargar(doc_id) if es_step else mesh_parts.load(doc_id)
    if es_step and not entradas:
        raise ValueError("El documento no tiene piezas con nombre")
    return {
        "accion": accion,
        "documento": doc_id,
        "firma": [revision, datos.st_mtime_ns, datos.st_size],
        "revision": revision,
        "ruta": str(ruta),
        "es_step": es_step,
        "entradas": entradas,
        "nombre": Path(documents._registry[doc_id]["nombre"]).stem,
    }


def topologia(doc_id: str, pieza: str) -> bytes:
    encargo = _encargo(doc_id, "topologia")
    if not encargo["es_step"]:
        raise ValueError("Solo los sólidos B-rep tienen caras y aristas")
    return _obrero.pedir({**encargo, "pieza": pieza})


def ensayar(doc_id: str, body) -> bytes:
    """Resultado de `body.operations` sobre una sola pieza, en un sobre FJE1."""
    pieza = body.operations[0].piece
    if any(op.piece != pieza for op in body.operations):
        raise ValueError("Un ensayo cambia una sola pieza")
    encargo = _encargo(doc_id, "ensayo")
    if encargo["revision"] != body.revision:
        raise HTTPException(409, "El documento cambió; vuelve a consultar.")
    nombres = [e["nombre"] for e in encargo["entradas"] or []] or [mesh_parts.default_name(encargo["nombre"])]
    ops.validar_piezas(nombres, design_state.load(doc_id), body.operations)
    return _obrero.pedir({**encargo, "operations": [op.model_dump() for op in body.operations]})
