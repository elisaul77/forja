"""Ingesta y exportacion robustas (plans/ingesta-export-robusta-plan.md, RF-1..RF-7).

- RF-1: open STL upload is accepted (200, valido false), no networkx needed.
- RF-2/RF-3: a corrupt STEP gives 400 on /malla and exportar (stl, 3mf, por_solido),
  with nothing cached and nothing written under exportados/.
- RF-4: a missing file keeps answering 404.
- RF-5/RF-6: the 3MF package is byte-identical across wall-clock time and every
  zip member carries the fixed ZIP epoch 1980-01-01 00:00:00.
- RF-7: valid geometry (single-triangle mesh included) keeps answering 200.
"""
from __future__ import annotations

import io
import time
import zipfile

import numpy as np
import pytest
import trimesh
from fastapi.testclient import TestClient

import auth
import documents
import export
from main import app

client = TestClient(app, raise_server_exceptions=False)

_SCRIPT_TRES_PIEZAS = (
    "from build123d import Box, Pos\n"
    "resultado = {\n"
    "    'mesa': Box(30, 20, 5),\n"
    "    'silla_1': Pos(40, 0, 0) * Box(10, 10, 10),\n"
    "    'silla_2': Pos(60, 0, 0) * Box(10, 10, 10),\n"
    "}\n"
)
_SCRIPT_UNA_PIEZA = "from build123d import Box\nresultado = Box(10, 10, 10)\n"
_SIN_GEOMETRIA = "el documento no tiene geometria (archivo vacio o danado)"
_STEP_CORRUPTO = b"esto no es un STEP"


def _crear(script: str) -> dict:
    resp = client.post(
        "/documentos/script", json={"codigo": script}, headers={"X-Forja-Token": auth.obtener_token()}
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def _subir_stl(malla: trimesh.Trimesh, nombre: str = "pieza.stl"):
    return client.post(
        "/documentos", files={"file": (nombre, malla.export(file_type="stl"), "model/stl")}
    )


def _listado_exportados() -> list[str]:
    if not documents.EXPORTADOS_DIR.exists():
        return []
    return sorted(str(p.relative_to(documents.EXPORTADOS_DIR)) for p in documents.EXPORTADOS_DIR.rglob("*"))


def _caja_abierta() -> trimesh.Trimesh:
    """Box with two faces removed: a non-watertight mesh (open STL)."""
    malla = trimesh.creation.box(extents=(10, 10, 10))
    mascara = np.ones(len(malla.faces), dtype=bool)
    mascara[:2] = False
    malla.update_faces(mascara)
    malla.remove_unreferenced_vertices()
    return malla


# ------------------------------------------------------------------ RF-1


def test_rf1_stl_abierto_sube_200_con_valido_false():
    resp = _subir_stl(_caja_abierta(), "abierta.stl")
    assert resp.status_code == 200, resp.text
    assert resp.json()["valido"] is False


# ------------------------------------------------------------------ RF-2


@pytest.mark.parametrize("componentes", [False, True])
def test_rf2_malla_step_corrupto_da_400_y_no_cachea(componentes):
    creado = _crear(_SCRIPT_TRES_PIEZAS)
    doc_id = creado["id"]
    ruta = documents._files[doc_id]
    original = ruta.read_bytes()
    revision = documents._revisiones.get(doc_id, "")
    assert revision, "el documento debe tener revision para que la cache aplique"
    cache = documents._ruta_cache_malla(doc_id, revision, componentes)
    assert not cache.exists()
    try:
        ruta.write_bytes(_STEP_CORRUPTO)
        for _ in range(2):  # the second call must not be served from a poisoned cache
            resp = client.get(f"/documentos/{doc_id}/malla", params={"componentes": str(componentes).lower()})
            assert resp.status_code == 400, f"status {resp.status_code}, cabeceras {dict(resp.headers)}"
            assert resp.json()["detail"] == _SIN_GEOMETRIA
        assert not cache.exists()
    finally:
        ruta.write_bytes(original)


# ------------------------------------------------------------------ RF-3


@pytest.mark.parametrize(
    ("formato", "por_solido"),
    [("stl", False), ("3mf", False), ("stl", True), ("3mf", True)],
)
def test_rf3_exportar_step_corrupto_da_400_y_no_escribe(formato, por_solido):
    creado = _crear(_SCRIPT_TRES_PIEZAS)
    doc_id = creado["id"]
    ruta = documents._files[doc_id]
    original = ruta.read_bytes()
    antes = _listado_exportados()
    try:
        ruta.write_bytes(_STEP_CORRUPTO)
        resp = client.get(
            f"/documentos/{doc_id}/exportar",
            params={"formato": formato, "por_solido": "true" if por_solido else "false"},
        )
        assert resp.status_code == 400, f"status {resp.status_code}: {resp.text[:200]}"
        assert resp.json()["detail"] == _SIN_GEOMETRIA
        assert _listado_exportados() == antes
    finally:
        ruta.write_bytes(original)


# ------------------------------------------------------------------ RF-4


def test_rf4_archivo_ausente_sigue_en_404():
    creado = _crear(_SCRIPT_TRES_PIEZAS)
    doc_id = creado["id"]
    ruta = documents._files[doc_id]
    original = ruta.read_bytes()
    try:
        ruta.unlink()
        assert client.get(f"/documentos/{doc_id}/malla").status_code == 404
        assert client.get(f"/documentos/{doc_id}/malla", params={"componentes": "true"}).status_code == 404
        for formato, por_solido in [("stl", "false"), ("3mf", "false"), ("stl", "true"), ("3mf", "true")]:
            resp = client.get(
                f"/documentos/{doc_id}/exportar", params={"formato": formato, "por_solido": por_solido}
            )
            assert resp.status_code == 404, (formato, por_solido, resp.text)
    finally:
        ruta.write_bytes(original)


# ------------------------------------------------------------------ RF-5


def test_rf5_bytes_3mf_independiente_del_reloj(monkeypatch):
    objetos = [("pieza", trimesh.creation.box(extents=(10, 10, 10)))]
    instante = [(2026, 1, 2, 3, 4, 5)]

    def reloj_falso(*_args):
        return time.struct_time(instante[0] + (0, 0, 0))

    monkeypatch.setattr(time, "localtime", reloj_falso)
    instante[0] = (2026, 1, 2, 3, 4, 5)
    primero = export.bytes_3mf(objetos)
    instante[0] = (2031, 6, 7, 8, 9, 10)
    segundo = export.bytes_3mf(objetos)
    assert primero == segundo


# ------------------------------------------------------------------ RF-6


def test_rf6_miembros_del_zip_con_fecha_fija_y_contenido_intacto():
    objetos = [
        ("mesa", trimesh.creation.box(extents=(30, 20, 5))),
        ("silla", trimesh.creation.box(extents=(10, 10, 10))),
    ]
    materiales = {"mesa": {"material": "PLA", "color": "#FF0000"}}
    datos = export.bytes_3mf(objetos, materiales)
    with zipfile.ZipFile(io.BytesIO(datos)) as zf:
        infos = zf.infolist()
        assert [i.filename for i in infos] == [
            "[Content_Types].xml",
            "_rels/.rels",
            "3D/3dmodel.model",
            export.RUTA_MODEL_SETTINGS,
        ]
        assert all(i.date_time == (1980, 1, 1, 0, 0, 0) for i in infos), [i.date_time for i in infos]
        assert all(i.compress_type == zipfile.ZIP_DEFLATED for i in infos)
        assert all(i.external_attr == 0o600 << 16 for i in infos)
        assert zf.read("[Content_Types].xml").decode() == export._CONTENT_TYPES_3MF_CON_CONFIG
        assert zf.read("_rels/.rels").decode() == export._RELS_3MF
        assert b'<object id="1" name="mesa"' in zf.read("3D/3dmodel.model")


# ------------------------------------------------------------------ RF-7


def test_rf7_step_valido_sigue_en_200():
    creado = _crear(_SCRIPT_TRES_PIEZAS)
    doc_id = creado["id"]
    assert client.get(f"/documentos/{doc_id}/malla").status_code == 200
    assert client.get(f"/documentos/{doc_id}/malla", params={"componentes": "true"}).status_code == 200
    for formato, por_solido in [("stl", "false"), ("3mf", "false"), ("stl", "true"), ("3mf", "true")]:
        resp = client.get(
            f"/documentos/{doc_id}/exportar", params={"formato": formato, "por_solido": por_solido}
        )
        assert resp.status_code == 200, (formato, por_solido, resp.text)


def test_rf7_triangulo_unico_sigue_en_200():
    triangulo = trimesh.Trimesh(
        vertices=[[0, 0, 0], [10, 0, 0], [0, 10, 0]], faces=[[0, 1, 2]], process=False
    )
    creado = _subir_stl(triangulo, "triangulo.stl")
    assert creado.status_code == 200, creado.text
    doc_id = creado.json()["id"]
    assert client.get(f"/documentos/{doc_id}/malla").status_code == 200
    assert client.get(f"/documentos/{doc_id}/exportar", params={"formato": "stl"}).status_code == 200
    assert client.get(f"/documentos/{doc_id}/exportar", params={"formato": "3mf"}).status_code == 200
