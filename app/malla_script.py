"""Editar una malla (STL) desde un script build123d.

Un STL no tiene caras ni cotas: se edita combinándolo con geometría nueva.
El script recibe estas funciones ya inyectadas (`sandbox/bootstrap.py`):

- `referencia()`: la malla de partida (el STL del documento o el de
  `referencia_id`), como `trimesh.Trimesh`;
- `unir(a, b, ...)`, `restar(base, h1, ...)`, `intersecar(a, b, ...)`: booleanas
  exactas (manifold) que aceptan mallas y formas build123d mezcladas;
- `a_malla(forma)`: una forma build123d como malla cerrada.

Si `resultado` es una malla, el documento resultante es un STL.

Funciones puras (probadas en `tests/test_stl_editable.py`).
"""
from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np
import trimesh

MAX_CARAS = 500_000  # igual que design_geometry.MAX_FACES


def cargar_referencia(ruta: Path) -> trimesh.Trimesh:
    if not Path(ruta).is_file():
        raise RuntimeError(
            "no hay malla de referencia: ejecuta el script sobre un documento STL "
            "(documento_id) o pasa referencia_id"
        )
    malla = trimesh.load(str(ruta), file_type="stl", force="mesh")
    if len(malla.faces) == 0:
        raise RuntimeError("la malla de referencia está vacía")
    return malla


def a_malla(pieza: Any, tolerancia: float | None = None) -> trimesh.Trimesh:
    """`pieza` como malla: una malla se devuelve tal cual; una forma build123d
    (o un `BuildPart`) se tesela cerrada; una lista o dict se une."""
    if isinstance(pieza, trimesh.Trimesh):
        return pieza
    if isinstance(pieza, dict):
        pieza = list(pieza.values())
    if isinstance(pieza, (list, tuple)):
        if not pieza:
            raise ValueError("lista de piezas vacía")
        return unir(*pieza) if len(pieza) > 1 else a_malla(pieza[0], tolerancia)
    if not hasattr(pieza, "wrapped") and hasattr(pieza, "part"):
        pieza = pieza.part  # BuildPart
    if not hasattr(pieza, "wrapped"):
        raise TypeError(f"no sé convertir {type(pieza).__name__} en malla (usa una forma build123d o una malla)")
    from kernel import mesh as kernel_mesh

    return kernel_mesh.tessellate_para_exportar(pieza, tolerancia)


def _manifold(pieza: Any, papel: str) -> Any:
    """`pieza` como sólido del motor de booleanas. Es el motor quien decide si la
    malla sirve: acepta varias cáscaras cerradas que se tocan (un STL de varias
    piezas), que `Trimesh.is_volume` da por malas."""
    import manifold3d

    malla = a_malla(pieza)
    for intento in (0, 1):
        solido = manifold3d.Manifold(manifold3d.Mesh(
            vert_properties=np.asarray(malla.vertices, dtype=np.float32),
            tri_verts=np.asarray(malla.faces, dtype=np.uint32),
        ))
        if solido.status() == manifold3d.Error.NoError and not solido.is_empty():
            if solido.volume() < 0 and intento == 0:
                malla = malla.copy()
                malla.invert()  # todas las caras miran hacia dentro
                continue
            return solido
        if intento == 0:
            malla = malla.copy()
            malla.merge_vertices()
            malla.update_faces(malla.nondegenerate_faces())
            malla.remove_unreferenced_vertices()
    raise ValueError(
        f"{papel} no es un volumen cerrado (malla abierta o con aristas compartidas por más de dos caras): "
        "repárala antes (preparar_candidato con el rasgo de reparar malla) o usa otra referencia"
    )


def _booleana(nombre: str, piezas: tuple[Any, ...]) -> trimesh.Trimesh:
    if len(piezas) < 2:
        raise ValueError(f"{nombre} necesita al menos dos piezas")
    solidos = [_manifold(p, "la primera pieza" if i == 0 else f"la pieza {i + 1}") for i, p in enumerate(piezas)]
    resultado = solidos[0]
    for otro in solidos[1:]:
        resultado = {"unir": resultado + otro, "restar": resultado - otro, "intersecar": resultado ^ otro}[nombre]
    if resultado.is_empty():
        raise ValueError(f"{nombre} dejó la pieza vacía: las piezas no se tocan o la resta se lo llevó todo")
    crudo = resultado.to_mesh()
    return trimesh.Trimesh(vertices=np.asarray(crudo.vert_properties, dtype=np.float64)[:, :3],
                           faces=np.asarray(crudo.tri_verts), process=False)


def unir(*piezas: Any) -> trimesh.Trimesh:
    return _booleana("unir", piezas)


def restar(base: Any, *herramientas: Any) -> trimesh.Trimesh:
    return _booleana("restar", (base, *herramientas))


def intersecar(*piezas: Any) -> trimesh.Trimesh:
    return _booleana("intersecar", piezas)


def exportar(malla: trimesh.Trimesh, destino: Path) -> None:
    if len(malla.faces) == 0:
        raise ValueError("el resultado no tiene triángulos")
    if len(malla.faces) > MAX_CARAS:
        raise ValueError(f"el resultado tiene {len(malla.faces)} triángulos; el máximo es {MAX_CARAS}")
    Path(destino).write_bytes(malla.export(file_type="stl"))
