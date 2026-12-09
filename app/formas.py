"""In-process cache of imported STEP shapes, one per document revision (T2, ADR 0038).

Every geometric read of a STEP document used to parse the file again
(1 s for a 5 MB STEP, 14 s for an 80 MB one). `cargar(doc_id, ruta)` keeps
the imported shape of the document's current revision in memory and hands
each caller its own deep copy (≈ a tenth of the import time).

Key (correct by construction, no invalidation calls)
    ``firma = (revision, path, st_dev, st_ino, st_size, st_mtime_ns)`` per
    document id. ``revision`` is `documents._revisiones[doc_id]` (content
    hash, `app/revision.py`); the file stat closes the window in which a
    writer has already replaced the STEP but not yet called
    `confirmar_revision`. Anything that rewrites the file (a new script or
    parameter run, undo/redo, restore, branch switch, assembly pose,
    incorporar) changes the stat and, once confirmed, the revision: the next
    read misses. The stat and the revision are read again after the import;
    if either moved, the shape is returned but not stored. A restore from the
    papelera brings back the same untouched file (same stat, same revision),
    whose shape is the right one by definition. Only the latest revision of
    each document is kept. Entries of documents that left
    `documents._registry` (deleted, in the papelera) are dropped on the next
    `cargar` of any document; a restart empties everything.

Copies, never the master
    OCCT writes triangulations into the faces it meshes (captura, fdm,
    caras_triangulos, design queries tessellate), booleans may raise
    tolerances of their arguments (colisiones, percibir sections), and an
    existing finer triangulation is reused by a later coarser mesh — so a
    shared shape would make one read change the next one's answer. Every
    caller therefore gets ``copy.deepcopy`` (build123d: `BRepBuilderAPI_Copy`
    of geometry and topology, no mesh; labels, colours and children kept).
    The master never leaves this module and is only read while copying,
    under its entry's lock.

Memory
    Estimated size = ``FACTOR_TAMANO`` x STEP bytes + ``FIJO_BYTES`` (measured
    RSS of an import: 3.1x-3.8x the file for 17-80 MB STEPs, 5.8x for 5 MB,
    a few MB for tiny ones). LRU by estimated bytes under
    ``FORJA_CACHE_FORMAS_MB`` (default 512; ``0`` turns the cache off), and a
    shape estimated above ``FORJA_CACHE_FORMAS_ENTRADA_MB`` (default 384) is
    never stored. Both are read on every call; an invalid value falls back
    to the default with a warning in the log.

Locks (order; never taken the other way round)
    ``parametros.bloqueo(doc_id)`` (callers such as medidas, incorporar)
    -> ``_cargas[doc_id]`` (one import per document at a time, single flight)
    -> ``_tabla`` (short, guards the table and counters; nothing else is
    acquired or computed while holding it). An entry's ``candado`` is only
    taken alone, around the copy. This module never takes
    ``parametros.bloqueo``.
"""
from __future__ import annotations

import copy
import logging
import math
import os
import threading
import time
from collections import OrderedDict
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import documents
from kernel import b123d_kernel

logger = logging.getLogger(__name__)

LIMITE_MB_POR_DEFECTO = 512.0
ENTRADA_MB_POR_DEFECTO = 384.0
FACTOR_TAMANO = 4
FIJO_BYTES = 8 * 2**20

_Firma = tuple[Any, ...]


@dataclass
class _Entrada:
    firma: _Firma
    forma: Any
    bytes: int
    candado: threading.Lock = field(default_factory=threading.Lock)


_tabla = threading.Lock()
_entradas: OrderedDict[str, _Entrada] = OrderedDict()
_cargas: dict[str, threading.Lock] = {}
_contadores = {"aciertos": 0, "fallos": 0, "importaciones": 0, "desalojos": 0, "omitidas": 0}
_avisados: set[tuple[str, str]] = set()


def _leer_mb(nombre: str, por_defecto: float) -> float:
    """Non-negative MB from the environment; invalid -> default, warned once per value."""
    crudo = os.environ.get(nombre)
    if crudo is None or crudo.strip() == "":
        return por_defecto
    try:
        valor = float(crudo)
    except ValueError:
        valor = math.nan
    if not math.isfinite(valor) or valor < 0:
        if (nombre, crudo) not in _avisados:
            _avisados.add((nombre, crudo))
            logger.warning("%s invalido (%r); se usa el por defecto %s", nombre, crudo, por_defecto)
        return por_defecto
    return valor


def limite_bytes() -> int:
    return int(_leer_mb("FORJA_CACHE_FORMAS_MB", LIMITE_MB_POR_DEFECTO) * 2**20)


def limite_entrada_bytes() -> int:
    return int(_leer_mb("FORJA_CACHE_FORMAS_ENTRADA_MB", ENTRADA_MB_POR_DEFECTO) * 2**20)


def estimar_bytes(tamano_step: int) -> int:
    """Conservative in-memory size of the shape imported from a STEP of
    ``tamano_step`` bytes (see the module docstring for the measurements)."""
    return FACTOR_TAMANO * tamano_step + FIJO_BYTES


def _firma(doc_id: str, ruta: Path) -> _Firma:
    st = os.stat(ruta)
    return (documents._revisiones.get(doc_id), str(ruta), st.st_dev, st.st_ino, st.st_size, st.st_mtime_ns)


def _quitar(doc_id: str) -> None:
    """Caller holds `_tabla`."""
    _entradas.pop(doc_id, None)


def _ordenar(limite: int) -> None:
    """Drop entries of documents no longer registered and evict LRU until
    the total fits ``limite``. Caller holds `_tabla`."""
    registro = documents._registry
    for doc_id in [d for d in _entradas if d not in registro]:
        _quitar(doc_id)
        logger.info("formas: olvidada %s (ya no esta en el registro)", doc_id)
    for doc_id in [d for d, carga in _cargas.items() if d not in registro and not carga.locked()]:
        del _cargas[doc_id]
    total = sum(e.bytes for e in _entradas.values())
    while _entradas and total > limite:
        doc_id, entrada = _entradas.popitem(last=False)
        total -= entrada.bytes
        _contadores["desalojos"] += 1
        logger.info("formas: desalojada %s (%.1f MB estimados)", doc_id, entrada.bytes / 2**20)


def _buscar(doc_id: str, firma: _Firma, limite: int) -> _Entrada | None:
    with _tabla:
        _ordenar(limite)
        entrada = _entradas.get(doc_id)
        if entrada is None or entrada.firma != firma:
            return None
        _entradas.move_to_end(doc_id)
        _contadores["aciertos"] += 1
        return entrada


def _copia(entrada: _Entrada) -> Any:
    with entrada.candado:
        return copy.deepcopy(entrada.forma)


def cargar(doc_id: str, ruta: Path) -> Any:
    """The shape of ``ruta`` (``doc_id``'s STEP), as a private copy the caller
    may tessellate, section or transform. Imports at most once per
    ``(doc_id, firma)`` while the entry stays cached."""
    limite = limite_bytes()
    if limite <= 0:
        with _tabla:
            if _entradas:
                _entradas.clear()
            _contadores["importaciones"] += 1
        return b123d_kernel.import_from_step(ruta)

    firma = _firma(doc_id, ruta)
    entrada = _buscar(doc_id, firma, limite)
    if entrada is not None:
        return _copia(entrada)

    with _tabla:
        carga = _cargas.setdefault(doc_id, threading.Lock())
    with carga:
        # Another reader may have imported it while this one waited.
        entrada = _buscar(doc_id, firma, limite)
        if entrada is not None:
            return _copia(entrada)
        with _tabla:
            _contadores["fallos"] += 1
        inicio = time.perf_counter()
        forma = b123d_kernel.import_from_step(ruta)
        segundos = time.perf_counter() - inicio
        estimado = estimar_bytes(firma[4])
        with _tabla:
            _contadores["importaciones"] += 1
        try:
            despues = _firma(doc_id, ruta)
        except FileNotFoundError:
            despues = None
        if despues != firma:
            with _tabla:
                _contadores["omitidas"] += 1
            logger.info("formas: %s cambio durante la importacion; no se guarda", doc_id)
            return forma
        if estimado > min(limite_entrada_bytes(), limite):
            with _tabla:
                _contadores["omitidas"] += 1
            logger.info("formas: %s no se guarda (%.1f MB estimados, por encima del tope)",
                        doc_id, estimado / 2**20)
            return forma
        copia = copy.deepcopy(forma)
        with _tabla:
            _entradas.pop(doc_id, None)
            _entradas[doc_id] = _Entrada(firma, forma, estimado)
            _ordenar(limite)
        logger.info("formas: importada %s en %.2f s (%.1f MB estimados)", doc_id, segundos, estimado / 2**20)
        return copia


def olvidar(doc_id: str) -> None:
    """Drop ``doc_id``'s entry now (eviction would get to it anyway)."""
    with _tabla:
        _quitar(doc_id)


def vaciar() -> None:
    """Empty the cache and reset the counters (tests)."""
    with _tabla:
        _entradas.clear()
        for clave in _contadores:
            _contadores[clave] = 0


def estadisticas() -> dict[str, Any]:
    """Counters and occupancy, cheap (no new route; for tests and logs)."""
    with _tabla:
        return {
            **_contadores,
            "entradas": len(_entradas),
            "bytes": sum(e.bytes for e in _entradas.values()),
            "documentos": list(_entradas),
            "limite_bytes": limite_bytes(),
            "limite_entrada_bytes": limite_entrada_bytes(),
        }
