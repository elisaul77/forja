"""Resistencia pensada para FDM: el mismo modelo de viga que la página web
(`web/static/js/resistencia-core.js`), para que el agente lo consulte.

Modelo deliberadamente simple, NO es elementos finitos: la pieza se trata
como una viga entre el punto donde está sujeta (A) y el punto donde se aplica
la fuerza (P). Se corta la malla con planos perpendiculares a A->P; de cada
sección salen área, centroide e inercias (teorema de Green sobre los segmentos
de corte) y la tracción máxima por flexión esviada + axil. Trata la pieza como
maciza e ignora torsión, cortante y concentración de tensiones.

Unidades: mm, N, MPa. Funciones puras sobre `numpy` (probadas en
`tests/test_agente.py` contra las fórmulas exactas de una barra).
"""
from __future__ import annotations

from typing import Any

import numpy as np

KG_A_N = 9.80665

# Resistencias típicas ORIENTATIVAS (MPa): `hilo` a lo largo de las líneas
# depositadas y `capas` entre capas (lo que cede primero).
MATERIALES: dict[str, dict[str, float]] = {
    "PLA": {"hilo": 50.0, "capas": 27.0},
    "PETG": {"hilo": 45.0, "capas": 29.0},
    "ABS": {"hilo": 35.0, "capas": 18.0},
    "ASA": {"hilo": 40.0, "capas": 20.0},
    "PA": {"hilo": 60.0, "capas": 36.0},
}

ORIENTACIONES = (
    ("z", (0.0, 0.0, 1.0), "como está modelada (Z hacia arriba)"),
    ("x", (1.0, 0.0, 0.0), "tumbada: el eje X hacia arriba"),
    ("y", (0.0, 1.0, 0.0), "tumbada: el eje Y hacia arriba"),
)

DIRECCIONES = {
    f"{signo}{eje}": tuple((1.0 if signo == "+" else -1.0) if i == k else 0.0 for i in range(3))
    for k, eje in enumerate("xyz") for signo in "+-"
}


def base_plano(u: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Base ortonormal (e1, e2) del plano perpendicular a `u`, con e1 × e2 = u."""
    referencia = np.array([0.0, 0.0, 1.0]) if abs(u[2]) < 0.9 else np.array([1.0, 0.0, 0.0])
    e1 = np.cross(u, referencia)
    e1 /= np.linalg.norm(e1)
    return e1, np.cross(u, e1)


def seccion(triangulos: np.ndarray, origen: np.ndarray, u: np.ndarray) -> dict[str, Any] | None:
    """Sección de la malla (`triangulos`: (n, 3, 3), normal hacia fuera) con el
    plano por `origen` perpendicular a `u`. `None` si no corta material."""
    e1, e2 = base_plano(u)
    d = (triangulos - origen) @ u
    d = np.where(d == 0, 1e-9, d)
    delante = d > 0
    cortados = ~((delante[:, 0] == delante[:, 1]) & (delante[:, 1] == delante[:, 2]))
    if not cortados.any():
        return None
    t3, d3, del3 = triangulos[cortados], d[cortados], delante[cortados]
    segmentos = np.zeros((len(t3), 2, 2))
    cuenta = np.zeros(len(t3), dtype=int)
    for k in range(3):
        j = (k + 1) % 3
        cruza = del3[:, k] != del3[:, j]
        resta = d3[:, k] - d3[:, j]
        t = d3[:, k] / np.where(cruza, resta, 1.0)  # solo importa donde la arista cruza el plano
        punto = t3[:, k] + (t3[:, j] - t3[:, k]) * t[:, None] - origen
        xy = np.stack([punto @ e1, punto @ e2], axis=1)
        filas = np.nonzero(cruza)[0]
        segmentos[filas, cuenta[filas]] = xy[filas]
        cuenta[filas] += 1
    validos = cuenta == 2
    if not validos.any():
        return None
    seg, tri = segmentos[validos], t3[validos]
    normal = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
    n1, n2 = normal @ e1, normal @ e2
    x1, y1, x2, y2 = seg[:, 0, 0], seg[:, 0, 1], seg[:, 1, 0], seg[:, 1, 1]
    # Recorrido antihorario (material a la izquierda): lo de fuera queda a la derecha.
    girar = (y2 - y1) * n1 - (x2 - x1) * n2 < 0
    x1, x2 = np.where(girar, x2, x1), np.where(girar, x1, x2)
    y1, y2 = np.where(girar, y2, y1), np.where(girar, y1, y2)
    a = x1 * y2 - x2 * y1
    area = a.sum() / 2
    if not area > 1e-9:
        return None
    cx = ((x1 + x2) * a).sum() / (6 * area)
    cy = ((y1 + y2) * a).sum() / (6 * area)
    ixx = ((y1 * y1 + y1 * y2 + y2 * y2) * a).sum()
    iyy = ((x1 * x1 + x1 * x2 + x2 * x2) * a).sum()
    ixy = ((x1 * y2 + 2 * x1 * y1 + 2 * x2 * y2 + x2 * y1) * a).sum()
    bordes = np.concatenate([np.stack([x1, y1], axis=1), np.stack([x2, y2], axis=1)]) - (cx, cy)
    return {
        "area": float(area),
        "centroide": origen + e1 * cx + e2 * cy,
        "I11": float(ixx / 12 - area * cy * cy),
        "I22": float(iyy / 12 - area * cx * cx),
        "I12": float(ixy / 24 - area * cx * cy),
        "e1": e1, "e2": e2, "bordes": bordes,
    }


def tension_en_seccion(s: dict[str, Any], axil_n: float, momento: np.ndarray) -> tuple[float, np.ndarray]:
    """Tracción máxima (MPa) y dónde (2D, relativo al centroide) con un axil
    (N, tracción positiva) y un momento (N·mm) respecto al centroide."""
    m1, m2 = float(momento @ s["e1"]), float(momento @ s["e2"])
    det = s["I11"] * s["I22"] - s["I12"] ** 2
    axil = axil_n / s["area"]
    if not det > 1e-12:
        return max(0.0, axil), np.zeros(2)
    a = -(m2 * s["I11"] + m1 * s["I12"]) / det
    b = (m1 * s["I22"] + m2 * s["I12"]) / det
    sigma = axil + a * s["bordes"][:, 0] + b * s["bordes"][:, 1]
    i = int(sigma.argmax())
    return max(0.0, float(sigma[i])), s["bordes"][i]


def analizar_viga(triangulos: np.ndarray, a: Any, p: Any, fuerza: Any, cortes: int = 48) -> dict[str, Any] | None:
    """Recorre la viga de A (sujeción) a P (carga). `None` si A y P coinciden o
    ningún plano corta material. Devuelve `{u, largo, estaciones, critica}`."""
    a, p, fuerza = (np.asarray(v, dtype=float) for v in (a, p, fuerza))
    eje = p - a
    largo = float(np.linalg.norm(eje))
    if not largo > 1e-6:
        return None
    u = eje / largo
    axil = float(fuerza @ u)
    estaciones = []
    for k in range(cortes):
        x = largo * (0.02 + 0.96 * (k / (cortes - 1)))
        s = seccion(triangulos, a + u * x, u)
        if s is None:
            continue
        sigma, donde = tension_en_seccion(s, axil, np.cross(p - s["centroide"], fuerza))
        estaciones.append({
            "x": x, "area": s["area"], "sigma": sigma,
            "punto": s["centroide"] + s["e1"] * donde[0] + s["e2"] * donde[1],
        })
    if not estaciones:
        return None
    # Los cortes de los extremos suelen rozar solo una esquina (astilla de área
    # ridícula, tensión absurda): se descartan por los extremos, nunca por dentro.
    minimo = 0.6 * sorted(e["area"] for e in estaciones)[len(estaciones) // 2]
    while len(estaciones) > 1 and estaciones[0]["area"] < minimo:
        estaciones.pop(0)
    while len(estaciones) > 1 and estaciones[-1]["area"] < minimo:
        estaciones.pop()
    return {"u": u, "largo": largo, "estaciones": estaciones, "critica": max(estaciones, key=lambda e: e["sigma"])}


def orientaciones(sigma: float, u: np.ndarray, material: str) -> list[dict[str, Any]]:
    """Cuánto aguanta cada orientación de impresión una tracción `sigma` a lo
    largo de `u`: entre capas σ·cos²θ, con el hilo σ·sin²θ. De mejor a peor."""
    m = MATERIALES.get(material, MATERIALES["PLA"])
    filas = []
    for ident, eje, nombre in ORIENTACIONES:
        c2 = float(np.dot(u, eje)) ** 2
        entre, hilo = sigma * c2, sigma * (1 - c2)
        por_capas = m["capas"] / max(entre, 1e-9)
        por_hilo = m["hilo"] / max(hilo, 1e-9)
        filas.append({
            "id": ident, "nombre": nombre,
            "factor": min(por_capas, por_hilo) if sigma > 1e-9 else float("inf"),
            "cede": "entre capas" if por_capas < por_hilo else "a lo largo del hilo",
        })
    return sorted(filas, key=lambda f: -f["factor"])


def informe(triangulos: np.ndarray, a: Any, p: Any, kg: float, direccion: str, material: str) -> dict[str, Any]:
    """Respuesta compacta para el agente: sección más débil, veredicto y orientaciones."""
    if direccion not in DIRECCIONES:
        raise ValueError("direccion debe ser +x, -x, +y, -y, +z o -z")
    if material not in MATERIALES:
        raise ValueError(f"material debe ser uno de: {', '.join(MATERIALES)}")
    if not (kg > 0 and np.isfinite(kg)):
        raise ValueError("kg debe ser un número positivo")
    fuerza = np.asarray(DIRECCIONES[direccion]) * kg * KG_A_N
    viga = analizar_viga(np.asarray(triangulos, dtype=float), a, p, fuerza)
    if viga is None:
        raise ValueError("no hay material entre los dos puntos: elige A y P sobre la pieza y separados")
    critica = viga["critica"]
    filas = orientaciones(critica["sigma"], viga["u"], material)
    actual = next(f for f in filas if f["id"] == "z")

    def carga(factor: float) -> float | None:
        return None if not np.isfinite(factor) else round(kg * factor, 1)

    return {
        "modelo": "viga entre A y P (estimación; pieza maciza, sin torsión ni concentradores)",
        "material": material,
        "carga_kg": kg,
        "largo_mm": round(viga["largo"], 2),
        "seccion_debil": {
            "a_mm_de_A": round(critica["x"], 2),
            "area_mm2": round(critica["area"], 2),
            "traccion_mpa": round(critica["sigma"], 2),
            "punto": [round(float(v), 2) for v in critica["punto"]],
        },
        "aguanta_como_esta": bool(actual["factor"] >= 1),
        "orientaciones": [
            {"id": f["id"], "nombre": f["nombre"], "carga_maxima_kg": carga(f["factor"]),
             "factor": None if not np.isfinite(f["factor"]) else round(f["factor"], 2), "cede": f["cede"]}
            for f in filas
        ],
        "mejor_orientacion": filas[0]["id"],
    }
