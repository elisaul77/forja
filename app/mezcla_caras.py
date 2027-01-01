"""A dónde va cada punto de una pieza en otra versión suya (ADR 0062), sin adivinar.

Dos versiones del mismo guion suelen tener las mismas caras en el mismo orden. Cada punto de la malla vive en un
canto (a tanto de su recorrido) o dentro de una cara (en sus coordenadas): se pregunta al kernel dónde cae ese mismo
sitio en la otra versión. La pieza que no case se deja fuera; el visor la empareja por cercanía."""

from __future__ import annotations

import json
import struct
from collections import defaultdict
from typing import Any

import numpy as np
from OCP.BRep import BRep_Tool
from OCP.BRepAdaptor import BRepAdaptor_Curve, BRepAdaptor_Surface
from OCP.BRepTools import BRepTools
from OCP.TopLoc import TopLoc_Location

import solids
from kernel import mesh as kernel_mesh

PUNTOS_MAX = 400_000
CARAS_MAX = 4_000


def _cantos(cara: Any) -> list[Any]:
    from OCP.TopAbs import TopAbs_EDGE
    from OCP.TopExp import TopExp_Explorer
    from OCP.TopoDS import TopoDS
    salen, e = [], TopExp_Explorer(cara, TopAbs_EDGE)
    while e.More():
        salen.append(TopoDS.Edge(e.Current()))
        e.Next()
    return salen


class _Cara:
    """Lo que hace falta recordar de una cara ya mallada: su tipo y dónde vive cada punto."""

    def __init__(self, cara: Any, puntos: int) -> None:
        self.tipo, self.cantos, self.dentro, self.puntos, self.sirve = BRepAdaptor_Surface(cara).GetType(), [], None, puntos, False
        sitio = TopLoc_Location()
        malla = BRep_Tool.Triangulation_s(cara, sitio)
        if malla is None or not malla.HasUVNodes() or malla.NbNodes() != puntos:
            return
        suelto = np.ones(puntos, dtype=bool)
        for canto in _cantos(cara):
            if BRep_Tool.Degenerated_s(canto):
                self.cantos.append(None)
                continue
            poligono = BRep_Tool.PolygonOnTriangulation_s(canto, malla, sitio)
            if poligono is None or not poligono.HasParameters():
                return
            curva = BRepAdaptor_Curve(canto)
            t0, largo = curva.FirstParameter(), (curva.LastParameter() - curva.FirstParameter()) or 1.0
            n = range(1, poligono.NbNodes() + 1)
            nodos = np.array([poligono.Node(k) - 1 for k in n])
            self.cantos.append((nodos, [(poligono.Parameter(k) - t0) / largo for k in n]))
            suelto[nodos] = False
        u0, u1, v0, v1 = BRepTools.UVBounds_s(cara)
        self.dentro = np.flatnonzero(suelto)
        uv = [malla.UVNode(int(i) + 1) for i in self.dentro]
        self.uv = [((q.X() - u0) / ((u1 - u0) or 1.0), (q.Y() - v0) / ((v1 - v0) or 1.0)) for q in uv]
        self.sirve = True

    def en(self, otra: Any) -> np.ndarray | None:
        """Los mismos puntos en la cara ``otra``. ``None`` si no es la misma cara."""
        superficie, cantos = BRepAdaptor_Surface(otra), _cantos(otra)
        if not self.sirve or superficie.GetType() != self.tipo or len(cantos) != len(self.cantos):
            return None
        salen = np.full((self.puntos, 3), np.nan)
        for canto, suyo in zip(cantos, self.cantos, strict=True):
            if BRep_Tool.Degenerated_s(canto) != (suyo is None):
                return None
            if suyo is None:
                continue
            curva = BRepAdaptor_Curve(canto)
            t0 = curva.FirstParameter()
            largo = curva.LastParameter() - t0
            salen[suyo[0]] = [(q.X(), q.Y(), q.Z()) for q in (curva.Value(t0 + t * largo) for t in suyo[1])]
        if self.uv:
            u0, u1, v0, v1 = BRepTools.UVBounds_s(otra)
            salen[self.dentro] = [(q.X(), q.Y(), q.Z()) for q in (superficie.Value(u0 + u * (u1 - u0), v0 + v * (v1 - v0)) for u, v in self.uv)]
        return salen


def _area(p: np.ndarray) -> float:
    return float(np.linalg.norm(np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]), axis=1).sum() / 2)


def _por_nombre(grupos: list[tuple]) -> dict[str, list[int]]:
    salen: dict[str, list[int]] = defaultdict(list)
    for i, g in enumerate(grupos):
        salen[g[0]].append(i)
    return salen


class Base:
    """La pieza de ahora, mallada una vez como la malla el visor. Llevarla a otra versión no vuelve a mallar."""

    def __init__(self, forma: Any, entradas: list[dict[str, Any]]) -> None:
        self.piezas: dict[str, list[list[tuple[int, _Cara | None]]]] = {}
        caras = forma.faces()
        if len(caras) > CARAS_MAX:
            return
        grupos, dudosa = solids.solidos_por_indice(forma, entradas)
        duenos = kernel_mesh.solid_indices_by_face(forma, [g[2] for g in grupos])
        if dudosa or duenos is None:
            return
        malla, de_cara = kernel_mesh.tessellate_to_trimesh_con_caras(forma, vista=True)
        if len(malla.vertices) > PUNTOS_MAX:
            return
        self.triangulos = np.asarray(malla.faces)
        self.vertices = len(malla.vertices)
        # Los vértices de cada cara van seguidos, en el orden de sus nodos.
        inicio = np.full(len(caras) + 1, self.vertices)
        np.minimum.at(inicio, de_cara, self.triangulos.min(axis=1))
        hasta = np.minimum.accumulate(inicio[::-1])[::-1]
        con = set(np.unique(de_cara).tolist())
        for nombre, indices in _por_nombre(grupos).items():
            self.piezas[nombre] = [[(int(inicio[c]), _Cara(caras[int(c)].wrapped, int(hasta[c + 1] - inicio[c])) if int(c) in con else None)
                                    for c in np.flatnonzero(duenos == i)] for i in indices]
        self.suyos = {n: np.flatnonzero(np.isin(duenos[de_cara], i)) for n, i in _por_nombre(grupos).items()}

    def en(self, forma: Any, entradas: list[dict[str, Any]]) -> dict[str, np.ndarray]:
        """``{pieza: (triángulos, 3, 3)}``: esta malla puesta en ``forma``, en el orden de la del visor."""
        if not self.piezas:
            return {}
        grupos, dudosa = solids.solidos_por_indice(forma, entradas)
        if dudosa:
            return {}
        salen: dict[str, np.ndarray] = {}
        for nombre, indices in _por_nombre(grupos).items():
            puntos = self._pieza(nombre, [grupos[i][2] for i in indices])
            if puntos is None:
                continue
            p = puntos[self.triangulos[self.suyos[nombre]]]
            # Que de verdad sea la otra: la misma superficie y la misma caja.
            area, caja = sum(grupos[i][2].area for i in indices), np.array([grupos[i][3] for i in indices])
            lo, hi = p.reshape(-1, 3).min(axis=0), p.reshape(-1, 3).max(axis=0)
            sobra = max(np.abs(lo - caja[:, [0, 2, 4]].min(axis=0)).max(), np.abs(hi - caja[:, [1, 3, 5]].max(axis=0)).max())
            if np.isfinite(p).all() and abs(_area(p) - area) < 0.03 * area and sobra < 0.02 * float((hi - lo).max()) + 0.1:
                salen[nombre] = p.astype("<f4")
        return salen

    def _pieza(self, nombre: str, solidos: list[Any]) -> np.ndarray | None:
        propias = self.piezas.get(nombre)
        if propias is None or len(propias) != len(solidos):
            return None
        puntos = np.full((self.vertices, 3), np.nan)
        for caras, solido in zip(propias, solidos, strict=True):
            otras = solido.faces()
            if len(caras) != len(otras):
                return None
            for (inicio, cara), otra in zip(caras, otras, strict=True):
                if cara is None:
                    continue
                p = cara.en(otra.wrapped)
                if p is None:
                    return None
                puntos[inicio:inicio + len(p)] = p
        return puntos


def mallar(forma: Any, entradas: list[dict[str, Any]], salvo: set[str]) -> dict[str, np.ndarray]:
    """La malla de las piezas que no casaron, y solo de ellas."""
    grupos, _ = solids.solidos_por_indice(forma, entradas)
    salen = {}
    for nombre, indices in _por_nombre(grupos).items():
        if nombre not in salvo:
            mallas = [kernel_mesh.tessellate_to_trimesh(grupos[i][2]) for i in indices]
            salen[nombre] = np.concatenate([m.vertices[m.faces] for m in mallas]).astype("<f4")
    return salen


def empaquetar(casadas: dict[str, np.ndarray], sueltas: dict[str, np.ndarray]) -> bytes:
    """``u32`` con lo que ocupa el índice, el índice ``[[pieza, triángulos, casa], …]`` y las posiciones seguidas."""
    todas = [(n, p, True) for n, p in casadas.items()] + [(n, p, False) for n, p in sueltas.items()]
    indice = json.dumps([[n, len(p), casa] for n, p, casa in todas], ensure_ascii=False).encode()
    return struct.pack("<I", len(indice)) + indice + b"".join(p.tobytes() for _, p, _ in todas)
