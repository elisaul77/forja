"""Pairwise collision / split-piece / floating-piece checks for a
named-solid STEP document (Phase 5B, feedback item 2).

Only reports PROBLEMS (``choques``/``partidas``/``flotantes``/``errores``);
``ok: true`` means every list came back empty. A bbox pre-filter (with a
small margin) keeps the O(n^2) exact OpenCascade calls
(``Shape.distance``/``Shape.intersect``, via build123d — never `OCP`
directly here, ADR-0001) down to genuinely close candidate pairs, since a
21-solid document is 210 possible pairs.

The bbox prefilter and the "+K mas" list-capping helper are shared with
`app/percepcion.py` (Phase 5E's `percibir`) via `checks/distancia.py` rather
than duplicated — this module keeps using its own plain `Shape.distance`
call below (it never needs the closest POINTS `percepcion.py` uses to derive
a contact direction).
"""
from __future__ import annotations

from collections.abc import Callable
from typing import Any

import solids
from checks import distancia

TOLERANCIA_MM3_POR_DEFECTO = 0.5
# Pre-filter slack (mm): a pair whose bboxes are farther apart than this can
# never be touching or overlapping, so it is skipped before any exact OCP
# call. Generous on purpose (cheap bbox math) relative to the actual
# touching tolerance below.
MARGEN_BBOX_MM = 1.0
TOLERANCIA_TOQUE_MM = 0.05
# Epsilon (mm) for "OCC says the distance is zero": a pair closer than this
# still gets the exact boolean below, so `tolerancia_mm3` — never OCC's
# floating-point noise floor — is what classifies it. `Shape.distance` is not
# an exact zero for solids that REALLY intersect: a cylindrical pin pressed
# straight through a 40x20x20 block measures 3.0678e-16 mm (Phase 6.5
# finding, tests/test_colisiones_casquillos.py), and a `> 0.0` gate silently
# answered `{"choques": [], "ok": true}` for its very real 2261.9467 mm3 of
# overlap. 1e-9 mm = 1 nm sits ~6.5 orders of magnitude above that noise
# floor and ~10 below the smallest genuine gap measured in a real assembly
# (7.159 mm, between the mostertruck front-axle casquillos), so no plausible
# pair is misgraded by it. The largest denormal this phase measured on real
# geometry — 2.3867e-12 mm, the mostertruck casquillo x tuerca contacts — is
# still 419x (2.6 orders) BELOW the epsilon, so those contacts keep their
# exact boolean too, which is what returns 0 mm3 and no choque for them. The
# only cost is the exact boolean for a pair that was already within
# `TOLERANCIA_TOQUE_MM` of touching.
TOLERANCIA_DISTANCIA_CERO_MM = 1e-9
TOPE_LISTA = 30
# Only for `recorrer_por_malla`: the chord error of its triangles.
TOQUE_MALLA_MM = 0.2
PARTE_MINIMA_MALLA = 0.01


def _bbox_se_acercan(bbox_a: list[float], bbox_b: list[float], margen: float) -> bool:
    return distancia.bbox_se_acercan(bbox_a, bbox_b, margen)


def _con_tope(lista: list[Any], tope: int = TOPE_LISTA) -> tuple[list[Any], int | None]:
    return distancia.con_tope(lista, tope)


def recorrer(
    shape: Any,
    entradas: list[dict[str, Any]],
    tolerancia_mm3: float,
    emitir: Callable[[dict[str, Any]], None],
) -> None:
    """The exact work, one JSON-able line at a time (ADR 0055): first
    ``{nombres, candidatos, inciertos}``, then one line per candidate pair
    ``{i, j, toca[, vol][, error]}``. A caller that runs out of time keeps
    everything already emitted."""
    grupos, nombres_inciertos = solids.solidos_por_indice(shape, entradas)
    n = len(grupos)
    candidatos = [
        (i, j) for i in range(n) for j in range(i + 1, n)
        if _bbox_se_acercan(grupos[i][3], grupos[j][3], MARGEN_BBOX_MM)
    ]
    emitir({"nombres": [g[0] for g in grupos], "candidatos": candidatos, "inciertos": nombres_inciertos})
    for i, j in candidatos:
        nombre_a, _idx_a, solido_a, _bbox_a, _vol_a = grupos[i]
        nombre_b, _idx_b, solido_b, _bbox_b, _vol_b = grupos[j]
        fila: dict[str, Any] = {"i": i, "j": j, "toca": False}
        try:
            separacion = solido_a.distance(solido_b)
        except Exception as exc:  # noqa: BLE001 - OCP boolean/distance failures reported, never crash
            emitir({**fila, "error": str(exc)})
            continue
        fila["toca"] = separacion <= TOLERANCIA_TOQUE_MM
        # Fragments of the SAME named piece are expected to touch or overlap
        # (that is what makes them "one piece") — never a choque between a
        # piece and itself; `partidas` is what flags this case instead.
        #
        # A near-miss below the touch tolerance but not truly overlapping has
        # no boolean common volume to report. A pair at or below the epsilon
        # is NOT a proven near-miss (OCC reports denormals for solids that
        # really intersect), so it goes on to the exact boolean and
        # `tolerancia_mm3` decides.
        if fila["toca"] and nombre_a != nombre_b and separacion <= TOLERANCIA_DISTANCIA_CERO_MM:
            try:
                volumen = distancia.volumen_interseccion(solido_a, solido_b)
            except Exception as exc:  # noqa: BLE001
                emitir({**fila, "error": str(exc)})
                continue
            if volumen > tolerancia_mm3:
                fila["vol"] = round(volumen, 1)
        emitir(fila)


def recorrer_por_malla(
    shape: Any,
    entradas: list[dict[str, Any]],
    tolerancia_mm3: float,
    pares: list[tuple[int, int]],
    emitir: Callable[[dict[str, Any]], None],
    hechas: dict[int, Any] | None = None,
) -> None:
    """The pairs the exact kernel had no time for, on their triangles: seconds
    instead of minutes on organic shapes (ADR 0055). Two curved faces that
    only touch overlap a little once faceted, so a choque here has to be
    worth at least `PARTE_MINIMA_MALLA` of the smaller piece. ``hechas``: triangles
    ``(n, 3, 3)`` some solids already have; an open one is meshed again."""
    import manifold3d
    import numpy as np

    grupos, _ = solids.solidos_por_indice(shape, entradas)
    mallas: dict[int, Any] = {}

    def malla(k: int) -> Any:
        if k not in mallas and hechas and k in hechas:
            puntos = np.asarray(hechas[k], dtype=np.float32).reshape(-1, 3)
            m = manifold3d.Mesh(puntos, np.arange(len(puntos), dtype=np.uint32).reshape(-1, 3))
            m.merge()
            solido = manifold3d.Manifold(m)
            if solido.status() == manifold3d.Error.NoError and not solido.is_empty():
                mallas[k] = solido
        if k not in mallas:
            vertices, triangulos = grupos[k][2].tessellate(0.1, 0.3)
            m = manifold3d.Mesh(np.array([tuple(v) for v in vertices], dtype=np.float32),
                                np.array(triangulos, dtype=np.uint32))
            m.merge()
            mallas[k] = manifold3d.Manifold(m)
            if mallas[k].status() != manifold3d.Error.NoError or mallas[k].is_empty():
                raise ValueError(f"la malla de {grupos[k][0]} no es cerrada")
        return mallas[k]

    for i, j in pares:
        fila: dict[str, Any] = {"i": i, "j": j, "toca": False, "aprox": True}
        try:
            a, b = malla(i), malla(j)
            fila["toca"] = a.min_gap(b, 1.0) <= TOQUE_MALLA_MM
            if fila["toca"] and grupos[i][0] != grupos[j][0]:
                volumen = (a ^ b).volume()
                if volumen > max(tolerancia_mm3, PARTE_MINIMA_MALLA * min(a.volume(), b.volume())):
                    fila["vol"] = round(volumen, 1)
        except Exception as exc:  # noqa: BLE001 - one bad mesh never aborts the rest
            fila["error"] = str(exc)
        emitir(fila)


def verificar(
    shape: Any,
    entradas: list[dict[str, Any]],
    tolerancia_mm3: float = TOLERANCIA_MM3_POR_DEFECTO,
) -> dict[str, Any]:
    """Run all three checks against ``shape``'s named solids (``entradas``
    from `solids.cargar`). Returns a compact dict — see the module
    docstring for the empty-lists/``ok`` contract. Adds
    ``nombres_inciertos: true`` (Phase 5B fix-review) when
    `solids.solidos_por_indice` couldn't confidently match the stored names
    to this reimport's geometry and fell back to flat ``solido_N`` naming."""
    lineas: list[dict[str, Any]] = []
    recorrer(shape, entradas, tolerancia_mm3, lineas.append)
    return resumir(lineas)


def resumir(lineas: list[dict[str, Any]]) -> dict[str, Any]:
    """The compact answer from what `recorrer` emitted, whole or cut short.
    Pairs never reached are listed in ``sin_comprobar`` and then ``ok`` is
    never true: silence about them would read as "nothing collides"."""
    cabecera, *filas = lineas
    nombres, nombres_inciertos = cabecera["nombres"], cabecera["inciertos"]
    n = len(nombres)
    choques: list[dict[str, Any]] = []
    errores: list[dict[str, Any]] = []
    toca_a_alguien = [False] * n
    for fila in filas:
        i, j = fila["i"], fila["j"]
        if fila["toca"]:
            toca_a_alguien[i] = toca_a_alguien[j] = True
        if "error" in fila:
            errores.append({"a": nombres[i], "b": nombres[j], "mensaje": fila["error"]})
        elif "vol" in fila:
            choques.append({"a": nombres[i], "b": nombres[j], "vol": fila["vol"],
                            **({"aprox": True} if fila.get("aprox") else {})})
    pendientes = [tuple(par) for par in cabecera["candidatos"][len(filas):]]
    en_duda = {k for par in pendientes for k in par}

    conteo_por_nombre: dict[str, int] = {}
    for nombre in nombres:
        conteo_por_nombre[nombre] = conteo_por_nombre.get(nombre, 0) + 1
    partidas = [
        {"pieza": nombre, "solidos": conteo}
        for nombre, conteo in conteo_por_nombre.items()
        if conteo > 1
    ]

    flotantes: list[str] = []
    if n > 1:
        # A piece split into several solids "touches itself" by construction
        # so its own fragments never make each other float; only a genuine
        # lack of contact with anything else in the document counts.
        flotantes = sorted({nombres[i] for i in range(n) if not toca_a_alguien[i] and i not in en_duda})

    choques, mas_choques = _con_tope(choques)
    partidas, mas_partidas = _con_tope(partidas)
    flotantes, mas_flotantes = _con_tope(flotantes)

    salida: dict[str, Any] = {
        "choques": choques,
        "partidas": partidas,
        "flotantes": flotantes,
        "ok": not (choques or partidas or flotantes or pendientes),
    }
    if mas_choques:
        salida["choques_mas"] = mas_choques
    if mas_partidas:
        salida["partidas_mas"] = mas_partidas
    if mas_flotantes:
        salida["flotantes_mas"] = mas_flotantes
    if errores:
        salida["errores"] = errores
    if any(fila.get("aprox") for fila in filas):
        salida["aprox"] = True
    if pendientes:
        faltan, mas_faltan = _con_tope([[nombres[i], nombres[j]] for i, j in pendientes if nombres[i] != nombres[j]])
        salida["sin_comprobar"] = faltan
        if mas_faltan:
            salida["sin_comprobar_mas"] = mas_faltan
        salida["aviso"] = ("Formas muy trabajadas: no dio tiempo a medir todas las parejas. "
                           "Mira las que faltan con percibir(solidos=[a, b]) o con una captura.")
    if nombres_inciertos:
        # `app/solids.py`'s `solidos_por_indice` couldn't confidently zip the
        # stored names back to this reimport's geometry (a volume/bbox
        # mismatch it also couldn't resolve unambiguously) and fell back to
        # flat `solido_N` naming — every name above is that fallback, not
        # necessarily what the script actually called its pieces.
        salida["nombres_inciertos"] = True
    return salida
