"""`objeto()` para los scripts: algo de verdad, escaneado, alrededor de lo que modelar (ADR 0054).

Corre dentro del sandbox. Los datos llegan en la variable ``OBJETO``: los cortes del objeto a varias
alturas, en milímetros. El objeto apoya en Z = 0 y no se mueve de donde está: la pieza se modela en su
sitio, alrededor de él. Quien quiera la malla entera tiene `referencia()`.
"""
from __future__ import annotations

from typing import Any

import numpy as np

PASO = 0.4  # mm por píxel al juntar y agrandar contornos


class Objeto:
    """Lo escaneado.

    - ``tam``: (ancho, fondo, alto); ``caja``: ((x0, y0, z0), (x1, y1, z1)); ``centro``: (x, y).
    - ``contorno(z, aire)``: cara plana en Z = 0 con su silueta vista desde arriba, para extruir.
    - ``hueco(aire, desde, hasta)``: sólido que hay que restar para que entre desde arriba.
    - ``cascara(desde, aire, grosor, cerca)``: funda o casco que se le pone por arriba.
    """

    def __init__(self, datos: dict[str, Any]) -> None:
        self.caja = tuple(tuple(float(x) for x in p) for p in datos["caja"])
        self.tam = tuple(round(b - a, 1) for a, b in zip(*self.caja))
        self.centro = tuple((a + b) / 2 for a, b in list(zip(*self.caja))[:2])
        self._zs = np.asarray([c["z"] for c in datos["capas"]], dtype=float)
        self._capas = [[np.asarray(lazo, dtype=float) for lazo in c["lazos"]] for c in datos["capas"]]

    # -------------------------------------------------------- cortes
    def _entre(self, z) -> list[int]:
        a, b = (-1e9, 1e9) if z is None else (z, z) if np.isscalar(z) else (min(z), max(z))
        # Los cortes van a saltos: cuenta también el de justo encima y el de justo debajo del tramo.
        salto = self._zs[1] - self._zs[0]
        dentro = [i for i, q in enumerate(self._zs) if a - salto * 0.75 <= q <= b + salto * 0.75 and self._capas[i]]
        if dentro:
            return dentro
        medio = min(max((a + b) / 2, self._zs[0]), self._zs[-1])
        return [min((i for i in range(len(self._zs)) if self._capas[i]), key=lambda i: abs(self._zs[i] - medio))]

    def _mapa(self, capas: list[int], margen: float) -> tuple[np.ndarray, float, float]:
        """Distancia (mm) a la silueta de esos cortes juntos: negativa dentro."""
        from PIL import Image, ImageChops, ImageDraw
        from scipy.ndimage import distance_transform_edt as edt

        x0, y0 = self.caja[0][0] - margen, self.caja[0][1] - margen
        w, h = (int((self.caja[1][e] - self.caja[0][e] + 2 * margen) / PASO) + 2 for e in (0, 1))
        todo = Image.new("1", (w, h))
        for i in capas:
            capa = Image.new("1", (w, h))
            for lazo in self._capas[i]:
                uno = Image.new("1", (w, h))
                ImageDraw.Draw(uno).polygon([((x - x0) / PASO, (y - y0) / PASO) for x, y in lazo], fill=1)
                capa = ImageChops.logical_xor(capa, uno)
            todo = ImageChops.logical_or(todo, capa)
        m = np.asarray(todo)
        return (edt(~m) - edt(m)) * PASO, x0, y0

    def contorno(self, z=None, aire: float = 0.0, agujeros: bool = False, cerca: tuple[float, float] | None = None):
        """Silueta del objeto en planta, agrandada ``aire`` mm, como cara en Z = 0. ``z``: una altura, un
        tramo ``(z0, z1)`` (la suma de lo que hay en él) o nada para todo el objeto. ``agujeros=False``
        rellena los huecos; ``cerca=(x, y)`` se queda solo con el trozo más próximo a ese punto."""
        from build123d import Face, Sketch, Wire

        d, x0, y0 = self._mapa(self._entre(z), abs(aire) + 4)
        lazos = [np.array([x0, y0]) + PASO * q for q in _isolineas(aire - d)]
        fuera = [q for q in lazos if _area(q) > 1.0]
        dentro = [q for q in lazos if _area(q) < -1.0] if agujeros else []
        if not fuera:
            raise ValueError(f"no hay objeto a esa altura (va de {self.caja[0][2]:.0f} a {self.caja[1][2]:.0f})")
        if cerca is not None:
            fuera = [min(fuera, key=lambda q: float(np.hypot(*(q - np.array(cerca)).T).min()))]
        caras = []
        for q in fuera:
            suyos = [_cerrada(p) for p in dentro if _dentro(p[0], q)]
            caras.append(Face(Wire([_cerrada(q)]), [Wire([e]) for e in suyos]))
        caras = [c if c.normal_at().Z > 0 else -c for c in caras]
        return caras[0] if len(caras) == 1 else Sketch() + caras

    def hueco(self, aire: float = 0.6, desde: float = 0.0, hasta: float | None = None, escalones: int = 1):
        """Lo que hay que quitarle a una pieza para que el objeto baje hasta ``desde`` y se quede encajado.
        Las paredes son rectas: a cada altura cabe todo lo que tiene que pasar por ella. Con más
        ``escalones`` se ciñe mejor a un objeto que se abre hacia arriba."""
        from build123d import Pos, extrude

        techo = self.caja[1][2] + 1 if hasta is None else float(hasta)
        cortes = np.linspace(desde, min(techo, self.caja[1][2]), max(1, int(escalones)) + 1)
        # Un escalón que apenas abre no se hace: dos paredes casi pegadas no aportan nada.
        caras = []
        for a, b in zip(cortes[:-1], cortes[1:]):
            cara = self.contorno((desde, b), aire)
            if caras and cara.area < caras[-1][1].area * 1.06:
                caras[-1] = (caras[-1][0], cara)
            else:
                caras.append((a, cara))
        solido = None
        for a, cara in caras:
            pieza = Pos(0, 0, a) * extrude(cara, techo - a)
            solido = pieza if solido is None else solido + pieza
        return solido

    def cascara(self, desde: float, aire: float = 0.8, grosor: float = 2.4, cerca: tuple[float, float] | None = None):
        """Capucha cerrada que se le pone por arriba y le baja hasta la altura ``desde``: un casco para un
        muñeco, una tapa, una funda. Nunca se estrecha hacia abajo, así que siempre entra. ``cerca``
        elige qué parte cubre si a esa altura hay varias (la cabeza, no la cola)."""
        from build123d import Pos

        from cabeza_script import _envolver

        arriba = [i for i in range(len(self._zs)) if self._zs[i] >= desde and self._capas[i]]
        if len(arriba) < 2:
            raise ValueError(f"por encima de {desde:.0f} no queda objeto (acaba en {self.caja[1][2]:.0f})")
        d, x0, y0 = self._mapa(arriba, 6)
        punto = np.array(cerca if cerca is not None else self.centro, dtype=float)
        lazo = min((np.array([x0, y0]) + PASO * q for q in _isolineas(-d) if _area(q) > 1.0),
                   key=lambda q: 0.0 if _dentro(punto, q) else float(np.hypot(*(q - punto).T).min()))
        cx, cy = (lazo.min(0) + lazo.max(0)) / 2
        n, zs, radios = 36, [], []
        ang = np.arange(n) * 2 * np.pi / n
        for i in arriba:
            suyos = [q for q in self._capas[i] if _dentro(q.mean(0), lazo) or _dentro(q[0], lazo)]
            r = np.zeros(n)
            for q in suyos:
                fino = np.concatenate([q + (np.roll(q, -1, 0) - q) * t for t in np.linspace(0, 0.9, 10)]) - (cx, cy)
                k = np.round(np.arctan2(fino[:, 1], fino[:, 0]) / (2 * np.pi) * n).astype(int) % n
                np.maximum.at(r, k, np.hypot(fino[:, 0], fino[:, 1]))
            if r.any():
                zs.append(self._zs[i])
                radios.append(r)
        # Si acaba en plano, la cúpula empieza donde acaba el objeto, no antes.
        zs.append(self.caja[1][2])
        radios.append(radios[-1])
        cima = self.caja[1][2] + float(np.clip(0.1 * radios[-1].mean(), 0.3, 3))
        baja = np.maximum.accumulate(np.array(radios)[::-1], 0)[::-1]
        zs = np.array(zs)
        zs[0] = min(zs[0], desde)
        fuera = _envolver(zs, baja, 0.0, cima, aire + grosor, float(desde), minimo=4)
        dentro = _envolver(zs, baja, 0.0, cima, aire, float(desde) - 5, minimo=4)
        return Pos(cx, cy, 0) * (fuera - dentro)


# ------------------------------------------------------------ contornos de una rejilla
def _area(q: np.ndarray) -> float:
    x, y = q.T
    return float((x * np.roll(y, -1) - np.roll(x, -1) * y).sum() / 2)


def _dentro(p, q: np.ndarray) -> bool:
    a, b = q, np.roll(q, -1, 0)
    cruza = (a[:, 1] > p[1]) != (b[:, 1] > p[1])
    with np.errstate(divide="ignore", invalid="ignore"):
        x = a[:, 0] + (p[1] - a[:, 1]) / (b[:, 1] - a[:, 1]) * (b[:, 0] - a[:, 0])
    return bool((cruza & (p[0] < x)).sum() % 2)


def _isolineas(f: np.ndarray) -> list[np.ndarray]:
    """Líneas donde ``f`` cruza el cero, cerradas; lo positivo queda a la izquierda. En píxeles (x, y)."""
    f = np.pad(np.where(np.abs(f) < 1e-6, 1e-6, f), 1, constant_values=-1.0)
    sigue: dict[tuple, tuple] = {}
    p = f > 0
    casos = p[:-1, :-1] * 1 + p[:-1, 1:] * 2 + p[1:, 1:] * 4 + p[1:, :-1] * 8
    # Lados: 0 abajo (y), 1 derecha, 2 arriba, 3 izquierda. Cada caso: de qué lado entra y por cuál sale.
    tramos = {1: [(0, 3)], 2: [(1, 0)], 3: [(1, 3)], 4: [(2, 1)], 5: [(0, 1), (2, 3)], 6: [(2, 0)], 7: [(2, 3)], 8: [(3, 2)],
              9: [(0, 2)], 10: [(1, 2), (3, 0)], 11: [(1, 2)], 12: [(3, 1)], 13: [(0, 1)], 14: [(3, 0)]}
    for y, x in zip(*np.nonzero((casos > 0) & (casos < 15))):
        lado = [("h", y, x), ("v", y, x + 1), ("h", y + 1, x), ("v", y, x)]
        for a, b in tramos[int(casos[y, x])]:
            sigue[lado[a]] = lado[b]

    def punto(e):
        k, y, x = e
        a, b = f[y, x], f[y, x + 1] if k == "h" else f[y + 1, x]
        t = a / (a - b)
        return (x + t - 1, y - 1) if k == "h" else (x - 1, y + t - 1)

    lazos = []
    while sigue:
        inicio, e = sigue.popitem()
        lazo = [inicio, e]
        while e != inicio and e in sigue:
            e = sigue.pop(e)
            lazo.append(e)
        if len(lazo) > 8:
            lazos.append(np.array([punto(q) for q in lazo[:-1]]))
    return lazos


def _cerrada(q: np.ndarray):
    """Curva suave y cerrada por un contorno, a menos de unas décimas de él."""
    from build123d import Edge, Vector

    s = np.append(0, np.cumsum(np.hypot(*(np.roll(q, -1, 0) - q).T)))
    n = int(np.clip(s[-1] / 2.4, 12, 180))
    suave = q.copy()
    for _ in range(4):
        suave = (np.roll(suave, 1, 0) + 2 * suave + np.roll(suave, -1, 0)) / 4
    t = np.arange(n) * s[-1] / n
    cerrado = np.vstack([suave, suave[:1]])
    pts = [Vector(float(np.interp(k, s, cerrado[:, 0])), float(np.interp(k, s, cerrado[:, 1]))) for k in t]
    return Edge.make_spline(pts, periodic=True)
