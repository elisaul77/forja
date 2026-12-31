"""Diseñar para algo de verdad (ADR 0054): `objeto()` en los scripts y la comprobación de lo que se le hace."""
from __future__ import annotations

import numpy as np
import pytest
import trimesh
from build123d import Align, Box, Cylinder, Pos, extrude
from fastapi import HTTPException
from fastapi.testclient import TestClient

import auth
import objeto_real
import objeto_script
from kernel import mesh
from main import app
from mcp_server import client as mcp_client
from mcp_server import tools
from test_agente import _ClienteEnProceso

client = TestClient(app)
BASE = (Align.CENTER, Align.CENTER, Align.MIN)


@pytest.fixture(autouse=True)
def _limpio(monkeypatch):
    monkeypatch.setattr(objeto_real, "_ultimo", None)


def _malla(pieza) -> trimesh.Trimesh:
    return mesh.tessellate_para_exportar(pieza)


@pytest.fixture(scope="module")
def bote() -> trimesh.Trimesh:
    """Un bote de 40 mm con un asa a la derecha."""
    return _malla(Cylinder(20, 60, align=BASE) + Pos(24, 0, 25) * Box(14, 6, 20))


@pytest.fixture(scope="module")
def o(bote) -> objeto_script.Objeto:
    return objeto_script.Objeto(objeto_real.datos_para_script(bote))


def test_objeto_da_sus_medidas_y_su_contorno(o):
    assert [round(x) for x in o.tam] == [51, 40, 60]
    # Abajo solo está el bote; a la altura del asa, también el asa.
    assert o.contorno((0, 10), 0).area == pytest.approx(np.pi * 400, rel=0.03)
    assert o.contorno((20, 30), 0).bounding_box().max.X == pytest.approx(31, abs=0.4)
    assert o.contorno((0, 10), 3).bounding_box().max.Y == pytest.approx(23, abs=0.4)


def test_una_peana_a_medida_sirve(o, bote):
    peana = Pos(0, 0, -5) * extrude(o.contorno((0, 12), 8), 17) - o.hueco(0.6)
    assert peana.is_valid
    r = objeto_real.comprobar(_malla(peana), bote)
    assert r["ok"], r["problemas"]
    assert "arriba" in r["sale_hacia"] and "abajo" in r["sujeta_hacia"] and "choque" not in r
    assert r["mesa"]["vuelca_con_grados"] > 15


def test_dice_lo_que_esta_mal(o, bote):
    choca = objeto_real.comprobar(_malla(Pos(0, 0, 10) * Box(60, 60, 20)), bote)
    assert not choca["ok"] and choca["choque"]["hondo_mm"] > 5
    lejos = objeto_real.comprobar(_malla(Pos(200, 0, 0) * Box(20, 20, 20, align=BASE)), bote)
    assert any("no lo toca" in p for p in lejos["problemas"])
    caja = Pos(5, 0, -4) * Box(90, 70, 80, align=BASE) - Pos(5, 0, -0.5) * Box(60, 50, 64, align=BASE)
    encerrado = objeto_real.comprobar(_malla(caja), bote)
    assert encerrado["sale_hacia"] == [] and any("ni poner ni quitar" in p for p in encerrado["problemas"])
    colgado = objeto_real.comprobar(_malla(Pos(0, 23, 0) * Box(60, 4, 60, align=BASE)), bote, uso="pared")
    assert any("se caería" in p for p in colgado["problemas"])


def test_solo_quien_usa_objeto_lo_recibe_y_uno_ya_guardado_manda(bote):
    pedidos: list[str] = []

    def cargar(doc_id):
        pedidos.append(doc_id)
        return bote

    assert objeto_real.con_objeto("resultado = Box(1, 1, 1)", None, cargar) is None
    assert objeto_real.con_objeto("x = mi.objeto()", {"a": 1}, cargar) == {"a": 1}
    with pytest.raises(HTTPException) as fallo:
        objeto_real.con_objeto("o = objeto()", None, cargar)
    assert fallo.value.status_code == 422 and pedidos == []
    v = objeto_real.con_objeto("o = objeto()", {"REFERENCIA_ID": "abc"}, cargar)
    assert pedidos == ["abc"] and set(v["OBJETO"]) == {"caja", "capas"}
    assert objeto_real.con_objeto("o = objeto()", v, cargar) is v


def test_del_telefono_al_agente_y_vuelta(bote, monkeypatch):
    """Se escanea, se pide, el agente lo hace, lo prueba y queda dicho."""
    monkeypatch.setattr(mcp_client.httpx, "Client", _ClienteEnProceso)
    cab = {"X-Forja-Token": auth.obtener_token()}
    doc = client.post("/documentos", files={"file": ("bote.stl", bote.export(file_type="stl"), "model/stl")}, headers=cab).json()["id"]
    assert client.post("/agente/objeto", json={"documento_id": "../x"}).status_code == 422
    assert client.post("/agente/objeto", json={"documento_id": doc}).json() == {"ok": True}
    clave = client.post("/agente/encargo", json={"texto": "un soporte", "sobre": "objeto", "documento_id": doc, "pieza_id": "p1"}).json()["id"]
    e = tools.esperar_indicacion(espera_s=1)["encargos"][0]
    assert e == {"id": clave, "texto": "un soporte", "sobre": "objeto", "documento_id": doc, "pieza_id": "p1"}
    codigo = ("from build123d import *\no = objeto()\n"
              "resultado = {'soporte': Pos(0, 0, -5) * extrude(o.contorno((0, 12), 8), 17) - o.hueco(0.6)}")
    pieza = tools.ejecutar_script(nombre="soporte", codigo=codigo)
    assert pieza["valido"], pieza
    r = tools.probar_con_objeto(pieza["id"], mensaje="Mira")
    assert r["ok"] and r["enviada"]
    s = client.get("/agente/senal").json()
    assert (s["probar"], s["objeto_id"], s["documento_id"], s["mensaje"]) == ("objeto", doc, pieza["id"], "Mira")
