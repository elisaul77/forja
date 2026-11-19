"""Editar una malla (STL) desde un script build123d.

Un STL no tiene caras ni cotas: se edita combinándolo con geometría nueva.
El script recibe estas funciones ya inyectadas (`sandbox/bootstrap.py`):

- `referencia()`: la malla de partida (el STL del documento o el de
  `referencia_id`), como `trimesh.Trimesh`;
- `unir(a, b, ...)`, `restar(base, h1, ...)`, `intersecar(a, b, ...)`: booleanas
  exactas (manifold) que aceptan mallas y formas build123d mezcladas;
- `a_malla(forma)`: una forma build123d como malla cerrada.

Si `resultado` es una malla, el documento resultante es un STL.

Mallas imperfectas: las partes sanas se cortan (los agujeros pequeños se
tapan); las partes rotas se devuelven intactas y solo dan error si una
herramienta las toca (`descomponer`).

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


INTACTAS = "forja_intactas"  # metadata: partes rotas que viajan sin tocar hasta exportar
_TAPA_MAXIMA = 0.10  # un agujero se tapa solo si la tapa es pequeña frente a la parte


def _solido_directo(malla: trimesh.Trimesh) -> Any:
    """`malla` como sólido del motor de booleanas, o `None`. Es el motor quien
    decide si sirve: acepta varias cáscaras cerradas que se tocan (un STL de
    varias piezas), que `Trimesh.is_volume` da por malas."""
    import manifold3d

    for intento in (0, 1):
        if len(malla.faces) < 4 or len(malla.vertices) < 4 or float(np.min(malla.extents)) < 1e-3:
            return None  # vacía o plana: sin volumen posible (y el motor se cae con mallas degeneradas)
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
    return None


def _tapar(parte: trimesh.Trimesh) -> trimesh.Trimesh | None:
    """Cierra los agujeros pequeños de `parte` con un abanico por lazo de borde.
    `None` si algún lazo no es simple o las tapas serían grandes (una lámina
    abierta no es un sólido con un agujero)."""
    aristas = parte.edges
    _, inverso, cuenta = np.unique(np.sort(aristas, axis=1), axis=0, return_inverse=True, return_counts=True)
    borde = aristas[cuenta[inverso.ravel()] == 1]
    if len(borde) == 0 or len(borde) > 5000:
        return None
    siguiente: dict[int, int] = {}
    for a, c in borde:
        if int(c) in siguiente:
            return None  # dos lazos comparten vértice: no es un agujero limpio
        siguiente[int(c)] = int(a)
    vertices = [np.asarray(v) for v in parte.vertices]
    caras = [list(f) for f in parte.faces]
    area_tapas = 0.0
    pendientes = set(siguiente)
    while pendientes:
        inicio = actual = pendientes.pop()
        lazo = [inicio]
        while True:
            actual = siguiente.get(actual)
            if actual is None:
                return None
            if actual == inicio:
                break
            if actual not in pendientes:
                return None
            pendientes.discard(actual)
            lazo.append(actual)
        if len(lazo) < 3:
            return None
        puntos = np.array([vertices[i] for i in lazo])
        centro = puntos.mean(axis=0)
        k = len(vertices)
        vertices.append(centro)
        for n, i in enumerate(lazo):
            otro = lazo[(n + 1) % len(lazo)]
            caras.append([i, otro, k])
            area_tapas += 0.5 * float(np.linalg.norm(np.cross(vertices[i] - centro, vertices[otro] - centro)))
    if area_tapas > _TAPA_MAXIMA * float(parte.area):
        return None
    return trimesh.Trimesh(np.array(vertices), np.array(caras), process=True)


def descomponer(malla: trimesh.Trimesh) -> tuple[Any, list[trimesh.Trimesh]]:
    """`(sólido, partes_rotas)`: lo que el motor puede cortar y lo que no. Un
    STL descargado suele traer alguna parte abierta; en vez de rechazarlo
    entero, las partes sanas (tapando agujeros pequeños) forman el sólido y las
    rotas se conservan tal cual mientras ninguna herramienta las toque."""
    import manifold3d

    rotas = list(malla.metadata.get(INTACTAS) or []) if isinstance(malla.metadata, dict) else []
    directo = _solido_directo(malla)
    if directo is not None:
        return directo, rotas
    componentes = trimesh.graph.connected_components(
        malla.face_adjacency, nodes=np.arange(len(malla.faces)), min_len=1, engine="scipy"
    )
    sanos = []
    for indices in componentes:
        parte = malla.submesh([indices], append=True, repair=False)
        if float(parte.extents.max()) < 0.02 or float(parte.area) < 1e-4:
            continue  # triángulos sueltos sin tamaño
        solido = _solido_directo(parte)
        if solido is None and len(parte.faces) >= 4:
            tapada = _tapar(parte)
            solido = _solido_directo(tapada) if tapada is not None else None
        if solido is None:
            rotas.append(parte)
        else:
            sanos.append(solido)
    if not sanos:
        return None, rotas
    return (sanos[0] if len(sanos) == 1 else manifold3d.Manifold.batch_boolean(sanos, manifold3d.OpType.Add)), rotas


def _caja_de(parte: trimesh.Trimesh) -> list[list[float]]:
    return [[round(float(v), 1) for v in parte.bounds[0]], [round(float(v), 1) for v in parte.bounds[1]]]


def _se_tocan(parte: trimesh.Trimesh, solido: Any) -> bool:
    caja = solido.bounding_box()  # (minx, miny, minz, maxx, maxy, maxz)
    return bool(np.all(parte.bounds[0] <= np.asarray(caja[3:])) and np.all(parte.bounds[1] >= np.asarray(caja[:3])))


def _booleana(nombre: str, piezas: tuple[Any, ...]) -> trimesh.Trimesh:
    if len(piezas) < 2:
        raise ValueError(f"{nombre} necesita al menos dos piezas")
    solidos, intactas = [], []
    for i, pieza in enumerate(piezas):
        papel = "la primera pieza" if i == 0 else f"la pieza {i + 1}"
        solido, rotas = descomponer(a_malla(pieza))
        if solido is None:
            raise ValueError(
                f"{papel} no es un volumen cerrado (malla abierta o con aristas compartidas por más de dos caras): "
                "repárala antes (preparar_candidato con el rasgo de reparar malla) o usa otra referencia"
            )
        if rotas and nombre == "intersecar":
            raise ValueError(f"{papel} tiene {len(rotas)} partes rotas: intersecar necesita la malla entera sana")
        solidos.append(solido)
        intactas.append(rotas)
    for i, rotas in enumerate(intactas):
        for parte in rotas:
            if any(_se_tocan(parte, otro) for j, otro in enumerate(solidos) if j != i):
                raise ValueError(
                    f"la operación toca una parte rota de la malla (caja {_caja_de(parte)}): esa zona no se puede "
                    "unir ni cortar hasta repararla; aparta la herramienta o repara la malla"
                )
    resultado = solidos[0]
    for otro in solidos[1:]:
        resultado = {"unir": resultado + otro, "restar": resultado - otro, "intersecar": resultado ^ otro}[nombre]
    if resultado.is_empty():
        raise ValueError(f"{nombre} dejó la pieza vacía: las piezas no se tocan o la resta se lo llevó todo")
    crudo = resultado.to_mesh()
    malla = trimesh.Trimesh(vertices=np.asarray(crudo.vert_properties, dtype=np.float64)[:, :3],
                            faces=np.asarray(crudo.tri_verts), process=False)
    todas = [parte for rotas in intactas for parte in rotas]
    if todas:
        malla.metadata[INTACTAS] = todas
    return malla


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
    intactas = malla.metadata.get(INTACTAS) if isinstance(malla.metadata, dict) else None
    if intactas:  # las partes rotas del original vuelven tal cual
        malla = trimesh.util.concatenate([malla, *intactas])
    Path(destino).write_bytes(malla.export(file_type="stl"))
