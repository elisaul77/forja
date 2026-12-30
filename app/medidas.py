"""Live measures readout (Phase 21, `GET /documentos/{id}/medidas`).

The viewer's "Medidas" panel lists, for the open STEP/script document, the
closest pairs of named solids: contact, collision (choque) or clearance
(holgura), in mm. The numbers come from the SAME exact pairwise pass
`percibir` uses (`percepcion._pares_cercanos_con_tope`, same proximity
default, same `colisiones` tolerances), so a value in the panel equals what
`percibir` says for that pair. Nothing is approximated from bounding boxes
in the browser.

Contracts:

- One revision per reply: the payload is computed for ONE `revision`
  (the caller passes it; the route re-reads it after the computation and
  answers 409 if the document changed meanwhile). The cache keeps only the
  latest revision per document, so a stale result is never served.
- Bounded work: at most `TOPE_CALCULOS` exact OCC distance calls per
  computation (the walk stops and says so with `completo: false`), and at
  most `top` pairs in a reply (`TOP_MAX` at most), with the rest counted.
- Computed under the document lock by the route (never on the event loop);
  a big document, in another process and outside the lock (ADR 0049). Cached per revision: a repeated read of an unchanged document costs no
  geometry work (`computos()` counts real computations).
- Read-only and token-free like `/percibir`; names are untrusted data and go
  to the browser as text only (the client renders with `textContent`).

Never imports build123d/OCP directly (ADR-0001): the route hands over the
already-imported shape through `cargar`.
"""
from __future__ import annotations

import threading
from collections.abc import Callable
from typing import Any

import aparte
import percepcion
from checks import colisiones, distancia

# Pairs listed in one reply (default) and the hard ceiling for the `top` query.
TOP_PARES = 20
TOP_MAX = 100
# Exact distance calls per computation (bbox prefilter already applied).
TOPE_CALCULOS = 500
# Time for a big document, reading the file included.
LIMITE_S = 40

_cache: dict[str, tuple[str, dict[str, Any]]] = {}
_cache_lock = threading.Lock()
_computos = 0
_turnos: dict[str, threading.Lock] = {}


class RevisionCambiada(RuntimeError):
    """The document changed while its measures were being computed."""


class SinTiempo(RuntimeError):
    """Not even the first pair of a big document fitted in the time."""


def turno(doc_id: str) -> threading.Lock:
    """One computation at a time per big document: who comes second finds it cached."""
    with _cache_lock:
        return _turnos.setdefault(doc_id, threading.Lock())


def computos() -> int:
    """How many times the pair pass really ran in this process (tests: cache)."""
    return _computos


def _calcular_forma(shape: Any, entradas: list[dict[str, Any]]) -> dict[str, Any]:
    """Full pair pass for one shape. Returns every pair found within the
    proximity margin, sorted by gap; `presentar` cuts the list to `top`."""
    global _computos
    _computos += 1
    grupos, orden, nombres_inciertos = percepcion._cargar_grupos(shape, entradas, None)
    mejor, completo, calculos = percepcion._pares_cercanos_con_tope(
        grupos, percepcion.PROXIMIDAD_MM_POR_DEFECTO, TOPE_CALCULOS
    )
    choques, errores = percepcion._detectar_choques(mejor, colisiones.TOLERANCIA_MM3_POR_DEFECTO)
    volumen_por_par = {frozenset((c["a"], c["b"])): c["vol"] for c in choques}

    pares: list[dict[str, Any]] = []
    for (a, b), (distancia, *_resto) in mejor.items():
        fila: dict[str, Any] = {"a": a, "b": b, "distancia_mm": round(distancia, 3)}
        volumen = volumen_por_par.get(frozenset((a, b)))
        if volumen is not None:
            fila["estado"] = "choque"
            fila["volumen_mm3"] = volumen
        elif distancia <= colisiones.TOLERANCIA_TOQUE_MM:
            fila["estado"] = "contacto"
        else:
            fila["estado"] = "holgura"
        pares.append(fila)
    pares.sort(key=lambda f: (f["distancia_mm"], f["a"], f["b"]))

    return {
        "solidos": len(orden),
        "pares": pares,
        "completo": completo,
        "calculos": calculos,
        "tope_calculos": TOPE_CALCULOS,
        "choques": len(choques),
        "errores": len(errores),
        "nombres_inciertos": bool(nombres_inciertos),
    }


def recorrer(shape: Any, entradas: list[dict[str, Any]], emitir: Callable[[dict[str, Any]], None]) -> None:
    """The same pass as `_calcular_forma`, told as it goes (ADR 0049): it runs in another
    process with a time limit, and on a big assembly one single pair can take minutes. The
    simplest pairs go first, so that what fits in the time is as much as possible. Run to
    the end, it says exactly the same."""
    grupos, orden, inciertos = percepcion._cargar_grupos(shape, entradas, None)
    caras = [len(g[2].faces()) for g in grupos]
    margen = percepcion.PROXIMIDAD_MM_POR_DEFECTO
    candidatos = sorted(
        (caras[i] * caras[j], i, j)
        for i in range(len(grupos)) for j in range(i + 1, len(grupos))
        if grupos[i][0] != grupos[j][0] and distancia.bbox_se_acercan(grupos[i][3], grupos[j][3], margen)
    )
    emitir({"solidos": len(orden), "inciertos": bool(inciertos), "candidatos": len(candidatos)})
    tolerancia = colisiones.TOLERANCIA_MM3_POR_DEFECTO
    for _coste, i, j in candidatos[:TOPE_CALCULOS]:
        mejor, _, _ = percepcion._pares_cercanos_con_tope([grupos[i], grupos[j]], margen)
        choques, errores = percepcion._detectar_choques(mejor, tolerancia)
        emitir({
            "par": [[a, b, info[0]] for (a, b), info in mejor.items()],
            "volumen": choques[0]["vol"] if choques else None, "error": bool(errores),
        })


def calcular_aparte(ruta: str, entradas: list[dict[str, Any]]) -> dict[str, Any]:
    """`_calcular_forma` for a big document, in another process. Whatever does not fit in
    `LIMITE_S` is left out and the reply says so (`completo: false`, `calculos`, `candidatos`)."""
    global _computos
    _computos += 1
    cabecera: dict[str, Any] = {}
    mejor: dict[tuple[str, str], tuple[float, float | None]] = {}
    calculos = errores = 0
    try:
        for linea in aparte.correr("medidas", {"ruta": ruta, "entradas": entradas}, LIMITE_S):
            if "solidos" in linea:
                cabecera = linea
                continue
            calculos += 1
            errores += linea["error"]
            for a, b, d in linea["par"]:
                if (a, b) not in mejor or d < mejor[(a, b)][0]:
                    mejor[(a, b)] = (d, linea["volumen"])
    except aparte.Agotado:
        pass
    except RuntimeError as exc:
        raise SinTiempo("No se pudieron medir las piezas de este conjunto.") from exc
    if not cabecera:
        raise SinTiempo("Este conjunto es demasiado grande para medirlo entero. Oculta piezas o mide una pareja.")
    pares = []
    for (a, b), (d, volumen) in mejor.items():
        fila = {"a": a, "b": b, "distancia_mm": round(d, 3)}
        if volumen is not None:
            fila |= {"estado": "choque", "volumen_mm3": volumen}
        else:
            fila["estado"] = "contacto" if d <= colisiones.TOLERANCIA_TOQUE_MM else "holgura"
        pares.append(fila)
    pares.sort(key=lambda f: (f["distancia_mm"], f["a"], f["b"]))
    return {
        "solidos": cabecera["solidos"], "pares": pares,
        "completo": calculos == cabecera["candidatos"], "calculos": calculos,
        "candidatos": cabecera["candidatos"], "tope_calculos": TOPE_CALCULOS,
        "choques": sum(f["estado"] == "choque" for f in pares), "errores": errores,
        "nombres_inciertos": cabecera["inciertos"],
    }


def obtener(
    doc_id: str,
    revision: str | None,
    cargar: Callable[[], tuple[Any, list[dict[str, Any]]]],
    revision_actual: Callable[[], str | None],
    calcular: Callable[[], dict[str, Any]] | None = None,
) -> tuple[dict[str, Any], bool]:
    """``(datos, desde_cache)`` for `doc_id` at `revision`.

    `cargar` returns ``(shape, entradas)`` and is only called on a cache miss.
    `calcular`, if given, does the whole computation instead (`calcular_aparte`).
    `revision_actual` is read again after the computation: if the document
    moved on meanwhile, `RevisionCambiada` is raised and nothing is cached.
    A missing revision is computed but never cached."""
    if revision:
        with _cache_lock:
            previo = _cache.get(doc_id)
        if previo is not None and previo[0] == revision:
            return previo[1], True
    datos = calcular() if calcular else _calcular_forma(*cargar())
    datos["revision"] = revision
    if revision_actual() != revision:
        raise RevisionCambiada("el documento cambió mientras se calculaban las medidas; vuelva a pedirlas")
    if revision:
        with _cache_lock:
            _cache[doc_id] = (revision, datos)
    return datos, False


def presentar(datos: dict[str, Any], top: int) -> dict[str, Any]:
    """Copy of `datos` with only the `top` closest pairs and the count of the rest."""
    mostrados = datos["pares"][:top]
    return {**datos, "pares": mostrados, "total_pares": len(datos["pares"]),
            "ocultos": len(datos["pares"]) - len(mostrados)}


def olvidar(doc_id: str) -> None:
    """Drop the cached measures of a deleted document."""
    with _cache_lock:
        _cache.pop(doc_id, None)
