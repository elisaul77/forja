"""La malla por piezas de una versión guardada (ADR 0048). Sin estado ni registro, para
poder ejecutarse igual en `main` y en el proceso de `aparte`."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import piece_mesh
from kernel import b123d_kernel, mesh


def construir(ruta: Path, entradas: list[dict[str, Any]] | None) -> bytes:
    if ruta.suffix.lower() == ".stl":
        info = mesh.analyze_stl_path(ruta)
        return piece_mesh.from_stl(mesh.load_stl(ruta), bbox=list(info.bbox), volume=info.volumen)
    forma = b123d_kernel.import_from_step(ruta)
    info = b123d_kernel.analyze(forma)
    return piece_mesh.from_step(forma, entradas, metadata_available=entradas is not None,
                                bbox=list(info.bbox), volume=info.volumen)
