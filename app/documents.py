"""In-memory document registry for uploaded STEP/STL files (Phase 1).

Uploaded files are persisted under ``DOCUMENTOS_DIR`` (bind-mounted at
``/data/documentos``) and indexed in an in-memory dict keyed by a UUID
``id``. Only bbox/volume/solid-count/validity summaries are ever returned —
never raw vertices (ADR-0001 kernel boundary).
"""
from __future__ import annotations

import contextlib
import hashlib
import json
import logging
import os
import re
import shutil
import tempfile
import threading
import unicodedata
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

import trimesh
from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ConfigDict, Field

import aparte
import cabeza_viva
import assemblies
import avisos
import auth
import origen
import cotas
import cotas_geometria
import deshacer
import disposiciones
import mallas
import materiales
import eventos
import medidas
import movimiento
import export as export_solidos
import git_store
import naming
import notes
import objeto_real
import papelera
import pistas
import parametros
import planos
import piece_mesh
import revision
import scripts_runner
import solids
import mesh_parts
import versioning
import design_state
from kernel import b123d_kernel, mesh
from sandbox import protocolo

router = APIRouter()

# Overridable via env `FORJA_DATA_DIR` (default `/data/documentos`, the real
# bind-mounted volume) so the test suite can point every bit of state
# derived from it (this dir, `.historial/`, `{doc_id}.notas.json`,
# `{doc_id}.meta.json`, `.forja_token`) at a throwaway tmp directory instead
# of polluting the user's real `documentos_data/` (see `tests/conftest.py`).
# Must be read at import time, before `DOCUMENTOS_DIR.mkdir()` below.
DOCUMENTOS_DIR = Path(os.environ.get("FORJA_DATA_DIR", "/data/documentos"))
DOCUMENTOS_DIR.mkdir(parents=True, exist_ok=True)

EXPORTADOS_DIR = DOCUMENTOS_DIR / "exportados"

# Roots an MCP `abrir_archivo`/`POST /documentos/desde_ruta` call is allowed
# to read from: the documentos storage itself (e.g. re-opening an exported
# file) and the read-only mounted sources volume (Phase 3 contract: reject
# traversal/absolute paths outside these roots).
_FUENTES_DIR = Path("/data/fuentes")
ALLOWED_READ_ROOTS = (DOCUMENTOS_DIR, _FUENTES_DIR)

_registry: dict[str, dict[str, Any]] = {}
# doc_id -> path of the stored source file (STEP or STL). Kept out of
# ``_registry`` so the public registro dict (returned by POST/GET /documentos)
# never grows extra keys beyond {id, nombre, bbox, volumen, solidos, valido}.
_files: dict[str, Path] = {}
# doc_id -> last committed geometry revision, separate from the established
# six-field registry record.
_revisiones: dict[str, str] = {}

_STEP_EXTS = (".step", ".stp")
_STL_EXTS = (".stl",)

_DEFAULT_MAX_UPLOAD_MB = "100"
_UPLOAD_CHUNK_SIZE = 1024 * 1024  # 1 MiB


def _max_upload_bytes() -> int:
    """Read the configured upload cap fresh on every call (env `FORJA_MAX_UPLOAD_MB`).

    Read at call-time rather than at import-time so tests can override it via
    ``monkeypatch.setenv`` without reloading the module.
    """
    mb = float(os.environ.get("FORJA_MAX_UPLOAD_MB", _DEFAULT_MAX_UPLOAD_MB))
    return int(mb * 1024 * 1024)


async def _read_upload_bounded(file: UploadFile, max_bytes: int) -> bytes:
    """Stream-read an upload in chunks, aborting once ``max_bytes`` is exceeded.

    Guards against a missing/forged ``Content-Length`` header: the cap is
    enforced against bytes actually read, not against the declared size.
    """
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await file.read(_UPLOAD_CHUNK_SIZE)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            raise HTTPException(status_code=413, detail="archivo demasiado grande")
        chunks.append(chunk)
    return b"".join(chunks)


def _validar_ruta_permitida(ruta_str: str) -> Path:
    """Resolve ``ruta_str`` and reject it unless it sits inside one of
    ``ALLOWED_READ_ROOTS`` (path-traversal guard for `abrir_archivo` /
    `POST /documentos/desde_ruta`, Phase 3 contract)."""
    try:
        candidato = Path(ruta_str).resolve(strict=True)
    except (OSError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail="ruta invalida o inexistente") from exc

    for raiz in ALLOWED_READ_ROOTS:
        raiz_resuelta = raiz.resolve()
        if candidato == raiz_resuelta or raiz_resuelta in candidato.parents:
            return candidato

    raise HTTPException(
        status_code=400,
        detail="ruta fuera de las raices permitidas (/data/documentos o /data/fuentes)",
    )


def _ruta_meta(doc_id: str) -> Path:
    """Sidecar carrying just the original upload filename (Phase 4:
    `recargar_documentos` needs it to rebuild `nombre` after a restart —
    the stored file itself is only ever named ``{doc_id}{ext}``)."""
    return DOCUMENTOS_DIR / f"{doc_id}.meta.json"


_ESQUEMA_ANALISIS = 1
_CLAVES_ANALISIS = ("bbox", "volumen", "solidos", "valido")


def _ruta_analisis(doc_id: str) -> Path:
    """Cache of `_analyze` for the arranque (derived data, never snapshotted:
    snapshots are built from explicit file dicts, not from this directory).
    Valid only while `_clave_analisis` of the geometry file still matches."""
    return DOCUMENTOS_DIR / f"{doc_id}.analisis.json"


def _clave_analisis(ruta: Path) -> dict[str, int]:
    """Identity of the geometry file: any rewrite changes its mtime_ns (every
    write path replaces the file, none preserves mtime), size catches the rest."""
    st = ruta.stat()
    return {"esquema": _ESQUEMA_ANALISIS, "tamano": st.st_size, "mtime_ns": st.st_mtime_ns}


def _leer_analisis_guardado(doc_id: str, clave: dict[str, int]) -> dict[str, Any] | None:
    """Saved analysis if it matches ``clave``; ``None`` when missing, corrupt or
    stale (the caller recomputes)."""
    ruta = _ruta_analisis(doc_id)
    try:
        datos = json.loads(ruta.read_text())
    except FileNotFoundError:
        return None
    except (OSError, ValueError):
        logger.warning("analisis guardado ilegible para %s; se recalcula", doc_id)
        return None
    if not isinstance(datos, dict) or datos.get("clave") != clave:
        return None
    analisis = datos.get("analisis")
    if not isinstance(analisis, dict) or any(k not in analisis for k in _CLAVES_ANALISIS):
        logger.warning("analisis guardado con forma inesperada para %s; se recalcula", doc_id)
        return None
    return analisis


def _guardar_analisis(doc_id: str, clave: dict[str, int], analisis: dict[str, Any]) -> None:
    """Atomic write (temp file + os.replace). A failed write only costs the
    saving on the next start, so it is logged and never stops the load."""
    destino = _ruta_analisis(doc_id)
    temporal = destino.with_name(f".{destino.name}.tmp")
    try:
        temporal.write_text(json.dumps({"clave": clave, "analisis": analisis}))
        os.replace(temporal, destino)
    except OSError:
        logger.warning("no se pudo guardar el analisis de %s", doc_id, exc_info=True)
        temporal.unlink(missing_ok=True)


def _analisis_de_archivo(doc_id: str, ruta: Path, ext: str) -> dict[str, Any]:
    """`_analyze` with the per-document cache: OCC runs only when the saved
    analysis does not match the file as it is on disk now."""
    clave = _clave_analisis(ruta)
    guardado = _leer_analisis_guardado(doc_id, clave)
    if guardado is not None:
        return guardado
    analisis = _analyze(ruta, ext)
    _guardar_analisis(doc_id, clave, analisis)
    return analisis


def _guardar_meta(doc_id: str, nombre: str) -> None:
    _ruta_meta(doc_id).write_text(json.dumps({"nombre": nombre}))


def _leer_meta(doc_id: str, nombre_por_defecto: str) -> str:
    ruta = _ruta_meta(doc_id)
    if not ruta.exists():
        return nombre_por_defecto
    try:
        return json.loads(ruta.read_text()).get("nombre", nombre_por_defecto)
    except (json.JSONDecodeError, OSError):
        return nombre_por_defecto


def recargar_documentos() -> None:
    """Rebuild the in-memory registry from files already on ``DOCUMENTOS_DIR``
    at startup (Phase 4 contract: a container restart must not orphan a
    document's notes — the registry is what makes a doc_id "exist" for the
    notes/historial routes' 404 checks and the web viewer's document list).
    Corrupt/unreadable leftovers are skipped rather than crashing startup.

    Phase 5A: an existing ``{doc_id}.solidos.json`` sidecar is left exactly
    as-is (its bbox/volume/names are still correct — the STEP bytes on disk
    haven't changed since it was written) rather than recomputed, since a
    fresh recompute has no way to know which children were genuinely named
    by a script's dict vs auto-generated ``solido_N`` (`app/solids.py`'s
    naming can only be trusted straight from `scripts_runner`, never
    re-derived from the STEP file's own labels). Only a STEP document that
    never got one (predates this phase, or was never opened via a script)
    gets a fresh, flat ``solido_N`` breakdown here, so `resumen_documento`
    still has *something* to show.
    """
    for ruta in sorted(DOCUMENTOS_DIR.glob("*")):
        ext = ruta.suffix.lower()
        if ruta.is_dir() or ext not in _STEP_EXTS + _STL_EXTS:
            continue
        doc_id = ruta.stem
        if doc_id in _registry:
            continue
        try:
            if papelera.esta_en_papelera(DOCUMENTOS_DIR, doc_id):
                continue  # en papelera: los archivos siguen ahi, la galeria no lo carga
        except ValueError:
            logger.warning("estado de documento ilegible, no se carga %s", doc_id)
            continue
        try:
            _cargar_documento(ruta)
        except Exception:  # noqa: BLE001 - skip, never crash startup
            continue


def _estado_de_listado(doc_id: str) -> dict[str, Any]:
    """Estado de galeria para listar. Un sidecar ilegible NO oculta el documento:
    se avisa en el log y se lista como permanente (nunca se pierde de vista)."""
    try:
        return papelera.leer_estado(DOCUMENTOS_DIR, doc_id)
    except ValueError:
        logger.warning("estado ilegible para %s: se lista como permanente", doc_id)
        return {}


def _cargar_documento(ruta: Path) -> None:
    """Index one stored STEP/STL file in the registries (startup reload and
    papelera restore). Raises when the file cannot be analysed; the startup
    caller decides to skip it, the restore caller turns it into a 422."""
    ext = ruta.suffix.lower()
    doc_id = ruta.stem
    analisis = _analisis_de_archivo(doc_id, ruta, ext)
    nombre = _leer_meta(doc_id, ruta.name)
    _registry[doc_id] = {"id": doc_id, "nombre": nombre, **analisis}
    _files[doc_id] = ruta
    if ext in _STEP_EXTS and solids.cargar(doc_id) is None:
        try:
            shape = b123d_kernel.import_from_step(ruta)
            solids.guardar(doc_id, solids.construir_entradas(shape))
        except Exception:  # noqa: BLE001 - best-effort bootstrap only
            pass
    _fijar_revision(doc_id)


def calcular_revision(doc_id: str) -> str | None:
    """``revision`` of ``doc_id`` from its files on disk right now (STEP/STL
    + `solidos.json`), or ``None`` if the stored file is gone."""
    ruta = _files.get(doc_id)
    if ruta is None:
        return None
    try:
        geometria = ruta.read_bytes()
    except OSError:
        return None
    ruta_solidos_doc = solids.ruta_solidos(doc_id)
    sidecar = ruta_solidos_doc.read_bytes() if ruta_solidos_doc.exists() else None
    # Fase 3a: el manifiesto del almacen de mallas (sha256 por cuerpo) entra en
    # la revision; sin almacen no aporta nada y la revision no cambia.
    sidecars = [("solidos.json", sidecar), *mallas.firma_revision(DOCUMENTOS_DIR, doc_id)]
    # ADR-0043: a change of the plate alone is a new revision too.
    clave = disposiciones.clave_en(geometria) if ruta.suffix.lower() in _STEP_EXTS else None
    if clave is not None:
        sidecars.append(("disposiciones", clave.encode()))
    return revision.calcular(geometria, ruta.suffix.lower() in _STEP_EXTS, sidecars)


def _fijar_revision(doc_id: str) -> tuple[str | None, str | None]:
    """Recompute and store ``doc_id``'s revision in `_revisiones`;
    returns ``(previous, new)``. Publishes nothing."""
    previa = _revisiones.get(doc_id)
    nueva = calcular_revision(doc_id)
    if nueva is not None:
        _revisiones[doc_id] = nueva
    return previa, nueva


def confirmar_revision(doc_id: str, tipo: str = "documento_actualizado") -> str | None:
    """Call after every commit that may have changed ``doc_id``'s geometry
    (F11.1): stores the new ``revision`` and publishes
    ``tipo`` — always for ``documento_creado``, otherwise only when the
    revision actually changed. Returns the new revision."""
    previa, nueva = _fijar_revision(doc_id)
    if nueva is not None and (tipo == "documento_creado" or nueva != previa):
        eventos.publicar(
            tipo, doc_id, nueva,
            ["geometria", "notas", "parametros", "ensamble", "historial", "materiales"]
            if tipo == "documento_actualizado" else None,
        )
    return nueva


@contextlib.contextmanager
def _construyendo(doc_id: str):
    """Bracket a script run with ``construyendo`` and either
    ``construccion_terminada`` (with the resulting revision, emitted even
    when nothing changed so the viewer can drop its indicator) or
    ``construccion_fallida``."""
    eventos.publicar("construyendo", doc_id)
    try:
        yield
    except BaseException:
        eventos.publicar("construccion_fallida", doc_id)
        raise
    eventos.publicar("construccion_terminada", doc_id, _revisiones.get(doc_id))


def _ruta_step_o_404(doc_id: str) -> Path:
    if doc_id not in _registry:
        raise HTTPException(status_code=404, detail="documento no encontrado")
    ruta = _files.get(doc_id)
    if ruta is None or not ruta.exists():
        raise HTTPException(status_code=404, detail="archivo del documento no encontrado")
    if ruta.suffix.lower() not in _STEP_EXTS:
        raise HTTPException(
            status_code=400, detail="documento STL sin topologia B-rep (sin caras)"
        )
    return ruta


def _analyze(path: Path, ext: str) -> dict[str, Any]:
    if ext in _STEP_EXTS:
        shape = b123d_kernel.import_from_step(path)
        info = b123d_kernel.analyze(shape)
        if info.solidos == 0:
            raise ValueError("archivo STEP sin solidos")
    else:
        info = mesh.analyze_stl_path(path)
    return {
        "bbox": list(info.bbox),
        "volumen": info.volumen,
        "solidos": info.solidos,
        "valido": info.valido,
    }


def _analizar_con_solidos(
    path: Path, ext: str, nombres_ordenados: list[str] | None = None
) -> tuple[dict[str, Any], list[dict[str, Any]] | None]:
    """Like ``_analyze``, but for STEP documents also computes the per-solid
    named breakdown (``app/solids.py``) from the same re-imported shape —
    STL documents have no B-rep solids to name (mesh-only), so this is
    ``None`` for them.

    ``nombres_ordenados`` (Phase 5A), when the caller ran a script whose
    ``resultado`` was a ``{nombre: Shape}`` dict, is the ordered list of
    keys straight from ``scripts_runner.ejecutar_script`` — passed through
    untouched to ``solids.construir_entradas`` (never re-derived from the
    STEP file's own labels, see that module's docstring). ``None`` for a
    plain upload/`abrir_archivo`/script-without-dict, which falls back to
    auto-generated ``solido_N`` names.

    Callers persist the returned entries via ``solids.guardar`` when not
    ``None``."""
    if ext not in _STEP_EXTS:
        return _analyze(path, ext), None

    # STEP parsing is the dominant cost for large assemblies. Keep the same
    # analytic summary and per-solid entries, but derive both from one import.
    shape = b123d_kernel.import_from_step(path)
    info = b123d_kernel.analyze(shape)
    if info.solidos == 0:
        raise ValueError("archivo STEP sin solidos")
    analisis = {
        "bbox": list(info.bbox),
        "volumen": info.volumen,
        "solidos": info.solidos,
        "valido": info.valido,
    }
    entradas = solids.construir_entradas(shape, nombres_ordenados)
    return analisis, entradas


def _con_solidos_snapshot(
    archivos: dict[str, bytes], doc_id: str, entradas: list[dict[str, Any]] | None
) -> dict[str, bytes]:
    """Add ``solidos.json`` to a creation snapshot's file set (mirrors how
    ``notas.json`` is added once it exists) — the sidecar `solids.guardar`
    just wrote already exists on disk by the time every creation route
    calls this, so a restore back to "right after creation" brings the
    named-solid breakdown back too, not just the STEP bytes."""
    if entradas is not None:
        archivos["solidos.json"] = solids.ruta_solidos(doc_id).read_bytes()
    return _con_parametros_snapshot(archivos, doc_id)


def _con_parametros_snapshot(archivos: dict[str, bytes], doc_id: str) -> dict[str, bytes]:
    """Add the parametric state (``parametros.json``, Phase 5C fix-review)
    to a snapshot's file set when the document has a stored script."""
    archivos.update(design_state.snapshot(doc_id))
    estado = parametros.estado_para_snapshot(doc_id)
    if estado is not None:
        archivos[parametros.NOMBRE_SNAPSHOT] = estado
    # fdm-D: the per-piece materials travel with every geometry snapshot.
    estado_materiales = materiales.estado_para_snapshot(doc_id)
    if estado_materiales is not None:
        archivos[materiales.NOMBRE_SNAPSHOT] = estado_materiales
    return archivos


def _nombres_piezas(doc_id: str) -> list[str]:
    """Unique piece names of ``doc_id`` in `solidos.json` order (fdm-D)."""
    nombres: list[str] = []
    for entrada in solids.cargar(doc_id) or []:
        nombre = entrada.get("nombre") if isinstance(entrada, dict) else None
        if isinstance(nombre, str) and nombre not in nombres:
            nombres.append(nombre)
    return nombres


def _con_ensamble_snapshot(archivos: dict[str, bytes], doc_id: str) -> dict[str, bytes]:
    """Add the assembly state (``ensamble.json`` + ``ensamble_base.step``,
    Phase 6) to a *geometry* snapshot's file set, mirroring
    ``_con_parametros_snapshot``: a snapshot that carries the document's
    STEP must carry the pose state belonging to those exact bytes, or
    restoring it would leave today's joints pinned to yesterday's geometry
    (or drop them silently). A document without an assembly adds nothing.

    Never applied to a notes-only snapshot (`app/notes.py`): undoing an
    annotation must leave the assembly alone. Lock-free by design — every
    caller may already hold `parametros.bloqueo(doc_id)`, which is not
    reentrant; this helper only reads files."""
    archivos.update(assemblies.snapshot_files(doc_id))
    # Fase 3a: el almacen de mallas viaja con la geometria (sin almacen, nada).
    archivos.update(mallas.archivos_snapshot(DOCUMENTOS_DIR, doc_id))
    return archivos


@router.post("/documentos", dependencies=[Depends(origen.solo_desde_forja)])
async def crear_documento(request: Request, file: UploadFile = File(...)) -> dict[str, Any]:
    nombre = file.filename or "documento"
    ext = Path(nombre).suffix.lower()
    if ext not in _STEP_EXTS + _STL_EXTS:
        raise HTTPException(status_code=400, detail="formato no soportado (usar STEP o STL)")

    max_bytes = _max_upload_bytes()
    content_length = request.headers.get("content-length")
    if content_length is not None:
        try:
            if int(content_length) > max_bytes:
                raise HTTPException(status_code=413, detail="archivo demasiado grande")
        except ValueError:
            pass  # missing/malformed header: fall through to the bounded read below

    contenido = await _read_upload_bounded(file, max_bytes)

    doc_id = uuid.uuid4().hex
    destino = DOCUMENTOS_DIR / f"{doc_id}{ext}"

    try:
        # A slow import must not expose an unvalidated file to startup reload.
        # Stage in a directory that recargar_documentos ignores, then publish
        # the exact source bytes on the same filesystem after analysis succeeds.
        with tempfile.TemporaryDirectory(prefix=".importando-", dir=DOCUMENTOS_DIR) as staging:
            temporal = Path(staging) / f"{doc_id}{ext}"
            temporal.write_bytes(contenido)
            analisis, entradas = _analizar_con_solidos(temporal, ext)
            os.replace(temporal, destino)
    except HTTPException:
        destino.unlink(missing_ok=True)
        raise
    except Exception as exc:  # noqa: BLE001 - unparsable geometry is a client error
        destino.unlink(missing_ok=True)
        raise HTTPException(status_code=422, detail=f"archivo invalido: {exc}") from exc

    registro = {"id": doc_id, "nombre": nombre, **analisis}
    _registry[doc_id] = registro
    _files[doc_id] = destino
    _guardar_meta(doc_id, nombre)
    if entradas is not None:
        solids.guardar(doc_id, entradas)
    versioning.crear_snapshot(
        doc_id, "documento creado (subida)", _con_solidos_snapshot({destino.name: contenido}, doc_id, entradas)
    )
    confirmar_revision(doc_id, "documento_creado")
    return {**registro, "formato": _formato_de(doc_id), "revision": _revisiones.get(doc_id)}


class _DesdeRutaBody(BaseModel):
    ruta: str
    # Fase 3a (galeria ordenada): con `documento_id` el archivo se importa DENTRO
    # de ese documento (sin documento nuevo); `nombre_solido` nombra el solido o
    # el cuerpo de malla y exige `documento_id`.
    documento_id: str | None = Field(default=None, max_length=64)
    nombre_solido: str | None = Field(default=None, max_length=64)


@router.post("/documentos/desde_ruta", dependencies=[Depends(auth.requiere_token)])
def crear_documento_desde_ruta(body: _DesdeRutaBody) -> dict[str, Any]:
    """Register a document from a file already on disk (used by the MCP
    `abrir_archivo` tool). Only paths inside `ALLOWED_READ_ROOTS` are
    accepted; the file is copied into `DOCUMENTOS_DIR`, so the read-only
    `/data/fuentes` mount is never written to. With `documento_id` the file
    is imported into that document instead (see `app/incorporar.py`)."""
    if body.nombre_solido is not None and body.documento_id is None:
        raise HTTPException(status_code=400, detail="nombre_solido requiere documento_id")
    if body.documento_id is not None:
        import incorporar  # tardio: incorporar importa este modulo

        return incorporar.incorporar_archivo(body.documento_id, body.ruta, body.nombre_solido)
    origen = _validar_ruta_permitida(body.ruta)
    if not origen.is_file():
        raise HTTPException(status_code=404, detail="archivo no encontrado")

    ext = origen.suffix.lower()
    if ext not in _STEP_EXTS + _STL_EXTS:
        raise HTTPException(status_code=400, detail="formato no soportado (usar STEP o STL)")

    doc_id = uuid.uuid4().hex
    destino = DOCUMENTOS_DIR / f"{doc_id}{ext}"

    try:
        with tempfile.TemporaryDirectory(prefix=".importando-", dir=DOCUMENTOS_DIR) as staging:
            temporal = Path(staging) / f"{doc_id}{ext}"
            shutil.copyfile(origen, temporal)
            analisis, entradas = _analizar_con_solidos(temporal, ext)
            os.replace(temporal, destino)
    except Exception as exc:  # noqa: BLE001 - unparsable geometry is a client error
        destino.unlink(missing_ok=True)
        raise HTTPException(status_code=422, detail=f"archivo invalido: {exc}") from exc

    registro = {"id": doc_id, "nombre": origen.name, **analisis}
    _registry[doc_id] = registro
    _files[doc_id] = destino
    _guardar_meta(doc_id, origen.name)
    if entradas is not None:
        solids.guardar(doc_id, entradas)
    versioning.crear_snapshot(
        doc_id,
        "documento creado (desde ruta)",
        _con_solidos_snapshot({destino.name: destino.read_bytes()}, doc_id, entradas),
    )
    confirmar_revision(doc_id, "documento_creado")
    return {**registro, "revision": _revisiones.get(doc_id)}


class _ScriptBody(BaseModel):
    codigo: str | None = None
    ruta: str | None = None
    variables: dict[str, Any] | None = None
    nombre: str | None = None
    timeout: float | None = None
    documento_id: str | None = None
    permanente: bool = False  # sin documento_id: False crea un BORRADOR (fase 2)
    # Por qué se hace el cambio, en una línea: es el texto del paso en el historial.
    motivo: str | None = Field(default=None, max_length=200)
    # Ensayo: ejecuta y mide, pero no crea ni cambia ningún documento ni deja paso.
    ensayo: bool = False
    # Documento cuya malla recibe el script como `referencia()` (editar un STL o
    # remodelarlo en paramétrico con él de plantilla). Se guarda con el script.
    referencia_id: str | None = Field(default=None, max_length=128)


# Alias público para quien construye el cuerpo desde otro módulo (galeria_ejemplos).
ScriptBody = _ScriptBody


def _detalle_script_error(exc: scripts_runner.ScriptError) -> dict[str, Any] | str:
    """``HTTPException.detail`` for a ``ScriptError``: a plain string when
    there is no script line to point at (kernel/export failures), or a
    compact ``{mensaje, linea[, codigo_linea]}`` dict when there is (Phase
    5A error reporting) — never a full traceback either way."""
    if exc.linea is None:
        return exc.mensaje
    pista = pistas.pista(exc.mensaje)
    detalle: dict[str, Any] = {"mensaje": exc.mensaje, "linea": exc.linea}
    if exc.codigo_linea is not None:
        detalle["codigo_linea"] = exc.codigo_linea
    if pista:
        detalle["pista"] = pista
    return detalle


def _motivo_limpio(motivo: str | None) -> str | None:
    """Una línea sin saltos ni espacios de sobra, o None si viene vacío."""
    texto = " ".join(str(motivo or "").split())
    return texto or None


REFERENCIA_VAR = "REFERENCIA_ID"
_RE_SHA = re.compile(r"^[0-9a-f]{64}$")


def malla_de_documento(doc_id: str) -> trimesh.Trimesh:
    """Whole-document mesh: the STL itself, or the watertight tessellation of a STEP."""
    ruta = _files.get(doc_id)
    if doc_id not in _registry or ruta is None or not ruta.exists():
        raise HTTPException(status_code=404, detail="documento no encontrado")
    if ruta.suffix.lower() in _STL_EXTS:
        return mesh.load_stl(ruta)
    return mesh.tessellate_para_exportar(b123d_kernel.import_from_step(ruta))


def _dir_origen(doc_id: str) -> Path:
    return DOCUMENTOS_DIR / ".origen" / doc_id


def _origen_vigente(doc_id: str, actual: bytes) -> tuple[bytes, str] | None:
    """``(bytes, sha)`` of the original mesh a script-edited STL was built from,
    only while the file on disk is exactly what that script produced (an edit
    made afterwards by other means makes the current mesh the new base)."""
    marca = parametros.origen(doc_id)
    if marca is None or marca.get("resultado") != hashlib.sha256(actual).hexdigest():
        return None
    sha = str(marca.get("sha") or "")
    ruta = _dir_origen(doc_id) / f"{sha}.stl"
    if not _RE_SHA.match(sha) or not ruta.is_file():
        return None
    return ruta.read_bytes(), sha


def _referencia_externa(variables: dict[str, Any] | None) -> bytes | None:
    """STL bytes of the document named by the ``REFERENCIA_ID`` variable, if any."""
    ref_id = (variables or {}).get(REFERENCIA_VAR)
    if ref_id is None:
        return None
    if not isinstance(ref_id, str) or ref_id not in _registry:
        raise HTTPException(status_code=404, detail="documento de referencia no encontrado")
    ruta = _files.get(ref_id)
    if ruta is not None and ruta.suffix.lower() in _STL_EXTS:
        return ruta.read_bytes()
    try:
        return mesh.to_stl_bytes(malla_de_documento(ref_id))
    except HTTPException:
        raise
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=422, detail=f"la referencia no se pudo convertir en malla: {exc}") from exc


def _correr_script(codigo: str, timeout: float, variables: dict[str, Any] | None,
                   referencia: bytes | None) -> tuple[Path, list[str] | None]:
    """`scripts_runner.ejecutar_script`, with the reference mesh only when there is one."""
    extra = {"referencia": referencia} if referencia is not None else {}
    return scripts_runner.ejecutar_script(codigo, timeout=timeout, variables=variables, **extra)


def _referencia_para(variables: dict[str, Any] | None, documento_id: str | None) -> bytes | None:
    """Reference mesh of a run that writes nothing (ensayo) or creates a new document."""
    externa = _referencia_externa(variables)
    if externa is not None or documento_id is None or not _es_malla(documento_id):
        return externa
    actual = _files[documento_id].read_bytes()
    vigente = _origen_vigente(documento_id, actual)
    return vigente[0] if vigente else actual


def _resumen_malla(ruta_stl: Path) -> tuple[dict[str, Any], trimesh.Trimesh]:
    malla = mesh.load_stl(ruta_stl)
    if len(malla.faces) == 0:
        raise ValueError("el script devolvió una malla vacía")
    info = mesh._mesh_info(malla)
    return {"bbox": list(info.bbox), "volumen": info.volumen, "solidos": info.solidos, "valido": info.valido}, malla


def _desviacion_contra(variables: dict[str, Any] | None, malla_nueva: trimesh.Trimesh) -> dict[str, Any] | None:
    """Ensayo with a reference: how far the result is from it (the remodelling loop)."""
    ref_id = (variables or {}).get(REFERENCIA_VAR)
    if ref_id is None:
        return None
    import desviacion  # noqa: PLC0415

    try:
        return desviacion.comparar(malla_nueva, malla_de_documento(ref_id))
    except Exception as exc:  # noqa: BLE001 - the measurement is an extra, never the failure
        return {"error": f"no se pudo medir la desviación: {exc}"}


def _ensayar_script(codigo: str, timeout: float, variables: dict[str, Any] | None,
                    documento_id: str | None) -> dict[str, Any]:
    """Ejecuta el script y devuelve lo que saldría, sin crear ni tocar nada:
    ni documento, ni borrador, ni paso en el historial. Con `documento_id`
    añade la diferencia contra ese documento."""
    if documento_id is not None and documento_id not in _registry:
        raise HTTPException(status_code=404, detail="documento no encontrado")
    referencia = _referencia_para(variables, documento_id)
    try:
        salida_temporal, nombres = _correr_script(codigo, timeout, variables, referencia)
    except scripts_runner.ScriptTimeoutError as exc:
        raise HTTPException(status_code=504, detail=str(exc)) from exc
    except scripts_runner.ScriptError as exc:
        raise HTTPException(status_code=422, detail=_detalle_script_error(exc)) from exc
    if salida_temporal.suffix.lower() in _STL_EXTS:
        try:
            analisis_malla, malla_nueva = _resumen_malla(salida_temporal)
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(status_code=422, detail=f"script invalido: {exc}") from exc
        finally:
            shutil.rmtree(salida_temporal.parent, ignore_errors=True)
        caja = analisis_malla["bbox"]
        respuesta = {
            "ensayo": True, "tipo": "malla",
            "bbox": [round(v, 3) for v in caja],
            "medidas": [round(caja[i + 1] - caja[i], 2) for i in (0, 2, 4)],
            "volumen": round(analisis_malla["volumen"], 2),
            "solidos": analisis_malla["solidos"], "valido": analisis_malla["valido"],
            "triangulos": len(malla_nueva.faces),
            "mensaje": "ensayo: no se creó ni cambió ningún documento",
        }
        if documento_id is not None:
            previo = _registry[documento_id]
            respuesta["contra_documento"] = {
                "volumen_antes": round(previo["volumen"], 2),
                "volumen_delta": round(analisis_malla["volumen"] - previo["volumen"], 2),
                "medidas_antes": [round(previo["bbox"][i + 1] - previo["bbox"][i], 2) for i in (0, 2, 4)],
            }
        medida = _desviacion_contra(variables, malla_nueva)
        if medida is not None:
            respuesta["desviacion"] = medida
        return respuesta
    try:
        forma = b123d_kernel.import_from_step(salida_temporal)
        analisis = b123d_kernel.analyze(forma)
        if analisis.solidos == 0:
            raise ValueError("script produjo una figura sin solidos")
        entradas = solids.construir_entradas(forma, nombres) or []
        arreglos = disposiciones.medir(salida_temporal.parent, forma, entradas)
        medida = None
        if (variables or {}).get(REFERENCIA_VAR) is not None:
            medida = _desviacion_contra(variables, mesh.tessellate_para_exportar(forma))
    except Exception as exc:  # noqa: BLE001 - nothing was written; the error is the answer
        raise HTTPException(status_code=422, detail=f"script invalido: {exc}") from exc
    finally:
        shutil.rmtree(salida_temporal.parent, ignore_errors=True)
    respuesta: dict[str, Any] = {
        "ensayo": True,
        "bbox": [round(v, 3) for v in analisis.bbox],
        "volumen": round(analisis.volumen, 2),
        "solidos": analisis.solidos,
        "valido": analisis.valido,
        "piezas": [{"nombre": e["nombre"], "volumen": round(e["volumen"], 2),
                    "medidas": [round(e["bbox"][i + 1] - e["bbox"][i], 2) for i in (0, 2, 4)]}
                   for e in entradas[:60]],
        "mensaje": "ensayo: no se creó ni cambió ningún documento",
    }
    if arreglos is not None:
        respuesta["disposiciones"] = arreglos["informe"]
        se_mueve = movimiento.resumen(movimiento.deducir(arreglos, entradas))
        if se_mueve:
            respuesta["se_mueve"] = se_mueve
    if medida is not None:
        respuesta["desviacion"] = medida
    if documento_id is not None:
        previo = _registry[documento_id]
        antes = {e["nombre"]: e["volumen"] for e in (solids.cargar(documento_id) or [])}
        ahora = {e["nombre"]: e["volumen"] for e in entradas}
        respuesta["contra_documento"] = {
            "volumen_antes": round(previo["volumen"], 2),
            "volumen_delta": round(analisis.volumen - previo["volumen"], 2),
            "medidas_antes": [round(previo["bbox"][i + 1] - previo["bbox"][i], 2) for i in (0, 2, 4)],
            "piezas_nuevas": sorted(set(ahora) - set(antes)),
            "piezas_quitadas": sorted(set(antes) - set(ahora)),
            "piezas_cambiadas": sorted(n for n in set(antes) & set(ahora)
                                       if abs(ahora[n] - antes[n]) > max(0.01, 1e-4 * abs(antes[n]))),
        }
    return respuesta


def _reresolver_notas(doc_id: str, nueva_shape: Any, notas_previas: bytes) -> None:
    """Notes and strokes whose `referencia` points at a face or edge are re-resolved against the
    rebuilt shape (never left pointing at a stale index). Shared by the script path and F23b."""
    datos_notas = json.loads(notas_previas)
    cambiaron = False
    for coleccion in ("notas", "trazos"):
        for item in datos_notas.get(coleccion, []):
            referencia = item.get("referencia")
            if referencia is None:
                continue
            resultado = naming.resolver_referencia(nueva_shape, referencia)
            # `resolver_referencia` carries `referencia_perdida`/`ambigua`
            # inside the returned dict itself (its own return contract,
            # exercised directly in `tests/test_naming.py`); those flags
            # belong on `item` (the note/stroke) as the single top-level
            # source of truth, never duplicated inside the nested
            # `referencia` sub-dict that gets persisted (Phase 4 review
            # finding).
            perdida = resultado.pop("referencia_perdida")
            ambigua = resultado.pop("ambigua", False)
            if resultado != referencia or item.get("referencia_perdida") != perdida:
                item["referencia"] = resultado
                item["referencia_perdida"] = perdida
                cambiaron = True
            if ambigua:
                if item.get("ambigua") is not True:
                    cambiaron = True
                item["ambigua"] = True
            elif item.pop("ambigua", None) is not None:
                cambiaron = True
    if cambiaron:
        notes.guardar(doc_id, datos_notas)


def _actualizar_documento_desde_script(
    doc_id: str,
    codigo: str,
    timeout: float,
    variables: dict[str, Any] | None = None,
    mensaje_snapshot: str = "actualizar documento (script)",
    verificar: Callable[[Any, list[str]], None] | None = None,
    exigir_origen: bool = False,
) -> dict[str, Any]:
    """Re-run a build123d script against an EXISTING document (Phase 4:
    "script re-run... updating a document", ADR-0003 versioning + naming).

    ``verificar(forma, nombres)`` (F23a, ADR-0023) sees the rebuilt shape
    before anything is written: it raises to refuse the edit, and then nothing
    is committed, moved or changed (no preventive snapshot either). Without it
    the preventive snapshot is taken before the run, as always.

    Snapshots the current STEP file (+ notes, if any) *before* applying;
    if the script fails or the kernel rejects the result, the file is
    rolled back to that snapshot and the in-memory registry is left
    untouched — the error is returned, the document is not corrupted. On
    success, every note/stroke `referencia` pointing at a face/edge is
    re-resolved against the rebuilt shape (`naming.resolver_referencia`),
    never left silently pointing at a stale index.
    """
    design_state.require_unprotected_legacy_edit(doc_id)
    registro_previo = _registry.get(doc_id)
    if registro_previo is None:
        raise HTTPException(status_code=404, detail="documento no encontrado")
    ruta = _files.get(doc_id)
    if ruta is None or not ruta.exists():
        raise HTTPException(status_code=404, detail="archivo del documento no encontrado")
    if ruta.suffix.lower() in _STL_EXTS:
        if verificar is not None:
            raise HTTPException(status_code=400, detail="las cotas vivas no se aplican a una malla editada por script")
        return _actualizar_malla_desde_script(doc_id, ruta, codigo, timeout, variables, mensaje_snapshot, exigir_origen)
    if ruta.suffix.lower() not in _STEP_EXTS:
        raise HTTPException(
            status_code=400,
            detail="solo se puede actualizar por script un documento STEP (B-rep)",
        )
    referencia = _referencia_externa(variables)

    archivo_previo = ruta.read_bytes()
    ruta_notas_doc = notes.ruta_notas(doc_id)
    notas_previas = ruta_notas_doc.read_bytes() if ruta_notas_doc.exists() else None
    ruta_solidos_doc = solids.ruta_solidos(doc_id)
    solidos_previos = ruta_solidos_doc.read_bytes() if ruta_solidos_doc.exists() else None
    archivos_snapshot = {ruta.name: archivo_previo}
    if notas_previas is not None:
        archivos_snapshot["notas.json"] = notas_previas
    if solidos_previos is not None:
        archivos_snapshot["solidos.json"] = solidos_previos
    archivos_snapshot = _con_parametros_snapshot(archivos_snapshot, doc_id)
    snapshot_tomado = False

    def tomar_snapshot() -> None:
        nonlocal snapshot_tomado
        if not snapshot_tomado:
            versioning.crear_snapshot(
                doc_id, mensaje_snapshot, _con_ensamble_snapshot(archivos_snapshot, doc_id)
            )
            snapshot_tomado = True

    if verificar is None:
        tomar_snapshot()

    try:
        salida_temporal, nombres_ordenados = _correr_script(codigo, timeout, variables, referencia)
    except scripts_runner.ScriptTimeoutError as exc:
        tomar_snapshot()
        raise HTTPException(status_code=504, detail=str(exc)) from exc
    except scripts_runner.ScriptError as exc:
        tomar_snapshot()
        raise HTTPException(status_code=422, detail=_detalle_script_error(exc)) from exc

    tmp_dir = salida_temporal.parent
    try:
        if salida_temporal.suffix.lower() in _STL_EXTS:
            raise HTTPException(
                status_code=400,
                detail="el script devolvió una malla y este documento es un sólido (STEP): "
                       "créalo como documento nuevo (sin documento_id) o devuelve una forma build123d",
            )
        nueva_shape = b123d_kernel.import_from_step(salida_temporal)
        analisis = b123d_kernel.analyze(nueva_shape)
        if analisis.solidos == 0:
            raise ValueError("script produjo una figura sin solidos")
        entradas_nuevas = solids.construir_entradas(nueva_shape, nombres_ordenados)
        arreglos = disposiciones.medir(tmp_dir, nueva_shape, entradas_nuevas)
        if verificar is not None:
            verificar(nueva_shape, nombres_ordenados)
        tomar_snapshot()
        disposiciones.guardar(doc_id, salida_temporal, tmp_dir, arreglos)
        shutil.move(str(salida_temporal), str(ruta))
    except (cotas.CotaNoSigue, HTTPException):
        raise  # refused before any write: the file, the history and the registry stay as they were
    except Exception as exc:  # noqa: BLE001 - rollback: state unchanged, error returned
        tomar_snapshot()
        ruta.write_bytes(archivo_previo)
        raise HTTPException(status_code=422, detail=f"script invalido: {exc}") from exc
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)

    registro = {
        "id": doc_id,
        "nombre": registro_previo["nombre"],
        "bbox": list(analisis.bbox),
        "volumen": analisis.volumen,
        "solidos": analisis.solidos,
        "valido": analisis.valido,
    }
    _registry[doc_id] = registro
    # `nueva_shape` is already the re-imported STEP shape (needed below for
    # note re-resolution too) — reuse it instead of importing the file a
    # second time (Phase 5A named solids).
    solids.guardar(doc_id, entradas_nuevas)

    if notas_previas is not None:
        _reresolver_notas(doc_id, nueva_shape, notas_previas)

    return {**registro, **_con_disposiciones(doc_id)}


def _actualizar_malla_desde_script(
    doc_id: str, ruta: Path, codigo: str, timeout: float, variables: dict[str, Any] | None,
    mensaje: str, exigir_origen: bool,
) -> dict[str, Any]:
    """Script over an STL document: the script gets the ORIGINAL mesh as
    `referencia()` (kept in `.origen/<id>/<sha>.stl` the first time), so running
    it again -- or changing its parameters -- never piles edits on edits. If the
    mesh was changed by other means after the last script, the current mesh is
    the new original (an explicit run) or the run is refused (parameters).
    Nothing is written until the result is a readable, non-empty mesh."""
    actual = ruta.read_bytes()
    base = _referencia_externa(variables)
    sha_base: str | None = None
    base_usada = "documento de referencia"
    if base is None:
        vigente = _origen_vigente(doc_id, actual)
        if vigente is not None:
            base, sha_base = vigente
            base_usada = "malla original"
        elif exigir_origen and parametros.origen(doc_id) is not None:
            raise HTTPException(
                status_code=409,
                detail="no se regenera: la malla se editó después del script; vuelve a ejecutar el script "
                       "(ejecutar_script con documento_id) para tomar la malla actual como base",
            )
        else:
            base, sha_base = actual, hashlib.sha256(actual).hexdigest()
            base_usada = "malla actual"
    try:
        salida_temporal, _nombres = _correr_script(codigo, timeout, variables, base)
    except scripts_runner.ScriptTimeoutError as exc:
        raise HTTPException(status_code=504, detail=str(exc)) from exc
    except scripts_runner.ScriptError as exc:
        raise HTTPException(status_code=422, detail=_detalle_script_error(exc)) from exc
    tmp_geometria = ruta.with_name(f".{ruta.stem}.script.stl")
    try:
        if salida_temporal.suffix.lower() not in _STL_EXTS:
            raise HTTPException(
                status_code=400,
                detail="este documento es una malla (STL): el script debe devolver una malla, por ejemplo "
                       "resultado = restar(unir(referencia(), añadido), hueco). Para remodelarlo como sólido, "
                       "ejecuta el script sin documento_id y con referencia_id",
            )
        try:
            analisis, _malla = _resumen_malla(salida_temporal)
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(status_code=422, detail=f"script invalido: {exc}") from exc
        contenido = salida_temporal.read_bytes()
    finally:
        shutil.rmtree(salida_temporal.parent, ignore_errors=True)
    previos = _archivos_estado(doc_id, ruta)
    versioning.crear_snapshot(doc_id, mensaje, previos)
    try:
        tmp_geometria.write_bytes(contenido)
        os.replace(tmp_geometria, ruta)
    except OSError as exc:
        tmp_geometria.unlink(missing_ok=True)
        ruta.write_bytes(actual)
        raise HTTPException(status_code=422, detail=f"no se pudo guardar la malla: {exc}") from exc
    # The named regions described the previous triangles (they stay in the snapshot).
    solids.ruta_solidos(doc_id).unlink(missing_ok=True)
    if sha_base is not None:
        destino = _dir_origen(doc_id) / f"{sha_base}.stl"
        if not destino.is_file():
            destino.parent.mkdir(parents=True, exist_ok=True)
            destino.write_bytes(base)
        parametros.fijar_origen(doc_id, sha_base, hashlib.sha256(contenido).hexdigest())
    else:
        parametros.fijar_origen(doc_id, None, None)
    registro = {"id": doc_id, "nombre": _registry[doc_id]["nombre"], **analisis}
    _registry[doc_id] = registro
    _borrar_cache_malla(doc_id)
    import ramas  # noqa: PLC0415 - ramas imports documents

    ramas.borrar_cache(doc_id)
    return {**registro, "tipo": "malla", "base": base_usada}


@router.post("/documentos/script", dependencies=[Depends(auth.requiere_token)])
def crear_documento_desde_script(body: _ScriptBody) -> dict[str, Any]:
    """Run a build123d script (must assign the built shape — or a
    ``{nombre: Shape}`` dict, Phase 5A named solids — to a variable named
    ``resultado``) in an isolated, time-limited subprocess (`scripts_runner`)
    and register the resulting solid as a new document — or, if
    ``documento_id`` is given, update that existing document in place (see
    `_actualizar_documento_desde_script`). Backs the MCP `ejecutar_script`
    tool.

    Exactly one of ``codigo``/``ruta`` must be given (Phase 5A: ``ruta``
    avoids re-pasting a 200-line script on every iteration). ``ruta`` is
    subject to the same allowed-roots guard as `abrir_archivo`
    (`_validar_ruta_permitida`: only `/data/documentos` or the read-only
    `/data/fuentes` mount, no traversal/symlink escapes).
    """
    if (body.codigo is None) == (body.ruta is None):
        raise HTTPException(status_code=400, detail="usar exactamente uno de 'codigo' o 'ruta'")

    if body.ruta is not None:
        origen = _validar_ruta_permitida(body.ruta)
        if not origen.is_file():
            raise HTTPException(status_code=404, detail="archivo no encontrado")
        try:
            codigo = origen.read_text()
        except OSError as exc:
            raise HTTPException(status_code=400, detail=f"no se pudo leer la ruta: {exc}") from exc
    else:
        codigo = body.codigo

    timeout = body.timeout or scripts_runner.DEFAULT_TIMEOUT

    # Phase 5C: a top-level PARAMETROS literal becomes the document's
    # schema; the script runs with its defaults injected as `PARAMS`.
    try:
        esquema = parametros.esquema_desde_codigo(codigo)
    except parametros.ParametrosInvalidos as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    valores = parametros.valores_por_defecto(esquema)
    variables_pedidas = body.variables
    if body.referencia_id is not None:
        if body.referencia_id not in _registry:
            raise HTTPException(status_code=404, detail="documento de referencia no encontrado")
        variables_pedidas = {**(body.variables or {}), REFERENCIA_VAR: body.referencia_id}
    # ADR 0054: quien usa `cabeza()` recibe la de quien va a llevar la pieza, y se guarda con el script.
    variables_pedidas = cabeza_viva.con_cabeza(codigo, variables_pedidas)
    variables_pedidas = objeto_real.con_objeto(codigo, variables_pedidas, malla_de_documento)
    variables = parametros.variables_efectivas(variables_pedidas, valores)
    # fdm-D: a top-level MATERIALES literal, validated before running.
    try:
        declarados = materiales.desde_codigo(codigo)
    except materiales.MaterialesInvalidos as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    ignorados: list[str] = []
    motivo = _motivo_limpio(body.motivo)
    if body.ensayo:
        return _ensayar_script(codigo, timeout, variables, body.documento_id)

    def _con_ignorados(respuesta: dict[str, Any]) -> dict[str, Any]:
        return {**respuesta, "materiales_ignorados": ignorados} if ignorados else respuesta

    def _recordar_script(doc_id_: str) -> None:
        parametros.guardar(
            doc_id_,
            codigo=codigo,
            ruta=str(origen) if body.ruta is not None else None,
            variables=variables_pedidas,
            timeout=body.timeout,
            esquema=esquema,
            valores=valores,
        )
        ignorados[:] = materiales.aplicar_declaracion(doc_id_, declarados, _nombres_piezas(doc_id_))
        # An explicit run re-establishes which script the document follows.
        git_store.fijar_script_divergente(doc_id_, None, None)

    if body.documento_id is not None:
        # Validated *before* the lock (Phase 6.3): `parametros.bloqueo`
        # creates and keeps one lock per id it is asked about and never
        # evicts, so an id that names no document must not create one
        # (mirrors `app/notes.py`). `_actualizar_documento_desde_script`
        # re-checks under the lock, so a document deleted in between still
        # gets today's 404 rather than a stale update.
        if body.documento_id not in _registry:
            raise HTTPException(status_code=404, detail="documento no encontrado")
        with parametros.bloqueo(body.documento_id), _construyendo(body.documento_id):
            revision_antes = _revisiones.get(body.documento_id)
            registro_actualizado = _actualizar_documento_desde_script(
                body.documento_id, codigo, timeout, variables,
                **({"mensaje_snapshot": motivo} if motivo else {}),
            )
            _recordar_script(body.documento_id)
            confirmar_revision(body.documento_id)
        respuesta = {**registro_actualizado, "revision": _revisiones.get(body.documento_id)}
        # None on either side means "unknown", never "unchanged".
        if (not body.ensayo and respuesta["revision"] is not None
                and revision_antes is not None and respuesta["revision"] == revision_antes):
            respuesta = avisos.sin_efecto(respuesta, avisos.SCRIPT_MISMA_PIEZA)
        return _con_ignorados(respuesta)

    # Id chosen before the run (F11.1) so the viewer's "construyendo..."
    # event and the final `documento_creado` name the same document.
    doc_id = uuid.uuid4().hex
    with _construyendo(doc_id):
        return _con_ignorados(
            _crear_documento_desde_script(
                doc_id, codigo, timeout, variables, body.nombre, _recordar_script,
                borrador=not body.permanente, motivo=motivo,
            )
        )


def _crear_documento_desde_script(
    doc_id: str,
    codigo: str,
    timeout: float,
    variables: dict[str, Any] | None,
    nombre_pedido: str | None,
    recordar_script: Any,
    borrador: bool = False,
    motivo: str | None = None,
) -> dict[str, Any]:
    try:
        salida_temporal, nombres_ordenados = _correr_script(
            codigo, timeout, variables, _referencia_externa(variables)
        )
    except scripts_runner.ScriptTimeoutError as exc:
        raise HTTPException(status_code=504, detail=str(exc)) from exc
    except scripts_runner.ScriptError as exc:
        raise HTTPException(status_code=422, detail=_detalle_script_error(exc)) from exc

    tmp_dir = salida_temporal.parent
    # A script that returned a mesh (an edited STL) creates an STL document.
    ext = ".stl" if salida_temporal.suffix.lower() in _STL_EXTS else ".step"
    nombre = nombre_pedido or f"{doc_id}{ext}"
    if not nombre.lower().endswith((".stl",) if ext == ".stl" else (".step", ".stp")):
        nombre = f"{nombre}{ext}"
    destino = DOCUMENTOS_DIR / f"{doc_id}{ext}"

    try:
        shutil.move(str(salida_temporal), str(destino))
        analisis, entradas = _analizar_con_solidos(destino, ext, nombres_ordenados)
        if ext == ".step" and (tmp_dir / protocolo.DISPOSICIONES).is_file():
            disposiciones.guardar(doc_id, destino, tmp_dir, disposiciones.medir(
                tmp_dir, b123d_kernel.import_from_step(destino), entradas or []))
    except Exception as exc:  # noqa: BLE001 - unparsable geometry is a client error
        destino.unlink(missing_ok=True)
        disposiciones.borrar(doc_id)
        raise HTTPException(status_code=422, detail=f"script invalido: {exc}") from exc
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)

    registro = {"id": doc_id, "nombre": nombre, **analisis}
    _registry[doc_id] = registro
    _files[doc_id] = destino
    _guardar_meta(doc_id, nombre)
    if entradas is not None:
        solids.guardar(doc_id, entradas)
    # After `solids.guardar` (fdm-D): the materials declaration is checked
    # against the piece names just saved.
    recordar_script(doc_id)
    versioning.crear_snapshot(
        doc_id,
        motivo or "documento creado (script)",
        _con_solidos_snapshot({destino.name: destino.read_bytes()}, doc_id, entradas),
    )
    if borrador:
        ahora = datetime.now(timezone.utc)
        papelera.marcar_borrador(DOCUMENTOS_DIR, doc_id, ahora)
    confirmar_revision(doc_id, "documento_creado")
    respuesta = {**registro, "revision": _revisiones.get(doc_id), **_con_disposiciones(doc_id)}
    if borrador:
        expira = papelera.expiracion(destino.stat().st_mtime, {"creado": ahora.isoformat()})
        respuesta.update(_datos_de_borrador(expira))
    return respuesta


AVISO_SIN_DISPOSICIONES = (
    "el script declara disposiciones, pero esta geometría se cambió después por otra vía y ya no las tiene: "
    "se usa la disposición principal. Vuelve a aplicar los parámetros para recalcularlas"
)


def _con_disposiciones(doc_id: str) -> dict[str, Any]:
    """``{"disposiciones": informe}`` of the current geometry (ADR-0043), a warning when
    the script declares arrangements this geometry no longer has, or nothing at all."""
    informe = disposiciones.informe(doc_id, _files.get(doc_id))
    if informe is not None:
        # Con posturas, además, cómo se va a mover con «Dar vida» (ADR-0063).
        se_mueve = movimiento.resumen(movimiento.del_documento(doc_id, _files.get(doc_id)))
        return {"disposiciones": informe, **({"se_mueve": se_mueve} if se_mueve else {})}
    script = parametros.cargar(doc_id)["script"] or {}
    codigo = script.get("codigo")
    if codigo is None and "ruta" in script:
        try:
            codigo = _validar_ruta_permitida(script["ruta"]).read_text()
        except (OSError, HTTPException):
            codigo = None
    if codigo and re.search(r"^def disposiciones\(", codigo, re.MULTILINE):
        return {"aviso_disposiciones": AVISO_SIN_DISPOSICIONES}
    return {}


def _leer_en_disposicion(
    doc_id: str, ruta: Path, pedida: str | None, para_imprimir: bool = False
) -> tuple[Any, list[dict[str, Any]] | None, str | None]:
    """``(shape, entradas, disposicion)`` of a STEP document in the arrangement asked for
    (``None``: the main one; printing defaults to the plate). 404 for an unknown one."""
    try:
        elegida = disposiciones.resolver(doc_id, ruta, pedida, para_imprimir)
    except disposiciones.DisposicionDesconocida as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    shape = b123d_kernel.import_from_step(ruta)
    _exigir_geometria(shape)
    entradas = solids.cargar(doc_id)
    if elegida is None:
        return shape, entradas, None
    shape, entradas = disposiciones.forma(doc_id, ruta, elegida, shape, entradas or [])
    return shape, entradas, elegida


def _datos_de_borrador(expira: datetime) -> dict[str, Any]:
    hora = expira.astimezone().strftime("%H:%M")
    return {
        "borrador": True,
        "expira": expira.isoformat(),
        "mensaje": (
            f"Borrador: se archiva en la papelera a las {hora} si no lo conservas "
            "con conservar_documento"
        ),
    }


def crear_documento_desde_formas(nombrados: dict[str, Any], nombre_pedido: str) -> dict[str, Any]:
    """New STEP document straight from in-process build123d shapes
    (``{nombre: Shape}``, names validated here) — fdm-B test coupons. Same
    bookkeeping as a script-created document, minus the stored script."""
    solids.validar_nombres(nombrados.keys())
    doc_id = uuid.uuid4().hex
    nombre = nombre_pedido if nombre_pedido.lower().endswith((".step", ".stp")) else f"{nombre_pedido}.step"
    destino = DOCUMENTOS_DIR / f"{doc_id}.step"
    with _construyendo(doc_id):
        try:
            b123d_kernel.export_to_step(b123d_kernel.combinar_nombrados(dict(nombrados)), destino)
            analisis, entradas = _analizar_con_solidos(destino, ".step", list(nombrados.keys()))
        except Exception as exc:  # noqa: BLE001
            destino.unlink(missing_ok=True)
            raise HTTPException(status_code=422, detail=f"geometria invalida: {exc}") from exc
        registro = {"id": doc_id, "nombre": nombre, **analisis}
        _registry[doc_id] = registro
        _files[doc_id] = destino
        _guardar_meta(doc_id, nombre)
        if entradas is not None:
            solids.guardar(doc_id, entradas)
        versioning.crear_snapshot(
            doc_id,
            "documento creado (cupon)",
            _con_solidos_snapshot({destino.name: destino.read_bytes()}, doc_id, entradas),
        )
        confirmar_revision(doc_id, "documento_creado")
    return {**registro, "revision": _revisiones.get(doc_id)}


@router.get("/documentos/{doc_id}/parametros")
def obtener_parametros(doc_id: str) -> dict[str, Any]:
    """Read-only, token-free (Phase 5C): ``{esquema, valores}`` of the
    document's parametric script — both ``{}`` when it was not created from
    a script declaring ``PARAMETROS``. Shared by the web UI and the MCP
    `parametros` tool (one endpoint for both, Phase 5 contract)."""
    if doc_id not in _registry:
        raise HTTPException(status_code=404, detail="documento no encontrado")
    datos = parametros.cargar(doc_id)
    respuesta: dict[str, Any] = {"esquema": datos["parametros"], "valores": datos["valores"]}
    cabeza = cabeza_viva.usada((datos["script"] or {}).get("codigo"), datos["variables"])
    if cabeza is not None:
        respuesta["cabeza"] = cabeza
    avisos = [a for a in (aviso_script_divergente(doc_id, datos["script"]),
                          aviso_geometria_editada(doc_id)) if a]
    if avisos:
        respuesta["avisos"] = avisos
    return respuesta


def aviso_geometria_editada(doc_id: str) -> str | None:
    """G4: ``geometria_editada: ...`` while the geometry carries pieces
    brought from another branch (the script alone would not rebuild it)."""
    marca = parametros._leer_meta(doc_id).get("geometria_editada")
    if not isinstance(marca, dict):
        return None
    piezas = ", ".join(str(p) for p in (marca.get("piezas") or [])[:10])
    return (f"geometria_editada: las piezas {piezas} vienen del paso {marca.get('desde')} de otra rama; "
            "el script no las genera asi. Regenerar con parametros las sustituiria por lo que produce "
            "el script (confirmar_script=true para hacerlo).")


def aviso_script_divergente(doc_id: str, script: Any) -> str | None:
    """G2 fix-review: ``script_divergente: ...`` when a branch switch left
    this document following a ``ruta`` whose file on disk is not the text
    that branch recorded (Forja never writes outside its data), else
    ``None``. A file brought back to that text clears the mark."""
    marca = git_store.leer_script_divergente(doc_id)
    if not marca or not isinstance(script, dict) or script.get("ruta") != marca["ruta"]:
        return None
    try:
        actual = hashlib.sha256(_validar_ruta_permitida(marca["ruta"]).read_bytes()).hexdigest()
    except (HTTPException, OSError):
        actual = None
    if actual == marca["sha256"]:
        git_store.fijar_script_divergente(doc_id, None, None)
        return None
    return (f"script_divergente: el archivo {marca['ruta']} no coincide con el script guardado en "
            "esta rama; Forja no lo sobrescribe. Restaura ese archivo o regenera con "
            "confirmar_script=true para usar el archivo tal como esta.")


PARAMETROS_SIN_EFECTO = (
    "los valores cambiaron pero la pieza salio identica: el script no usa esos parametros. "
    "Si asigna `resultado = construir(PARAMETROS)`, quita esa linea y deja que Forja llame "
    "a construir(params), o lee los valores de PARAMS.")


class _ParametrosBody(BaseModel):
    valores: dict[str, Any]
    confirmar_script: bool = False
    motivo: str | None = Field(default=None, max_length=200)
    # ADR 0055: rehacerla sobre la cabeza que hay delante, no sobre la que se usó al crearla.
    a_mi_cabeza: bool = False


@router.post("/documentos/{doc_id}/parametros", dependencies=[Depends(auth.requiere_token)])
def aplicar_parametros(doc_id: str, body: _ParametrosBody) -> dict[str, Any]:
    """Re-run the document's stored script with new parameter values
    (Phase 5C), in place, through the same path as `ejecutar_script` with
    `documento_id` — so the pre-change snapshot, named solids and note
    re-resolution all keep working. Token-protected like script execution
    (it runs code). Values are validated against the schema's min/max
    first (422, nothing run). Returns the compact document summary +
    ``valores`` + ``ms`` (server-side elapsed time of the re-run)."""
    if doc_id not in _registry:
        raise HTTPException(status_code=404, detail="documento no encontrado")

    # Everything from reading the stored state to saving the new values
    # happens under the per-document lock (fix-review): a concurrent apply
    # or restore can't hand us a stale script/values pair.
    with parametros.bloqueo(doc_id):
        return _aplicar_parametros_bloqueado(doc_id, body.valores, body.confirmar_script,
                                             motivo=_motivo_limpio(body.motivo), a_mi_cabeza=body.a_mi_cabeza)


def guion_vigente(doc_id: str, confirmar_script: bool = False) -> tuple[dict[str, Any], str]:
    """``(estado paramétrico, texto del guion)`` con el que se rehace el documento, o el error de por qué no."""
    if doc_id not in _registry:
        raise HTTPException(status_code=404, detail="documento no encontrado")
    datos = parametros.cargar(doc_id)
    script = datos["script"]
    if not script:
        raise HTTPException(
            status_code=400, detail="documento sin script parametrico (crearlo con ejecutar_script)"
        )
    if "ruta" in script:
        aviso = aviso_script_divergente(doc_id, script)
        if aviso and not confirmar_script:
            raise HTTPException(
                status_code=409,
                detail="no se regenera: " + aviso.split(": ", 1)[1],
            )
        origen = _validar_ruta_permitida(script["ruta"])
        try:
            codigo = origen.read_text()
        except OSError as exc:
            raise HTTPException(status_code=400, detail=f"no se pudo leer la ruta: {exc}") from exc
    else:
        codigo = script["codigo"]
    editada = aviso_geometria_editada(doc_id)
    if editada and not confirmar_script:
        raise HTTPException(status_code=409, detail="no se regenera: " + editada.split(": ", 1)[1])
    return datos, codigo


def _aplicar_parametros_bloqueado(
    doc_id: str, nuevos: dict[str, Any], confirmar_script: bool,
    verificar: Callable[[dict[str, Any], Any, list[str]], None] | None = None,
    motivo: str | None = None, a_mi_cabeza: bool = False,
) -> dict[str, Any]:
    """Body of `aplicar_parametros` (F23a). The caller holds `parametros.bloqueo(doc_id)`;
    the cotas route holds it across its revision check, its listing and this write.
    ``verificar(valores, forma, nombres)`` runs on the staged build (see `_actualizar_documento_desde_script`)."""
    datos, codigo = guion_vigente(doc_id, confirmar_script)
    try:
        esquema = parametros.esquema_desde_codigo(codigo)
        # ADR 0055: a otra cabeza se rehace cualquier guion que la use, declare PARAMETROS o no.
        valores = {} if a_mi_cabeza and not esquema and not nuevos else parametros.aplicar_valores(esquema, datos["valores"], nuevos)
        declarados = materiales.desde_codigo(codigo)
    except (parametros.ParametrosInvalidos, materiales.MaterialesInvalidos) as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    def verificar_staged(forma: Any, nombres: list[str]) -> None:
        if verificar is not None:
            verificar(valores, forma, nombres)

    revision_antes = _revisiones.get(doc_id)
    valores_antes = dict(datos["valores"] or {})
    variables = cabeza_viva.rehacer_con_la_viva(codigo, datos["variables"]) if a_mi_cabeza else datos["variables"]
    inicio = time.perf_counter()
    with _construyendo(doc_id):
        registro = _actualizar_documento_desde_script(
            doc_id,
            codigo,
            datos["timeout"] or scripts_runner.DEFAULT_TIMEOUT,
            parametros.variables_efectivas(variables, valores),
            mensaje_snapshot=(f"{motivo} · {parametros.resumen_valores(valores)}"[:240] if motivo and valores
                              else motivo if motivo
                              else parametros.resumen_valores(valores)),
            verificar=verificar_staged if verificar is not None else None,
            exigir_origen=True,
        )
        ms = round((time.perf_counter() - inicio) * 1000)
        parametros.guardar_valores(doc_id, esquema, valores, variables if a_mi_cabeza else None)
        materiales.aplicar_declaracion(doc_id, declarados, _nombres_piezas(doc_id))
        if "ruta" in datos["script"]:  # confirmed (or matching) file: mark resolved
            git_store.fijar_script_divergente(doc_id, None, None)
        parametros.quitar_geometria_editada(doc_id)  # G4: script rebuilt everything
        confirmar_revision(doc_id)
    respuesta = {**registro, "revision": _revisiones.get(doc_id), "valores": valores, "ms": ms}
    # None on either side means "unknown", never "unchanged".
    if (respuesta["revision"] is not None and revision_antes is not None
            and respuesta["revision"] == revision_antes):
        if valores != valores_antes:
            respuesta["aviso"] = PARAMETROS_SIN_EFECTO
        else:
            respuesta = avisos.sin_efecto(respuesta, avisos.VALORES_YA_ERAN_ESOS)
    return respuesta

def _es_malla(doc_id: str) -> bool:
    ruta = _files.get(doc_id)
    return ruta is not None and ruta.suffix.lower() in _STL_EXTS


# Cotas listings per (doc, revision, inputs): a panel render does not re-project
# (ADR-0023). Bounded: the oldest entry goes first.
_CACHE_COTAS: dict[tuple[str, str, str], dict[str, Any]] = {}
_CACHE_COTAS_MAX = 32


def _codigo_del_script(doc_id: str) -> str | None:
    """Code of the stored script (inline, or the file of its `ruta`); ``None``
    without script. An unreadable `ruta` answers 400, as the re-run would."""
    script = parametros.cargar(doc_id)["script"]
    if not script:
        return None
    if "ruta" in script:
        origen = _validar_ruta_permitida(script["ruta"])
        try:
            return origen.read_text()
        except OSError as exc:
            raise HTTPException(status_code=400, detail=f"no se pudo leer la ruta: {exc}") from exc
    return script["codigo"]


def _clasificar_cotas(doc_id: str, fuente: Any, descriptores: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], str | None]:
    """Drawn dimensions classified for editing. A script document goes by its PARAMETROS
    (F23a, ADR-0023). An imported document (no script) goes by the feature that produces
    each dimension (F23b, ADR-0025): a hole group, two parallel faces or an overall size.
    Returns ``(cotas, aviso)``; `aviso` says why some features could not be recognised."""
    malla = _es_malla(doc_id)
    codigo = _codigo_del_script(doc_id)
    if codigo is not None:
        leidas = cotas.claves_leidas(codigo)
        return cotas.clasificar(descriptores, parametros.cargar(doc_id)["parametros"], malla=malla, leidas=leidas), None
    extras, aviso = ([], None) if malla else cotas_geometria.parallel_face_descriptors(fuente)
    multisolido = not malla and len(fuente.solids()) != 1
    listado = cotas.classify_imported(descriptores + extras, malla=malla, multisolido=multisolido)
    cotas_geometria.attach_anchors(fuente, listado, malla)
    return listado, aviso


def _listar_cotas_de_fuente(
    doc_id: str, fuente: Any, piezas: list[str], parametros_plano: dict[str, tuple[float, str]],
    revision: str | None, nombre: str,
) -> dict[str, Any]:
    """Cotas vivas (ADR-0023, ADR-0025): the drawn dimensions of the sheet (default
    views, all of them drawn) classified for editing. Pure read: no lock here.
    Cached per (doc, revision) when a revision is given: the revision covers the
    geometry, the rest of the inputs go into the key."""
    esquema = parametros.cargar(doc_id)["parametros"]
    codigo = _codigo_del_script(doc_id)
    leidas = cotas.claves_leidas(codigo) if codigo is not None else None
    malla = _es_malla(doc_id)
    clave = None
    if revision is not None:
        clave = (doc_id, revision, json.dumps(
            [parametros_plano, esquema, sorted(leidas or ()), nombre, piezas, malla],
            sort_keys=True, default=str,
        ))
        if clave in _CACHE_COTAS:
            return _CACHE_COTAS[clave]
    try:
        plano = planos.construir(
            fuente, nombre=nombre, piezas=piezas, revision=revision,
            parametros=parametros_plano, opciones=planos.validar("svg"),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    listado, aviso = _clasificar_cotas(doc_id, fuente, plano.cotas)
    resultado: dict[str, Any] = {"revision": revision, "cotas": listado}
    if aviso:
        resultado["aviso"] = aviso
    if clave is not None:
        if len(_CACHE_COTAS) >= _CACHE_COTAS_MAX:
            _CACHE_COTAS.pop(next(iter(_CACHE_COTAS)))
        _CACHE_COTAS[clave] = resultado
    return resultado


@router.get("/documentos/{doc_id}/cotas")
def obtener_cotas(doc_id: str, ligera: bool = Query(default=False)) -> dict[str, Any]:
    """Cotas vivas (F23a, ADR-0023): the plan's drawn dimensions, each with
    `operacion: "parametro"` (editable: `POST .../cotas/aplicar` or the MCP
    `parametros` tool with `cotas`) or `solo_lectura: true` and `razon`.
    `revision` is the revision the listing belongs to; token-free read.
    `ligera` (the viewer, ADR 0049): a big document answers `pesada: true` at once,
    without drawing the sheet."""
    ruta = _files.get(doc_id)
    if ligera and ruta is not None and ruta.exists() and aparte.pesa(ruta.stat().st_size):
        return {"revision": _revisiones.get(doc_id), "cotas": [], "pesada": True}
    fuente, piezas, parametros_plano, revision, nombre = _cargar_fuente_plano(doc_id)
    return _listar_cotas_de_fuente(doc_id, fuente, piezas, parametros_plano, revision, nombre)


def _archivos_estado(doc_id: str, ruta: Path) -> dict[str, bytes]:
    """Bytes of the document's state for a snapshot: the file, notes, named solids, parametros, ensamble."""
    archivos = {ruta.name: ruta.read_bytes()}
    for nombre, camino in (("notas.json", notes.ruta_notas(doc_id)), ("solidos.json", solids.ruta_solidos(doc_id))):
        if camino.exists():
            archivos[nombre] = camino.read_bytes()
    return _con_ensamble_snapshot(_con_parametros_snapshot(archivos, doc_id), doc_id)


def _contenido_step(forma: Any) -> bytes:
    with tempfile.TemporaryDirectory(prefix="cotas-step-") as carpeta:
        destino = Path(carpeta) / "pieza.step"
        b123d_kernel.export_to_step(forma, destino)
        return destino.read_bytes()


def _contenido_stl(doc_id: str, ruta: Path, escala: tuple[str, float, float]) -> tuple[bytes, bytes | None]:
    """Scaled STL bytes, and the parts sidecar when the document has one (multi-part meshes,
    as `incorporar` rebuilds them). The scale is applied to each part with the same origin."""
    eje, factor, origen = escala
    actual = mesh.load_stl(ruta)
    entradas = mesh_parts.load(doc_id)
    escaladas = [
        (nombre, cotas_geometria.scale_mesh(parte, eje, factor, origen))
        for nombre, parte in mesh_parts.objects(actual, entradas, Path(_registry[doc_id]["nombre"]).stem)
    ]
    combinada, nuevas = mesh_parts.combine(escaladas)
    return mesh.to_stl_bytes(combinada), (json.dumps(nuevas).encode() if entradas is not None else None)


def _aplicar_cotas_importadas(
    doc_id: str, cambios: dict[str, Any], listado: list[dict[str, Any]], fuente: Any, malla: bool,
) -> Any:
    """F23b (ADR-0025): one live dimension of an imported document. Refusals answer 422
    `{error, mensaje}` (and `razon` for a wall); nothing is written before the edit is verified."""
    design_state.require_unprotected_legacy_edit(doc_id)
    try:
        cota, valor = cotas.resolve_geometric(listado, cambios)
    except cotas.CotaNoEncontrada as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except cotas.CotaInvalida as exc:
        return JSONResponse(status_code=422, content={"error": True, "mensaje": str(exc)})
    try:
        edicion = cotas_geometria.apply_edit(fuente, cota, valor, malla=malla)
    except cotas_geometria.EditRejected as exc:
        contenido = {"error": True, "mensaje": str(exc)}
        if exc.razon:
            contenido["razon"] = exc.razon
        return JSONResponse(status_code=422, content=contenido)
    respuesta = _escribir_geometria_importada(
        doc_id, edicion, f"editar cota a {valor:g} mm ({cota['operacion']})"
    )
    return {**respuesta, "editadas": [edicion.editada]}


def _escribir_geometria_importada(doc_id: str, edicion: Any, mensaje: str) -> dict[str, Any]:
    """Commit a verified geometric edit (F23b): the new file and its sidecar are built
    and re-analysed as temporary files first; only then the previous state is snapshotted
    and the files are renamed into place. A failure before the snapshot leaves no trace."""
    ruta = _files[doc_id]
    if ruta is None or not ruta.exists():
        raise HTTPException(status_code=404, detail="archivo del documento no encontrado")
    extension = ruta.suffix.lower()
    es_step = extension in _STEP_EXTS
    previos = _archivos_estado(doc_id, ruta)
    notas_previas = notes.ruta_notas(doc_id).read_bytes() if notes.ruta_notas(doc_id).exists() else None
    sidecar_previo = solids.cargar(doc_id)
    tmp_geometria = ruta.with_name(f".{ruta.stem}.cotas{extension}")
    tmp_sidecar = solids.ruta_solidos(doc_id).with_name(f".{doc_id}.cotas.solidos.json")
    try:
        if es_step:
            contenido = _contenido_step(edicion.forma)
            sidecar: bytes | None = json.dumps(solids.entradas_tras_edicion(sidecar_previo, edicion.forma)).encode()
        else:
            contenido, sidecar = _contenido_stl(doc_id, ruta, edicion.escala)
        tmp_geometria.write_bytes(contenido)
        analisis = _analyze(tmp_geometria, extension)
        if sidecar is not None:
            tmp_sidecar.write_bytes(sidecar)
    except Exception as exc:  # noqa: BLE001 - nothing committed yet: report and clean up
        tmp_geometria.unlink(missing_ok=True)
        tmp_sidecar.unlink(missing_ok=True)
        raise HTTPException(status_code=422, detail=f"la geometría editada no se pudo verificar: {exc}") from exc
    cabeza_previa = git_store.cabeza(doc_id)
    snapshot = versioning.crear_snapshot(doc_id, mensaje, previos)
    cabeza_snapshot = git_store.cabeza(doc_id)
    try:
        os.replace(tmp_geometria, ruta)
        if sidecar is not None:
            os.replace(tmp_sidecar, solids.ruta_solidos(doc_id))
    except OSError as exc:  # noqa: BLE001 - rollback: history first, then the files' bytes
        tmp_geometria.unlink(missing_ok=True)
        tmp_sidecar.unlink(missing_ok=True)
        try:
            git_store.deshacer_commit(doc_id, cabeza_snapshot, cabeza_previa)
        except git_store.GitError as exc_git:
            raise HTTPException(
                status_code=500,
                detail=f"la edición falló y el historial no se pudo revertir: {exc_git}",
            ) from exc_git
        ruta.write_bytes(previos[ruta.name])
        if "solidos.json" in previos:
            solids.ruta_solidos(doc_id).write_bytes(previos["solidos.json"])
        raise HTTPException(status_code=422, detail=f"no se pudo guardar la edición; se restauró el documento: {exc}") from exc
    if es_step and notas_previas is not None:
        _reresolver_notas(doc_id, edicion.forma, notas_previas)
    _registry[doc_id] = {"id": doc_id, "nombre": _registry[doc_id]["nombre"], **analisis}
    _borrar_cache_malla(doc_id)
    import ramas  # noqa: PLC0415 - ramas imports documents; its branch cache is per geometry revision

    ramas.borrar_cache(doc_id)
    confirmar_revision(doc_id)
    return {**_registry[doc_id], "revision": _revisiones.get(doc_id), "snapshot_previo": snapshot, "mensaje": mensaje}


class _CotasBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    revision: str
    cotas: dict[str, Any]
    confirmar_script: bool = False


@router.post("/documentos/{doc_id}/cotas/aplicar", dependencies=[Depends(auth.requiere_token)])
def aplicar_cotas(doc_id: str, body: _CotasBody) -> dict[str, Any]:
    """Edit live dimensions (F23a, ADR-0023): `{revision, cotas: {id_cota: valor}}`.
    The revision must be the one the ids were read at (409 otherwise). Each
    dimension is translated to its PARAMETROS key and applied through the same
    path as `POST .../parametros`, but verified first: the staged build is
    measured before anything is written, and a dimension that does not follow
    its parameter answers 422 `{error: true, mensaje}` with nothing committed
    (no revision, no snapshot, files and history unchanged). Under the document
    lock from the revision check to the write. Replies with the usual summary
    plus `editadas`: value before/after and the re-measured error."""
    if doc_id not in _registry:
        raise HTTPException(status_code=404, detail="documento no encontrado")
    with parametros.bloqueo(doc_id):
        if doc_id not in _registry:
            raise HTTPException(status_code=404, detail="documento no encontrado")
        if body.revision != _revisiones.get(doc_id):
            raise HTTPException(
                status_code=409, detail="revision obsoleta: el documento cambio; vuelve a leer las cotas"
            )
        fuente, piezas, parametros_plano, revision, nombre = _cargar_fuente_plano_bloqueado(doc_id)
        antes = _listar_cotas_de_fuente(doc_id, fuente, piezas, parametros_plano, revision, nombre)
        if _codigo_del_script(doc_id) is None:  # F23b: an imported document, edited by feature
            return _aplicar_cotas_importadas(doc_id, body.cotas, antes["cotas"], fuente, _es_malla(doc_id))
        try:
            nuevos = cotas.resolver_edicion(antes["cotas"], body.cotas)
        except cotas.CotaNoEncontrada as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except cotas.CotaInvalida as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        informe: list[dict[str, Any]] = []

        def verificar(valores: dict[str, Any], forma: Any, nombres: list[str]) -> None:
            """Staged build, nothing written: the dimensions as the edit would leave them."""
            entradas = solids.construir_entradas(forma, nombres)
            despues_staged = _listar_cotas_de_fuente(
                doc_id, forma, _nombres_piezas_plano(entradas), _parametros_para_plano(doc_id, valores), None, nombre,
            )
            informe.extend(cotas.tras_aplicar(antes["cotas"], despues_staged["cotas"], body.cotas))
            cotas.exigir_seguimiento(informe)

        try:
            respuesta = _aplicar_parametros_bloqueado(doc_id, nuevos, body.confirmar_script, verificar=verificar)
        except cotas.CotaNoSigue as exc:
            return JSONResponse(status_code=422, content={"error": True, "mensaje": str(exc)})
    return {**respuesta, "editadas": informe}



@router.get("/documentos/{doc_id}/materiales")
def obtener_materiales(doc_id: str) -> dict[str, Any]:
    """Token-free (fdm-D): ``{materiales: {pieza: {material?, color?,
    extrusor?}}, piezas: [nombres]}`` — only pieces that exist now."""
    if doc_id not in _registry:
        raise HTTPException(status_code=404, detail="documento no encontrado")
    nombres = _nombres_piezas(doc_id)
    return {"materiales": materiales.cargar(doc_id, nombres), "piezas": nombres}


class _MaterialesBody(BaseModel):
    materiales: dict[str, Any]
    reemplazar: bool = False


@router.post("/documentos/{doc_id}/materiales", dependencies=[Depends(auth.requiere_token)])
def cambiar_materiales(doc_id: str, body: _MaterialesBody) -> dict[str, Any]:
    """Change per-piece materials WITHOUT re-running the script (fdm-D):
    ``{materiales: {pieza: material | null}, reemplazar?}`` — short text or
    ``{material?, color?, extrusor?}``; ``null`` removes; unknown pieces or
    bad values -> 422 and nothing written. Snapshots the current state
    first (undoable via `restaurar`). Geometry revision is unchanged."""
    if doc_id not in _registry:
        raise HTTPException(status_code=404, detail="documento no encontrado")
    with parametros.bloqueo(doc_id):
        if doc_id not in _registry:
            raise HTTPException(status_code=404, detail="documento no encontrado")
        ruta = _files.get(doc_id)
        if ruta is None or not ruta.exists():
            raise HTTPException(status_code=404, detail="archivo del documento no encontrado")
        nombres = _nombres_piezas(doc_id)
        try:
            # Validate first (dry run on the merge rules) so a bad request
            # leaves neither a snapshot nor a write behind.
            if len(body.materiales) > materiales.MAX_MATERIALES:
                raise materiales.MaterialesInvalidos(
                    f"demasiadas piezas (maximo {materiales.MAX_MATERIALES})"
                )
            for nombre, valor in body.materiales.items():
                if nombre not in nombres:
                    raise materiales.MaterialesInvalidos(f"pieza inexistente en el documento: {nombre!r}")
                if valor is not None:
                    materiales.normalizar_entrada(nombre, valor)
        except materiales.MaterialesInvalidos as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        actuales: dict[str, bytes] = {ruta.name: ruta.read_bytes()}
        ruta_notas_doc = notes.ruta_notas(doc_id)
        if ruta_notas_doc.exists():
            actuales["notas.json"] = ruta_notas_doc.read_bytes()
        ruta_solidos_doc = solids.ruta_solidos(doc_id)
        if ruta_solidos_doc.exists():
            actuales["solidos.json"] = ruta_solidos_doc.read_bytes()
        actuales = _con_parametros_snapshot(actuales, doc_id)
        materiales_antes = materiales.cargar(doc_id, nombres)
        versioning.crear_snapshot(
            doc_id, "materiales: " + ", ".join(list(body.materiales)[:5]),
            _con_ensamble_snapshot(actuales, doc_id),
        )
        try:
            resultado = materiales.actualizar(doc_id, body.materiales, nombres, body.reemplazar)
        except materiales.MaterialesInvalidos as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
    eventos.publicar("anotaciones_actualizadas", doc_id, _revisiones.get(doc_id),
                     ["materiales", "historial"])
    respuesta = {"materiales": resultado, "piezas": nombres}
    if resultado == materiales_antes:
        respuesta = avisos.sin_efecto(respuesta, avisos.MATERIALES_YA_ASIGNADOS)
    return respuesta


def _formato_de(doc_id: str) -> str | None:
    """Format of the stored file: "step" or "stl"; None when no file is
    registered. Single source for the listing, the detail and the upload."""
    ruta = _files.get(doc_id)
    if ruta is None:
        return None
    return "step" if ruta.suffix.lower() in _STEP_EXTS else "stl"


@router.get("/documentos")
def listar_documentos(borradores: bool = False) -> list[dict[str, Any]]:
    """Compact picker/gallery listing, newest geometry first.

    Geometry mtime survives restarts and changes on rebuild/restore, unlike
    registry insertion order or metadata timestamps (which notes may change).
    Format comes from the stored file, not its user-facing display name.

    Drafts (fase 2) are hidden unless ``borradores=true``; the listing first
    sends expired drafts to the papelera (lazy sweep). A draft entry carries
    ``borrador: true`` and ``expira``; every other entry is unchanged.
    """
    # Local import: papelera_routes imports this module.
    from papelera_routes import barrer_borradores

    barrer_borradores()
    entries = []
    for registro in list(_registry.values()):
        path = _files.get(registro["id"])
        if path is None:
            continue
        try:
            modified = path.stat().st_mtime
        except FileNotFoundError:
            # A concurrent deletion must not break the entire gallery.
            continue
        estado = _estado_de_listado(registro["id"])
        es_borrador = papelera.es_borrador(estado)
        if es_borrador and not borradores:
            continue
        entry = {
            "id": registro["id"],
            "nombre": registro["nombre"],
            "volumen": registro["volumen"],
            "solidos": registro["solidos"],
            "formato": _formato_de(registro["id"]),
            "actualizado": datetime.fromtimestamp(modified, timezone.utc).isoformat(),
            "revision": _revisiones.get(registro["id"]),
        }
        if es_borrador:
            entry["borrador"] = True
            entry["expira"] = papelera.expiracion(modified, estado).isoformat()
        entries.append(entry)
    return sorted(entries, key=lambda entry: (
        -datetime.fromisoformat(entry["actualizado"]).timestamp(), entry["id"]
    ))


@router.get("/documentos/{doc_id}")
def obtener_documento(
    doc_id: str,
    tope_solidos: int = Query(default=solids.TOPE_FILAS_POR_DEFECTO, ge=1, le=500),
    umbral_astilla_mm3: float = Query(default=solids.UMBRAL_ASTILLA_MM3_POR_DEFECTO, ge=0.0),
) -> dict[str, Any]:
    """Document summary. When the document has more than one solid, adds a
    compact ``solidos_detalle: {lista, mas, astillas}`` block (Phase 5A,
    feedback item 4) — a single-solid document's response stays exactly as
    compact as before (no extra keys at all)."""
    registro = _registry.get(doc_id)
    if registro is None:
        raise HTTPException(status_code=404, detail="documento no encontrado")
    entradas = solids.cargar(doc_id)
    respuesta: dict[str, Any] = {**registro, "revision": _revisiones.get(doc_id)}
    formato = _formato_de(doc_id)
    if formato is not None:
        respuesta["formato"] = formato
    if entradas and len(entradas) > 1:
        respuesta["solidos_detalle"] = solids.resumen(
            entradas, tope=tope_solidos, umbral_astilla_mm3=umbral_astilla_mm3
        )
    # fdm-D: only present when some piece has a material (stays compact).
    asignados = materiales.cargar(doc_id, _nombres_piezas(doc_id))
    if asignados:
        respuesta["materiales"] = asignados
    respuesta.update(_con_disposiciones(doc_id))
    return respuesta


# Viewer meshes cached on disk per document revision: re-opening an unchanged
# document reads a file instead of re-importing the STEP and re-tessellating.
# Bump _VERSION_MALLA whenever the tessellation/serialisation output changes.
_VERSION_MALLA = "2"  # 2: LOD de vista para modelos grandes
_CACHE_MALLAS = DOCUMENTOS_DIR / ".cache" / "mallas"


def _ruta_cache_malla(doc_id: str, revision: str, components: bool, disposicion: str | None = None) -> Path:
    tipo = "piezas" if components else "stl"
    if disposicion is not None:
        tipo += "-" + hashlib.sha256(disposicion.encode()).hexdigest()[:12]
    return _CACHE_MALLAS / f"{doc_id}.{revision}.v{_VERSION_MALLA}.{tipo}"


def _guardar_cache_malla(
    doc_id: str, revision: str, components: bool, contenido: bytes, disposicion: str | None = None
) -> None:
    try:
        _CACHE_MALLAS.mkdir(parents=True, exist_ok=True)
        destino = _ruta_cache_malla(doc_id, revision, components, disposicion)
        tmp = destino.with_name(destino.name + f".tmp{os.getpid()}")
        tmp.write_bytes(contenido)
        os.replace(tmp, destino)
        # Drop this document's meshes for older revisions/versions.
        sufijo = destino.name.rsplit(".", 1)[-1]
        for viejo in _CACHE_MALLAS.glob(f"{doc_id}.*.{sufijo}"):
            if viejo != destino:
                viejo.unlink(missing_ok=True)
    except OSError:
        logger.warning("no se pudo guardar la malla en cache de %s", doc_id)


def _borrar_cache_malla(doc_id: str) -> None:
    # G3: the per-step meshes of the compare view live next door.
    for cache in (_CACHE_MALLAS, _CACHE_MALLAS.parent / "comparar"):
        for viejo in cache.glob(f"{doc_id}.*"):
            viejo.unlink(missing_ok=True)
    # Historial 2.0: per-step summaries and thumbnails (one dir per doc).
    for sub in ("grafo", "miniaturas_pasos"):
        destino = _CACHE_MALLAS.parent / sub / doc_id
        if destino.is_dir() and destino.resolve().parent == (_CACHE_MALLAS.parent / sub).resolve():
            shutil.rmtree(destino, ignore_errors=True)


_TURNOS_MALLA: dict[str, threading.Lock] = {}
_TURNOS_MALLA_LOCK = threading.Lock()


def _turno_de_malla(doc_id: str) -> threading.Lock:
    with _TURNOS_MALLA_LOCK:
        return _TURNOS_MALLA.setdefault(doc_id, threading.Lock())


def _malla_guardada(doc_id: str, revision: str, components: bool, disposicion: str | None, tipo_mime: str) -> Response | None:
    if not revision:
        return None
    cache = _ruta_cache_malla(doc_id, revision, components, disposicion)
    # ADR 0055: las guardadas sin colores por unas caras sueltas se rehacen, una vez, con ellos.
    if not cache.is_file() or "o sin una pieza propietaria".encode() in (guardada := cache.read_bytes())[:2048]:
        return None
    return Response(content=guardada, media_type=tipo_mime, headers={"X-Forja-Revision": revision, "X-Forja-Cache": "hit", "Cache-Control": "no-store"})


@router.get("/documentos/{doc_id}/malla")
def obtener_malla(
    doc_id: str,
    components: bool = Query(default=False, alias="componentes"),
    disposicion: str | None = Query(default=None, max_length=solids.NOMBRE_MAX_LEN),
) -> Response:
    """Binary STL for the viewer, or an FJP1 envelope with per-piece ranges.
    ``disposicion`` (ADR-0043) asks for another arrangement of the same pieces."""
    if doc_id not in _registry:
        raise HTTPException(status_code=404, detail="documento no encontrado")
    try:
        disposicion = disposiciones.resolver(doc_id, _files.get(doc_id), disposicion)
    except disposiciones.DisposicionDesconocida as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    tipo_mime = "application/vnd.forja.piezas" if components else "model/stl"
    revision = _revisiones.get(doc_id, "")
    respuesta = _malla_guardada(doc_id, revision, components, disposicion, tipo_mime)
    if respuesta is not None:
        return respuesta
    # Varias visitas a la vez de una pieza grande comparten un solo cálculo: las que esperan leen lo guardado.
    with _turno_de_malla(doc_id):
        revision = _revisiones.get(doc_id, "")
        respuesta = _malla_guardada(doc_id, revision, components, disposicion, tipo_mime)
        if respuesta is not None:
            return respuesta
        contenido = _calcular_malla(doc_id, components, disposicion)
        revision_final = _revisiones.get(doc_id, "")
        if revision and revision_final == revision:
            _guardar_cache_malla(doc_id, revision, components, contenido, disposicion)
        return Response(content=contenido, media_type=tipo_mime, headers={"X-Forja-Revision": revision_final, "X-Forja-Cache": "miss", "Cache-Control": "no-store"})


def _malla_en_disposicion(doc_id: str, ruta: Path, components: bool, disposicion: str) -> bytes:
    shape, entradas, _nombre = _leer_en_disposicion(doc_id, ruta, disposicion)
    if not components:
        return mesh.to_stl_bytes(mesh.tessellate_to_trimesh_con_caras_tolerante(shape, vista=True)[0])
    info = b123d_kernel.analyze(shape)
    return piece_mesh.from_step(
        shape, entradas, metadata_available=True, bbox=list(info.bbox), volume=info.volumen,
        allow_invalid_preview=not info.valido,
    )


def _calcular_malla(doc_id: str, components: bool, disposicion: str | None = None) -> bytes:
    with parametros.bloqueo(doc_id):
        # Deletion and geometry updates use the same per-document lock. Check
        # again after acquiring it so a request that waited behind a delete
        # cannot read stale registry or sidecar state.
        registro = _registry.get(doc_id)
        if registro is None:
            raise HTTPException(status_code=404, detail="documento no encontrado")
        ruta = _files.get(doc_id)
        if ruta is None or not ruta.exists():
            raise HTTPException(status_code=404, detail="archivo del documento no encontrado")

        ext = ruta.suffix.lower()
        if disposicion is not None:
            return _malla_en_disposicion(doc_id, ruta, components, disposicion)
        if ext in _STEP_EXTS:
            shape = b123d_kernel.import_from_step(ruta)
            _exigir_geometria(shape)
            if components:
                entries = solids.cargar(doc_id)
                content = piece_mesh.from_step(
                    shape,
                    entries,
                    metadata_available=entries is not None,
                    bbox=registro["bbox"],
                    volume=registro["volumen"],
                    allow_invalid_preview=not registro["valido"],
                )
                return content
            if registro["valido"]:
                tri_mesh, _indices = mesh.tessellate_to_trimesh_con_caras(shape, vista=True)
            else:
                # Invalid STEP (e.g. community reconstructions): skip faces
                # OCC cannot mesh instead of failing the whole preview.
                tri_mesh, _indices, _omitidas = mesh.tessellate_to_trimesh_con_caras_tolerante(shape, vista=True)
        elif ext in _STL_EXTS:
            tri_mesh = mesh.load_stl(ruta)
            if components:
                content = piece_mesh.from_stl(
                    tri_mesh, bbox=registro["bbox"], volume=registro["volumen"],
                    entries=mesh_parts.load(doc_id)
                )
                return content
        else:
            raise HTTPException(status_code=400, detail="formato de documento no soportado")

        return mesh.to_stl_bytes(tri_mesh)


# Phase 10.1 — read-only download under a real-filename path, for OrcaSlicer's
# `orcaslicer://open?file=<url>` downloader: it names the saved file after the
# text following the LAST "/" of the decoded URL (query string included), so
# the path must end in `name.stl|name.3mf`. The client-supplied stem is ignored.
_RE_ARCHIVO_DESCARGA = re.compile(r"[A-Za-z0-9_-]{1,64}\.(stl|3mf|svg|pdf|dxf)")
_TIPOS_DESCARGA = {
    "stl": "model/stl",
    "3mf": "model/3mf",
    "svg": "image/svg+xml",
    "pdf": "application/pdf",
    "dxf": "image/vnd.dxf",
}
# Drawing files (F22) can carry script-like text (SVG is XML): never sniffed,
# never allowed to load or run anything when a browser opens them.
_CABECERAS_PLANO = {
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
}
# Same charset as named solids (letters/digits/_/- incl. accents and ñ).
_RE_PIEZA_DESCARGA = re.compile(r"[\w-]{1,64}")
# Upper bound on triangles a download builds in memory (checked after
# tessellation, so it bounds the 3MF/STL serialisation, not the B-rep
# tessellation). Measured 2026-10-01 on the largest documents in
# `documentos_data/`: 535,596 tri (STL) -> 3MF in 3.5 s; 395,222 tri (STEP)
# -> 5.5 s; 646,158 tri (STEP, the largest) -> 15 s, 8.2 MB 3MF, process peak
# RSS 761 MB. `casa_del_arbol` (178,472 tri) is far below. 1,000,000 keeps
# every existing document downloadable (1.5x the largest) while bounding the
# worst case at ~25 s / ~1.2 GB (linear extrapolation).
MAX_TRIANGULOS_DESCARGA = 1_000_000

logger = logging.getLogger(__name__)


_DETALLE_SIN_GEOMETRIA = "el documento no tiene geometria (archivo vacio o danado)"


def _geometria_vacia(forma: Any) -> bool:
    """True for a shape/mesh without a single face (e.g. a corrupt STEP,
    which imports as an empty compound instead of raising)."""
    caras = forma.faces if isinstance(forma, trimesh.Trimesh) else forma.faces()
    return len(caras) == 0


def _exigir_geometria(forma: Any) -> None:
    """400 for an empty shape. Call right after `import_from_step`, before any
    mesh-cache or disk write, so a corrupt STEP is never cached or exported."""
    if _geometria_vacia(forma):
        raise HTTPException(status_code=400, detail=_DETALLE_SIN_GEOMETRIA)


def _slug_descarga(nombre: str) -> str:
    """ASCII `[A-Za-z0-9_-]{1,64}` stem derived from a document name
    (accents folded, emoji/other dropped, empty -> `modelo`). Never contains
    CR/LF or quotes, so it is safe inside a quoted header value."""
    base = Path(str(nombre)).stem
    ascii_ = unicodedata.normalize("NFKD", base).encode("ascii", "ignore").decode("ascii")
    return re.sub(r"[^A-Za-z0-9_-]+", "_", ascii_).strip("_")[:64].strip("_") or "modelo"


def _descarga_plano(doc_id: str, formato: str) -> Response:
    """Drawing sheet download (F22). The document is read under its lock; the
    projection runs after the lock is released, so a slow sheet never holds up
    edits of the same document. Only the loaded shape is used afterwards."""
    with parametros.bloqueo(doc_id):
        registro = _registry.get(doc_id)
        if registro is None:
            raise HTTPException(status_code=404, detail="documento no encontrado")
        ruta = _files.get(doc_id)
        if ruta is None or not ruta.exists():
            raise HTTPException(status_code=404, detail="archivo del documento no encontrado")
        nombre = registro["nombre"]
        ext_origen = ruta.suffix.lower()
        try:
            if ext_origen in _STEP_EXTS:
                shape = b123d_kernel.import_from_step(ruta)
                entradas = solids.cargar(doc_id)
            elif ext_origen in _STL_EXTS:
                shape = mesh.load_stl(ruta)
                entradas = mesh_parts.load(doc_id)
            else:
                raise HTTPException(status_code=400, detail="formato de documento no soportado")
            if _geometria_vacia(shape):
                raise HTTPException(status_code=400, detail=_DETALLE_SIN_GEOMETRIA)
            piezas = _nombres_piezas_plano(entradas)
            parametros_plano = _parametros_para_plano(doc_id)
            revision = _revisiones.get(doc_id)
        except HTTPException:
            raise
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except (OSError, KeyError, TypeError) as exc:
            raise HTTPException(
                status_code=400,
                detail=f"no se pudo generar la descarga: el documento no se puede leer ({type(exc).__name__})",
            ) from exc
        except Exception:  # noqa: BLE001 - a defect: leave a trace, answer 500
            logger.exception("descarga %s: fallo inesperado al cargar el plano %s", doc_id, formato)
            raise HTTPException(status_code=500, detail="error interno al generar la descarga") from None
    # Lock released: from here on only the loaded shape and copies of the metadata are used.
    try:
        contenido = planos.escribir(
            planos.construir(
                shape,
                nombre=nombre,
                piezas=piezas,
                revision=revision,
                parametros=parametros_plano,
                opciones=planos.validar(formato),
            ),
            formato,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception:  # noqa: BLE001 - a defect: leave a trace, answer 500
        logger.exception("descarga %s: fallo inesperado al generar %s", doc_id, formato)
        raise HTTPException(status_code=500, detail="error interno al generar la descarga") from None
    return Response(
        content=contenido,
        media_type=_TIPOS_DESCARGA[formato],
        headers={
            "Content-Disposition": f'attachment; filename="{_slug_descarga(nombre)}.{formato}"',
            "Cache-Control": "no-store",
            **_CABECERAS_PLANO,
        },
    )


@router.api_route("/documentos/{doc_id}/descarga/{archivo:path}", methods=["GET", "HEAD"])
def descargar_documento(request: Request, doc_id: str, archivo: str) -> Response:
    """STL or 3MF bytes of a document, built in memory (nothing is written
    under `documentos_data`). Token-free like `/malla` and `/exportar`:
    OrcaSlicer's downloader cannot send custom headers.

    A bare trailing "?" (`x.stl?`) is NOT observable here: uvicorn (both
    httptools and h11, verified 2026-10-01) splits the target at the first
    "?" and hands the app an empty `query_string` and a `raw_path` without
    it, so it is served exactly like `x.stl`. Link builders must therefore
    never emit a "?"."""
    # Optional single piece: `.../descarga/<pieza>/<slug>.<ext>` (Orca names
    # the file after the last segment, so the piece goes before it).
    pieza: str | None = None
    if "/" in archivo:
        pieza, archivo = archivo.rsplit("/", 1)
        if not _RE_PIEZA_DESCARGA.fullmatch(pieza):
            raise HTTPException(status_code=404, detail="archivo no encontrado")
    coincidencia = _RE_ARCHIVO_DESCARGA.fullmatch(archivo)
    # Orca keeps everything after the last "/" (query string included) as the
    # file name, so a URL carrying a query would be saved as `x.stl?a=b`.
    if request.url.query:
        raise HTTPException(status_code=404, detail="archivo no encontrado")
    # Starlette's `{archivo:path}` regex ends in `$`, which lets a trailing
    # "\n" slip out of the captured value: also require the real path to end
    # exactly with the captured tail.
    sufijo = "/descarga/" + (f"{pieza}/" if pieza else "") + archivo
    if coincidencia is None or not request.scope["path"].endswith(sufijo):
        raise HTTPException(status_code=404, detail="archivo no encontrado")
    formato = coincidencia.group(1)
    if formato in planos.FORMATOS_PLANO and pieza:
        raise HTTPException(status_code=400, detail="los planos son del documento completo, no de una pieza")
    # Clamp the id (characters AND UTF-8 bytes) before any lookup.
    if not notes._doc_id_valido(doc_id) or doc_id not in _registry:
        raise HTTPException(status_code=404, detail="documento no encontrado")
    if formato in planos.FORMATOS_PLANO:
        return _descarga_plano(doc_id, formato)
    with parametros.bloqueo(doc_id):
        # Re-check inside the lock: a delete may have won the race.
        registro = _registry.get(doc_id)
        if registro is None:
            raise HTTPException(status_code=404, detail="documento no encontrado")
        ruta = _files.get(doc_id)
        if ruta is None or not ruta.exists():
            raise HTTPException(status_code=404, detail="archivo del documento no encontrado")
        ext_origen = ruta.suffix.lower()
        too_big = HTTPException(
            status_code=413,
            detail=f"malla demasiado grande para descargar (maximo {MAX_TRIANGULOS_DESCARGA} triangulos)",
        )
        # A corrupt STEP can import as an empty shape instead of raising.
        sin_geometria = HTTPException(status_code=400, detail=_DETALLE_SIN_GEOMETRIA)
        # Error policy (Phase 10.1 fix round 2). Expected on-disk drift ->
        # clean 4xx and NO traceback in the log: a missing/corrupt STEP or STL
        # (OSError, kernel import errors), a `solidos.json` that disagrees
        # with the geometry (`objetos_3mf` -> ValueError, the same 400
        # `exportar` returns) or has an unexpected shape (KeyError/TypeError).
        # `solids.cargar` already maps unreadable JSON to None (one default
        # object). Anything else is a server defect: logged WITH its
        # traceback and answered with a generic 500 (never blamed on the
        # user's data). HTTPExceptions raised here pass through untouched.
        try:
            if ext_origen in _STEP_EXTS:
                # ADR-0043: what goes to the slicer is the plate, when there is one. A piece
                # that is not on it (a reference body) still downloads from the main one.
                shape, entradas, plato = _leer_en_disposicion(doc_id, ruta, None, para_imprimir=True)
                if pieza and plato and not any(e["nombre"] == pieza for e in entradas or []):
                    shape, entradas, plato = _leer_en_disposicion(doc_id, ruta, None)
                if formato == "stl" and not pieza:
                    entradas = None
            elif ext_origen in _STL_EXTS:
                shape = mesh.load_stl(ruta)
                entradas = mesh_parts.load(doc_id)
            else:
                raise HTTPException(status_code=400, detail="formato de documento no soportado")

            # One emptiness check for both formats, BEFORE the format-specific
            # builders: otherwise a corrupt STEP that has a sidecar reaches
            # `objetos_3mf` first and surfaces as a misleading sidecar
            # mismatch instead of the real cause.
            if _geometria_vacia(shape):
                raise sin_geometria

            if pieza:
                objetos, _inciertos = export_solidos.objetos_3mf(
                    shape, entradas, Path(registro["nombre"]).stem or "pieza"
                )
                objetos = [o for o in objetos if o[0] == pieza]
                if not objetos:
                    raise HTTPException(status_code=404, detail="pieza no encontrada")
                if sum(len(m.faces) for _n, m in objetos) > MAX_TRIANGULOS_DESCARGA:
                    raise too_big
                contenido = (
                    mesh.to_stl_bytes(objetos[0][1])
                    if formato == "stl"
                    else export_solidos.bytes_3mf(objetos, materiales.cargar(doc_id))
                )
            elif formato == "stl":
                tri_mesh = shape if ext_origen in _STL_EXTS else mesh.tessellate_para_exportar(shape)
                if len(tri_mesh.faces) > MAX_TRIANGULOS_DESCARGA:
                    raise too_big
                contenido = mesh.to_stl_bytes(tri_mesh)
            else:
                objetos, _inciertos = export_solidos.objetos_3mf(
                    shape, entradas, Path(registro["nombre"]).stem or "pieza"
                )
                if sum(len(m.faces) for _n, m in objetos) > MAX_TRIANGULOS_DESCARGA:
                    raise too_big
                contenido = export_solidos.bytes_3mf(
                    objetos, materiales.cargar(doc_id) if entradas else None
                )
        except HTTPException:
            raise
        except ValueError as exc:  # same mapping and message as `exportar`
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except (OSError, KeyError, TypeError) as exc:  # expected drift: clean 400, no traceback
            raise HTTPException(
                status_code=400,
                detail=f"no se pudo generar la descarga: el documento no se puede leer ({type(exc).__name__})",
            ) from exc
        except Exception:  # noqa: BLE001 - a defect: leave a trace, answer 500
            logger.exception("descarga %s: fallo inesperado al generar %s", doc_id, formato)
            raise HTTPException(
                status_code=500, detail="error interno al generar la descarga"
            ) from None
        slug = _slug_descarga(registro["nombre"])
        if pieza:
            slug = f"{slug}_{_slug_descarga(pieza)}"[:64]

    return Response(
        content=contenido,
        media_type=_TIPOS_DESCARGA[formato],
        headers={
            "Content-Disposition": f'attachment; filename="{slug}.{formato}"',
            "Cache-Control": "no-store",
        },
    )


def _parametros_para_plano(doc_id: str, valores: dict[str, Any] | None = None) -> dict[str, tuple[float, str]]:
    """PARAMETROS of a script document as ``{clave: (valor, unidad)}`` (the
    values in force, or ``valores`` when given: the staged ones of an edit).
    Pure read of the sidecar: callers may hold the lock."""
    meta = parametros.cargar(doc_id)
    valores = meta["valores"] if valores is None else valores
    resultado: dict[str, tuple[float, str]] = {}
    for clave, entrada in meta["parametros"].items():
        valor = valores.get(clave, entrada["valor"])
        resultado[clave] = (float(valor), str(entrada.get("unidad") or ""))
    return resultado


def _nombres_piezas_plano(entradas: list[dict[str, Any]] | None) -> list[str]:
    """Solid names of a document's breakdown (mesh part sidecars without a
    name contribute nothing)."""
    return list(dict.fromkeys(str(e["nombre"]) for e in (entradas or []) if isinstance(e, dict) and "nombre" in e))


def _cargar_fuente_plano(doc_id: str) -> tuple[Any, list[str], dict[str, tuple[float, str]], str | None, str]:
    """Shape or mesh of a document for a drawing, read under the document lock
    (the lock is released before the projection runs, ADR-0021)."""
    with parametros.bloqueo(doc_id):
        return _cargar_fuente_plano_bloqueado(doc_id)


def _cargar_fuente_plano_bloqueado(doc_id: str) -> tuple[Any, list[str], dict[str, tuple[float, str]], str | None, str]:
    """Body of `_cargar_fuente_plano`: the caller holds `parametros.bloqueo(doc_id)` (F23a)."""
    registro = _registry.get(doc_id)
    if registro is None:
        raise HTTPException(status_code=404, detail="documento no encontrado")
    ruta = _files.get(doc_id)
    if ruta is None or not ruta.exists():
        raise HTTPException(status_code=404, detail="archivo del documento no encontrado")
    ext_origen = ruta.suffix.lower()
    if ext_origen in _STEP_EXTS:
        fuente = b123d_kernel.import_from_step(ruta)
        entradas = solids.cargar(doc_id)
    elif ext_origen in _STL_EXTS:
        fuente = mesh.load_stl(ruta)
        entradas = None
    else:
        raise HTTPException(status_code=400, detail="formato de documento no soportado")
    if _geometria_vacia(fuente):
        raise HTTPException(status_code=400, detail=_DETALLE_SIN_GEOMETRIA)
    parametros_plano = _parametros_para_plano(doc_id)
    revision = _revisiones.get(doc_id)
    return fuente, _nombres_piezas_plano(entradas), parametros_plano, revision, registro["nombre"]


def _exportar_plano(
    doc_id: str,
    formato: str,
    vistas: str | None,
    escala: str | None,
    papel: str,
    proyeccion: str,
    detalle: bool,
) -> dict[str, Any]:
    """Drawing sheet (ADR-0021): read-only, no history entry, no snapshot; the
    file is a derived artifact under `exportados` named after the document id."""
    try:
        opciones = planos.validar(
            formato, vistas=vistas, escala=escala, papel=papel, proyeccion=proyeccion, detalle=detalle
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    fuente, piezas, parametros_plano, revision, nombre = _cargar_fuente_plano(doc_id)
    EXPORTADOS_DIR.mkdir(parents=True, exist_ok=True)
    try:
        resultado = export_solidos.exportar_plano_documento(
            fuente,
            EXPORTADOS_DIR / f"{doc_id}.{formato}",
            opciones,
            formato=formato,
            nombre=nombre,
            piezas=piezas,
            revision=revision,
            parametros=parametros_plano,
        )
        if "cotas_detalle" in resultado:  # F23a/F23b: each dimension says how it is edited
            resultado["cotas_detalle"], _aviso = _clasificar_cotas(doc_id, fuente, resultado["cotas_detalle"])
            resultado["revision"] = revision
        return resultado
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/documentos/{doc_id}/exportar")
def exportar_documento(
    doc_id: str,
    formato: str = Query(...),
    por_solido: bool = Query(default=False),
    vistas: str | None = Query(default=None),
    escala: str | None = Query(default=None),
    papel: str = Query(default="A4"),
    proyeccion: str = Query(default="tercer_angulo"),
    detalle: bool = Query(default=False),
    disposicion: str | None = Query(default=None, max_length=solids.NOMBRE_MAX_LEN),
) -> dict[str, Any]:
    """Materialize a document under `DOCUMENTOS_DIR/exportados` and return its
    path + size (never the file bytes) — or, with `por_solido=true`, one file
    per named solid (Phase 5B, feedback item 6). Backs the MCP `exportar`
    tool.

    STL is always available (STEP documents are re-tessellated, STL documents
    are copied as-is). STEP is only available for documents that already
    carry a B-rep (i.e. were imported/created as STEP) — a pure mesh (STL)
    document has no solid to re-export as STEP. `3mf` (Phase 5C) is written
    by hand (`export.exportar_3mf_documento`, no `networkx`): ONE package
    with one named object per named solid, for both `por_solido` values —
    a multi-object 3MF is what a slicer wants.

    `por_solido=true` supports named STL regions for STL export and STEP
    documents with a named-solid breakdown
    (`solidos.json`, see `app/solids.py`): geometrically-identical named
    pieces (e.g. 4 chairs from the same script function) collapse into ONE
    file, and the response maps each written filename to every solid name it
    represents (`app/export.py`).
    """
    if doc_id not in _registry:
        raise HTTPException(status_code=404, detail="documento no encontrado")
    if formato in planos.FORMATOS_PLANO:
        return _exportar_plano(doc_id, formato, vistas, escala, papel, proyeccion, detalle)
    with parametros.bloqueo(doc_id):
        resultado = _export_document_locked(doc_id, formato, por_solido, disposicion)
        # Never a silent fallback to the assembled pose when a plate was declared.
        aviso = _con_disposiciones(doc_id).get("aviso_disposiciones")
        return {**resultado, "aviso_disposiciones": aviso} if aviso and formato != "step" else resultado


def _export_document_locked(
    doc_id: str, formato: str, por_solido: bool, disposicion: str | None = None
) -> dict[str, Any]:
    if formato not in export_solidos.FORMATOS_SOPORTADOS:
        raise HTTPException(status_code=400, detail="formato no soportado (usar stl, step, 3mf, svg, pdf o dxf)")

    registro = _registry.get(doc_id)
    if registro is None:
        raise HTTPException(status_code=404, detail="documento no encontrado")
    ruta = _files.get(doc_id)
    if ruta is None or not ruta.exists():
        raise HTTPException(status_code=404, detail="archivo del documento no encontrado")

    EXPORTADOS_DIR.mkdir(parents=True, exist_ok=True)
    ext_origen = ruta.suffix.lower()
    if disposicion and ext_origen not in _STEP_EXTS:
        raise HTTPException(status_code=404, detail=f"el documento no tiene la disposición '{disposicion}'")
    para_imprimir = formato != "step"

    if formato == "3mf":
        destino = EXPORTADOS_DIR / f"{doc_id}.3mf"
        nombre_objeto = Path(registro["nombre"]).stem or "pieza"
        elegida = None
        if ext_origen in _STEP_EXTS:
            shape, entradas_3mf, elegida = _leer_en_disposicion(doc_id, ruta, disposicion, para_imprimir)
        else:
            shape = mesh.load_stl(ruta)
            entradas_3mf = mesh_parts.load(doc_id)
        try:
            resultado_3mf = export_solidos.exportar_3mf_documento(
                shape, entradas_3mf, destino, nombre_por_defecto=nombre_objeto,
                materiales=materiales.cargar(doc_id) if entradas_3mf else None,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        if elegida:
            resultado_3mf["disposicion"] = elegida
        if not por_solido and elegida == disposiciones.resolver(doc_id, ruta, None, True):
            # The token-free download always serves the print arrangement.
            resultado_3mf["descarga"] = (
                f"/documentos/{doc_id}/descarga/{_slug_descarga(registro['nombre'])}.3mf"
            )
        return resultado_3mf

    if por_solido and ext_origen in _STL_EXTS and formato == "stl":
        entries = mesh_parts.load(doc_id)
        if entries is None:
            raise HTTPException(status_code=400, detail="Este STL no tiene piezas identificadas; incorpora documentos para conservar sus nombres.")
        try:
            objects, _ = export_solidos.objetos_3mf(mesh.load_stl(ruta), entries)
            directory = EXPORTADOS_DIR / doc_id
            directory.mkdir(parents=True, exist_ok=True)
            files = {}
            for name, part in objects:
                filename = export_solidos._nombre_archivo_seguro(name, "stl", directory)
                (directory / filename).write_bytes(mesh.to_stl_bytes(part))
                files[filename] = [name]
            result = {"directorio": str(directory), "archivos": files}
            open_parts = mesh.mallas_abiertas(objects)
            if open_parts:
                result["advertencia_malla_abierta"] = export_solidos.advertencia_malla_abierta(open_parts)
            return result
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    if por_solido:
        if ext_origen not in _STEP_EXTS:
            raise HTTPException(
                status_code=400,
                detail="por_solido solo esta disponible para documentos STEP (con desglose de solidos)",
            )
        entradas = solids.cargar(doc_id)
        if not entradas:
            raise HTTPException(
                status_code=400,
                detail="este documento no tiene desglose de solidos (solidos.json ausente)",
            )
        shape, entradas, elegida = _leer_en_disposicion(doc_id, ruta, disposicion, para_imprimir)
        directorio = EXPORTADOS_DIR / doc_id
        abiertas: list[str] = []
        mapa, nombres_inciertos = export_solidos.exportar_por_solido(
            shape, entradas, formato, directorio, abiertas=abiertas
        )
        respuesta: dict[str, Any] = {"directorio": str(directorio), "archivos": mapa}
        if elegida:
            respuesta["disposicion"] = elegida
        if nombres_inciertos:
            # Phase 5B fix-review: `solidos_por_indice` fell back to flat
            # `solido_N` naming (couldn't confidently match stored names to
            # this reimport's geometry) — the filenames above ARE those
            # `solido_N` names, never a silently mislabeled piece.
            respuesta["nombres_inciertos"] = True
        if abiertas:
            # ADR-0016: an open mesh is reported, never repaired or refused.
            respuesta["advertencia_malla_abierta"] = export_solidos.advertencia_malla_abierta(abiertas)
        return respuesta

    destino = EXPORTADOS_DIR / f"{doc_id}.{formato}"

    abiertas: list[str] = []
    elegida = None
    if formato == "stl":
        if ext_origen in _STEP_EXTS:
            shape, _entradas, elegida = _leer_en_disposicion(doc_id, ruta, disposicion, para_imprimir)
            tri_mesh = mesh.tessellate_para_exportar(shape)
            destino.write_bytes(mesh.to_stl_bytes(tri_mesh))
        else:
            # Mesh-only document: copied as-is (ADR-0016), only checked for openness.
            tri_mesh = mesh.load_stl(ruta)
            shutil.copyfile(ruta, destino)
        abiertas = mesh.mallas_abiertas([(Path(registro["nombre"]).stem or "pieza", tri_mesh)])
    elif formato == "step":
        if ext_origen not in _STEP_EXTS:
            raise HTTPException(
                status_code=400,
                detail="no se puede exportar a STEP un documento importado como malla STL",
            )
        if disposicion:
            shape, _entradas, elegida = _leer_en_disposicion(doc_id, ruta, disposicion)
        if elegida:
            b123d_kernel.export_to_step(shape, destino)
        else:
            shutil.copyfile(ruta, destino)

    resultado: dict[str, Any] = {"ruta": str(destino), "tamano_bytes": destino.stat().st_size}
    if elegida:
        resultado["disposicion"] = elegida
    if formato == "stl" and elegida == disposiciones.resolver(doc_id, ruta, None, True):
        resultado["descarga"] = (
            f"/documentos/{doc_id}/descarga/{_slug_descarga(registro['nombre'])}.stl"
        )
    if abiertas:
        resultado["advertencia_malla_abierta"] = export_solidos.advertencia_malla_abierta(abiertas)
    return resultado


@router.get("/documentos/{doc_id}/historial")
def obtener_historial(doc_id: str) -> list[dict[str, Any]]:
    """Compact snapshot history: ``[{id, fecha, mensaje}]``, one entry per
    accepted mutation (creation, script update, notes/strokes CRUD — ADR-0003).
    Never file contents/diffs; see `POST /documentos/{id}/restaurar`."""
    if doc_id not in _registry:
        raise HTTPException(status_code=404, detail="documento no encontrado")
    return versioning.listar_historial(doc_id)


class _RestaurarBody(BaseModel):
    snapshot: str


class _EsperadoBody(BaseModel):
    """Cabeza del historial que el cliente vio (`GET .../deshacer`, ADR-0022)."""
    model_config = ConfigDict(extra="forbid")
    esperado: str


MENSAJE_HISTORIAL_CAMBIADO = ("El historial cambió desde que se leyó (otra edición o un deshacer "
                              "en paralelo). Se recarga antes de volver a intentarlo.")
MENSAJE_SIN_PASO = {
    "deshacer": "No hay ninguna revisión anterior a la que volver.",
    "rehacer": "No hay nada que rehacer: una edición nueva borra el rehacer.",
}


def _estado_deshacer(doc_id: str) -> dict[str, Any]:
    """Cursor calculado desde la cabeza leída una sola vez: el historial
    que se devuelve es exactamente el que tiene esa cabeza."""
    cabeza = git_store.cabeza(doc_id)
    entradas = git_store.log(doc_id, cabeza) if cabeza else []
    return deshacer.estado(entradas, cabeza)


@router.get("/documentos/{doc_id}/deshacer")
def estado_deshacer(doc_id: str) -> dict[str, Any]:
    """Cursor de deshacer y rehacer: ``{puede_deshacer, puede_rehacer,
    cabeza, destino_deshacer, destino_rehacer}``. Solo lee el historial;
    ``destino_*`` es el id del paso que restaurará la acción."""
    if doc_id not in _registry:
        raise HTTPException(status_code=404, detail="documento no encontrado")
    return _estado_deshacer(doc_id)


@router.post("/documentos/{doc_id}/deshacer", dependencies=[Depends(auth.requiere_token)])
def deshacer_documento(doc_id: str, body: _EsperadoBody) -> dict[str, Any]:
    return _mover_historia(doc_id, body.esperado, "deshacer")


@router.post("/documentos/{doc_id}/rehacer", dependencies=[Depends(auth.requiere_token)])
def rehacer_documento(doc_id: str, body: _EsperadoBody) -> dict[str, Any]:
    return _mover_historia(doc_id, body.esperado, "rehacer")


def _mover_historia(doc_id: str, esperado: str, accion: str) -> dict[str, Any]:
    """Deshacer o rehacer: una restauración nueva (nunca reescribe el
    historial), con la misma cerradura y auth que `restaurar`. La cabeza
    se compara bajo la cerradura: dos peticiones con la misma cabeza no
    pueden aplicarse las dos."""
    if doc_id not in _registry:
        raise HTTPException(status_code=404, detail="documento no encontrado")
    ruta = _files.get(doc_id)
    if ruta is None:
        raise HTTPException(status_code=404, detail="archivo del documento no encontrado")

    with parametros.bloqueo(doc_id):
        if doc_id not in _registry:
            raise HTTPException(status_code=404, detail="documento no encontrado")
        estado = _estado_deshacer(doc_id)
        if esperado != estado["cabeza"]:
            raise HTTPException(status_code=409, detail=MENSAJE_HISTORIAL_CAMBIADO)
        destino = estado["destino_deshacer"] if accion == "deshacer" else estado["destino_rehacer"]
        if destino is None:
            raise HTTPException(status_code=409, detail=MENSAJE_SIN_PASO[accion])
        try:
            registro = _restaurar_documento_bloqueado(doc_id, ruta, destino, accion=accion)
        except assemblies.EstadoIncompatible as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        return {**registro, "accion": accion, "destino": destino, "cursor": _estado_deshacer(doc_id)}


@router.post("/documentos/{doc_id}/restaurar", dependencies=[Depends(auth.requiere_token)])
def restaurar_documento(doc_id: str, body: _RestaurarBody) -> dict[str, Any]:
    """Restore ``doc_id`` (file + notes) to a previous snapshot. The
    CURRENT state is snapshotted first too, so restoring is itself an
    undoable edit — never a one-way door.

    Token-protected (ADR-0005: every write route that mutates state, not
    just the code-execution/arbitrary-read ones, must require the shared
    token) — restoring silently overwrites the live file/notes, so it is
    exactly the kind of state-mutating route ADR-0005's consequence already
    anticipated."""
    if doc_id not in _registry:
        raise HTTPException(status_code=404, detail="documento no encontrado")
    ruta = _files.get(doc_id)
    if ruta is None:
        raise HTTPException(status_code=404, detail="archivo del documento no encontrado")

    with parametros.bloqueo(doc_id):
        if doc_id not in _registry:
            raise HTTPException(status_code=404, detail="documento no encontrado")
        try:
            return _restaurar_documento_bloqueado(doc_id, ruta, body.snapshot)
        except assemblies.EstadoIncompatible as exc:
            # A snapshot from a build before the Phase 6.3 vocabulary rename
            # cannot be applied as-is; the message says what to do instead.
            raise HTTPException(status_code=409, detail=str(exc)) from exc


def _restaurar_documento_bloqueado(doc_id: str, ruta: Path, snapshot: str,
                                   accion: str = "restaurar") -> dict[str, Any]:
    try:
        archivos = versioning.leer_snapshot(doc_id, snapshot)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    # Refuse an assembly state this build cannot read *before* the first
    # write (Phase 6.3 fix round): the loop below restores the STEP first and
    # the assembly later, so checking only in `assemblies.restore_files`
    # would report failure after replacing the geometry — and before that
    # check existed this route answered 200 while planting state the very
    # next read could not parse.
    assemblies.validate_snapshot(archivos)
    try:
        mallas.validar_snapshot(archivos)
    except mallas.MallaInvalida as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    actuales: dict[str, bytes] = {}
    if ruta.exists():
        actuales[ruta.name] = ruta.read_bytes()
    ruta_notas_doc = notes.ruta_notas(doc_id)
    if ruta_notas_doc.exists():
        actuales["notas.json"] = ruta_notas_doc.read_bytes()
    ruta_solidos_doc = solids.ruta_solidos(doc_id)
    if ruta_solidos_doc.exists():
        actuales["solidos.json"] = ruta_solidos_doc.read_bytes()
    actuales = _con_parametros_snapshot(actuales, doc_id)
    estado_actual = _con_ensamble_snapshot(actuales, doc_id)
    # Same keys, same sizes first (cheap), then the bytes: a snapshot equal to
    # the live state restores nothing. A missing key on either side is "differs".
    identico = (archivos.keys() == estado_actual.keys()
                and all(len(archivos[n]) == len(estado_actual[n]) for n in archivos)
                and all(archivos[n] == estado_actual[n] for n in archivos))
    # Trailers (ADR-0022): el cursor de deshacer distingue estos commits de
    # una edición normal. Los restaurar sin trailer son anteriores y cuentan
    # como edición.
    mensaje = f"antes de restaurar {snapshot}" if accion == "restaurar" else f"antes de {accion} {snapshot}"
    versioning.crear_snapshot(
        doc_id, mensaje, _con_ensamble_snapshot(actuales, doc_id),
        extra={"Accion": accion, "Destino": snapshot},
    )

    for nombre, contenido in archivos.items():
        if nombre == "notas.json":
            ruta_notas_doc.write_bytes(contenido)
        elif nombre == "solidos.json":
            ruta_solidos_doc.write_bytes(contenido)
        elif nombre in (parametros.NOMBRE_SNAPSHOT, materiales.NOMBRE_SNAPSHOT, design_state.KEY):
            continue  # applied below with the geometry, never written as-is
        elif nombre in (assemblies.STATE_KEY, assemblies.BASE_KEY):
            # Applied through `assemblies.restore_files` below: written here
            # instead, `ensamble.json`/`ensamble_base.step` would land in the
            # documents ROOT, where `recargar_documentos()` globs STEP files
            # at startup and would register a phantom `ensamble_base`
            # document (Phase 6.0 finding 7 / contract C5).
            continue
        elif mallas.es_clave_snapshot(nombre):
            continue  # cuerpos de malla (fase 3a): se aplican tras el bucle
        else:
            (DOCUMENTOS_DIR / nombre).write_bytes(contenido)
    mallas.restaurar_snapshot(DOCUMENTOS_DIR, doc_id, archivos)
    if "notas.json" not in archivos:
        # Ese snapshot es anterior a que existieran notas: restaurarlo debe
        # reflejar fielmente ese estado (sin notas), no dejar las de hoy.
        notes.guardar(doc_id, {"notas": [], "trazos": []})
    # Parametric state (fix-review): snapshot without parametros.json ->
    # the document of that time had no stored script -> non-parametric now.
    # Notes snapshots deliberately contain only notas.json. They undo an
    # annotation, not the current geometry/script or named-solid metadata.
    restaura_geometria = ruta.name in archivos
    if restaura_geometria:
        design_state.restore(doc_id, archivos.get(design_state.KEY))
        parametros.restaurar_estado(doc_id, archivos.get(parametros.NOMBRE_SNAPSHOT))
        materiales.restaurar_estado(doc_id, archivos.get(materiales.NOMBRE_SNAPSHOT))
        # The assembly belongs to the geometry: a geometry snapshot carries
        # its pose state (C2), and one taken before the assembly existed
        # carries none, which removes it (`restore_files({})`) rather than
        # leaving joints pinned to the restored STEP (C3). A notes-only
        # snapshot (no STEP key) skips this entirely: undoing an annotation
        # must not touch the live assembly or its pose (C4).
        assemblies.restore_files(doc_id, {
            nombre: archivos[nombre]
            for nombre in (assemblies.STATE_KEY, assemblies.BASE_KEY)
            if nombre in archivos
        })

    analisis = _analyze(ruta, ruta.suffix.lower())
    registro = {"id": doc_id, "nombre": _registry[doc_id]["nombre"], **analisis}
    _registry[doc_id] = registro
    if restaura_geometria and "solidos.json" not in archivos:
        # Ese snapshot es anterior a que existieran nombres de solido (o el
        # documento de entonces no era STEP): recomputar un desglose plano
        # fresco en vez de dejar un sidecar de un estado distinto.
        if ruta.suffix.lower() in _STEP_EXTS:
            shape = b123d_kernel.import_from_step(ruta)
            solids.guardar(doc_id, solids.construir_entradas(shape))
        else:
            solids.borrar(doc_id)
    previa = _revisiones.get(doc_id)
    confirmar_revision(doc_id)
    if _revisiones.get(doc_id) == previa:
        eventos.publicar("anotaciones_actualizadas", doc_id, previa,
                        ["notas", "historial", "parametros", "ensamble", "materiales"])
    respuesta = {**registro, "revision": _revisiones.get(doc_id)}
    if identico:
        respuesta = avisos.sin_efecto(respuesta, avisos.PASO_IDENTICO)
    return respuesta


@router.delete("/documentos/{doc_id}", dependencies=[Depends(auth.requiere_token)])
def eliminar_documento(doc_id: str) -> dict[str, Any]:
    """Permanently delete ``doc_id``: its stored file, filename sidecar,
    notes file, named-solid metadata, assembly state (`.ensambles/{doc_id}/`,
    Phase 6), any exported artifacts — the ``exportados/{doc_id}.*`` files
    and the per-solid ``exportados/{doc_id}/`` directory — and its full
    snapshot history.

    Token-protected (ADR-0005: deletes state). Not exposed as an MCP tool
    (not needed by the agent workflow) — added for test-isolation: `tests/
    test_mcp_tools.py` exercises the MCP tools against the live backend
    over HTTP (a separate process, so it cannot use the `FORJA_DATA_DIR`
    tmp-dir override `tests/conftest.py` sets for in-process tests) and
    calls this to clean up the throwaway documents it creates instead of
    leaving them in the real `documentos_data/`."""
    # Validated *before* the lock (Phase 6.3): `parametros.bloqueo` creates
    # and keeps one lock per id it is asked about and never evicts, so an id
    # that names no document must not create one (mirrors `app/notes.py`).
    # `_eliminar_documento_bloqueado` re-checks under the lock, so a
    # document deleted in between still gets today's 404.
    if doc_id not in _registry:
        raise HTTPException(status_code=404, detail="documento no encontrado")
    with parametros.bloqueo(doc_id):
        return _eliminar_documento_bloqueado(doc_id)


def _borrar_directorio_exportado(doc_id: str) -> None:
    """Remove ``exportados/{doc_id}/`` — the per-solid export directory
    `exportar_documento`'s ``por_solido=true`` writes (Phase 5B, one file per
    named solid). The sibling file glob only matches ``{doc_id}.*``, so the
    directory outlived every document that ever exported that way.

    The resolved-parent check keeps the deletion inside ``EXPORTADOS_DIR``:
    a ``..``/symlinked id resolves elsewhere and is left alone."""
    directorio = EXPORTADOS_DIR / doc_id
    if directorio.is_dir() and directorio.resolve().parent == EXPORTADOS_DIR.resolve():
        shutil.rmtree(directorio, ignore_errors=True)


def _eliminar_documento_bloqueado(doc_id: str) -> dict[str, Any]:
    if doc_id not in _registry:
        raise HTTPException(status_code=404, detail="documento no encontrado")
    return _purgar_archivos(doc_id)


def _purgar_archivos(doc_id: str) -> dict[str, Any]:
    """Delete everything stored for ``doc_id`` from disk and the registries.
    Caller holds ``parametros.bloqueo(doc_id)``. Works for a live document
    and for one in the papelera (its file is no longer in ``_files``, so it
    is looked up on disk by id)."""
    ruta = _files.pop(doc_id, None)
    if ruta is None:
        ruta = papelera.ruta_archivo(DOCUMENTOS_DIR, doc_id)
    if ruta is not None:
        ruta.unlink(missing_ok=True)
    _ruta_meta(doc_id).unlink(missing_ok=True)
    _ruta_analisis(doc_id).unlink(missing_ok=True)
    _borrar_cache_malla(doc_id)
    notes.ruta_notas(doc_id).unlink(missing_ok=True)
    papelera.borrar_estado(DOCUMENTOS_DIR, doc_id)
    solids.borrar(doc_id)
    disposiciones.borrar(doc_id)
    materiales.borrar(doc_id)
    design_state.path(doc_id).unlink(missing_ok=True)
    shutil.rmtree(DOCUMENTOS_DIR / ".design-assets" / doc_id, ignore_errors=True)
    shutil.rmtree(DOCUMENTOS_DIR / ".design-candidates" / doc_id, ignore_errors=True)
    mallas.quitar(DOCUMENTOS_DIR, doc_id)  # cuerpos de malla (fase 3a): la purga no deja nada
    shutil.rmtree(_dir_origen(doc_id), ignore_errors=True)  # mallas originales de un STL editado por script
    # The assembly is part of the document (Phase 6, ADR-0003/0006: deleting
    # a document must leave nothing of it behind, not even state a restore
    # could not reach); `clear` also removes `.ensambles/<id>/` itself.
    assemblies.clear(doc_id)
    if EXPORTADOS_DIR.exists():
        for ruta_exportada in EXPORTADOS_DIR.glob(f"{doc_id}.*"):
            ruta_exportada.unlink(missing_ok=True)
        _borrar_directorio_exportado(doc_id)
    versioning.borrar_historial(doc_id)
    _registry.pop(doc_id, None)
    _revisiones.pop(doc_id, None)
    medidas.olvidar(doc_id)
    import charla  # su conversación con el agente se va con ella (ADR 0061)
    charla.olvidar(doc_id)
    eventos.publicar("documento_eliminado", doc_id)
    return {"ok": True}
