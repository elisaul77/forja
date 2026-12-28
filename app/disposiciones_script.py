"""Arrangements of one set of pieces, script side (ADR-0043; runs in the sandbox).

A script may define, besides ``construir(p)``::

    def disposiciones(p, piezas):
        return {
            "puesta": {"peto": Pos(0, 0, 60), "falda": falda_envuelta(p)},
            "plato": {"peto": Pos(-60, 0, 0), "falda": Pos(60, 0, 0)},
        }

A ``Location`` places ``piezas[nombre]`` (rigid: the shape cannot differ between
arrangements); a shape is that piece as it looks in that arrangement (flexible
parts), already in place. A piece left out is absent there.

`preparar` returns the first arrangement as the ordinary ``{nombre: Shape}``
result and writes two sidecars: the JSON with every other placement as a rigid
matrix relative to the first arrangement, and one STEP with the shapes that
cannot be obtained that way. The server trusts neither (`app/disposiciones.py`).
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import solids
from kernel import b123d_kernel
from sandbox import protocolo

MAX_DISPOSICIONES = 6


def _comprobar(piezas: dict[str, Any], pedidas: Any) -> None:
    if not isinstance(pedidas, dict) or not pedidas:
        raise ValueError("disposiciones() debe devolver un dict {disposición: {pieza: Pos/Rot o forma}}")
    if len(pedidas) > MAX_DISPOSICIONES:
        raise ValueError(f"como máximo {MAX_DISPOSICIONES} disposiciones (hay {len(pedidas)})")
    solids.validar_nombres(pedidas.keys())
    for disposicion, colocadas in pedidas.items():
        if not isinstance(colocadas, dict) or not colocadas:
            raise ValueError(f"la disposición '{disposicion}' debe ser un dict con al menos una pieza")
        solids.validar_nombres(colocadas.keys())
        for nombre, valor in colocadas.items():
            if b123d_kernel.es_ubicacion(valor):
                if nombre not in piezas:
                    raise ValueError(f"la disposición '{disposicion}' coloca '{nombre}', que construir() no devuelve")
            elif not b123d_kernel.es_forma(valor):
                raise ValueError(
                    f"'{nombre}' en la disposición '{disposicion}' debe ser una posición (Pos/Rot) o una forma"
                )


def preparar(piezas: dict[str, Any], pedidas: Any, salida: Path) -> dict[str, Any]:
    _comprobar(piezas, pedidas)
    principal, *otras = pedidas
    base = pedidas[principal]
    resultado = {
        n: b123d_kernel.colocar(piezas[n], v) if b123d_kernel.es_ubicacion(v) else v for n, v in base.items()
    }
    formas: list[Any] = []
    solidos_por_forma: list[int] = []
    colocaciones: dict[str, dict[str, Any]] = {}
    for disposicion in otras:
        fila: dict[str, Any] = {}
        for nombre, valor in pedidas[disposicion].items():
            rigida = b123d_kernel.es_ubicacion(valor)
            if rigida and b123d_kernel.es_ubicacion(base.get(nombre)):
                fila[nombre] = {"matriz": b123d_kernel.matriz_relativa(base[nombre], valor)}
                continue
            forma = b123d_kernel.colocar(piezas[nombre], valor) if rigida else b123d_kernel.copia(valor)
            fila[nombre] = {"forma": len(formas)}
            formas.append(forma)
            solidos_por_forma.append(len(forma.solids()))
        colocaciones[disposicion] = fila
    usadas = {n for colocadas in pedidas.values() for n in colocadas}
    if formas:
        b123d_kernel.export_to_step(
            b123d_kernel.combinar_nombrados({f"forma_{i}": f for i, f in enumerate(formas)}),
            salida / protocolo.DISPOSICIONES_FORMAS,
        )
    (salida / protocolo.DISPOSICIONES).write_text(json.dumps({
        "version": 1,
        "principal": principal,
        "otras": colocaciones,
        "solidos_por_forma": solidos_por_forma,
        "sin_usar": [n for n in piezas if n not in usadas],
    }))
    return resultado
