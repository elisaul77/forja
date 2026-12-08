"""E4: `aviso` (singular) only when an operation succeeded but changed
nothing; absent when it did change something. One no-op test and one
real-change test per call site (in-process TestClient)."""
from __future__ import annotations

import pytest
import trimesh
from fastapi.testclient import TestClient

import auth
import git_store
from main import app

client = TestClient(app)

SCRIPT = (
    "from build123d import Box, Pos\n"
    "PARAMETROS = {'offset': 10}\n"
    "def construir(p):\n"
    "    return {'base': Box(2, 2, 2), 'arm': Pos(p['offset'], 0, 0) * Box(2, 2, 2)}\n"
)
JOINT = dict(id="slide", tipo="deslizamiento", padre="base", hijo="arm",
             origen=[0, 0, 0], eje=[1, 0, 0], limites=[-5, 20], valor=0)


def _h() -> dict[str, str]:
    return {"X-Forja-Token": auth.obtener_token()}


def ok(response):
    assert response.status_code == 200, response.text
    return response.json()


@pytest.fixture()
def doc():
    doc_id = ok(client.post("/documentos/script", json={"codigo": SCRIPT, "nombre": "avisos_test"},
                            headers=_h()))["id"]
    yield doc_id
    client.delete(f"/documentos/{doc_id}", headers=_h())


@pytest.fixture()
def stl():
    data = trimesh.creation.box(extents=[10, 12, 14]).export(file_type="stl")
    doc_id = ok(client.post("/documentos", files={"file": ("avisos.stl", data)}))["id"]
    yield doc_id
    client.delete(f"/documentos/{doc_id}", headers=_h())


# ------------------------------------------------------------ ensamble

def test_ensamble_quitar_sin_articulaciones_avisa(doc):
    r = ok(client.delete(f"/documentos/{doc}/ensamble", headers=_h()))
    assert "no tenía articulaciones" in r["aviso"]


def test_ensamble_quitar_con_articulaciones_no_avisa(doc):
    ok(client.post(f"/documentos/{doc}/ensamble", json={"articulaciones": [JOINT]}, headers=_h()))
    assert "aviso" not in ok(client.delete(f"/documentos/{doc}/ensamble", headers=_h()))


def test_pose_repetida_avisa_y_la_primera_no(doc):
    url = f"/documentos/{doc}/ensamble"
    ok(client.post(url, json={"articulaciones": [JOINT]}, headers=_h()))
    primera = ok(client.post(url + "/pose", json={"valores": {"slide": 2}}, headers=_h()))
    assert "aviso" not in primera
    segunda = ok(client.post(url + "/pose", json={"valores": {"slide": 2}}, headers=_h()))
    assert "ya estaba aplicada" in segunda["aviso"]


# ------------------------------------------------------------ candidatos

def _preparar(doc_id, request_id, x=3):
    lectura = ok(client.get(f"/documentos/{doc_id}/design"))
    return client.post(
        f"/documentos/{doc_id}/design/candidates", headers=_h(),
        json={"revision": lectura["revision"], "state_revision": lectura["state_revision"],
              "request_id": request_id,
              "operations": [{"kind": "transform", "piece": lectura["pieces"][0]["name"],
                              "translation": [x, 0, 0]}],
              "summary": "mover"})


def test_candidato_preparar_repetido_avisa_y_el_primero_no(stl):
    primero = ok(_preparar(stl, "avisos-prep"))
    assert "aviso" not in primero
    segundo = ok(_preparar(stl, "avisos-prep"))
    assert "ya se había preparado" in segundo["aviso"]
    assert segundo["id"] == primero["id"]


def test_candidato_aplicar_repetido_avisa_y_el_primero_no(stl):
    cand = ok(_preparar(stl, "avisos-apply"))
    url = f"/documentos/{stl}/design/candidates/{cand['id']}/apply"
    primero = ok(client.post(url, headers=_h()))
    assert "aviso" not in primero
    segundo = ok(client.post(url, headers=_h()))
    assert "ya estaba aplicado" in segundo["aviso"]


# ------------------------------------------------------------ diseno

def _guardar(doc_id, lectura, design):
    return client.put(f"/documentos/{doc_id}/design", headers=_h(),
                      json={"revision": lectura["revision"], "state_revision": lectura["state_revision"],
                            "design": design})


def test_guardar_diseno_identico_avisa_y_uno_distinto_no(stl):
    lectura = ok(client.get(f"/documentos/{stl}/design"))
    igual = ok(_guardar(stl, lectura, lectura["design"]))
    assert "ya era idéntico" in igual["aviso"]
    distinto = dict(lectura["design"])
    distinto["requirements"] = [{"id": "closed", "kind": "closed", "piece": lectura["pieces"][0]["name"]}]
    assert "aviso" not in ok(_guardar(stl, ok(client.get(f"/documentos/{stl}/design")), distinto))


# ------------------------------------------------------------ historial / ramas

def _tip(doc_id):
    return git_store.tip_rama(doc_id, git_store.rama_activa(doc_id))


def test_restaurar_paso_al_estado_actual_avisa_y_a_otro_no(doc):
    ok(client.post(f"/documentos/{doc}/parametros", json={"valores": {"offset": 12}}, headers=_h()))
    ok(client.post(f"/documentos/{doc}/ramas", json={"nombre": "x"}, headers=_h()))  # asegura el grafo
    actual = _tip(doc)
    r = ok(client.post(f"/documentos/{doc}/pasos/{actual[:10]}/restaurar", headers=_h()))
    assert r["resultado"] == "sin_cambios" and "ya estaba en ese paso" in r["aviso"]
    ok(client.post(f"/documentos/{doc}/parametros", json={"valores": {"offset": 14}}, headers=_h()))
    r = ok(client.post(f"/documentos/{doc}/pasos/{actual[:10]}/restaurar", headers=_h()))
    assert r["resultado"] == "restaurado" and "aviso" not in r


def test_restaurar_pieza_igual_avisa_y_distinta_no(doc):
    ok(client.post(f"/documentos/{doc}/ramas", json={"nombre": "x"}, headers=_h()))
    paso = _tip(doc)[:10]
    url = f"/documentos/{doc}/piezas/base/restaurar"
    r = ok(client.post(url, json={"desde": paso}, headers=_h()))
    assert r["resultado"] == "sin_cambios" and "ya estaba así" in r["aviso"]
    ok(client.post(f"/documentos/{doc}/parametros", json={"valores": {"offset": 14}}, headers=_h()))
    r = ok(client.post(f"/documentos/{doc}/piezas/arm/restaurar", json={"desde": paso}, headers=_h()))
    assert r["resultado"] != "sin_cambios" and "aviso" not in r


def test_fusionar_rama_al_dia_avisa_y_con_cambios_no(doc):
    ok(client.post(f"/documentos/{doc}/ramas", json={"nombre": "b"}, headers=_h()))
    r = ok(client.post(f"/documentos/{doc}/ramas/fusionar", json={"desde": "b"}, headers=_h()))
    assert r["resultado"] == "ya_incluida" and "al día" in r["aviso"]
    ok(client.post(f"/documentos/{doc}/ramas/b/activar", headers=_h()))
    ok(client.post(f"/documentos/{doc}/parametros", json={"valores": {"offset": 14}}, headers=_h()))
    ok(client.post(f"/documentos/{doc}/ramas/main/activar", headers=_h()))
    r = ok(client.post(f"/documentos/{doc}/ramas/fusionar", json={"desde": "b"}, headers=_h()))
    assert r["resultado"] == "fusionada" and "aviso" not in r


def test_activar_la_rama_activa_avisa_y_conserva_avisos(doc):
    ok(client.post(f"/documentos/{doc}/ramas", json={"nombre": "b"}, headers=_h()))
    r = ok(client.post(f"/documentos/{doc}/ramas/main/activar", headers=_h()))
    assert "ya estabas en esa rama" in r["aviso"] and isinstance(r["avisos"], list)
    r = ok(client.post(f"/documentos/{doc}/ramas/b/activar", headers=_h()))
    assert "aviso" not in r


# ------------------------------------------------------------ papelera

def test_conservar_documento_ya_permanente_avisa_y_el_borrador_no(doc):
    primero = ok(client.post(f"/documentos/{doc}/conservar", headers=_h()))
    assert primero["cambiado"] is True and "aviso" not in primero
    segundo = ok(client.post(f"/documentos/{doc}/conservar", headers=_h()))
    assert segundo["cambiado"] is False and "ya era permanente" in segundo["aviso"]


# ------------------------------------------------------------ documents.py (E4 part 2)

def test_parametros_mismos_valores_avisa_y_otros_no(doc):
    url = f"/documentos/{doc}/parametros"
    igual = ok(client.post(url, json={"valores": {"offset": 10}}, headers=_h()))
    assert "ya eran esos" in igual["aviso"]
    cambia = ok(client.post(url, json={"valores": {"offset": 20}}, headers=_h()))
    assert "aviso" not in cambia
    repetido = ok(client.post(url, json={"valores": {"offset": 20}}, headers=_h()))
    assert "ya eran esos" in repetido["aviso"]


def test_script_mismo_codigo_avisa_otro_no_y_ensayo_no(doc):
    url = "/documentos/script"
    igual = ok(client.post(url, json={"codigo": SCRIPT, "documento_id": doc}, headers=_h()))
    assert "misma pieza" in igual["aviso"]
    ensayo = ok(client.post(url, json={"codigo": SCRIPT, "documento_id": doc, "ensayo": True}, headers=_h()))
    assert "aviso" not in ensayo
    otro = SCRIPT.replace("Box(2, 2, 2)}", "Box(3, 2, 2)}")
    assert otro != SCRIPT
    cambia = ok(client.post(url, json={"codigo": otro, "documento_id": doc}, headers=_h()))
    assert "aviso" not in cambia


def _historial(doc_id):
    return ok(client.get(f"/documentos/{doc_id}/historial"))


def test_restaurar_paso_identico_avisa_y_distinto_no(doc):
    mats = {"materiales": {"base": "PLA"}}
    ok(client.post(f"/documentos/{doc}/materiales", json=mats, headers=_h()))
    # same materials again: the snapshot it takes is identical to the live state
    ok(client.post(f"/documentos/{doc}/materiales", json=mats, headers=_h()))
    identico = [h for h in _historial(doc) if h["mensaje"].startswith("materiales")][-1]["id"]
    r = ok(client.post(f"/documentos/{doc}/restaurar", json={"snapshot": identico}, headers=_h()))
    assert "idéntico al estado actual" in r["aviso"]
    ok(client.post(f"/documentos/{doc}/parametros", json={"valores": {"offset": 20}}, headers=_h()))
    previo = next(h["id"] for h in _historial(doc) if h["mensaje"].startswith("offset") or "offset" in h["mensaje"])
    r = ok(client.post(f"/documentos/{doc}/restaurar", json={"snapshot": previo}, headers=_h()))
    assert "aviso" not in r


def test_materiales_iguales_avisa_y_distintos_no(doc):
    url = f"/documentos/{doc}/materiales"
    primero = ok(client.post(url, json={"materiales": {"base": "PLA"}}, headers=_h()))
    assert "aviso" not in primero
    segundo = ok(client.post(url, json={"materiales": {"base": "PLA"}}, headers=_h()))
    assert "ya estaban asignados" in segundo["aviso"]
    assert segundo["materiales"] == primero["materiales"]
    tercero = ok(client.post(url, json={"materiales": {"base": "PETG"}}, headers=_h()))
    assert "aviso" not in tercero
