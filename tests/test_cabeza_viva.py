"""El agente diseña sobre una cabeza (ADR 0054): `cabeza()` en los scripts, la comprobación de una pieza
puesta y los encargos. En proceso (TestClient)."""
from __future__ import annotations

import numpy as np
import pytest
from build123d import Box, Pos
from fastapi.testclient import TestClient

import auth
import cabeza_script
import cabeza_viva
import charla
from kernel import mesh
from main import app
from mcp_server import client as mcp_client
from test_agente import _ClienteEnProceso

client = TestClient(app)
FORMA = [0.4, -0.6, 0.5, 0.3]


def _cab() -> dict[str, str]:
    return {"X-Forja-Token": auth.obtener_token()}


@pytest.fixture(autouse=True)
def _limpio():
    cabeza_viva._viva = None
    charla.olvidar_todo()
    yield
    cabeza_viva._viva = None
    charla.olvidar_todo()


@pytest.fixture
def mcp(monkeypatch):
    monkeypatch.setattr(mcp_client.httpx, "Client", _ClienteEnProceso)


def _cabeza() -> cabeza_script.Cabeza:
    return cabeza_script.Cabeza(cabeza_viva.datos_para_script())


def _comprobar(pieza) -> dict:
    return cabeza_viva.comprobar(mesh.tessellate_para_exportar(pieza))


def test_sin_nadie_delante_hay_una_cabeza_de_muestra_y_leerla_pide_clave():
    assert client.get("/agente/cabeza").status_code == 401
    d = client.get("/agente/cabeza", headers=_cab()).json()
    assert d["de_muestra"] is True
    assert 140 < d["medidas"]["ancho"] < 170 and 520 < d["medidas"]["contorno"] < 600
    assert d["puntos"]["nariz"][1] < d["puntos"]["frente"][1] < 0 < d["puntos"]["nuca"][1]
    assert client.post("/agente/cabeza", json={"forma": FORMA, "escala": 1.05}).status_code == 200
    otra = client.get("/agente/cabeza", headers=_cab()).json()
    assert otra["de_muestra"] is False and otra["medidas"] != d["medidas"]
    assert client.post("/agente/cabeza/olvidar").status_code == 200
    assert client.get("/agente/cabeza", headers=_cab()).json() == d


@pytest.mark.parametrize("cuerpo", [{"forma": [99.0], "escala": 1}, {"forma": [0.0] * 200, "escala": 1}, {"forma": [], "escala": 3}, {"forma": ["x"], "escala": 1}])
def test_una_cabeza_rara_no_entra(cuerpo):
    assert client.post("/agente/cabeza", json=cuerpo).status_code == 422
    assert client.post("/agente/cabeza", json={"forma": [], "escala": 1}, headers={"Origin": "http://otro.example"}).status_code == 403


def test_el_solido_envuelve_la_cabeza_con_el_aire_pedido():
    c, piel = _cabeza(), cabeza_viva._piel((), 1.0)
    for aire in (0.0, 4.0, 12.0):
        s = c.solido(aire)
        assert s.is_valid and s.volume > 3e6
        malla = mesh.tessellate_para_exportar(s)
        lados = malla.triangles_center[np.abs(malla.face_normals[:, 2]) < 0.9]
        d = piel.distancia(lados[lados[:, 2] > c.puntos["menton"][2]])
        assert np.percentile(d, 2) > aire - 1.6 and np.median(d) < aire + 3.5


def test_un_casco_entra_y_deja_ver_y_uno_ciego_o_cenido_se_dice():
    c = _cabeza()
    oz = c.puntos["pupilaI"][2]
    cara = Pos(0, -150, oz - 25) * Box(130, 160, 75)
    bien = _comprobar(c.cascara(8, 3) - cara)
    assert bien["ok"], bien
    assert bien["ponersela"] == {"desde": "arriba", "entra": True} and min(bien["vision_%"].values()) > 80
    ciego = _comprobar(c.cascara(8, 3))
    assert not ciego["ok"] and any("ve de frente" in p for p in ciego["problemas"])
    cenido = _comprobar(c.cascara(8, 3, entra=False) - cara)
    assert cenido["ponersela"]["entra"] is False and any("no entra" in p for p in cenido["problemas"])
    hundido = _comprobar(Pos(0, 0, -15) * (c.cascara(4, 3) - cara))
    assert any("atraviesa la piel" in p for p in hundido["problemas"])
    assert any("flota" in p for p in _comprobar(Pos(0, 0, 500) * Box(20, 20, 20))["problemas"])


def test_un_borde_por_encima_de_la_coronilla_se_explica():
    with pytest.raises(ValueError, match="por encima de la cabeza"):
        _cabeza().cascara(desde=400)


def test_solo_quien_usa_cabeza_la_recibe_y_una_ya_guardada_manda():
    assert cabeza_viva.con_cabeza("resultado = Box(1, 1, 1)", None) is None
    assert cabeza_viva.con_cabeza("x = mi.cabeza()", {"a": 1}) == {"a": 1}
    v = cabeza_viva.con_cabeza("c = cabeza()", {"a": 1})
    assert v["a"] == 1 and set(v["CABEZA"]) >= {"zs", "radios", "puntos", "medidas"}
    assert cabeza_viva.con_cabeza("c = cabeza()", v) is v


def test_del_encargo_a_la_pieza_puesta_por_mcp(mcp):
    client.post("/agente/cabeza", json={"forma": FORMA, "escala": 1.0})
    clave = client.post("/agente/encargo", json={"texto": "  un casco\n liso "}).json()["id"]
    assert client.get(f"/agente/encargo/{clave}").json()["estado"] == "pendiente"
    llega = mcp_client.esperar_indicacion(None, 0)
    assert [(e["id"], e["texto"], e["sobre"]) for e in llega["encargos"]] == [(clave, "un casco\nliso", "cabeza")]
    assert client.get(f"/agente/encargo/{clave}").json()["estado"] == "en_ello"
    assert mcp_client.cabeza()["de_muestra"] is False
    r = mcp_client.ejecutar_script("from build123d import *\nc = cabeza()\nresultado = {'casco': c.cascara(8, 3, desde=c.puntos['frente'][2] - 10)}\n")
    assert "error" not in r, r
    puesta = mcp_client.probar_en_cabeza(r["id"], "puesto", "ahí va")
    assert puesta["ok"] is True and puesta["enviada"] is True
    senal = client.get("/agente/senal").json()
    assert (senal["probar"], senal["documento_id"], senal["mensaje"]) == ("puesto", r["id"], "ahí va")
    assert mcp_client.responder_encargo(clave, "Listo", r["id"], True) == {"ok": True}
    assert client.get(f"/agente/encargo/{clave}").json() == {"estado": "hecho", "mensaje": "Listo", "documento_id": r["id"], "paso": None}
    assert "encargos" not in mcp_client.esperar_indicacion(None, 0)
    assert mcp_client.responder_encargo("../../x", "a", None, True)["error"] is True


def test_los_encargos_piden_clave_al_agente_y_no_crecen_sin_fin():
    assert client.post("/agente/encargos/recoger").status_code == 401
    assert client.post("/agente/encargo", json={"texto": "   "}).status_code == 422
    for i in range(30):
        client.post("/agente/encargo", json={"texto": f"cosa {i}"})
    assert len(client.post("/agente/encargos/recoger", headers=_cab()).json()) == 20
