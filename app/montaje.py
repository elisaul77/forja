"""Orden de montaje de un ensamble, para el agente. Misma lógica que la página
«Manual de montaje» (`web/static/js/manual-core.js`): con articulaciones se
recorre su árbol desde la pieza base; lo demás va de abajo arriba y la
tornillería al final. Funciones puras (probadas en `tests/test_agente.py`).

Una pieza es `{nombre, min: [x, y, z], max: [x, y, z], volumen}` en mm, Z arriba.
"""
from __future__ import annotations

import re
from typing import Any

_RE_TORNILLERIA = re.compile(
    r"(tornillo|tuerca|perno|arandela|pasador|prisionero|remache|esp[aá]rrago|inserto|\bm\d{1,2}\b|\bm\d{1,2}x\d+)",
    re.IGNORECASE,
)


def es_tornilleria(nombre: str) -> bool:
    return bool(_RE_TORNILLERIA.search(str(nombre or "").replace("_", " ")))


def _centro(p: dict[str, Any]) -> list[float]:
    return [(p["min"][i] + p["max"][i]) / 2 for i in range(3)]


def firma(p: dict[str, Any]) -> str:
    """Lados ordenados y volumen redondeados: iguales => misma pieza repetida."""
    lados = sorted(p["max"][i] - p["min"][i] for i in range(3))
    volumen = p.get("volumen")
    return "x".join(f"{v:.1f}" for v in lados) + "|" + (f"{volumen:.3g}" if volumen else "?")


def _apoyo(pieza: dict[str, Any], colocadas: list[dict[str, Any]]) -> str | None:
    mejor, hueco_mejor = None, float("inf")
    for otra in colocadas:
        solapa = (otra["min"][0] < pieza["max"][0] and otra["max"][0] > pieza["min"][0]
                  and otra["min"][1] < pieza["max"][1] and otra["max"][1] > pieza["min"][1])
        hueco = abs(pieza["min"][2] - otra["max"][2])
        if solapa and hueco < hueco_mejor:
            mejor, hueco_mejor = otra, hueco
    if mejor is None and colocadas:
        c = _centro(pieza)
        mejor = min(colocadas, key=lambda o: sum((a - b) ** 2 for a, b in zip(c, _centro(o))))
    return mejor["nombre"] if mejor else None


def _de_abajo_arriba(p: dict[str, Any]) -> tuple[float, float, str]:
    return (p["min"][2], -(p.get("volumen") or 0), p["nombre"])


def orden(piezas: list[dict[str, Any]], articulaciones: list[dict[str, Any]] | None = None) -> list[dict[str, Any]]:
    """`[{pieza, sobre, union}]` en orden de montaje."""
    por_nombre = {p["nombre"]: p for p in piezas}
    uniones = [u for u in (articulaciones or [])
               if u.get("padre") in por_nombre and u.get("hijo") in por_nombre and u["padre"] != u["hijo"]]
    pasos: list[dict[str, Any]] = []
    colocadas: list[dict[str, Any]] = []
    hechas: set[str] = set()

    def colocar(pieza: dict[str, Any], sobre: str | None, union: dict[str, Any] | None) -> None:
        hechas.add(pieza["nombre"])
        colocadas.append(pieza)
        pasos.append({"pieza": pieza["nombre"], "sobre": sobre, "union": union.get("tipo") if union else None})

    if uniones:
        hijas = {u["hijo"] for u in uniones}
        raices = sorted({u["padre"] for u in uniones} - hijas, key=lambda n: -(por_nombre[n].get("volumen") or 0))
        for raiz in raices or [uniones[0]["padre"]]:
            if raiz in hechas:
                continue
            colocar(por_nombre[raiz], _apoyo(por_nombre[raiz], colocadas) if colocadas else None, None)
            cola = [raiz]
            while cola:
                actual = cola.pop(0)
                for union in uniones:
                    if union["padre"] == actual and union["hijo"] not in hechas:
                        colocar(por_nombre[union["hijo"]], actual, union)
                        cola.append(union["hijo"])

    resto = [p for p in piezas if p["nombre"] not in hechas]
    impresas = sorted((p for p in resto if not es_tornilleria(p["nombre"])), key=_de_abajo_arriba)
    ferreteria = sorted((p for p in resto if es_tornilleria(p["nombre"])), key=_de_abajo_arriba)
    for pieza in impresas + ferreteria:
        colocar(pieza, _apoyo(pieza, colocadas) if colocadas else None, None)
    return pasos


def agrupar(pasos: list[dict[str, Any]], piezas: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Junta pasos seguidos de piezas idénticas sin unión («coloca las 4 patas»)."""
    firmas = {p["nombre"]: firma(p) for p in piezas}
    grupos: list[dict[str, Any]] = []
    for paso in pasos:
        ultimo = grupos[-1] if grupos else None
        if ultimo and not paso["union"] and not ultimo["union"] and firmas[ultimo["piezas"][0]] == firmas[paso["pieza"]]:
            ultimo["piezas"].append(paso["pieza"])
        else:
            grupos.append({"piezas": [paso["pieza"]], "sobre": paso["sobre"], "union": paso["union"]})
    return grupos
