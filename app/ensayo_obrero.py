"""Proceso aparte que calcula los ensayos (ADR 0047).

OpenCascade puede abortar el proceso entero con ciertas piezas (vaciar un tornillo con
rosca, por ejemplo) y no hay excepción que lo atrape. Como la cinta prueba cambios sin
que nadie los pida uno a uno, el cálculo vive aquí: si muere, `ensayo` arranca otro y
Forja sigue en pie. Lee encargos por la entrada estándar y responde por la salida."""

from __future__ import annotations

import copy
import json
import math
import os
import select
import struct
import sys
from collections import OrderedDict
from pathlib import Path

import numpy as np
import trimesh

import design_contracts as contratos
import design_operations as ops
import mesh_parts, naming, solids
from kernel import b123d_kernel as kernel, mesh as km

MAGIA = b"FJE1"
MAX_CARAS = 1500
MAX_ARISTAS = 4000
TOLERANCIA_MM = 0.05
PASOS_LIMITE = 6
VALOR_MINIMO_MM = 0.2
MAX_CACHE = 2
INACTIVO_S = 900
# Rasgos cuyo `valor_mm` tiene un tope que depende de la pieza.
CON_TOPE = ("fillet", "chamfer", "shell", "push_pull")
# El núcleo contesta en inglés y para programadores; esto es lo que significa.
_NO_SALE = {
    "fillet": "Aquí no cabe ningún redondeo",
    "chamfer": "Aquí no cabe ningún chaflán",
    "shell": "Esta pieza no se deja vaciar por esta cara",
    "push_pull": "Esta cara no se puede mover sin romper la pieza",
}
_MOVIMIENTOS = ("transform", "scale", "align", "drop_to_bed")

_cache: OrderedDict[str, tuple] = OrderedDict()


def cargar(pedido: dict):
    """`(es_step, {pieza: forma o malla})`; se guardan las últimas."""
    clave, firma = pedido["documento"], pedido["firma"]
    guardado = _cache.get(clave)
    if guardado is None or guardado[0] != firma:
        ruta = Path(pedido["ruta"])
        if pedido["es_step"]:
            forma = kernel.import_from_step(ruta)
            grupos, inciertos = solids.solidos_por_indice(forma, pedido["entradas"])
            if inciertos:
                raise ValueError("No se pudieron casar los nombres de las piezas con la geometría")
            juntos: dict[str, list] = {}
            for nombre, _i, solido, _bb, _v in grupos:
                juntos.setdefault(nombre, []).append(solido)
            piezas = {n: kernel.compuesto(s) for n, s in juntos.items()}
        else:
            piezas = dict(mesh_parts.objects(km.load_stl(ruta), pedido["entradas"], pedido["nombre"]))
        guardado = _cache[clave] = (firma, pedido["es_step"], piezas)
    _cache.move_to_end(clave)
    while len(_cache) > MAX_CACHE:
        _cache.popitem(last=False)
    return guardado[1], guardado[2]


# ---------------- Topología ----------------


def topologia(pedido: dict) -> bytes:
    _es_step, piezas = cargar(pedido)
    if pedido["pieza"] not in piezas:
        raise ValueError("Pieza desconocida")
    forma = piezas[pedido["pieza"]]
    caras, aristas = forma.faces(), forma.edges()
    if len(caras) > MAX_CARAS or len(aristas) > MAX_ARISTAS:
        raise ValueError("La pieza tiene demasiadas caras para describirlas una a una")
    indice = {a: i for i, a in enumerate(aristas)}
    return json.dumps({
        "pieza": pedido["pieza"],
        "revision": pedido["revision"],
        "caras": [_describir_cara(c, forma, indice) for c in caras],
        "aristas": [_describir_arista(a) for a in aristas],
    }).encode()


def _r(v, n=3):
    return [round(float(v.X), n), round(float(v.Y), n), round(float(v.Z), n)]


# ---------------- Topología ----------------


def _describir_cara(cara, forma, indice) -> dict:
    fp = naming.fingerprint_cara(cara)
    exterior = {indice[a] for a in cara.outer_wire().edges() if a in indice}
    todas = {indice[a] for a in cara.edges() if a in indice}
    return {
        "id": fp.id,
        "huella": fp.a_dict(),
        "contorno": sorted(exterior),
        "huecos": sorted(todas - exterior),
        **(kernel.datos_cilindro(cara, forma) or {}),
    }


def _describir_arista(arista) -> dict:
    fp = naming.fingerprint_arista(arista)
    n = 1 if fp.subtipo == "LINE" else 24
    return {
        "id": fp.id,
        "huella": fp.a_dict(),
        "puntos": [_r(arista.position_at(k / n)) for k in range(n + 1)],
        **({"radio": round(float(arista.radius), 3)} if fp.subtipo == "CIRCLE" else {}),
    }


def _hasta_donde(aplicar, operaciones):
    """El mayor `valor_mm` que sí sale, entre cero y el pedido, y su resultado. Cada
    valor se ha calculado: no es una estimación. None si el rasgo no tiene tope o
    tampoco sale con un valor mínimo."""
    if len(operaciones) != 1 or operaciones[0].kind not in CON_TOPE:
        return None
    op = operaciones[0]
    pedido = op.valor_mm
    signo = math.copysign(1.0, pedido)
    bajo, alto, mejor = 0.0, abs(pedido), None
    for _ in range(PASOS_LIMITE):
        # Dos decimales, hacia abajo: lo que se enseña es lo que se probó.
        medio = math.floor((bajo + alto) * 50) / 100
        if medio <= bajo or medio < VALOR_MINIMO_MM:
            break
        try:
            forma = aplicar([op.model_copy(update={"valor_mm": signo * medio})])
        except Exception:  # cualquier fallo del núcleo: ese valor no sale
            alto = medio
            continue
        bajo, mejor = medio, (signo * medio, forma)
    return mejor


def _volumen(obj) -> float:
    if isinstance(obj, trimesh.Trimesh):
        return float(abs(obj.volume))
    return float(sum(s.volume for s in obj.solids()))


def _igual(antes, despues, va: float, vd: float) -> bool:
    if abs(vd - va) > 1e-6 * max(va, 1e-9):
        return False
    contar = (lambda o: len(o.faces)) if isinstance(antes, trimesh.Trimesh) else (lambda o: len(o.faces()))
    return contar(antes) == contar(despues)


def _malla_brep(antes, despues):
    """Triángulos y, en cada uno, si su superficie no estaba. Se compara la superficie
    (el plano o el cilindro), no la cara: al alargar un bloque sus costados crecen,
    pero lo nuevo es la tapa."""
    viejas = {kernel.clave_superficie(c) for c in antes.faces()}
    caras = despues.faces()
    malla, indices = km.tessellate_to_trimesh_con_caras(despues, TOLERANCIA_MM, vista=True)
    nueva = np.array([kernel.clave_superficie(c) not in viejas for c in caras], dtype=np.uint8)
    return malla.triangles.astype("<f4"), nueva[indices]


def _malla_stl(antes, despues):
    def planos(m):
        n = np.round(m.face_normals, 2) + 0.0
        d = np.round(np.einsum("ij,ij->i", m.face_normals, m.triangles_center), 1) + 0.0
        return np.c_[n, d]

    viejos = {tuple(f) for f in planos(antes)}
    nuevos = np.fromiter((tuple(f) not in viejos for f in planos(despues)), np.uint8, len(despues.faces))
    return despues.triangles.astype("<f4"), nuevos


def _empaquetar(cabecera: dict, puntos: np.ndarray, nuevos: np.ndarray) -> bytes:
    """`FJE1`, longitud de la cabecera (uint32), cabecera JSON rellena a 4 bytes,
    9 float32 por triángulo y un byte por triángulo."""
    texto = json.dumps(cabecera).encode()
    texto += b" " * (-len(texto) % 4)
    return b"".join((MAGIA, struct.pack("<I", len(texto)), texto, puntos.tobytes(), nuevos.tobytes()))

# ---------------- Ensayo ----------------


def ensayar(pedido: dict) -> bytes:
    es_step, piezas = cargar(pedido)
    operaciones = [contratos.Operation(**op) for op in pedido["operations"]]
    antes = piezas[operaciones[0].piece]
    editar = ops.edit_shape if es_step else ops.edit_mesh

    def aplicar(ops_):
        # Copia: una booleana puede tocar las tolerancias de sus argumentos, y el
        # ensayo siguiente (o el cambio de verdad) daría otra cosa.
        actual = copy.deepcopy(antes) if es_step else antes
        for op in ops_:
            actual = editar(actual, op, piezas.get(op.other) if op.other else None)
        return actual

    tope = None
    try:
        despues = aplicar(operaciones)
    except Exception as exc:
        encontrado = _hasta_donde(aplicar, operaciones)
        if encontrado is None:
            motivo = _NO_SALE.get(operaciones[-1].kind)
            if motivo is None and isinstance(exc, ValueError):
                raise
            raise ValueError(motivo or "El núcleo geométrico no pudo con este cambio") from exc
        tope, despues = encontrado
    volumen_antes, volumen = _volumen(antes), _volumen(despues)
    mueve = any(op.kind in _MOVIMIENTOS for op in operaciones)
    if not mueve and _igual(antes, despues, volumen_antes, volumen):
        raise ValueError("Con estos valores la pieza queda igual")
    puntos, nuevos = (_malla_brep if es_step else _malla_stl)(antes, despues)
    if mueve:
        nuevos[:] = 0
    return _empaquetar(
        {"triangulos": len(nuevos), "volumen": volumen, "volumen_antes": volumen_antes, "tope": tope},
        puntos, nuevos,
    )


# ---------------- Bucle ----------------


def _leer(fd: int, n: int) -> bytes:
    partes = []
    while n:
        parte = os.read(fd, n)
        if not parte:
            raise EOFError
        partes.append(parte)
        n -= len(parte)
    return b"".join(partes)


def _escribir(fd: int, datos: bytes) -> None:
    vista = memoryview(datos)
    while vista:
        vista = vista[os.write(fd, vista):]


def main() -> None:
    # El núcleo escribe por la salida estándar: las respuestas van por un duplicado.
    salida = os.dup(1)
    os.dup2(2, 1)
    acciones = {"topologia": topologia, "ensayo": ensayar}
    _escribir(salida, struct.pack("<cI", b"L", 0))
    while select.select([0], [], [], INACTIVO_S)[0]:
        try:
            (n,) = struct.unpack("<I", _leer(0, 4))
            pedido = json.loads(_leer(0, n))
        except EOFError:
            return
        try:
            estado, datos = b"S", acciones[pedido["accion"]](pedido)
        except ValueError as exc:
            estado, datos = b"N", str(exc).encode()
        except Exception as exc:  # el proceso sigue vivo para el siguiente encargo
            print(f"ensayo: {type(exc).__name__}: {exc}", file=sys.stderr, flush=True)
            estado, datos = b"N", "El núcleo geométrico no pudo con este cambio".encode()
        _escribir(salida, struct.pack("<cI", estado, len(datos)))
        _escribir(salida, datos)


if __name__ == "__main__":
    main()
