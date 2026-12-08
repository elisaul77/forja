"""Contrato listado/detalle (RF-E1): `GET /documentos` y `GET /documentos/{id}`
devuelven el mismo valor en los campos que comparten.

Campos del contrato: id, nombre, volumen, solidos, formato, revision.
Solo en el listado: `actualizado`, y `borrador`/`expira` en los borradores.
Solo en el detalle: `bbox`, `valido` y `solidos_detalle` (con varios sólidos).
"""
from __future__ import annotations

import io

from fastapi.testclient import TestClient

import auth
from kernel import b123d_kernel, mesh
from main import app

client = TestClient(app)

_CAMPOS_CONTRATO = ("id", "nombre", "volumen", "solidos", "formato", "revision")
_SOLO_LISTADO = {"actualizado"}
_SOLO_DETALLE = {"bbox", "valido"}


def _headers() -> dict[str, str]:
    return {"X-Forja-Token": auth.obtener_token()}


def _script(codigo: str, **extra) -> dict:
    resp = client.post("/documentos/script", json={"codigo": codigo, **extra}, headers=_headers())
    assert resp.status_code == 200, resp.text
    return resp.json()


def _subir_stl_cubo(nombre: str, lado: float) -> dict:
    box = b123d_kernel.make_box(lado, lado, lado)
    stl_bytes = mesh.to_stl_bytes(mesh.tessellate_to_trimesh(box, tolerance=0.05))
    resp = client.post("/documentos", files={"file": (nombre, io.BytesIO(stl_bytes), "application/sla")})
    assert resp.status_code == 200, resp.text
    return resp.json()


def _ficha(doc_id: str) -> dict:
    resp = client.get(f"/documentos/{doc_id}")
    assert resp.status_code == 200, resp.text
    return resp.json()


def _entrada(doc_id: str, url: str = "/documentos") -> dict:
    resp = client.get(url)
    assert resp.status_code == 200, resp.text
    entradas = [d for d in resp.json() if d["id"] == doc_id]
    assert len(entradas) == 1, f"{doc_id} no aparece en {url}"
    return entradas[0]


def _asertar_concordancia(entrada: dict, ficha: dict) -> None:
    for campo in _CAMPOS_CONTRATO:
        assert campo in entrada, f"el listado no trae «{campo}»"
        assert campo in ficha, f"el detalle no trae «{campo}»"
    # RF-E1-2: cualquier campo que aparezca en ambas respuestas debe coincidir.
    for campo in set(entrada) & set(ficha):
        assert entrada[campo] == ficha[campo], (
            f"«{campo}» difiere: listado {entrada[campo]!r}, detalle {ficha[campo]!r}"
        )
    assert _SOLO_LISTADO <= set(entrada), "falta un campo exclusivo del listado"
    assert not (_SOLO_LISTADO & set(ficha)), "un campo exclusivo del listado aparece en el detalle"
    assert _SOLO_DETALLE <= set(ficha), "falta un campo exclusivo del detalle"
    assert not (_SOLO_DETALLE & set(entrada)), "un campo exclusivo del detalle aparece en el listado"


def test_listado_y_detalle_concuerdan_en_step_stl_y_multisolido():
    step = _script("from build123d import Box\nresultado = Box(5, 5, 5)\n", permanente=True)
    stl = _subir_stl_cubo("cubo_contrato.stl", 10)
    multi = _script(
        "from build123d import Box\nresultado = {'a': Box(5, 5, 5), 'b': Box(3, 3, 3)}\n",
        permanente=True,
    )
    for creado, formato, solidos in ((step, "step", 1), (stl, "stl", 1), (multi, "step", 2)):
        entrada = _entrada(creado["id"])
        ficha = _ficha(creado["id"])
        assert entrada["formato"] == formato
        assert entrada["solidos"] == solidos
        _asertar_concordancia(entrada, ficha)


def test_reejecutar_el_script_mantiene_la_concordancia():
    creado = _script("from build123d import Box\nresultado = Box(5, 5, 5)\n", permanente=True)
    antes = _ficha(creado["id"])

    reejecutado = _script(
        "from build123d import Box\nresultado = Box(8, 8, 8)\n", documento_id=creado["id"]
    )
    assert reejecutado["id"] == creado["id"]

    entrada = _entrada(creado["id"])
    ficha = _ficha(creado["id"])
    assert ficha["revision"] != antes["revision"], "el cambio de geometria debe cambiar la revision"
    assert abs(ficha["volumen"] - 512.0) / 512.0 < 1e-3
    assert entrada["formato"] == "step"
    _asertar_concordancia(entrada, ficha)


def test_borrador_tiene_campos_de_listado_y_formato_y_revision_concuerdan():
    borrador = _script("from build123d import Box\nresultado = Box(4, 4, 4)\n")
    entrada = _entrada(borrador["id"], "/documentos?borradores=true")
    assert entrada["borrador"] is True
    assert "expira" in entrada
    ficha = _ficha(borrador["id"])
    _asertar_concordancia(entrada, ficha)
