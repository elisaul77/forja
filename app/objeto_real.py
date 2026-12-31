"""Diseñar para algo de verdad (ADR 0054): lo que el teléfono escaneó sobre la hoja de medir.

El objeto llega como una malla cualquiera (un documento STL) que apoya en Z = 0, a tamaño real. Aquí:

- se dan sus cortes a los scripts que usan ``objeto()`` (`con_objeto`), que los guardan consigo;
- se comprueba una pieza hecha para él (`comprobar`): si choca, con cuánta holgura queda, si se puede
  poner y quitar, hacia dónde lo sujeta y si el conjunto vuelca.
"""
from __future__ import annotations

import re
import threading
from typing import Any, Callable

import numpy as np
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

import eventos
import origen

router = APIRouter()
VARIABLE = "OBJETO"
REFERENCIA = "REFERENCIA_ID"
CAPAS = 40
_USA_OBJETO = re.compile(r"(?<![\w.])objeto\s*\(\s*\)")
_lock = threading.Lock()
_ultimo: str | None = None  # el último que se escaneó


class _ObjetoBody(BaseModel):
    documento_id: str = Field(max_length=128, pattern=r"^[A-Za-z0-9_-]{1,128}$")


@router.post("/agente/objeto", dependencies=[Depends(origen.solo_desde_forja)])
def anunciar_objeto(body: _ObjetoBody) -> dict[str, bool]:
    """El teléfono cuenta qué documento es lo que acaba de escanear."""
    global _ultimo
    with _lock:
        _ultimo = body.documento_id
    eventos.publicar("objeto_escaneado", body.documento_id)
    return {"ok": True}


def ultimo() -> str | None:
    with _lock:
        return _ultimo


# ------------------------------------------------------------ para los scripts
def _aligerar(q: np.ndarray, tolerancia: float = 0.12) -> np.ndarray:
    """Quita los puntos que casi están en la recta de sus vecinos (Douglas–Peucker)."""
    if len(q) < 8:
        return q
    lejos = int(np.hypot(*(q - q[0]).T).argmax())
    vale = np.zeros(len(q) + 1, bool)
    vale[[0, lejos, len(q)]] = True
    p = np.vstack([q, q[:1]])
    pila = [(0, lejos), (lejos, len(q))]
    while pila:
        a, b = pila.pop()
        if b - a < 2:
            continue
        r = p[b] - p[a]
        largo = float(np.hypot(*r)) or 1.0
        d = np.abs(r[0] * (p[a + 1:b, 1] - p[a, 1]) - r[1] * (p[a + 1:b, 0] - p[a, 0])) / largo
        k = int(d.argmax())
        if d[k] > tolerancia:
            vale[a + 1 + k] = True
            pila += [(a, a + 1 + k), (a + 1 + k, b)]
    return p[:-1][vale[:-1]]


def _lazos(malla: Any, z: float, tolerancia: float = 0.12) -> list[list[list[float]]]:
    """Corte de la malla a esa altura, como contornos cerrados."""
    t = np.asarray(malla.triangles)
    t = t[(t[:, :, 2].min(1) < z) & (t[:, :, 2].max(1) > z)]
    if not len(t):
        return []
    lado = t[:, :, 2] > z
    solo = np.where(lado.sum(1) == 1, lado.argmax(1), (~lado).argmax(1))
    f = np.arange(len(t))
    a, b, c = t[f, solo], t[f, (solo + 1) % 3], t[f, (solo + 2) % 3]
    # Cada arista se corta siempre desde el mismo extremo: así los dos triángulos dan el mismo punto.
    def corte(p, q):
        cambia = (p > q)[f, (p != q).argmax(1)]
        p, q = np.where(cambia[:, None], q, p), np.where(cambia[:, None], p, q)
        return (p + (q - p) * ((z - p[:, 2]) / (q[:, 2] - p[:, 2]))[:, None])[:, :2]
    p1, p2 = corte(a, b), corte(a, c)
    clave = lambda p: tuple(np.round(p, 4))  # noqa: E731
    vecinos: dict[tuple, list[tuple]] = {}
    for u, v in zip(map(clave, p1), map(clave, p2)):
        if u != v:
            vecinos.setdefault(u, []).append(v)
            vecinos.setdefault(v, []).append(u)
    lazos = []
    while vecinos:
        q, sig = [], next(iter(vecinos))
        while sig is not None:
            q.append(sig)
            sig = next((v for v in vecinos.pop(sig) if v in vecinos), None)
        if len(q) >= 6:
            fino = _aligerar(np.array(q), tolerancia)
            if len(fino) >= 3 and np.ptp(fino, 0).max() > 0.8:
                lazos.append([[round(float(x), 2), round(float(y), 2)] for x, y in fino])
    return lazos


def datos_para_script(malla: Any) -> dict[str, Any]:
    a, b = malla.bounds
    alto = float(b[2] - a[2])
    zs = a[2] + alto * (np.arange(CAPAS) + 0.5) / CAPAS
    return {"caja": [[round(float(x), 2) for x in p] for p in (a, b)],
            "capas": [{"z": round(float(z), 2), "lazos": _lazos(malla, float(z) + 1e-5)} for z in zs]}


def con_objeto(codigo: str, variables: dict[str, Any] | None, cargar: Callable[[str], Any]) -> dict[str, Any] | None:
    """Añade el objeto a un script que lo usa: el de ``referencia_id`` o, si no se dice, el último escaneado."""
    if not _USA_OBJETO.search(codigo) or VARIABLE in (variables or {}):
        return variables
    doc_id = (variables or {}).get(REFERENCIA) or ultimo()
    if not doc_id:
        raise HTTPException(422, "objeto(): no hay nada escaneado. Pasa `referencia_id` con el documento del objeto")
    return {**(variables or {}), REFERENCIA: doc_id, VARIABLE: datos_para_script(cargar(doc_id))}


# ------------------------------------------------------------ ¿le sirve?
RUMBOS = {"arriba": (0, 0, 1), "delante": (0, -1, 0), "detrás": (0, 1, 0), "la derecha": (1, 0, 0), "la izquierda": (-1, 0, 0), "abajo": (0, 0, -1)}
MUESTRAS = 9000


class _Forma:
    """Distancia con signo a una malla cerrada (negativa por dentro): rápida en una rejilla y, donde hace
    falta afinar, exacta. El signo sale de la rejilla: en una pared fina, la cara más cercana engaña."""

    def __init__(self, malla: Any) -> None:
        from PIL import Image, ImageChops, ImageDraw
        from scipy.ndimage import distance_transform_edt as edt

        self.malla = malla
        a, b = np.asarray(malla.bounds)
        self.h = float(np.clip((b - a).max() / 150, 0.5, 2.0))
        self.o = a - 6 * self.h
        nx, ny, nz = (np.ceil((b - a) / self.h).astype(int) + 12).tolist()
        m = np.zeros((nz, ny, nx), bool)
        for k in range(6, nz - 5):
            capa = Image.new("1", (nx, ny))
            for lazo in _lazos(malla, self.o[2] + (k + 0.5) * self.h + 1e-5, tolerancia=0.05):
                uno = Image.new("1", (nx, ny))
                ImageDraw.Draw(uno).polygon([((x - self.o[0]) / self.h - 0.5, (y - self.o[1]) / self.h - 0.5) for x, y in lazo], fill=1)
                capa = ImageChops.logical_xor(capa, uno)
            m[k] = np.asarray(capa)
        self.d = (np.where(m, -(edt(m) - 0.5), edt(~m) - 0.5) * self.h).astype(np.float32)

    def distancia(self, q: np.ndarray) -> np.ndarray:
        from scipy.ndimage import map_coordinates

        c = ((q - self.o) / self.h - 0.5)[:, ::-1].T
        tope = np.array(self.d.shape)[:, None] - 1
        dentro = np.clip(c, 0, tope)
        # Más allá de la rejilla, lo que falta hasta ella.
        return map_coordinates(self.d, dentro, order=1, mode="nearest") + np.linalg.norm(c - dentro, axis=0) * self.h

    def exacta(self, q: np.ndarray) -> np.ndarray:
        from trimesh.proximity import closest_point

        cerca, d, cara = closest_point(self.malla, q)
        rejilla = self.distancia(q)
        plano = np.einsum("ij,ij->i", q - cerca, self.malla.face_normals[cara])
        return np.where(np.where(np.abs(rejilla) > 0.75 * self.h, rejilla, plano) < 0, -d, d)


def _donde(caja: np.ndarray, p: np.ndarray) -> str:
    """En qué parte del objeto cae un punto, con palabras."""
    a, b = caja
    t = (p - a) / np.maximum(b - a, 1e-6)
    alto = "abajo" if t[2] < 0.33 else "arriba" if t[2] > 0.67 else "a media altura"
    lados = [n for n, v in (("a la derecha", t[0] > 0.7), ("a la izquierda", t[0] < 0.3), ("detrás", t[1] > 0.7), ("delante", t[1] < 0.3)) if v]
    return " ".join([alto, *lados])


def _mueve(en_o: np.ndarray, en_p: np.ndarray, o: _Forma, p: _Forma, rumbo: np.ndarray, pasos) -> float:
    """Cuánto muerden, como mucho, el objeto y la pieza al moverse el objeto hacia ahí."""
    peor = 0.0
    for paso in pasos:
        peor = max(peor, float(-p.distancia(en_o + rumbo * paso).min()), float(-o.distancia(en_p - rumbo * paso).min()))
        if peor > 6:
            break
    return peor


def comprobar(malla: Any, objeto: Any, densidad: float = 0.6e-3, uso: str = "mesa") -> dict[str, Any]:
    """Cómo le queda a un objeto una pieza modelada a su alrededor, en los mismos ejes. ``densidad`` del
    objeto en g/mm³ (0,6e-3: un juguete de plástico hueco). ``uso``: "mesa" (la pieza apoya en una mesa),
    "pared" (va colgada) o "puesto" (la lleva el objeto encima)."""
    import trimesh

    o, p = _Forma(objeto), _Forma(malla)
    caja = np.asarray(objeto.bounds)
    en_o, _ = trimesh.sample.sample_surface(objeto, MUESTRAS, seed=5)
    en_p, _ = trimesh.sample.sample_surface(malla, MUESTRAS, seed=6)
    d_po, d_op = o.distancia(en_p), p.distancia(en_o)
    base = max(0.0, float(-d_po.min()), float(-d_op.min()))
    # Lo que está cerca se mide otra vez, bien.
    cerca_p, cerca_o = np.argsort(d_po)[:700], np.argsort(d_op)[:700]
    d_po[cerca_p], d_op[cerca_o] = o.exacta(en_p[cerca_p]), p.exacta(en_o[cerca_o])
    problemas: list[str] = []
    r: dict[str, Any] = {"objeto_mm": [round(float(x), 1) for x in np.ptp(caja, 0)]}

    # Choque: lo que comparten las dos formas.
    comun = 0.0
    try:
        if malla.is_volume and objeto.is_volume:
            comun = max(0.0, float(trimesh.boolean.intersection([malla, objeto], engine="manifold").volume))
    except Exception:  # noqa: BLE001 - sin booleana queda la medida por puntos
        comun = 0.0
    k1, k2 = int(d_po.argmin()), int(d_op.argmin())
    hondo, donde = min((float(d_po[k1]), en_p[k1]), (float(d_op[k2]), en_o[k2]), key=lambda x: x[0])
    minimo = max(hondo, 0.0) if hondo > -0.25 else hondo
    r["holgura_mm"] = {"minima": round(minimo, 2), "tipica": round(float(np.percentile(d_op, 12)), 2)}
    if hondo < -0.35 and (comun > 2 or not malla.is_volume or not objeto.is_volume):
        r["choque"] = {"hondo_mm": round(-hondo, 1), "volumen_mm3": round(comun), "en": _donde(caja, donde), "punto": [round(float(x), 1) for x in donde]}
        problemas.append(f"choca con el objeto: se mete {-hondo:.1f} mm, {_donde(caja, donde)}. Dale más aire ahí")
    if hondo > 6:
        problemas.append(f"no lo toca: lo más cerca que está son {hondo:.0f} mm. ¿Está modelada en los ejes de objeto()?")

    # Ponerlo y quitarlo: por algún lado tiene que salir entero sin morder.
    largo = float(np.ptp(np.vstack([caja, malla.bounds]), 0).max())
    camino = np.unique(np.round([0.6, 1.2, 2, 3, 4.5, 6.5, 9, 12, 16, 21, 27, 35, 45, 58, 75, 95, largo], 1))
    muerde = {n: _mueve(en_o[::2], en_p[::2], o, p, np.array(v, float), camino) - base for n, v in RUMBOS.items()}
    sale = [n for n, m in muerde.items() if m < 0.7]
    r["sale_hacia"] = sale
    if not sale:
        mejor = min(muerde, key=lambda n: muerde[n])
        problemas.append(f"no se puede ni poner ni quitar: por donde menos estorba ({mejor}) choca {muerde[mejor]:.1f} mm. Abre un lado o hazla en dos partes")
    # Sujeción: hacia dónde no se puede mover ni un par de milímetros más allá de su holgura.
    juego = max(0.4, r["holgura_mm"]["minima"]) + 2.5
    r["sujeta_hacia"] = [n for n, v in RUMBOS.items() if _mueve(en_o[::2], en_p[::2], o, p, np.array(v, float), (juego, juego + 1.5)) - base > 0.8]

    gramos = float(malla.volume) * 1.24e-3 if malla.is_volume else None
    if gramos is not None:
        r["peso_g_macizo_PLA"] = round(gramos)
    if uso == "mesa":
        zp = float(malla.bounds[0][2])
        apoya = en_p[en_p[:, 2] < zp + 0.6]
        if caja[0][2] >= zp - 0.3 and "abajo" not in r["sujeta_hacia"] and caja[0][2] > zp + 0.5:
            problemas.append("el objeto no apoya en nada: caería hasta la mesa")
        r["mesa"] = _vuelco(malla, objeto, apoya, zp, gramos or 0.0, densidad)
        if r["mesa"]["vuelca_con_grados"] < 8:
            problemas.append(f"vuelca con nada (aguanta {r['mesa']['vuelca_con_grados']:.0f}°, hacia {r['mesa']['hacia']}): ensancha la base por ese lado")
    elif uso == "pared" and "abajo" not in r["sujeta_hacia"]:
        problemas.append("no lo sujeta por abajo: se caería")
    elif uso == "puesto" and not {"abajo", "arriba"} & set(r["sujeta_hacia"]):
        problemas.append("no se apoya en el objeto: resbalaría")
    r["problemas"] = problemas
    r["ok"] = not problemas
    return r


def _vuelco(malla: Any, objeto: Any, apoya: np.ndarray, z0: float, gramos: float, densidad: float) -> dict[str, Any]:
    """Cuánto hay que inclinar la mesa para que el conjunto vuelque, y hacia dónde."""
    from scipy.spatial import ConvexHull, QhullError

    peso_o = abs(float(objeto.volume)) * densidad
    cm_o = objeto.center_mass if objeto.is_volume else objeto.bounds.mean(0)
    cm_p = malla.center_mass if malla.is_volume else malla.bounds.mean(0)
    cm = (cm_o * peso_o + cm_p * gramos) / max(peso_o + gramos, 1e-6)
    try:
        h = ConvexHull(apoya[:, :2])
        margen = -(h.equations[:, :2] @ cm[:2] + h.equations[:, 2])
        k = int(margen.argmin())
        n, m = h.equations[k, :2], float(margen[k])
    except (QhullError, ValueError):
        n, m = np.array([0.0, -1.0]), 0.0
    grados = float(np.degrees(np.arctan2(m, max(cm[2] - z0, 1e-3))))
    hacia = max((v[0] * n[0] + v[1] * n[1], k) for k, v in RUMBOS.items() if v[2] == 0)[1]
    return {"vuelca_con_grados": round(grados), "hacia": hacia, "centro_de_masas": [round(float(x), 1) for x in cm]}
