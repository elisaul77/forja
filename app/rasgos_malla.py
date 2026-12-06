"""Rasgos geométricos de una malla (STL): caras planas y cilindros.

Un STL son triángulos sueltos; para editarlo hay que poder decir «el agujero
de 8 mm» o «la cara de arriba». Aquí se reconocen, sin reparar ni cambiar la
malla:

- **planos**: triángulos con la misma normal y a la misma altura sobre ella,
  ordenados por área;
- **cilindros**: grupos conexos de triángulos perpendiculares a un eje cuyos
  vértices caen en un círculo. `agujero` si el material queda por fuera (las
  normales miran al eje), `saliente` si queda por dentro.

Es reconocimiento, no reconstrucción: un cilindro teselado con menos de 8
lados (un hexágono) no se toma por redondo, y las formas libres no se
describen. Unidades: mm. Funciones puras sobre numpy/scipy (probadas en
`tests/test_stl_editable.py`).
"""
from __future__ import annotations

from typing import Any

import numpy as np
import trimesh
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

MAX_PLANOS = 12
MAX_CILINDROS = 40
_PERPENDICULAR = 0.09  # |n·eje| máximo de un triángulo de pared cilíndrica
_RESIDUO = 0.04  # error del círculo ajustado, relativo al radio
_NOMBRES_EJE = {(1, 0, 0): "+x", (-1, 0, 0): "-x", (0, 1, 0): "+y", (0, -1, 0): "-y", (0, 0, 1): "+z", (0, 0, -1): "-z"}


def _r(valores: Any, decimales: int = 2) -> list[float]:
    return [round(float(v) + 0.0, decimales) for v in valores]


def _nombre_eje(normal: np.ndarray) -> str | None:
    return _NOMBRES_EJE.get(tuple(int(v) for v in np.round(normal)) if np.abs(normal).max() > 0.999 else None)


def _base(eje: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    ref = np.array([0.0, 0.0, 1.0]) if abs(eje[2]) < 0.9 else np.array([1.0, 0.0, 0.0])
    e1 = np.cross(eje, ref)
    e1 /= np.linalg.norm(e1)
    return e1, np.cross(eje, e1)


def _planos(malla: trimesh.Trimesh, normales: np.ndarray, areas: np.ndarray) -> list[dict[str, Any]]:
    centros = malla.triangles_center
    altura = np.einsum("ij,ij->i", normales, centros)
    claves = np.column_stack([np.round(normales * 100).astype(np.int64), np.round(altura / 0.05).astype(np.int64)])
    _, grupo = np.unique(claves, axis=0, return_inverse=True)
    grupo = grupo.ravel()
    area_grupo = np.bincount(grupo, weights=areas)
    planos = []
    for g in np.argsort(-area_grupo)[: MAX_PLANOS * 4]:
        caras = np.nonzero(grupo == g)[0]
        normal = np.average(normales[caras], axis=0, weights=areas[caras])
        normal /= np.linalg.norm(normal)
        vertices = malla.vertices[np.unique(malla.faces[caras])]
        planos.append({
            "caras": caras, "normal": normal, "area": float(area_grupo[g]),
            "altura": float(np.average(altura[caras], weights=areas[caras])),
            "min": vertices.min(axis=0), "max": vertices.max(axis=0),
            "centro": np.average(centros[caras], axis=0, weights=areas[caras]),
        })
    return planos


def _ajustar_circulo(uv: np.ndarray) -> tuple[np.ndarray, float, float]:
    """Centro, radio y error RMS relativo del círculo por mínimos cuadrados."""
    a = np.column_stack([2 * uv, np.ones(len(uv))])
    sol, *_ = np.linalg.lstsq(a, (uv ** 2).sum(axis=1), rcond=None)
    centro = sol[:2]
    radio2 = sol[2] + centro @ centro
    if not radio2 > 1e-12:
        return centro, 0.0, np.inf
    radio = float(np.sqrt(radio2))
    error = np.sqrt(np.mean((np.linalg.norm(uv - centro, axis=1) - radio) ** 2)) / radio
    return centro, radio, float(error)


def _cilindros(malla: trimesh.Trimesh, normales: np.ndarray, areas: np.ndarray,
               ejes: list[np.ndarray]) -> tuple[list[dict[str, Any]], np.ndarray]:
    adyacencia = malla.face_adjacency
    centros = malla.triangles_center
    usadas = np.zeros(len(malla.faces), dtype=bool)
    encontrados: list[dict[str, Any]] = []
    for eje in ejes:
        pared = (np.abs(normales @ eje) < _PERPENDICULAR) & ~usadas & (areas > 1e-12)
        if pared.sum() < 8:
            continue
        pares = adyacencia[pared[adyacencia[:, 0]] & pared[adyacencia[:, 1]]]
        n = len(malla.faces)
        grafo = coo_matrix((np.ones(len(pares)), (pares[:, 0], pares[:, 1])), shape=(n, n))
        _, etiqueta = connected_components(grafo, directed=False)
        etiqueta = np.where(pared, etiqueta, -1)
        e1, e2 = _base(eje)
        ids, cuenta = np.unique(etiqueta[pared], return_counts=True)
        for comp in ids[cuenta >= 8]:
            caras = np.nonzero(etiqueta == comp)[0]
            vertices = malla.vertices[np.unique(malla.faces[caras])]
            uv = np.column_stack([vertices @ e1, vertices @ e2])
            centro_uv, radio, error = _ajustar_circulo(uv)
            if error > _RESIDUO or not 0.2 <= radio <= 2000:
                continue
            angulos = np.sort(np.arctan2(uv[:, 1] - centro_uv[1], uv[:, 0] - centro_uv[0]))
            huecos = np.diff(np.concatenate([angulos, [angulos[0] + 2 * np.pi]]))
            cobertura = float(np.degrees(2 * np.pi - huecos.max()))
            # Un prisma (cuadrado, hexágono) también tiene los vértices en un círculo:
            # se distingue por cuántas direcciones distintas tienen sus caras.
            nuv = np.column_stack([normales[caras] @ e1, normales[caras] @ e2])
            direcciones = len(np.unique(np.round(np.degrees(np.arctan2(nuv[:, 1], nuv[:, 0])) / 4)))
            if cobertura < 80 or direcciones < max(5, round(cobertura / 360 * 8)):
                continue
            radial = np.column_stack([centros[caras] @ e1, centros[caras] @ e2]) - centro_uv
            radial /= np.maximum(np.linalg.norm(radial, axis=1, keepdims=True), 1e-12)
            hacia_fuera = float(np.average(np.einsum("ij,ij->i", nuv, radial), weights=areas[caras]))
            if abs(hacia_fuera) < 0.7:
                continue
            a_lo_largo = vertices @ eje
            largo = float(np.ptp(a_lo_largo))
            if largo < 0.05:
                continue
            medio = float(a_lo_largo.min() + largo / 2)
            usadas[caras] = True
            encontrados.append({
                "tipo": "agujero" if hacia_fuera < 0 else "saliente",
                "eje": eje, "centro": e1 * centro_uv[0] + e2 * centro_uv[1] + eje * medio,
                "diametro": 2 * radio, "largo": largo, "cobertura": cobertura,
            })
    return encontrados, usadas


def _ejes_candidatos(planos: list[dict[str, Any]]) -> list[np.ndarray]:
    ejes = [np.array(v, dtype=float) for v in ((0, 0, 1), (1, 0, 0), (0, 1, 0))]
    for plano in planos:
        normal = plano["normal"]
        if all(abs(float(normal @ e)) < 0.995 for e in ejes):
            ejes.append(normal.copy())
    return ejes[:9]


def detectar(malla: trimesh.Trimesh) -> dict[str, Any]:
    """Planos y cilindros de `malla`, compactos y redondeados a 0,01 mm."""
    malla = malla.copy()
    malla.merge_vertices()
    areas = malla.area_faces
    normales = malla.face_normals
    total = float(areas.sum()) or 1.0
    planos = _planos(malla, normales, areas)
    cilindros, en_cilindro = _cilindros(malla, normales, areas, _ejes_candidatos(planos))
    salida_planos = []
    for plano in planos:
        if plano["area"] < 0.005 * total or en_cilindro[plano["caras"]].mean() > 0.5:
            continue
        entrada = {
            "normal": _r(plano["normal"], 3), "area_mm2": round(plano["area"], 1),
            "centro": _r(plano["centro"]), "medidas": _r(plano["max"] - plano["min"]),
        }
        nombre = _nombre_eje(plano["normal"])
        if nombre:
            entrada["mira_a"] = nombre
            entrada["en"] = round(plano["altura"] * (1 if nombre[0] == "+" else -1), 2)
        salida_planos.append(entrada)
        if len(salida_planos) == MAX_PLANOS:
            break
    cilindros.sort(key=lambda c: (c["tipo"] != "agujero", -c["diametro"] * c["largo"]))
    limites = malla.bounds
    return {
        "medidas": _r(limites[1] - limites[0]),
        "caja": {"min": _r(limites[0]), "max": _r(limites[1])},
        "triangulos": int(len(malla.faces)),
        "estanca": bool(malla.is_watertight),
        "volumen": round(abs(float(malla.volume)), 2),
        "planos": salida_planos,
        "cilindros": [{
            "tipo": c["tipo"], "diametro": round(c["diametro"], 2), "largo": round(c["largo"], 2),
            "eje": _r(c["eje"], 3), "centro": _r(c["centro"]),
            **({} if c["cobertura"] > 345 else {"arco_grados": round(c["cobertura"])}),
        } for c in cilindros[:MAX_CILINDROS]],
        "cilindros_omitidos": max(0, len(cilindros) - MAX_CILINDROS),
        "nota": "reconocimiento sobre triángulos: diámetros ±0,1 mm según el teselado; formas libres sin describir",
    }
