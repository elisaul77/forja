"""POST /mallas/recortar (ADR 0050): el corte es exacto, cierra y no guarda nada."""

import io
from pathlib import Path

import pytest
import trimesh
from fastapi.testclient import TestClient

import auth
from main import app

client = TestClient(app)


def _headers() -> dict[str, str]:
    return {"X-Forja-Token": auth.obtener_token()}


def _stl(malla: trimesh.Trimesh) -> bytes:
    return malla.export(file_type="stl")


def _caja(lados, centro=(0, 0, 0)) -> trimesh.Trimesh:
    return trimesh.creation.box(lados, trimesh.transformations.translation_matrix(centro))


def _recortar(pieza: bytes, molde: bytes):
    return client.post("/mallas/recortar", files={"pieza": ("p.stl", pieza), "molde": ("m.stl", molde)})


def test_deja_lo_de_dentro_y_quita_las_migas():
    antes = len(client.get("/documentos").json())
    molde = trimesh.util.concatenate([_caja((12, 30, 30), (-10, 0, 0)), _caja((0.2, 30, 30), (8, 0, 0))])
    resp = _recortar(_stl(_caja((20, 10, 10))), _stl(molde))
    assert resp.status_code == 200
    malla = trimesh.load(io.BytesIO(resp.content), file_type="stl")
    assert malla.is_watertight
    assert malla.volume == pytest.approx(600)  # x de -10 a -4; la miga de 20 no está
    assert malla.bounds.tolist() == [[-10, -5, -5], [-4, 5, 5]]
    assert len(client.get("/documentos").json()) == antes


@pytest.mark.parametrize("pieza, molde", [
    (b"no es un stl", _stl(_caja((1, 1, 1)))),
    (_stl(_caja((1, 1, 1))), b""),
    (_stl(_caja((1, 1, 1))), _stl(_caja((1, 1, 1), (50, 0, 0)))),
])
def test_lo_que_no_se_puede_cortar_es_422(pieza, molde):
    assert _recortar(pieza, molde).status_code == 422


def test_si_la_parte_en_dos_lo_dice_y_no_entrega_media_pieza():
    molde = trimesh.util.concatenate([_caja((6, 30, 30), (-7, 0, 0)), _caja((6, 30, 30), (7, 0, 0))])
    resp = _recortar(_stl(_caja((20, 10, 10))), _stl(molde))
    assert resp.status_code == 422
    assert "partida" in resp.json()["detail"]


def test_una_rosca_que_no_cierra_en_la_vista_se_corta_desde_el_documento():
    ruta = Path(__file__).parent / "fixtures" / "tuerca_p5.step"
    doc = client.post("/documentos", files={"file": ("tuerca.step", ruta.read_bytes())}, headers=_headers()).json()["id"]
    vista = client.get(f"/documentos/{doc}/malla").content
    caja = trimesh.load(io.BytesIO(vista), file_type="stl", force="mesh").bounds
    molde = _stl(_caja(caja[1] - caja[0] + 2, (caja[0] + caja[1]) / 2 + [0, 0, (caja[1] - caja[0])[2] / 2 + 1]))
    datos = {"pieza": ("p.stl", vista), "molde": ("m.stl", molde)}
    assert "abierta" in client.post("/mallas/recortar", files=datos).json()["detail"]
    resp = client.post("/mallas/recortar", files=datos, data={"documento": doc})
    assert resp.status_code == 200, resp.text
    malla = trimesh.load(io.BytesIO(resp.content), file_type="stl")
    assert malla.is_watertight
    assert malla.bounds[0][2] == pytest.approx((caja[0][2] + caja[1][2]) / 2, abs=1e-3)
    assert client.post("/mallas/recortar", files=datos, data={"documento": "no-existe"}).status_code == 404


def test_desde_otra_web_no():
    archivos = {"pieza": ("p.stl", _stl(_caja((1, 1, 1)))), "molde": ("m.stl", _stl(_caja((1, 1, 1))))}
    resp = client.post("/mallas/recortar", files=archivos, headers={"Origin": "https://otra.example", "Sec-Fetch-Site": "cross-site"})
    assert resp.status_code == 403
