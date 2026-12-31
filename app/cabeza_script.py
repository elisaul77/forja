"""`cabeza()` para los scripts: una cabeza de verdad sobre la que modelar (ADR 0054).

Corre dentro del sandbox. Los datos llegan en la variable ``CABEZA`` (contornos a varias alturas y
puntos con nombre, en milímetros), así que un script guardado con ella se puede repetir siempre.
Ejes de Forja: X hacia la izquierda de la persona, -Y hacia donde mira, Z arriba.
"""
from __future__ import annotations

from typing import Any

import numpy as np


class Cabeza:
    """La cabeza de quien va a llevar la pieza.

    - ``medidas``: ancho, contorno, pupilas… en mm.
    - ``puntos``: frente, nuca, nasion, nariz, menton, pupilaI/D, oreja/orejaD, cima: ``(x, y, z)``.
    - ``solido(aire)``: la cabeza agrandada ``aire`` mm. Para restársela a lo que se modele.
    - ``cascara(aire, grosor, desde)``: casco cerrado, abierto por abajo a la altura ``desde``.
    """

    def __init__(self, datos: dict[str, Any]) -> None:
        self.medidas: dict[str, float] = dict(datos["medidas"])
        self.puntos: dict[str, tuple[float, float, float]] = {k: tuple(v) for k, v in datos["puntos"].items()}
        self.de_muestra = bool(datos.get("de_muestra"))
        self._cy = float(datos["cy"])
        self.cima = float(datos["cima"])
        self._zs = np.asarray(datos["zs"], dtype=float)
        self._radios = np.asarray(datos["radios"], dtype=float)

    @property
    def eje(self) -> tuple[float, float]:
        """(x, y) por donde pasa el eje vertical de la cabeza."""
        return 0.0, self._cy

    def radio(self, angulo: float, z: float, aire: float = 0.0) -> float:
        """Cuánto hay del eje a la piel mirando hacia ``angulo`` (grados; 0 = +X, -90 = la cara)."""
        n = self._radios.shape[1]
        perfil = [np.interp(angulo % 360, np.arange(n + 1) * 360 / n, np.append(f, f[0])) for f in self._radios]
        return float(np.interp(z, np.append(self._zs, self.cima), np.append(perfil, 0))) + aire

    def solido(self, aire: float = 0.0, hasta: float | None = None, entra: bool = False):
        """Sólido liso que envuelve la cabeza (sin orejas) a ``aire`` mm; por abajo llega a ``hasta``.
        Con ``entra``, nunca se estrecha hacia abajo: lo que se le reste se puede poner desde arriba."""
        abajo = self._zs[0] if hasta is None else float(hasta)
        radios = np.maximum.accumulate(self._radios[::-1], 0)[::-1] if entra else self._radios
        return _envolver(self._zs, radios, self._cy, self.cima, float(aire), abajo)

    def cascara(self, aire: float = 6.0, grosor: float = 3.0, desde: float | None = None, entra: bool = True):
        """Casco cerrado y abierto por abajo. ``desde``: altura del borde (por defecto, bajo las orejas).
        ``entra=False`` lo ciñe a la nuca y al mentón: más bonito, pero hay que partirlo para ponérselo."""
        borde = self.puntos["oreja"][2] - 40 if desde is None else float(desde)
        borde = max(borde, self._zs[0])
        return self.solido(aire + grosor, borde, entra) - self.solido(aire, borde - 20, entra)


def _superficie(P: np.ndarray):
    from build123d import Face
    from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeFace
    from OCP.collections import Array1_double, Array1_int, Array2_gp_Pnt
    from OCP.Geom import Geom_BSplineSurface
    from OCP.gp import gp_Pnt

    nu, nv = P.shape[:2]
    polos = Array2_gp_Pnt(1, nu, 1, nv)
    for i in range(nu):
        for j in range(nv):
            polos.SetValue(i + 1, j + 1, gp_Pnt(*map(float, P[i, j])))
    uk, um = Array1_double(1, nu + 1), Array1_int(1, nu + 1)
    for i in range(nu + 1):
        uk.SetValue(i + 1, float(i))
        um.SetValue(i + 1, 1)
    n = nv - 2
    vk, vm = Array1_double(1, n), Array1_int(1, n)
    for i in range(n):
        vk.SetValue(i + 1, float(i))
        vm.SetValue(i + 1, 4 if i in (0, n - 1) else 1)
    return Face(BRepBuilderAPI_MakeFace(Geom_BSplineSurface(polos, uk, vk, um, vm, 3, 3, True, False), 1e-6).Face())


def _envolver(zs, radios, cy, cima, aire, abajo, filas: int = 24, minimo: float = 20):
    """B-spline cuyos puntos de control son los contornos: sin interpolar, nunca se desboca."""
    from build123d import Face, GeomType, Shell, Solid, Wire
    from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeSolid, BRepBuilderAPI_Sewing
    from OCP.BRepLib import BRepLib
    from OCP.TopoDS import TopoDS

    n = radios.shape[1]
    ang = np.arange(n) * 2 * np.pi / n
    techo = cima + aire
    if techo - abajo < minimo:
        raise ValueError(f"el borde ({abajo:.0f}) queda por encima de la cabeza (acaba en {techo:.0f})")
    zz = np.linspace(min(abajo, zs[0]), cima, 220)
    perfil = np.array([np.interp(zz, np.append(zs, cima), np.append(radios[:, k], 0)) for k in range(n)])
    alturas = abajo + (techo - abajo) * (1 - (1 - np.linspace(0, 1, filas)) ** 1.9)
    metas = np.zeros((filas, n))
    for i, z in enumerate(alturas):
        hueco = aire * aire - (zz - min(z, techo - 0.4)) ** 2
        cerca = hueco >= 0
        r = np.array([np.interp(z, zz, p) for p in perfil]) + (0 if cerca.any() else aire)
        if cerca.any():
            r = np.maximum(r, (perfil[:, cerca] + np.sqrt(hueco[cerca])).max(1))
        # Lo que sobresale entre una fila y la siguiente (la punta de la nariz) también cuenta.
        if i < filas - 3:
            tramo = np.abs(zz - z) <= (alturas[i + 1] - alturas[max(0, i - 1)]) / 4
            r = np.maximum(r, perfil[:, tramo].max(1) + 0.8 * aire) if tramo.any() else r
        metas[i] = np.maximum(r, 5)
    # La curva pasa por dentro de sus puntos de control: se empujan hasta que cubra lo que debe.
    control = metas.copy()
    for _ in range(8):
        pasa = (np.roll(control, 1, 1) + 4 * control + np.roll(control, -1, 1)) / 6
        pasa[1:-1] = (pasa[:-2] + 4 * pasa[1:-1] + pasa[2:]) / 6
        falta = np.maximum(metas - pasa, 0)
        falta[-2:] = 0
        control += (np.roll(falta, 1, 1) + 2 * falta + np.roll(falta, -1, 1)) / 4 + falta / 2
    P = np.stack([control.T * np.cos(ang)[:, None], cy + control.T * np.sin(ang)[:, None],
                  np.broadcast_to(alturas, (n, filas))], 2)
    lado = _superficie(P)
    cosido = BRepBuilderAPI_Sewing(1e-4)
    cosido.Add(lado.wrapped)
    for canto in lado.edges():
        if canto.geom_type != GeomType.LINE and max(abs((canto @ t).Z - (canto @ 0).Z) for t in (0.3, 0.6)) < 1e-4:
            cosido.Add(Face(Wire([canto])).wrapped)
    cosido.Perform()
    solido = BRepBuilderAPI_MakeSolid(TopoDS.Shell(Shell(cosido.SewedShape()).wrapped)).Solid()
    BRepLib.OrientClosedSolid_s(solido)
    return Solid(solido)
