"""Editar un STL de terceros: el script recibe la malla y devuelve otra, los
rasgos reconocidos en la malla y la desviación contra la plantilla. En proceso
(TestClient) con el sandbox vivo, como el resto de la batería."""
from __future__ import annotations

import io

import numpy as np
import pytest
import trimesh
from fastapi.testclient import TestClient

import auth
import desviacion
import documents
import malla_script
import rasgos_malla
from main import app
from mcp_server import client as mcp_client
from mcp_server import tools

client = TestClient(app)

BASE = (
    "from build123d import Box, Cylinder, Pos\n"
    "resultado = restar(unir(referencia(), Pos(0, 0, -12) * Box(40, 40, 4)), Cylinder(3, 80))\n"
)
PARAM = (
    "from build123d import Cylinder\n"
    'PARAMETROS = {"d": {"valor": 6, "min": 2, "max": 20}}\n'
    "def construir(params):\n"
    '    return restar(referencia(), Cylinder(params["d"] / 2, 80))\n'
)
REMODELADO = "from build123d import Box\nresultado = Box({lado}, 30, 20)\n"


def _cab() -> dict[str, str]:
    return {"X-Forja-Token": auth.obtener_token()}


def _stl(malla: trimesh.Trimesh | None = None, nombre: str = "pieza.stl") -> str:
    datos = (malla or trimesh.creation.box(extents=(30, 30, 20))).export(file_type="stl")
    r = client.post("/documentos", files={"file": (nombre, io.BytesIO(datos), "application/sla")})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def _script(codigo: str, esperado: int = 200, **campos) -> dict:
    resp = client.post("/documentos/script", json={"codigo": codigo, **campos}, headers=_cab())
    assert resp.status_code == esperado, resp.text
    return resp.json()


def _doc(doc_id: str) -> dict:
    return client.get(f"/documentos/{doc_id}").json()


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


# ---------------------------------------------------------------- el script edita la malla
def test_script_edita_un_stl_en_su_sitio_y_no_acumula():
    doc = _stl()
    r = _script(BASE, documento_id=doc, motivo="base y taladro")
    assert r["id"] == doc and r["tipo"] == "malla" and r["base"] == "malla actual"
    assert documents._files[doc].suffix == ".stl"
    caja = _doc(doc)["bbox"]
    assert caja[1] - caja[0] == pytest.approx(40, abs=0.01) and caja[4] == pytest.approx(-14, abs=0.01)
    volumen = _doc(doc)["volumen"]
    hueco = np.pi * 9 * 24
    assert volumen == pytest.approx(30 * 30 * 20 + 40 * 40 * 4 - hueco, rel=0.01)
    assert "base y taladro" in [h["mensaje"] for h in client.get(f"/documentos/{doc}/historial").json()]
    # Otra vez el mismo script: parte del original, no del resultado.
    r2 = _script(BASE, documento_id=doc)
    assert r2["base"] == "malla original" and r2["volumen"] == pytest.approx(volumen, rel=1e-6)


def test_parametros_sobre_un_stl_parten_del_original():
    doc = _stl()
    _script(PARAM, documento_id=doc)
    antes = _doc(doc)["volumen"]
    assert antes == pytest.approx(18000 - np.pi * 9 * 20, rel=0.01)
    r = client.post(f"/documentos/{doc}/parametros", headers=_cab(), json={"valores": {"d": 12}})
    assert r.status_code == 200, r.text
    assert "aviso" not in r.json()
    assert _doc(doc)["volumen"] == pytest.approx(18000 - np.pi * 36 * 20, rel=0.01)
    r = client.post(f"/documentos/{doc}/parametros", headers=_cab(), json={"valores": {"d": 6}})
    assert _doc(doc)["volumen"] == pytest.approx(antes, rel=1e-3)


def test_parametros_que_no_cambian_la_pieza_avisan():
    """Un script que asigna `resultado = construir(PARAMETROS)` ignora los valores nuevos:
    la respuesta lo dice en vez de dar por bueno un cambio que no hizo nada."""
    doc = _stl()
    _script(
        "from build123d import Cylinder\n"
        'PARAMETROS = {"d": 6}\n'
        "def construir(params):\n"
        '    return restar(referencia(), Cylinder(params["d"] / 2, 80))\n'
        "resultado = construir(PARAMETROS)\n",
        documento_id=doc,
    )
    r = client.post(f"/documentos/{doc}/parametros", headers=_cab(), json={"valores": {"d": 12}})
    assert r.status_code == 200, r.text
    assert "construir(PARAMETROS)" in r.json()["aviso"]


def test_deshacer_devuelve_la_malla_y_su_origen():
    doc = _stl()
    _script(PARAM, documento_id=doc)
    pasos = client.get(f"/documentos/{doc}/historial").json()
    previo = next(h for h in pasos if h["mensaje"] == "actualizar documento (script)")
    r = client.post(f"/documentos/{doc}/restaurar", headers=_cab(), json={"snapshot": previo["id"]})
    assert r.status_code == 200, r.text
    assert _doc(doc)["volumen"] == pytest.approx(18000, rel=1e-6)
    assert client.get(f"/documentos/{doc}/parametros").json()["esquema"] == {}


def test_tipos_cruzados_se_rechazan_sin_tocar_nada():
    doc = _stl()
    detalle = _script("from build123d import Box\nresultado = Box(5, 5, 5)\n", 400, documento_id=doc)["detail"]
    assert "malla" in detalle and _doc(doc)["volumen"] == pytest.approx(18000, rel=1e-6)
    solido = _script("from build123d import Box\nresultado = Box(5, 5, 5)\n", permanente=True)["id"]
    detalle = _script(BASE, 400, documento_id=solido, referencia_id=doc)["detail"]
    assert "STEP" in detalle and _doc(solido)["volumen"] == pytest.approx(125, rel=1e-6)
    sin = _script("resultado = referencia()\n", 422)["detail"]
    assert "referencia" in (sin["mensaje"] if isinstance(sin, dict) else sin)


def test_malla_abierta_explica_que_hacer():
    abierta = trimesh.creation.box(extents=(30, 30, 20))
    abierta.update_faces(np.arange(len(abierta.faces)) > 1)
    doc = _stl(abierta)
    detalle = _script(BASE, 422, documento_id=doc)["detail"]
    assert "volumen cerrado" in (detalle["mensaje"] if isinstance(detalle, dict) else detalle)


def test_ensayo_y_documento_nuevo_con_referencia():
    plantilla = _stl()
    antes = len(client.get("/documentos", params={"borradores": "true"}).json())
    cerca = _script(REMODELADO.format(lado=30), ensayo=True, referencia_id=plantilla)
    assert cerca["desviacion"]["veredicto"] == "coincide"
    lejos = _script(REMODELADO.format(lado=36), ensayo=True, referencia_id=plantilla)
    assert lejos["desviacion"]["veredicto"] != "coincide"
    assert lejos["desviacion"]["zonas"][0]["tipo"] == "sobra material"
    assert lejos["desviacion"]["desviacion_max"] == pytest.approx(3, abs=0.05)
    assert len(client.get("/documentos", params={"borradores": "true"}).json()) == antes
    # Un ensayo sobre el propio STL devuelve una malla y tampoco toca nada.
    prueba = _script(BASE, ensayo=True, documento_id=plantilla)
    assert prueba["tipo"] == "malla" and prueba["valido"] and prueba["medidas"][0] == pytest.approx(40, abs=0.01)
    assert _doc(plantilla)["volumen"] == pytest.approx(18000, rel=1e-6)
    # Documento nuevo que es una malla (la plantilla con un añadido).
    nuevo = _script(BASE, referencia_id=plantilla, permanente=True, nombre="con base")
    assert nuevo["nombre"].endswith(".stl") and documents._files[nuevo["id"]].suffix == ".stl"
    comparado = client.get(f"/documentos/{nuevo['id']}/desviacion", params={"referencia": plantilla}).json()
    assert comparado["veredicto"] == "lejos" and comparado["volumen"]["delta_pct"] > 20


# ---------------------------------------------------------------- rasgos
def _placa() -> trimesh.Trimesh:
    from build123d import Box, Cylinder, Pos, RegularPolygon, extrude

    pieza = Box(60, 40, 6) - Pos(15, 8, 0) * Cylinder(4, 6) - Pos(-15, -8, 0) * Cylinder(2.5, 6)
    pieza = pieza + Pos(0, 0, 8) * Cylinder(6, 10) - Pos(20, -12, 0) * extrude(RegularPolygon(4, 6), 6, both=True)
    return malla_script.a_malla(pieza)


def test_rasgos_reconoce_caras_agujeros_y_salientes():
    r = rasgos_malla.detectar(_placa())
    assert r["medidas"] == [60.0, 40.0, 16.0] and r["estanca"]
    arriba = next(p for p in r["planos"] if p.get("mira_a") == "+z" and p["area_mm2"] > 1000)
    assert arriba["en"] == 3.0
    agujeros = {c["diametro"]: c for c in r["cilindros"] if c["tipo"] == "agujero"}
    assert set(agujeros) == {8.0, 5.0}  # el hexágono no es un agujero redondo
    assert agujeros[8.0]["centro"][:2] == [15.0, 8.0] and agujeros[8.0]["largo"] == 6.0
    saliente = next(c for c in r["cilindros"] if c["tipo"] == "saliente")
    assert saliente["diametro"] == 12.0 and saliente["eje"] == [0.0, 0.0, 1.0]


def test_rasgos_por_ruta_y_herramientas(mcp):
    doc = _stl(_placa(), "placa.stl")
    r = client.get(f"/documentos/{doc}/rasgos")
    assert r.status_code == 200 and len(r.json()["cilindros"]) == 3
    assert r.json()["admite_booleanas"] is True
    # Dos cáscaras cerradas que se tocan: no es «estanca» para trimesh, pero se edita.
    dos = trimesh.util.concatenate([trimesh.creation.box(extents=(10, 10, 10)),
                                    trimesh.creation.box(extents=(10, 10, 10)).apply_translation((10, 0, 0))])
    doble = _stl(dos, "doble.stl")
    hecho = _script("from build123d import Cylinder\nresultado = restar(referencia(), Cylinder(2, 40))\n",
                    documento_id=doble)
    assert hecho["volumen"] == pytest.approx(2000 - np.pi * 4 * 10, rel=0.02)
    assert client.get("/documentos/noexiste/rasgos").status_code == 404
    assert tools.rasgos_malla(doc)["medidas"] == [60.0, 40.0, 16.0]
    hecho = tools.ejecutar_script(codigo=BASE.replace("40, 40, 4", "70, 50, 4"), documento_id=doc, motivo="base")
    assert hecho["tipo"] == "malla"
    plantilla = _stl()
    medida = tools.comparar_con_referencia(doc, plantilla)
    assert medida["veredicto"] == "lejos" and medida["zonas"]
    ensayo = tools.ejecutar_script(codigo=REMODELADO.format(lado=30), ensayo=True, referencia_id=plantilla)
    assert ensayo["desviacion"]["veredicto"] == "coincide"


# ---------------------------------------------------------------- desviación
def test_desviacion_distingue_falta_de_sobra():
    referencia = trimesh.creation.box(extents=(30, 30, 20))
    igual = desviacion.comparar(referencia.copy(), referencia)
    assert igual["veredicto"] == "coincide" and igual["desviacion_max"] < 0.01 and igual["zonas"] == []
    grande = trimesh.creation.box(extents=(34, 30, 20))
    sobra = desviacion.comparar(grande, referencia)
    assert sobra["zonas"][0]["tipo"] == "sobra material" and sobra["desviacion_max"] == pytest.approx(2, abs=0.05)
    falta = desviacion.comparar(referencia, grande)
    assert falta["zonas"][0]["tipo"] == "falta material" and falta["volumen"]["delta_pct"] < 0
    movida = referencia.copy()
    movida.apply_translation((5, 0, 0))
    assert desviacion.comparar(movida, referencia)["desplazamiento_de_cajas"] == [5.0, 0.0, 0.0]
    with pytest.raises(ValueError):
        desviacion.comparar(referencia, referencia, tolerancia=0)


def test_malla_con_partes_rotas_se_edita_sin_tocarlas():
    sana = trimesh.creation.box(extents=(30, 30, 20))
    rota = trimesh.creation.box(extents=(10, 10, 10))
    rota.update_faces(np.arange(len(rota.faces)) > 3)  # le faltan dos caras: no hay tapa pequeña que valga
    rota.apply_translation((60, 0, 0))
    doc = _stl(trimesh.util.concatenate([sana, rota]), "mixta.stl")
    rasgos = client.get(f"/documentos/{doc}/rasgos").json()
    assert rasgos["admite_booleanas"] is True and rasgos["partes_rotas"]["cuantas"] == 1
    taladro = "from build123d import Cylinder, Pos\nresultado = restar(referencia(), Pos({x}, 0, 0) * Cylinder(3, 80))\n"
    hecho = _script(taladro.format(x=0), documento_id=doc)
    caja = hecho["bbox"]
    assert caja[1] == pytest.approx(65, abs=0.01)  # la parte rota sigue ahí, sin tocar
    detalle = _script(taladro.format(x=60), 422, documento_id=doc)["detail"]
    assert "parte rota" in (detalle["mensaje"] if isinstance(detalle, dict) else detalle)
    # Un agujero pequeño sí se tapa solo.
    picada = trimesh.creation.icosphere(subdivisions=3, radius=10)
    picada.update_faces(np.arange(len(picada.faces)) > 0)
    solido, rotas = malla_script.descomponer(picada)
    assert solido is not None and rotas == [] and solido.volume() == pytest.approx(picada.volume, rel=0.01)
