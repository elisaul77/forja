"""Colaboración con el agente: motivo del cambio, ensayo, pistas de error,
presencia, señal, memoria de taller, resistencia, montaje y las herramientas
compuestas del MCP. En proceso (TestClient), con el FORJA_DATA_DIR temporal."""
from __future__ import annotations

import numpy as np
import pytest
import trimesh
from fastapi.testclient import TestClient

import agente
import auth
import montaje
import pistas
import resistencia
from main import app
from mcp_server import client as mcp_client
from mcp_server import tools

client = TestClient(app)
CAJA = "from build123d import Box\nresultado = Box(10, 10, 10)\n"
PARAM = (
    'from build123d import Box\nPARAMETROS = {"alto": {"valor": 10, "min": 2, "max": 60}}\n'
    'def construir(params):\n    return {"bloque": Box(20, 10, params["alto"])}\n'
)


def _cab() -> dict[str, str]:
    return {"X-Forja-Token": auth.obtener_token()}


def _script(codigo: str = CAJA, **campos) -> dict:
    resp = client.post("/documentos/script", json={"codigo": codigo, **campos}, headers=_cab())
    assert resp.status_code == 200, resp.text
    return resp.json()


class _ClienteEnProceso:
    def __init__(self, base_url=None, headers=None, **_ignorado):
        self._c = TestClient(app, headers=headers or {})

    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        return False

    def __getattr__(self, nombre):
        return getattr(self._c, nombre)


@pytest.fixture
def mcp(monkeypatch):
    monkeypatch.setattr(mcp_client.httpx, "Client", _ClienteEnProceso)


@pytest.fixture(autouse=True)
def _limpio(monkeypatch, tmp_path):
    monkeypatch.setattr(agente, "TALLER_RUTA", tmp_path / "taller" / "memoria.json")
    agente._presencia = None
    agente._senal = None


# ---------------------------------------------------------------- motivo y ensayo
def test_el_motivo_es_el_texto_del_paso():
    doc = _script(PARAM, permanente=True)
    _script(PARAM.replace("20, 10", "24, 10"), documento_id=doc["id"], motivo="  ensancho  la base\nporque volcaba ")
    mensajes = [h["mensaje"] for h in client.get(f"/documentos/{doc['id']}/historial").json()]
    assert "ensancho la base porque volcaba" in mensajes
    resp = client.post(f"/documentos/{doc['id']}/parametros", headers=_cab(),
                       json={"valores": {"alto": 14}, "motivo": "más alto para el tornillo"})
    assert resp.status_code == 200, resp.text
    mensajes = [h["mensaje"] for h in client.get(f"/documentos/{doc['id']}/historial").json()]
    assert any(m.startswith("más alto para el tornillo · ") for m in mensajes)


def test_ensayo_mide_sin_crear_ni_cambiar_nada():
    doc = _script(PARAM, permanente=True)
    antes = len(client.get("/documentos", params={"borradores": "true"}).json())
    historial = len(client.get(f"/documentos/{doc['id']}/historial").json())
    r = _script(PARAM.replace("20, 10", "30, 10"), documento_id=doc["id"], ensayo=True)
    assert r["ensayo"] is True and r["solidos"] == 1
    assert r["piezas"][0]["nombre"] == "bloque" and r["piezas"][0]["medidas"][0] == 30
    assert r["contra_documento"]["piezas_cambiadas"] == ["bloque"]
    assert r["contra_documento"]["volumen_delta"] == pytest.approx(1000, abs=1)
    assert len(client.get("/documentos", params={"borradores": "true"}).json()) == antes
    assert len(client.get(f"/documentos/{doc['id']}/historial").json()) == historial
    assert client.get(f"/documentos/{doc['id']}").json()["volumen"] == pytest.approx(2000, abs=1)
    suelto = _script(CAJA, ensayo=True)
    assert "contra_documento" not in suelto and suelto["volumen"] == pytest.approx(1000, abs=1)
    assert len(client.get("/documentos", params={"borradores": "true"}).json()) == antes


def test_pistas_de_error():
    assert "radio" in pistas.pista("StdFail_NotDone: BRepFilletAPI_MakeFillet: fillet failed")
    assert "resultado" in pistas.pista("el script no definio la variable resultado: falta resultado")
    assert pistas.pista("algo completamente distinto") is None
    resp = client.post("/documentos/script", headers=_cab(),
                       json={"codigo": "from build123d import Box\nresultado = Caja(1, 1, 1)\n"})
    assert resp.status_code == 422
    detalle = resp.json()["detail"]
    assert detalle["linea"] == 2 and "import" in detalle["pista"]


# ---------------------------------------------------------------- presencia y señal
def test_presencia_y_senal():
    assert client.get("/agente/presencia").json()["visor_abierto"] is False
    doc = _script(PARAM, permanente=True)
    resp = client.post("/agente/presencia", json={
        "documento_id": doc["id"], "pieza": "bloque", "panel": "piezas",
        "camara": {"posicion": [100, -100, 80], "objetivo": [0, 0, 0]}})
    assert resp.status_code == 200
    p = client.get("/agente/presencia").json()
    assert p["visor_abierto"] and p["pieza_seleccionada"] == "bloque" and p["nombre"]
    assert "arriba" in p["camara"]["mira"] and "frente" in p["camara"]["mira"] and "derecha" in p["camara"]["mira"]
    assert client.post("/agente/presencia", json={"documento_id": "../x"}).status_code == 422
    assert client.post("/agente/presencia", json={"camara": {"posicion": [1e9, 0, 0], "objetivo": [0, 0, 0]}}).status_code == 422

    assert client.post("/agente/senal", json={"documento_id": doc["id"], "pieza": "bloque"}).status_code == 401
    assert client.post("/agente/senal", headers=_cab(), json={"documento_id": doc["id"]}).status_code == 422
    assert client.post("/agente/senal", headers=_cab(), json={"documento_id": doc["id"], "pieza": "nada"}).status_code == 422
    r = client.post("/agente/senal", headers=_cab(),
                    json={"documento_id": doc["id"], "pieza": "bloque", "vista": "superior", "mensaje": " mira aquí "})
    # Nadie la ha recogido todavía, y se dice (ADR 0055); la página se entera también al publicar su presencia.
    assert {"enviada": True, "visor_abierto": True, "vista": False}.items() <= r.json().items()
    assert client.post("/agente/presencia", json={"documento_id": doc["id"]}).json()["senal"]
    s = client.get("/agente/senal").json()
    assert s["pieza"] == "bloque" and s["vista"] == [0.0, 0.0, 1.0] and s["mensaje"] == "mira aquí" and s["n"] and s["recogida"] is False
    assert "senal" not in client.post("/agente/presencia", json={"documento_id": doc["id"]}).json()


# ---------------------------------------------------------------- taller
def test_memoria_de_taller():
    assert client.get("/taller").json()["entradas"] == []
    assert client.post("/taller", json={"tipo": "regla", "texto": "x"}).status_code == 401
    assert client.post("/taller", headers=_cab(), json={"tipo": "medida", "texto": "eje"}).status_code == 422
    r = client.post("/taller", headers=_cab(), json={
        "tipo": "medida", "texto": "eje de 8 del soporte", "material": "PETG", "nominal_mm": 8, "medido_mm": 8.15}).json()
    assert r["desvio_mm"] == 0.15 and "más grande" in r["lectura"]
    client.post("/taller", headers=_cab(), json={
        "tipo": "medida", "texto": "otro eje", "material": "PETG", "nominal_mm": 10, "medido_mm": 10.05})
    regla = client.post("/taller", headers=_cab(), json={"tipo": "regla", "texto": "voladizos de más de 50° fallan"}).json()
    leido = client.get("/taller").json()
    assert len(leido["entradas"]) == 3
    assert leido["desvios"] == {"PETG": {"medidas": 2, "desvio_medio_mm": 0.1}}
    assert client.delete(f"/taller/{regla['guardada']['id']}", headers=_cab()).json()["quedan"] == 2
    assert client.delete("/taller/noexiste", headers=_cab()).status_code == 404


# ---------------------------------------------------------------- resistencia
def _barra(largo=100.0, b=10.0, h=4.0) -> np.ndarray:
    malla = trimesh.creation.box(extents=(largo, b, h))
    malla.apply_translation((largo / 2, 0, 0))
    return np.asarray(malla.triangles)


def test_resistencia_coincide_con_la_barra_en_voladizo():
    tri = _barra()
    s = resistencia.seccion(tri, np.array([50.0, 0, 0]), np.array([1.0, 0, 0]))
    assert s["area"] == pytest.approx(40) and min(s["I11"], s["I22"]) == pytest.approx(10 * 4 ** 3 / 12)
    fuerza = np.array([0, 0, -10.0])
    viga = resistencia.analizar_viga(tri, [0, 0, 0], [100, 0, 0], fuerza)
    x = viga["critica"]["x"]
    assert x < 5  # el empotramiento es lo más cargado
    assert viga["critica"]["sigma"] == pytest.approx(10 * (100 - x) * 2 / (10 * 4 ** 3 / 12), rel=1e-6)
    traccion = resistencia.analizar_viga(tri, [0, 0, 0], [100, 0, 0], np.array([200.0, 0, 0]))
    assert traccion["critica"]["sigma"] == pytest.approx(200 / 40)
    assert resistencia.analizar_viga(tri, [0, 0, 0], [0, 0, 0], fuerza) is None


def test_informe_de_resistencia_y_ruta():
    info = resistencia.informe(_barra(), [0, 0, 0], [100, 0, 0], 1.0, "-z", "PLA")
    assert info["mejor_orientacion"] in ("z", "y") and info["orientaciones"][-1]["id"] == "x"
    assert info["orientaciones"][-1]["cede"] == "entre capas"
    with pytest.raises(ValueError):
        resistencia.informe(_barra(), [0, 0, 0], [100, 0, 0], 1.0, "abajo", "PLA")
    doc = _script(PARAM, permanente=True)
    r = client.get(f"/documentos/{doc['id']}/resistencia", params={"a": "-10,0,0", "p": "10,0,0", "kg": 2})
    assert r.status_code == 200, r.text
    assert r.json()["pieza"] == "bloque" and r.json()["seccion_debil"]["area_mm2"] == pytest.approx(100, rel=0.01)
    assert client.get(f"/documentos/{doc['id']}/resistencia", params={"a": "0,0", "p": "1,0,0"}).status_code == 422


# ---------------------------------------------------------------- montaje
def _pieza(nombre, mn, mx):
    return {"nombre": nombre, "min": mn, "max": mx,
            "volumen": (mx[0] - mn[0]) * (mx[1] - mn[1]) * (mx[2] - mn[2])}


def test_orden_de_montaje():
    piezas = [_pieza("tapa", [0, 0, 20], [40, 40, 22]), _pieza("tornillo_m3_1", [5, 5, 18], [8, 8, 24]),
              _pieza("base", [0, 0, 0], [40, 40, 20])]
    pasos = montaje.orden(piezas)
    assert [p["pieza"] for p in pasos] == ["base", "tapa", "tornillo_m3_1"] and pasos[1]["sobre"] == "base"
    con_union = montaje.orden(piezas, [{"padre": "tapa", "hijo": "base", "tipo": "giro"}])
    assert [p["pieza"] for p in con_union][:2] == ["tapa", "base"] and con_union[1]["union"] == "giro"
    patas = [_pieza("tablero", [0, 0, 50], [100, 60, 54])] + [
        _pieza(f"pata_{i}", [x, y, 0], [x + 5, y + 5, 50]) for i, (x, y) in enumerate([(0, 0), (95, 0), (0, 55), (95, 55)])]
    grupos = montaje.agrupar(montaje.orden(patas), patas)
    assert len(grupos[0]["piezas"]) == 4 and grupos[1]["piezas"] == ["tablero"]
    doc = _script(PARAM, permanente=True)
    r = client.get(f"/documentos/{doc['id']}/montaje").json()
    assert r["piezas"] == 1 and r["pasos"][0]["piezas"] == ["bloque"] and r["manual_web"].endswith(doc["id"])


# ---------------------------------------------------------------- herramientas del MCP
def test_herramientas_de_colaboracion(mcp):
    doc = tools.ejecutar_script(codigo=PARAM, nombre="soporte agente", permanente=True)
    did = doc["id"]
    ensayo = tools.ejecutar_script(codigo=PARAM.replace("20, 10", "22, 10"), documento_id=did, ensayo=True)
    assert ensayo["ensayo"] and ensayo["contra_documento"]["piezas_cambiadas"] == ["bloque"]
    tools.parametros(did, valores={"alto": 12}, motivo="más alto")
    client.post("/agente/presencia", json={"documento_id": did, "pieza": "bloque"})
    tools.taller("anotar", tipo="holgura", texto="PETG: 0,25 de holgura deslizante", material="PETG")

    dia = tools.ponerse_al_dia()
    assert dia["documento_id"] == did and dia["piezas"][0]["nombre"] == "bloque"
    assert dia["parametros"]["alto"] == 12 and dia["medidas"] == [20, 10, 12]
    assert dia["usuario"]["pieza_seleccionada"] == "bloque"
    assert dia["taller"]["entradas"][0]["material"] == "PETG"
    assert any(str(p["mensaje"]).startswith("más alto") for p in dia["ultimos_pasos"])

    assert tools.vista_usuario()["documento_id"] == did
    assert tools.mostrar_al_usuario(did, pieza="bloque", mensaje="mira")["enviada"] is True
    assert tools.montaje(did)["pasos"][0]["piezas"] == ["bloque"]
    assert tools.resistencia(did, [-10, 0, 0], [10, 0, 0], kg=1)["pieza"] == "bloque"
    assert any(e["id"] == "union_clip" for e in tools.ejemplo())
    assert "construir" in tools.ejemplo("union_clip")["codigo"]
    assert tools.verificar_requisitos(did)["requisitos"] == 0
    assert tools.revisar_impresion(did)["veredicto"]


CON_PLATO = """
from build123d import Box, Pos

def construir(p):
    return {"cuerpo": Box(20, 20, 20), "peto": Box(20, 4, 20)}

def disposiciones(p, piezas):
    return {"puesta": {"cuerpo": Pos(0, 0, 10), "peto": Pos(0, -14, 10)},
            "plato": {"peto": Pos(100, 0, 10)}}
"""


def test_revisar_impresion_usa_el_plato(mcp):
    # Pieces overlap in "puesta" only: that is not a printing problem.
    did = tools.ejecutar_script(codigo=CON_PLATO.replace("-14", "-11"), nombre="con plato", permanente=True)["id"]
    revision = tools.revisar_impresion(did)
    assert revision["plato"]["disposicion"] == "plato" and revision["plato"]["no_se_imprimen"] == ["cuerpo"]
    assert "choque" not in [x["tipo"] for x in revision["los_mas_graves"] + revision["resto"]]
    assert "puesta" in revision["plato"]["sin_revisar"]
    assert len(tools.check_colisiones(did)["choques"]) == 1
    chica = tools.revisar_impresion(did, cama="10x10x10")
    assert "plato_no_cabe" in [x["tipo"] for x in chica["los_mas_graves"]]


def test_esperar_indicacion(mcp):
    doc = tools.ejecutar_script(codigo=PARAM, nombre="espera agente", permanente=True)
    did = doc["id"]
    vacio = mcp_client.esperar_indicacion(did, 0)
    assert vacio["indicaciones"] == [] and "vuelve a llamar" in vacio["mensaje"]
    assert "ningún visor" in mcp_client.esperar_indicacion(None, 0)["mensaje"]
    r = client.post(f"/documentos/{did}/design/intents", json={"text": "hazlo más ancho"})
    assert r.status_code == 200, r.text
    client.post("/agente/presencia", json={"documento_id": did})
    llega = tools.esperar_indicacion(espera_s=0)
    assert llega["documento_id"] == did and llega["indicaciones"][0]["texto"] == "hazlo más ancho"


def test_variantes_en_ramas(mcp):
    doc = tools.ejecutar_script(codigo=PARAM, nombre="variantes agente", permanente=True)
    did = doc["id"]
    r = tools.variantes(did, [{"nombre": "baja", "valores": {"alto": 6}, "porque": "menos material"},
                              {"nombre": "alta", "valores": {"alto": 30}}])
    assert r.get("variantes"), r
    assert [v["rama"] for v in r["variantes"]] == ["variante-baja", "variante-alta"]
    assert [v["medidas"][2] for v in r["variantes"]] == [6, 30], r
    assert tools.rama(did, "listar")["activa"] == r["rama_de_partida"]
    assert tools.parametros(did)["valores"]["alto"] == 10
    assert tools.variantes(did, [{"valores": {"alto": 5}}])["error"] is True
