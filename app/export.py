"""Per-solid export with dedup for identical geometry (Phase 5B, feedback
item 6): one file per named piece, but geometrically-identical pieces
(placement-invariant, e.g. 4 chairs built from the same function at
different positions/rotations) collapse into ONE file, with the response
mapping that file to every name it represents.

3MF (Phase 5C) is the exception: `exportar_3mf_documento` writes ONE
package with one named object per piece (what a slicer wants), written by
hand (`escribir_3mf`) since trimesh's 3MF exporter needs `networkx`.

Filenames are built ONLY from solid names, which `solids.validar_nombres`
already restricts to a safe character set (no slashes/dots/spaces) — this
module additionally confines every candidate filename to the target
directory via a ``realpath`` check (defense in depth; the Phase 5A review
specifically flagged per-solid export filenames as a path-injection
surface).
"""
from __future__ import annotations

import io
import zipfile
from pathlib import Path
from typing import Any
from xml.sax.saxutils import quoteattr

import trimesh

import planos
import solids
import mesh_parts
from kernel import b123d_kernel
from kernel import mesh as kernel_mesh

# Rounding used to build the placement-invariant dedup signature: volume and
# surface area are exact geometric invariants; sorted bounding-box extents
# are invariant under axis-aligned rotations (any multiple of 90 degrees, the
# common case for furniture placed in a scene) but NOT under an arbitrary
# rotation, which would genuinely change the AABB — an acceptable limit for
# a cheap signature (see `docs/feedback-casa-munecas-2026-09-27.md`, item 6:
# every duplicated piece in the real dollhouse is placed at 0/90/180/270
# degrees around Z).
_DECIMALES_FIRMA = 2

FORMATOS_SOPORTADOS = ("stl", "step", "3mf")


_NS_3MF_CORE = "http://schemas.microsoft.com/3dmanufacturing/core/2015/02"
_TIPO_REL_3MF = "http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"
_CONTENT_TYPES_3MF = (
    '<?xml version="1.0" encoding="UTF-8"?>\n'
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>'
    "</Types>"
)
_CONTENT_TYPES_3MF_CON_CONFIG = _CONTENT_TYPES_3MF.replace(
    "</Types>", '<Default Extension="config" ContentType="text/xml"/></Types>'
)
_RELS_3MF = (
    '<?xml version="1.0" encoding="UTF-8"?>\n'
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    f'<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="{_TIPO_REL_3MF}"/>'
    "</Relationships>"
)
_TOPE_OBJETOS_RESPUESTA = 30


_COLOR_SIN_MATERIAL = "#A8A29E"
RUTA_MODEL_SETTINGS = "Metadata/model_settings.config"


def _model_settings(
    objetos: list[tuple[str, trimesh.Trimesh]], materiales: dict[str, dict[str, Any]]
) -> str:
    """OrcaSlicer/Bambu Studio per-object settings (fdm-D): one
    ``<object id>`` per model object with its ``name`` and, when assigned,
    ``extruder`` (1-based filament slot). Object-level only -- no ``<part>``
    entries, so a loader never has to match sub-volumes it doesn't have.
    Slicers that don't know this file ignore it."""
    lineas = ['<?xml version="1.0" encoding="UTF-8"?>\n<config>']
    for i, (nombre, _malla) in enumerate(objetos, start=1):
        lineas.append(f'  <object id="{i}">')
        lineas.append(f'    <metadata key="name" value={quoteattr(nombre)}/>')
        entrada = materiales.get(nombre) or {}
        if "extrusor" in entrada:
            lineas.append(f'    <metadata key="extruder" value="{int(entrada["extrusor"])}"/>')
        if "material" in entrada:
            lineas.append(f'    <metadata key="forja_material" value={quoteattr(entrada["material"])}/>')
        lineas.append("  </object>")
    lineas.append("</config>")
    return "\n".join(lineas)


def _entrada_zip(nombre: str) -> zipfile.ZipInfo:
    """Member metadata that `writestr(str)` sets (deflate, mode 0600), but with the
    fixed ZIP epoch instead of the wall clock: the same package bytes at any time."""
    info = zipfile.ZipInfo(nombre, date_time=(1980, 1, 1, 0, 0, 0))
    info.compress_type = zipfile.ZIP_DEFLATED
    info.external_attr = 0o600 << 16
    return info


def bytes_3mf(
    objetos: list[tuple[str, trimesh.Trimesh]],
    materiales: dict[str, dict[str, Any]] | None = None,
) -> bytes:
    """Build a 3MF package by hand, in memory (Phase 5C, no new dependency: trimesh's
    own 3MF exporter needs `networkx`, which is not in this image).

    One ``<object type="model" name="...">`` per entry -- the ``name``
    attribute is what OrcaSlicer/PrusaSlicer/Bambu show as the object name
    -- each with its own mesh (vertices merged, so slicers see a closed
    manifold), all placed by one ``<build><item>`` each in their original
    world coordinates (an assembly keeps its layout; the slicer can still
    arrange/split). Units: millimetre. Package parts: ``[Content_Types].xml``,
    ``_rels/.rels`` and ``3D/3dmodel.model``.

    ``materiales`` (fdm-D, optional ``{nombre: {material?, color?,
    extrusor?}}``): pieces with an entry get (a) a core-spec
    ``<basematerials>`` base (``name`` + ``displaycolor``) referenced by the
    object's ``pid``/``pindex`` -- the standard way any 3MF reader shows a
    colour -- and (b) ``Metadata/model_settings.config`` with the object's
    ``extruder``, the per-object setting OrcaSlicer/Bambu read. Without
    materials the package is byte-for-byte what it was before.
    """
    materiales = {n: m for n, m in (materiales or {}).items() if any(n == o[0] for o in objetos)}
    partes: list[str] = [
        '<?xml version="1.0" encoding="UTF-8"?>\n',
        f'<model unit="millimeter" xml:lang="en-US" xmlns="{_NS_3MF_CORE}">',
        "<resources>",
    ]
    id_materiales = len(objetos) + 1
    indice_base: dict[tuple[str, str], int] = {}
    if materiales:
        bases: list[str] = []
        for nombre, _malla in objetos:
            entrada = materiales.get(nombre)
            if not entrada:
                continue
            etiqueta = entrada.get("material") or (
                f"Extrusor {entrada['extrusor']}" if "extrusor" in entrada else nombre
            )
            clave = (etiqueta, entrada.get("color", _COLOR_SIN_MATERIAL))
            if clave not in indice_base:
                indice_base[clave] = len(bases)
                bases.append(f'<base name={quoteattr(clave[0])} displaycolor="{clave[1]}FF"/>')
        partes.append(f'<basematerials id="{id_materiales}">{"".join(bases)}</basematerials>')
    for i, (nombre, malla) in enumerate(objetos, start=1):
        malla = malla.copy()
        malla.merge_vertices()
        # Merging can collapse a sliver triangle onto a repeated vertex
        # index (v1 == v2); slicers reject those, so drop them (fix-review).
        malla.update_faces(malla.nondegenerate_faces())
        malla.remove_unreferenced_vertices()
        entrada = materiales.get(nombre)
        prop = ""
        if entrada:
            etiqueta = entrada.get("material") or (
                f"Extrusor {entrada['extrusor']}" if "extrusor" in entrada else nombre
            )
            pindex = indice_base[(etiqueta, entrada.get("color", _COLOR_SIN_MATERIAL))]
            prop = f' pid="{id_materiales}" pindex="{pindex}"'
        partes.append(f'<object id="{i}" name={quoteattr(nombre)}{prop} type="model"><mesh><vertices>')
        partes.extend(
            f'<vertex x="{x:.6f}" y="{y:.6f}" z="{z:.6f}"/>' for x, y, z in malla.vertices.tolist()
        )
        partes.append("</vertices><triangles>")
        partes.extend(
            f'<triangle v1="{a}" v2="{b}" v3="{c}"/>' for a, b, c in malla.faces.tolist()
        )
        partes.append("</triangles></mesh></object>")
    partes.append("</resources><build>")
    partes.extend(f'<item objectid="{i}"/>' for i in range(1, len(objetos) + 1))
    partes.append("</build></model>")

    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(
            _entrada_zip("[Content_Types].xml"),
            _CONTENT_TYPES_3MF_CON_CONFIG if materiales else _CONTENT_TYPES_3MF,
        )
        zf.writestr(_entrada_zip("_rels/.rels"), _RELS_3MF)
        zf.writestr(_entrada_zip("3D/3dmodel.model"), "".join(partes))
        if materiales:
            zf.writestr(_entrada_zip(RUTA_MODEL_SETTINGS), _model_settings(objetos, materiales))
    return buffer.getvalue()


def escribir_3mf(
    objetos: list[tuple[str, trimesh.Trimesh]],
    destino: Path,
    materiales: dict[str, dict[str, Any]] | None = None,
) -> None:
    """Write the package built by `bytes_3mf` to ``destino`` (Phase 5C)."""
    destino.write_bytes(bytes_3mf(objetos, materiales))


def objetos_3mf(
    shape: Any,
    entradas: list[dict[str, Any]] | None,
    nombre_por_defecto: str = "pieza",
    tolerancia: float | None = None,
) -> tuple[list[tuple[str, trimesh.Trimesh]], bool]:
    """The named objects of a document's 3MF: ``([(nombre, malla)], nombres_inciertos)``.
    Shared by the file export and the in-memory download so both produce
    the same object names and order. Meshes are watertight per solid
    (ADR-0016); a ready ``trimesh.Trimesh`` is passed through untouched."""
    nombres_inciertos = False
    if isinstance(shape, trimesh.Trimesh):
        objetos = mesh_parts.objects(shape, entradas, nombre_por_defecto)
    elif not entradas:
        objetos = [(nombre_por_defecto, kernel_mesh.tessellate_para_exportar(shape, tolerancia))]
    else:
        grupos, nombres_inciertos = solids.solidos_por_indice(shape, entradas)
        por_nombre: dict[str, list[trimesh.Trimesh]] = {}
        for nombre, _indice, solido, _bbox, _volumen in grupos:
            por_nombre.setdefault(nombre, []).append(
                kernel_mesh.tessellate_para_exportar(solido, tolerancia)
            )
        objetos = [
            (nombre, mallas[0] if len(mallas) == 1 else trimesh.util.concatenate(mallas))
            for nombre, mallas in por_nombre.items()
        ]
    return objetos, nombres_inciertos


def exportar_3mf_documento(
    shape: Any,
    entradas: list[dict[str, Any]] | None,
    destino: Path,
    nombre_por_defecto: str = "pieza",
    tolerancia: float | None = None,
    materiales: dict[str, dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """ONE 3MF with one named object per named piece (a piece split into
    several disconnected solids stays one object, its meshes concatenated
    -- no boolean needed for a mesh container). This is the answer for both
    ``por_solido=false`` and ``por_solido=true``: a multi-object 3MF is
    exactly what a slicer wants (per-object settings/placement), unlike
    STL/STEP where "per solid" means one file each. ``shape`` may also be a
    ready ``trimesh.Trimesh`` (STL documents) with ``entradas=None``.

    Returns ``{ruta, tamano_bytes, objetos[, objetos_mas][, nombres_inciertos]
    [, advertencia_malla_abierta]}``.
    """
    objetos, nombres_inciertos = objetos_3mf(shape, entradas, nombre_por_defecto, tolerancia)
    escribir_3mf(objetos, destino, materiales)
    nombres = [nombre for nombre, _ in objetos]
    respuesta: dict[str, Any] = {
        "ruta": str(destino),
        "tamano_bytes": destino.stat().st_size,
        "objetos": nombres[:_TOPE_OBJETOS_RESPUESTA],
    }
    if len(nombres) > _TOPE_OBJETOS_RESPUESTA:
        respuesta["objetos_mas"] = len(nombres) - _TOPE_OBJETOS_RESPUESTA
    if nombres_inciertos:
        respuesta["nombres_inciertos"] = True
    abiertas = kernel_mesh.mallas_abiertas(objetos)
    if abiertas:
        respuesta["advertencia_malla_abierta"] = advertencia_malla_abierta(abiertas)
    return respuesta


def advertencia_malla_abierta(piezas: list[str]) -> dict[str, Any]:
    """Payload of ``advertencia_malla_abierta`` in export responses (ADR-0016).
    Only built when at least one exported mesh is open."""
    return {
        "piezas": piezas,
        "mensaje": (
            f"La malla exportada de {', '.join(piezas)} tiene bordes abiertos (no es estanca); "
            "el laminador puede 'repararla' y rellenar roscas o huecos finos. "
            "Revisa el solido (check_fdm) o reexporta en STEP."
        ),
    }


def _firma(bbox: list[float], volumen: float, area: float) -> tuple:
    xmin, xmax, ymin, ymax, zmin, zmax = bbox
    dims = sorted((xmax - xmin, ymax - ymin, zmax - zmin))
    return (
        round(volumen, _DECIMALES_FIRMA),
        round(area, _DECIMALES_FIRMA),
        tuple(round(d, _DECIMALES_FIRMA) for d in dims),
    )


def _nombre_archivo_seguro(nombre: str, formato: str, directorio: Path) -> str:
    """``{nombre}.{formato}`` confined to ``directorio`` (realpath check) —
    ``nombre`` is already regex-validated by `solids.validar_nombres`
    (letters/digits/_/-/accents only, no slashes/dots/..), but this checks
    the actual resolved path anyway rather than trusting that alone."""
    archivo = f"{nombre}.{formato}"
    directorio_resuelto = directorio.resolve()
    candidato = (directorio / archivo).resolve()
    if candidato.parent != directorio_resuelto or candidato.name != archivo:
        raise ValueError(f"nombre de solido produce una ruta de archivo no segura: {nombre!r}")
    return archivo


def _escribir(solido: Any, formato: str, destino: Path, tolerancia: float | None) -> bool:
    """Write one export file. Returns True when it is a mesh that is open (ADR-0016)."""
    if formato == "step":
        b123d_kernel.export_to_step(solido, destino)
        return False
    if formato == "stl":
        tri_mesh = kernel_mesh.tessellate_para_exportar(solido, tolerancia)
        destino.write_bytes(kernel_mesh.to_stl_bytes(tri_mesh))
        return kernel_mesh.malla_abierta(tri_mesh)
    if formato == "3mf":
        tri_mesh = kernel_mesh.tessellate_para_exportar(solido, tolerancia)
        escribir_3mf([(destino.stem, tri_mesh)], destino)
        return kernel_mesh.malla_abierta(tri_mesh)
    else:
        raise ValueError(f"formato no soportado: {formato!r} (usar stl, step o 3mf)")


def exportar_por_solido(
    shape: Any,
    entradas: list[dict[str, Any]],
    formato: str,
    directorio: Path,
    tolerancia: float | None = None,
    abiertas: list[str] | None = None,
) -> tuple[dict[str, list[str]], bool]:
    """Write one file per named piece into ``directorio`` (created if
    missing), deduplicating geometrically-identical pieces. Returns
    ``({nombre_de_archivo: [nombres_de_solido, ...]}, nombres_inciertos)`` —
    a file mapped to more than one name means those names are the same
    geometry; ``nombres_inciertos`` (Phase 5B fix-review) is true when
    `solids.solidos_por_indice` couldn't confidently match the stored names
    to this reimport's geometry and fell back to flat ``solido_N`` naming —
    callers must surface that rather than silently export mislabeled files.

    A piece whose name maps to more than one disconnected solid (see
    `app/solids.py`'s "partidas"/astilla grouping) is exported as a single
    file: its fragments are unioned first, exactly like `resumen_documento`
    already treats them as one logical piece.

    ``abiertas`` (ADR-0016, optional out-param, so the tuple above stays the
    same): when given, the names of the pieces whose exported mesh is open
    are appended to it.
    """
    if formato not in FORMATOS_SOPORTADOS:
        raise ValueError(f"formato no soportado: {formato!r} (usar stl, step o 3mf)")

    grupos, nombres_inciertos = solids.solidos_por_indice(shape, entradas)
    por_nombre: dict[str, list[Any]] = {}
    orden: list[str] = []
    for nombre, _indice, solido, _bbox, _volumen in grupos:
        if nombre not in por_nombre:
            por_nombre[nombre] = []
            orden.append(nombre)
        por_nombre[nombre].append(solido)

    directorio.mkdir(parents=True, exist_ok=True)

    firma_a_archivo: dict[tuple, str] = {}
    archivo_a_nombres: dict[str, list[str]] = {}
    archivos_abiertos: set[str] = set()

    for nombre in orden:
        piezas = por_nombre[nombre]
        combinado = piezas[0]
        for extra in piezas[1:]:
            combinado = combinado + extra

        bbox_combinado = combinado.bounding_box()
        bbox = [
            bbox_combinado.min.X,
            bbox_combinado.max.X,
            bbox_combinado.min.Y,
            bbox_combinado.max.Y,
            bbox_combinado.min.Z,
            bbox_combinado.max.Z,
        ]
        firma = _firma(bbox, combinado.volume, combinado.area)

        if firma in firma_a_archivo:
            archivo = firma_a_archivo[firma]
        else:
            archivo = _nombre_archivo_seguro(nombre, formato, directorio)
            firma_a_archivo[firma] = archivo
            if _escribir(combinado, formato, directorio / archivo, tolerancia):
                archivos_abiertos.add(archivo)
        archivo_a_nombres.setdefault(archivo, []).append(nombre)
        if abiertas is not None and archivo in archivos_abiertos:
            abiertas.append(nombre)

    return archivo_a_nombres, nombres_inciertos


def exportar_plano_documento(
    fuente: Any,
    destino: Path,
    opciones: dict[str, Any],
    *,
    formato: str,
    nombre: str,
    piezas: list[str],
    revision: str | None,
    parametros: dict[str, Any],
) -> dict[str, Any]:
    """Write one drawing sheet (F22, ADR-0021) to ``destino`` and return the
    compact reply: ``{ruta, tamano_bytes, vistas, escala, papel, proyeccion,
    cotas, parametros_ligados, omitidas[, completo][, aviso][, cotas_detalle]}``.
    Never the file bytes; the descriptors are inlined only with ``detalle``."""
    plano = planos.construir(
        fuente,
        nombre=nombre,
        piezas=piezas,
        revision=revision,
        parametros=parametros,
        opciones=opciones,
    )
    destino.write_bytes(planos.escribir(plano, formato))
    return {
        "ruta": str(destino),
        "tamano_bytes": destino.stat().st_size,
        **plano.resumen(opciones["detalle"]),
    }
