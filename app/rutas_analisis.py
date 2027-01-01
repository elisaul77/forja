"""Read-only analysis routes of a document (A1-1, first split of `documents.py`).

`/fdm`, `/colisiones`, `/percibir`, `/medidas`, `/captura`, `/caras` and
`/caras_triangulos` moved here verbatim from the hub module `documents.py`;
their behaviour, paths, parameters and error texts are unchanged.

Pattern for every `rutas_*.py` split out of `documents.py`:

- the store stays in `documents`; moved code reads it through the module at
  call time (`documents._registry`, `documents._files`,
  `documents._revisiones`, `documents._STEP_EXTS`, ...), never
  `from documents import _registry`: tests rebind those globals with
  monkeypatch, and a copied name would keep pointing at the old object;
- the module has its own `router`, included in `app/main.py` right after
  `documents.router`;
- `tests/test_rutas_contrato.py` (route table and no shadowing) passes
  before and after without touching its snapshot.

Every STEP read here goes through `formas.cargar(doc_id, ruta)` (T2,
ADR 0038): one import per document revision, each request working on its
own copy of the shape.
"""
from __future__ import annotations

import contextlib
import tempfile
from collections.abc import Iterator
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import Response

import aparte
import assemblies
import design_state
import disposiciones
import documents
import explosion as vista_explosionada
import formas
import medidas
import naming
import notes
import parametros
import percepcion
import render
import solids
from checks import colisiones as colisiones_checks
from checks import fdm as fdm_checks
from kernel import b123d_kernel, mesh

router = APIRouter()

# ADR 0055: con piezas muy trabajadas, medir parejas exactas acapara el interprete durante minutos y con el
# se paran la conversacion, las vistas en vivo y todo lo demas. Lo que pesa se mide en otro proceso (ADR 0049).
ANALISIS_LIMITE_S = 20.0
EXACTO_LIMITE_S = 15.0
ANALISIS_APARTE_BYTES = 300 * 2**10


@contextlib.contextmanager
def _step_en(
    doc_id: str, ruta: Path, entradas: list[dict[str, Any]], pedida: str | None
) -> Iterator[tuple[Path, list[dict[str, Any]], str | None]]:
    """Como `_forma_en`, pero en un archivo STEP que otro proceso pueda leer."""
    try:
        principal = disposiciones.resolver(doc_id, ruta, pedida, False) is None
    except disposiciones.DisposicionDesconocida as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    if principal:
        yield ruta, entradas, None
        return
    shape, entradas, elegida = _forma_en(doc_id, ruta, entradas, pedida)
    with tempfile.TemporaryDirectory(prefix="analisis-") as carpeta:
        destino = Path(carpeta) / "pieza.step"
        b123d_kernel.export_to_step(shape, destino)
        yield destino, entradas, elegida


def _por_separado(tarea: str, encargo: dict[str, Any], limite_s: float = ANALISIS_LIMITE_S) -> list[dict[str, Any]]:
    """Las lineas de la tarea; si se acaba el tiempo, las que diera."""
    lineas: list[dict[str, Any]] = []
    try:
        for linea in aparte.correr(tarea, encargo, limite_s):
            lineas.append(linea)
    except aparte.Agotado:
        pass
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail="no se pudo analizar esta pieza; vuelve a intentarlo") from exc
    if not lineas:
        raise HTTPException(status_code=503, detail=(
            "esta pieza es demasiado compleja para medirla entera: pide menos piezas (solidos=[...]) o usa captura"))
    return lineas


def _forma_en(
    doc_id: str, ruta: Path, entradas: list[dict[str, Any]], pedida: str | None, para_imprimir: bool = False
) -> tuple[Any, list[dict[str, Any]], str | None]:
    """``(shape, entradas, disposicion)`` in the arrangement asked for (ADR-0043);
    ``None`` is the main one, and print checks default to the plate."""
    try:
        elegida = disposiciones.resolver(doc_id, ruta, pedida, para_imprimir)
        shape = formas.cargar(doc_id, ruta)
        if elegida is None:
            return shape, entradas, None
        return (*disposiciones.forma(doc_id, ruta, elegida, shape, entradas), elegida)
    except disposiciones.DisposicionDesconocida as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.get("/documentos/{doc_id}/fdm")
def verificar_fdm_documento(
    doc_id: str,
    boquilla: float = Query(default=fdm_checks.BOQUILLA_POR_DEFECTO, gt=0.05, le=3.0),
    cama: str = Query(default="220x220x250"),
    angulo_max: float = Query(default=fdm_checks.ANGULO_MAX_POR_DEFECTO, ge=0.0, le=89.0),
    disposicion: str | None = Query(default=None, max_length=solids.NOMBRE_MAX_LEN),
    muestras: int = Query(default=1500, ge=50, le=1500),
) -> dict[str, Any]:
    """FDM printability check (Phase 5C) per named solid: bed fit,
    overhangs, thin walls, first-layer contact, sub-nozzle features — only
    problems. Read-only, token-free like `/colisiones`. See
    `app/checks/fdm.py`; backs the MCP `check_fdm` tool."""
    try:
        dims_cama = fdm_checks.parsear_cama(cama)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    registro = documents._registry.get(doc_id)
    if registro is None:
        raise HTTPException(status_code=404, detail="documento no encontrado")
    ruta = documents._files.get(doc_id)
    if ruta is None or not ruta.exists():
        raise HTTPException(status_code=404, detail="archivo del documento no encontrado")
    if ruta.suffix.lower() not in documents._STEP_EXTS:
        import design_analysis, design_geometry
        with parametros.bloqueo(doc_id):
            state = design_state.load(doc_id)
            parts = {n: m for n, m in design_geometry.objects(doc_id).items()
                     if state.parts.get(n, design_state.PartRole()).role == "design"}
            return design_analysis.print_check(parts, boquilla, dims_cama, angulo_max, state.print_rotations)
    entradas = solids.cargar(doc_id)
    if not entradas:
        raise HTTPException(
            status_code=400, detail="este documento no tiene desglose de solidos (solidos.json ausente)"
        )
    shape, entradas, elegida = _forma_en(doc_id, ruta, entradas, disposicion, para_imprimir=True)
    try:
        resultado = fdm_checks.verificar(
            shape, entradas, boquilla=boquilla, cama=dims_cama, angulo_max=angulo_max, muestras=muestras
        )
        return {**resultado, "disposicion": elegida} if elegida else resultado
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/documentos/{doc_id}/colisiones")
def verificar_colisiones_documento(
    doc_id: str,
    tolerancia_mm3: float = Query(default=colisiones_checks.TOLERANCIA_MM3_POR_DEFECTO, ge=0.0),
    disposicion: str | None = Query(default=None, max_length=solids.NOMBRE_MAX_LEN),
) -> dict[str, Any]:
    """Pairwise collision / split-piece / floating-piece check over a STEP
    document's named solids (Phase 5B, feedback item 2). Backs the MCP
    `check_colisiones` tool — see `app/checks/colisiones.py` for the full
    contract (only lists problems; `ok: true` when everything is empty).

    Only available for STEP/script documents with a named-solid breakdown; a
    mesh-only (STL) document, or a STEP document that somehow lacks
    `solidos.json`, gets a clear 400 instead.
    """
    registro = documents._registry.get(doc_id)
    if registro is None:
        raise HTTPException(status_code=404, detail="documento no encontrado")
    ruta = documents._files.get(doc_id)
    if ruta is None or not ruta.exists():
        raise HTTPException(status_code=404, detail="archivo del documento no encontrado")
    if ruta.suffix.lower() not in documents._STEP_EXTS:
        raise HTTPException(
            status_code=400,
            detail="check_colisiones solo esta disponible para documentos STEP/script (no malla STL)",
        )
    entradas = solids.cargar(doc_id)
    if not entradas:
        raise HTTPException(
            status_code=400,
            detail="este documento no tiene desglose de solidos (solidos.json ausente)",
        )

    if ruta.stat().st_size >= ANALISIS_APARTE_BYTES:
        with _step_en(doc_id, ruta, entradas, disposicion) as (donde, entradas, elegida):
            encargo = {"ruta": str(donde), "entradas": entradas, "tolerancia_mm3": tolerancia_mm3}
            lineas = _por_separado("colisiones", encargo, EXACTO_LIMITE_S)
            faltan = lineas[0]["candidatos"][len(lineas) - 1:]
            if faltan:  # lo que no dio tiempo a medir exacto, con sus triangulos
                with contextlib.suppress(HTTPException):
                    lineas += _por_separado("colisiones_malla", {**encargo, "pares": faltan})
            resultado = colisiones_checks.resumir(lineas)
    else:
        shape, entradas, elegida = _forma_en(doc_id, ruta, entradas, disposicion)
        resultado = colisiones_checks.verificar(shape, entradas, tolerancia_mm3=tolerancia_mm3)
    return {**resultado, "disposicion": elegida} if elegida else resultado


@router.get("/documentos/{doc_id}/percibir")
def percibir_documento(
    doc_id: str,
    capas: str = Query(default="contactos"),
    cortes_z: list[float] | None = Query(default=None),
    eje: str = Query(default="z"),
    resolucion: int = Query(
        default=40, ge=percepcion.RESOLUCION_MIN, le=percepcion.RESOLUCION_MAX
    ),
    solidos: list[str] | None = Query(default=None),
    proximidad_mm: float = Query(
        default=percepcion.PROXIMIDAD_MM_POR_DEFECTO, ge=0.0, le=percepcion.PROXIMIDAD_MM_MAX
    ),
    disposicion: str | None = Query(default=None, max_length=solids.NOMBRE_MAX_LEN),
) -> dict[str, Any]:
    """Spatial perception as compact TEXT (Phase 5E) — measured relations
    (contacts/supports/clearances/cross-sections), not a picture. Read-only,
    token-free like `/colisiones`. See `app/percepcion.py` for the full
    layer contract; backs the MCP `percibir` tool.

    `capas` is a comma-separated subset of `contactos` (default),
    `cortes`, `huecos` (stub, not implemented this phase). Only available
    for STEP/script documents with a named-solid breakdown; a mesh-only
    (STL) document, or a STEP document that somehow lacks `solidos.json`,
    gets a clear 400 instead (same restriction as `check_colisiones`, and
    for the same reason: `contactos`/`cortes` both need actual named
    build123d solids, not just a triangle mesh).

    Input bounds (5E fix-review): at most `percepcion.CORTES_MAX` values in
    `cortes_z` and `proximidad_mm` <= `percepcion.PROXIMIDAD_MM_MAX` — 422
    above either, before any geometry is loaded.
    """
    if cortes_z is not None and len(cortes_z) > percepcion.CORTES_MAX:
        raise HTTPException(
            status_code=422,
            detail=(
                f"'cortes_z' admite como maximo {percepcion.CORTES_MAX} valores "
                f"({len(cortes_z)} recibidos)"
            ),
        )
    registro = documents._registry.get(doc_id)
    if registro is None:
        raise HTTPException(status_code=404, detail="documento no encontrado")
    ruta = documents._files.get(doc_id)
    if ruta is None or not ruta.exists():
        raise HTTPException(status_code=404, detail="archivo del documento no encontrado")
    if ruta.suffix.lower() not in documents._STEP_EXTS:
        raise HTTPException(
            status_code=400,
            detail="percibir solo esta disponible para documentos STEP/script (no malla STL)",
        )
    entradas = solids.cargar(doc_id)
    if not entradas:
        raise HTTPException(
            status_code=400,
            detail="este documento no tiene desglose de solidos (solidos.json ausente)",
        )

    opciones = {
        "capas": capas, "cortes_z": cortes_z, "eje": eje, "resolucion": resolucion,
        "solidos_filtro": solidos, "proximidad_mm": proximidad_mm,
    }
    if ruta.stat().st_size >= ANALISIS_APARTE_BYTES:
        with _step_en(doc_id, ruta, entradas, disposicion) as (donde, entradas, _elegida):
            [linea] = _por_separado("percibir", {"ruta": str(donde), "entradas": entradas, "opciones": opciones})
        if "rechazo" in linea:
            raise HTTPException(status_code=400, detail=linea["rechazo"])
        texto, nombres_inciertos = linea["texto"], linea["inciertos"]
    else:
        shape, entradas, _elegida = _forma_en(doc_id, ruta, entradas, disposicion)
        try:
            texto, nombres_inciertos = percepcion.percibir_texto(shape, entradas, **opciones)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    salida: dict[str, Any] = {"texto": texto, "tokens_aprox": max(1, round(len(texto) / 4))}
    if nombres_inciertos:
        salida["nombres_inciertos"] = True
    return salida


def _medir(doc_id: str, revision: str | None, ruta, entradas, calcular):
    try:
        return medidas.obtener(
            doc_id, revision, lambda: (formas.cargar(doc_id, ruta), entradas),
            lambda: documents._revisiones.get(doc_id), calcular,
        )
    except medidas.RevisionCambiada as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except medidas.SinTiempo as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/documentos/{doc_id}/medidas")
def medidas_documento(
    doc_id: str,
    response: Response,
    top: int = Query(default=medidas.TOP_PARES, ge=1, le=medidas.TOP_MAX),
) -> dict[str, Any]:
    """Live measures (Phase 21): the closest named-solid pairs of the
    document as ``{revision, solidos, pares, total_pares, ocultos, completo,
    calculos, tope_calculos, choques, errores, nombres_inciertos,
    parametros}``. Each pair is ``{a, b, estado, distancia_mm}`` with `estado`
    in ``choque`` / ``contacto`` / ``holgura`` (a choque adds ``volumen_mm3``).
    Read-only and token-free like `/percibir`; backs the viewer's "Medidas"
    panel. See `app/medidas.py` for the bounds and the revision contract.

    Only STEP/script documents with a named-solid breakdown; a mesh (STL)
    document gets a 400. The one input is `top` (1 to `medidas.TOP_MAX`).
    The reply carries the same revision as the `X-Forja-Revision` header;
    a document changed mid-computation answers 409.
    """
    if not notes._doc_id_valido(doc_id) or doc_id not in documents._registry:
        raise HTTPException(status_code=404, detail="documento no encontrado")
    ruta = documents._files.get(doc_id)
    if ruta is None or not ruta.exists():
        raise HTTPException(status_code=404, detail="archivo del documento no encontrado")
    if ruta.suffix.lower() not in documents._STEP_EXTS:
        raise HTTPException(
            status_code=400,
            detail="medidas solo esta disponible para documentos STEP/script (no malla STL)",
        )
    # Same per-document lock as parametros/notes writers: a parameter rebuild
    # cannot interleave with this read of the same STEP and sidecar files. A big
    # document is measured outside it (ADR 0049): what guards that read is the
    # revision, compared again at the end.
    with parametros.bloqueo(doc_id):
        revision = documents._revisiones.get(doc_id)
        entradas = solids.cargar(doc_id)
        if not entradas:
            raise HTTPException(
                status_code=400,
                detail="este documento no tiene desglose de solidos (solidos.json ausente)",
            )
        valores = parametros.cargar(doc_id)["valores"]
        grande = aparte.pesa(ruta.stat().st_size)
        if not grande:
            datos, desde_cache = _medir(doc_id, revision, ruta, entradas, None)
    if grande:
        with medidas.turno(doc_id):
            datos, desde_cache = _medir(
                doc_id, revision, ruta, entradas, lambda: medidas.calcular_aparte(str(ruta), entradas))

    response.headers["X-Forja-Revision"] = revision or ""
    response.headers["X-Forja-Cache"] = "hit" if desde_cache else "miss"
    response.headers["Cache-Control"] = "no-store"
    return {**medidas.presentar(datos, top), "revision": revision, "parametros": valores}


_CAPTURA_LADO_MIN = 100
_CAPTURA_LADO_MAX = 2000


@router.get("/documentos/{doc_id}/captura")
def capturar_documento(
    doc_id: str,
    azimut: float = Query(default=45.0),
    elevacion: float = Query(default=25.0),
    ancho: int = Query(default=512, ge=_CAPTURA_LADO_MIN, le=_CAPTURA_LADO_MAX),
    alto: int = Query(default=512, ge=_CAPTURA_LADO_MIN, le=_CAPTURA_LADO_MAX),
    colores_por_solido: bool = Query(default=True),
    solidos: list[str] | None = Query(default=None),
    explosion: float = Query(default=0.0),
    foco: str | None = Query(default=None, max_length=120),
    radio: float | None = Query(default=None),
    disposicion: str | None = Query(default=None, max_length=solids.NOMBRE_MAX_LEN),
) -> Response:
    """Headless PNG render of a document (Phase 5B, feedback item 1) — see
    `app/render.py` for the full rendering recipe. Backs the MCP `captura`
    tool, which replaces the Phase 3 stub.

    `solidos` (repeated query param), when given, renders only those named
    solids — the cheap way to "see the interior" of an assembly (e.g. omit
    the house shell's name to look inside it). The one-line caption is
    echoed back in the `X-Forja-Captura` response header (ASCII-only) so an
    HTTP caller gets it without parsing PNG bytes.

    `explosion` (F19, ADR-0027): 0 a 1, vista explosionada de display. Solo
    documentos STEP con piezas con nombre; no toca la geometría guardada.
    `explosion=0` no cambia nada del render.

    `foco=x,y,z` y `radio` (F20, ADR-0028): encuadre centrado en ese punto, con
    radio en mm (entre 0,5 y 5 veces la diagonal). Van juntos; sin ellos el
    render es el de siempre.
    """
    try:
        factor_explosion = vista_explosionada.validar_factor(explosion)
        foco_xyz = render.parsear_foco(foco) if foco is not None else None
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    registro = documents._registry.get(doc_id)
    if registro is None:
        raise HTTPException(status_code=404, detail="documento no encontrado")
    ruta = documents._files.get(doc_id)
    if ruta is None or not ruta.exists():
        raise HTTPException(status_code=404, detail="archivo del documento no encontrado")

    ext = ruta.suffix.lower()
    if factor_explosion > 0 and ext not in documents._STEP_EXTS:
        raise HTTPException(
            status_code=400,
            detail="la vista explosionada requiere un documento STEP con piezas con nombre",
        )
    entradas = solids.cargar(doc_id) if ext in documents._STEP_EXTS else None
    if ext in documents._STEP_EXTS and not entradas:
        raise HTTPException(
            status_code=400,
            detail="este documento no tiene desglose de solidos (solidos.json ausente)",
        )

    desplazamientos = None
    elegida = None
    if disposicion and ext not in documents._STEP_EXTS:
        raise HTTPException(status_code=404, detail=f"el documento no tiene la disposición '{disposicion}'")
    try:
        if ext in documents._STEP_EXTS:
            shape, entradas, elegida = _forma_en(doc_id, ruta, entradas, disposicion)
            grupos, colores, nombres_inciertos = render.grupos_desde_shape(shape, entradas, solidos)
            if factor_explosion > 0:
                if nombres_inciertos:
                    raise ValueError("no se pudo identificar cada pieza; la vista explosionada no se aplica")
                articulaciones = (assemblies.load(doc_id) or {}).get("articulaciones")
                desplazamientos = vista_explosionada.desplazamientos(
                    vista_explosionada.cajas_desde_entradas(entradas), articulaciones, factor_explosion)
        else:
            malla = mesh.load_stl(ruta)
            grupos, colores, nombres_inciertos = render.grupo_desde_malla(malla, solidos)
        png_bytes, caption = render.renderizar_png(
            grupos,
            colores,
            azimut=azimut,
            elevacion=elevacion,
            ancho=ancho,
            alto=alto,
            colores_por_solido=colores_por_solido,
            desplazamientos=desplazamientos,
            foco=foco_xyz,
            radio=radio,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    if nombres_inciertos:
        # Phase 5B fix-review: `solidos_por_indice` fell back to flat
        # `solido_N` naming (couldn't confidently match stored names to
        # this reimport's geometry) — the legend above is that fallback,
        # never a silently mislabeled piece.
        caption += " (nombres inciertos)"
    if factor_explosion > 0:
        caption += f" - explosion {round(factor_explosion * 100)} %"
    if elegida:
        caption += " - disposicion " + elegida.encode("ascii", "replace").decode()

    return Response(content=png_bytes, media_type="image/png", headers={"X-Forja-Captura": caption})


@router.get("/documentos/{doc_id}/caras")
def obtener_caras(doc_id: str) -> list[dict[str, Any]]:
    """Compact per-face list ``[{id, tipo, centroide, normal, area}]``
    (Phase 4 stable naming, `app/naming.py`). List position ``i`` is the
    same face `/documentos/{id}/caras_triangulos`'s value ``i`` (a triangle
    index into `/documentos/{id}/malla`) points back at. Only STEP (B-rep)
    documents have faces; a pure-mesh STL document has none (400)."""
    ruta = documents._ruta_step_o_404(doc_id)
    shape = formas.cargar(doc_id, ruta)
    return [
        {
            "id": fp.id,
            "tipo": fp.subtipo,
            "centroide": list(fp.centroide),
            "normal": list(fp.direccion),
            "area": fp.medida,
        }
        for fp in naming.caras(shape)
    ]


_cache_caras_triangulos: dict[str, tuple[tuple[str, int], bytes]] = {}


@router.get("/documentos/{doc_id}/caras_triangulos")
def obtener_caras_triangulos(doc_id: str) -> Response:
    """Binary little-endian ``uint32`` array, one entry per triangle of
    `/documentos/{id}/malla`'s STL, each entry a position in
    `/documentos/{id}/caras`'s list. Lets the web viewer turn a three.js
    raycast triangle hit into a stable face id without shipping any raw
    geometry over JSON."""
    ruta = documents._ruta_step_o_404(doc_id)
    # Tessellating a big assembly takes ~30 s; the viewer asks again on every
    # note click, so cache per document revision (the STEP is immutable per
    # revision) and keep only the latest one per document.
    clave = (documents._revisiones.get(doc_id, ""), ruta.stat().st_mtime_ns)
    guardado = _cache_caras_triangulos.get(doc_id)
    if guardado is not None and guardado[0] == clave:
        return Response(content=guardado[1], media_type="application/octet-stream")
    shape = formas.cargar(doc_id, ruta)
    # Tolerant so it stays aligned with /malla for invalid STEP previews.
    _tri_mesh, indices, _omitidas = mesh.tessellate_to_trimesh_con_caras_tolerante(shape, vista=True)
    datos = indices.tobytes()
    _cache_caras_triangulos[doc_id] = (clave, datos)
    return Response(content=datos, media_type="application/octet-stream")
