"""Cuánto se parece una pieza a su plantilla (remodelar un STL en paramétrico).

Se toman puntos sobre la superficie de cada malla y se mide la distancia
exacta a la otra (en los dos sentidos: lo que le falta y lo que le sobra a la
candidata). El signo sale de la normal de la cara más cercana, sin trazar
rayos. Unidades: mm. Función pura (probada en `tests/test_stl_editable.py`).
"""
from __future__ import annotations

from typing import Any

import numpy as np
import trimesh

MUESTRAS = 6000
MAX_ZONAS = 8


def _muestras(malla: trimesh.Trimesh, cuantas: int) -> np.ndarray:
    puntos, _ = trimesh.sample.sample_surface(malla, cuantas, seed=7)
    return np.vstack([np.asarray(puntos), malla.vertices[:: max(1, len(malla.vertices) // 2000)]])


def _distancias(puntos: np.ndarray, malla: trimesh.Trimesh) -> tuple[np.ndarray, np.ndarray]:
    """Distancia de cada punto a `malla` y si queda fuera de ella (lado de la normal)."""
    cercano, distancia, cara = trimesh.proximity.closest_point(malla, puntos)
    fuera = np.einsum("ij,ij->i", puntos - cercano, malla.face_normals[cara]) > 0
    return np.asarray(distancia), fuera


def _zonas(puntos: np.ndarray, distancia: np.ndarray, tipo: np.ndarray, tolerancia: float, radio: float) -> list[dict[str, Any]]:
    pendientes = distancia > tolerancia
    zonas = []
    while pendientes.any() and len(zonas) < MAX_ZONAS:
        peor = int(np.argmax(np.where(pendientes, distancia, -1.0)))
        cerca = pendientes & (np.linalg.norm(puntos - puntos[peor], axis=1) <= radio) & (tipo == tipo[peor])
        zonas.append({
            "tipo": "sobra material" if tipo[peor] else "falta material",
            "centro": [round(float(v), 2) for v in puntos[cerca].mean(axis=0)],
            "caja": {"min": [round(float(v), 2) for v in puntos[cerca].min(axis=0)],
                     "max": [round(float(v), 2) for v in puntos[cerca].max(axis=0)]},
            "desviacion_max": round(float(distancia[peor]), 2),
            "desviacion_media": round(float(distancia[cerca].mean()), 2),
        })
        pendientes &= ~(np.linalg.norm(puntos - puntos[peor], axis=1) <= radio)
    return zonas


def comparar(candidata: trimesh.Trimesh, referencia: trimesh.Trimesh, tolerancia: float = 0.2,
             muestras: int = MUESTRAS) -> dict[str, Any]:
    """Desviación de `candidata` respecto a `referencia` (ambas en el mismo sitio)."""
    if len(candidata.faces) == 0 or len(referencia.faces) == 0:
        raise ValueError("una de las dos mallas está vacía")
    if not (tolerancia > 0 and np.isfinite(tolerancia)):
        raise ValueError("tolerancia debe ser un número positivo")
    p_ref = _muestras(referencia, muestras)
    p_can = _muestras(candidata, muestras)
    d_ref, fuera_ref = _distancias(p_ref, candidata)  # superficie de la plantilla vista desde la candidata
    d_can, fuera_can = _distancias(p_can, referencia)
    # Plantilla fuera de la candidata -> a la candidata le falta ahí; dentro -> le sobra.
    # Candidata fuera de la plantilla -> le sobra; dentro -> le falta.
    puntos = np.vstack([p_ref, p_can])
    distancia = np.concatenate([d_ref, d_can])
    sobra = np.concatenate([~fuera_ref, fuera_can])
    caja_ref, caja_can = referencia.bounds, candidata.bounds
    diagonal = float(np.linalg.norm(caja_ref[1] - caja_ref[0]))
    p95 = float(np.percentile(distancia, 95))
    desplazamiento = (caja_can[0] + caja_can[1]) / 2 - (caja_ref[0] + caja_ref[1]) / 2
    vol_ref, vol_can = abs(float(referencia.volume)), abs(float(candidata.volume))
    resultado: dict[str, Any] = {
        "veredicto": "coincide" if p95 <= tolerancia else "cerca" if p95 <= 5 * tolerancia else "lejos",
        "tolerancia_mm": tolerancia,
        "dentro_de_tolerancia_pct": round(float((distancia <= tolerancia).mean() * 100), 1),
        "desviacion_media": round(float(distancia.mean()), 3),
        "desviacion_p95": round(p95, 3),
        "desviacion_max": round(float(distancia.max()), 2),
        "medidas": {"referencia": [round(float(v), 2) for v in caja_ref[1] - caja_ref[0]],
                    "candidata": [round(float(v), 2) for v in caja_can[1] - caja_can[0]]},
        "volumen": {"referencia": round(vol_ref, 1), "candidata": round(vol_can, 1),
                    "delta_pct": round((vol_can - vol_ref) / vol_ref * 100, 1) if vol_ref > 1e-9 else None},
        "zonas": _zonas(puntos, distancia, sobra, tolerancia, max(0.12 * diagonal, 4 * tolerancia)),
    }
    if float(np.abs(desplazamiento).max()) > tolerancia:
        resultado["desplazamiento_de_cajas"] = [round(float(v), 2) for v in desplazamiento]
        resultado["aviso"] = ("las cajas envolventes no están centradas en el mismo sitio: "
                              "puede que la candidata esté desplazada respecto a la plantilla")
    if not referencia.is_watertight:
        resultado["aviso_referencia"] = "la plantilla es una malla abierta: volumen y falta/sobra son aproximados"
    return resultado
