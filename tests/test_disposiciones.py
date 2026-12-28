"""Arrangements of the same pieces in one document (ADR-0043): `disposiciones(p, piezas)`,
the store linked from the STEP header, and what print/exports/captures read."""
from __future__ import annotations

import io
import json
import zipfile

import pytest
from fastapi.testclient import TestClient

import auth
import disposiciones
import documents
from main import app

client = TestClient(app)

SCRIPT = '''\
from build123d import Box, Cylinder, Pos, Rot

PARAMETROS = {"alto": {"valor": 20, "min": 5, "max": 60, "unidad": "mm"}, "x_plato": 40, "eslabon": 4}


def cadena(p, paso):
    e = p["eslabon"]
    return Pos(0, 0, 0) * Box(e, e, e) + [Pos(i * paso, 0, 0) * Box(e, e, e) for i in (1, 2)]


def construir(p):
    return {"cuerpo": Box(30, 30, 40), "peto": Box(20, 4, p["alto"]), "casco": Cylinder(8, 10)}


def disposiciones(p, piezas):
    return {
        "puesta": {
            "cuerpo": Pos(0, 0, 20),
            "peto": Pos(0, -20, 30),
            "falda": Pos(0, 0, 60) * cadena(p, 6),
        },
        "plato": {
            "peto": Pos(p["x_plato"], 0, 2) * Rot(90, 0, 0),
            "falda": Pos(0, 50, 2) * cadena(p, 9),
            "casco": Pos(-40, 0, 5),
        },
    }
'''


def _headers() -> dict[str, str]:
    return {"X-Forja-Token": auth.obtener_token()}


def _script(codigo: str, **extra):
    return client.post("/documentos/script", json={"codigo": codigo, **extra}, headers=_headers())


def _crear(codigo: str = SCRIPT) -> dict:
    resp = _script(codigo)
    assert resp.status_code == 200, resp.text
    return resp.json()


def _aplicar(doc_id: str, **valores) -> dict:
    resp = client.post(f"/documentos/{doc_id}/parametros", json={"valores": valores}, headers=_headers())
    assert resp.status_code == 200, resp.text
    return resp.json()


def _fila(informe: dict, nombre: str) -> dict:
    return next(f for f in informe["disposiciones"] if f["nombre"] == nombre)


def test_un_documento_guarda_las_dos_disposiciones_y_dice_que_falta_en_cada_una():
    doc = _crear()
    informe = client.get(f"/documentos/{doc['id']}").json()["disposiciones"]
    assert doc["disposiciones"] == informe
    assert (informe["principal"], informe["impresion"]) == ("puesta", "plato")
    assert _fila(informe, "puesta")["ausentes"] == ["casco"]
    assert _fila(informe, "plato")["ausentes"] == ["cuerpo"]
    assert informe["desajustes"] == [] and informe["sin_usar"] == []
    # peto tumbado: 20 x 20 x 4, centrado en x=40; casco hasta x=-48
    assert _fila(informe, "plato")["bbox"][:2] == pytest.approx([-48, 50], abs=0.01)
    assert _fila(informe, "plato")["bbox"][4] == pytest.approx(0, abs=0.01)
    # el documento en si es la primera disposicion
    assert doc["bbox"][5] == pytest.approx(62, abs=0.01)


def test_cambiar_un_parametro_actualiza_las_dos_y_deshacer_devuelve_las_dos():
    doc = _crear()
    antes = doc["disposiciones"]
    despues = _aplicar(doc["id"], alto=40)
    assert _fila(despues["disposiciones"], "plato")["medidas"][1] != _fila(antes, "plato")["medidas"][1]
    assert despues["disposiciones"]["desajustes"] == []
    cabeza = client.get(f"/documentos/{doc['id']}/deshacer").json()["cabeza"]
    resp = client.post(f"/documentos/{doc['id']}/deshacer", json={"esperado": cabeza}, headers=_headers())
    assert resp.status_code == 200, resp.text
    assert client.get(f"/documentos/{doc['id']}").json()["disposiciones"] == antes


def test_cambiar_solo_el_plato_es_una_revision_nueva():
    doc = _crear()
    despues = _aplicar(doc["id"], x_plato=60)
    assert despues["bbox"] == pytest.approx(doc["bbox"])
    assert despues["revision"] != doc["revision"]
    assert _fila(despues["disposiciones"], "plato")["bbox"][1] == pytest.approx(70, abs=0.01)


def test_repetir_el_mismo_script_no_cambia_la_revision():
    doc = _crear()
    resp = _script(SCRIPT, documento_id=doc["id"])
    assert resp.status_code == 200, resp.text
    assert resp.json()["revision"] == doc["revision"]


def test_una_pieza_flexible_que_no_coincide_se_avisa():
    informe = _crear(SCRIPT.replace("cadena(p, 9)", "Box(4, 4, 4)"))["disposiciones"]
    (desajuste,) = informe["desajustes"]
    assert desajuste["pieza"] == "falda"
    assert desajuste["disposiciones"]["puesta"]["solidos"] == 3
    assert desajuste["disposiciones"]["plato"]["solidos"] == 1


@pytest.mark.parametrize("viejo, nuevo, texto", [
    ('"casco": Pos(-40, 0, 5)', '"yelmo": Pos(-40, 0, 5)', "yelmo"),
    ('"casco": Pos(-40, 0, 5)', '"casco": 5', "posición"),
    ('"plato": {', '"plato de impresion": {', "nombre"),
], ids=["pieza_desconocida", "valor_invalido", "nombre_invalido"])
def test_una_disposicion_mal_escrita_es_un_error_del_script(viejo, nuevo, texto):
    resp = _script(SCRIPT.replace(viejo, nuevo))
    assert resp.status_code == 422
    assert texto in json.dumps(resp.json(), ensure_ascii=False)


def test_exportar_y_descargar_usan_el_plato_y_step_la_principal():
    doc = _crear()
    ruta = f"/documentos/{doc['id']}"
    salida = client.get(f"{ruta}/exportar", params={"formato": "3mf"}).json()
    assert salida["disposicion"] == "plato"
    assert sorted(salida["objetos"]) == ["casco", "falda", "peto"]
    descarga = client.get(salida["descarga"])
    modelo = zipfile.ZipFile(io.BytesIO(descarga.content)).read("3D/3dmodel.model").decode()
    assert 'name="peto"' in modelo and 'name="cuerpo"' not in modelo
    step = client.get(f"{ruta}/exportar", params={"formato": "step"}).json()
    assert "disposicion" not in step
    puesta = client.get(f"{ruta}/exportar", params={"formato": "3mf", "disposicion": "puesta"}).json()
    assert "cuerpo" in puesta["objetos"] and "descarga" not in puesta
    # una pieza que no esta en el plato se sigue pudiendo descargar
    assert client.get(f"{ruta}/descarga/cuerpo/x.stl").status_code == 200


def test_revisar_impresion_mira_el_plato_y_colisiones_la_disposicion_pedida():
    doc = _crear()
    ruta = f"/documentos/{doc['id']}"
    fdm = client.get(f"{ruta}/fdm", params={"cama": "30x30x30"}).json()
    assert fdm["disposicion"] == "plato"
    assert "cuerpo" not in fdm["problemas"]
    juntas = _crear(SCRIPT.replace('"casco": Pos(-40, 0, 5)', '"casco": Pos(p["x_plato"], 0, 5)'))
    choques = client.get(f"/documentos/{juntas['id']}/colisiones", params={"disposicion": "plato"}).json()
    assert [{c["a"], c["b"]} for c in choques["choques"]] == [{"peto", "casco"}]
    assert client.get(f"/documentos/{juntas['id']}/colisiones").json()["choques"] == []


def test_exportar_diseno_sale_del_plato():
    doc = _crear()
    informe = client.get(f"/documentos/{doc['id']}/design/export/3mf", params={"manifest": True}).json()
    assert informe["disposicion"] == "plato"
    assert sorted(informe["pieces"]) == ["casco", "falda", "peto"]


def test_malla_y_captura_por_disposicion():
    doc = _crear()
    ruta = f"/documentos/{doc['id']}"
    principal = client.get(f"{ruta}/malla", params={"componentes": True})
    plato = client.get(f"{ruta}/malla", params={"componentes": True, "disposicion": "plato"})
    assert principal.status_code == plato.status_code == 200
    assert b'"casco"' in plato.content and b'"casco"' not in principal.content
    otra_vez = client.get(f"{ruta}/malla", params={"componentes": True, "disposicion": "plato"})
    assert otra_vez.headers["X-Forja-Cache"] == "hit" and otra_vez.content == plato.content
    assert client.get(f"{ruta}/malla", params={"componentes": True}).content == principal.content
    captura = client.get(f"{ruta}/captura", params={"disposicion": "plato"})
    assert "disposicion plato" in captura.headers["X-Forja-Captura"]
    assert client.get(f"{ruta}/malla", params={"disposicion": "caja"}).status_code == 404


def test_ensayo_informa_sin_guardar_nada():
    resp = _script(SCRIPT, ensayo=True)
    assert resp.status_code == 200, resp.text
    assert resp.json()["disposiciones"]["impresion"] == "plato"


def test_geometria_sin_marca_avisa_en_vez_de_emparejar_con_un_plato_viejo():
    doc = _crear()
    ruta = documents._files[doc["id"]]
    ruta.write_bytes(ruta.read_bytes().replace(b"'forja-disposiciones:", b"'otra-cosa:", 1))
    leido = client.get(f"/documentos/{doc['id']}").json()
    assert "disposiciones" not in leido and "aviso_disposiciones" in leido
    assert "aviso_disposiciones" in client.get(f"/documentos/{doc['id']}/exportar", params={"formato": "stl"}).json()


def test_borrar_el_documento_borra_su_almacen():
    doc = _crear()
    carpeta = disposiciones._directorio(doc["id"])
    assert carpeta.is_dir()
    client.delete(f"/documentos/{doc['id']}", headers=_headers())
    assert not carpeta.exists()


_IDENTIDAD = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]


@pytest.mark.parametrize("matriz", [
    [2, *_IDENTIDAD[1:]],  # escala
    [-1, *_IDENTIDAD[1:]],  # reflejo
    [*_IDENTIDAD[:3], 1e9, *_IDENTIDAD[4:]],  # lejos
    [*_IDENTIDAD[:3], float("nan"), *_IDENTIDAD[4:]],
    _IDENTIDAD[:11],
    None,
])
def test_una_matriz_que_no_es_rigida_se_rechaza(matriz):
    with pytest.raises(ValueError):
        disposiciones._matriz_valida(matriz)


def test_documento_sin_disposiciones_no_cambia():
    doc = _crear('from build123d import Box\nresultado = {"a": Box(5, 5, 5), "b": Box(2, 2, 2)}\n')
    leido = client.get(f"/documentos/{doc['id']}").json()
    assert "disposiciones" not in leido and "aviso_disposiciones" not in leido
    assert "disposicion" not in client.get(f"/documentos/{doc['id']}/fdm").json()


def test_fusionar_ramas_conserva_las_disposiciones():
    doc = _crear()
    ruta = f"/documentos/{doc['id']}"
    resp = client.post(f"{ruta}/ramas", json={"nombre": "alta"}, headers=_headers())
    assert resp.status_code == 200, resp.text
    resp = client.post(f"{ruta}/ramas/alta/activar", headers=_headers())
    assert resp.status_code == 200, resp.text
    _aplicar(doc["id"], alto=30)
    principal = next(r["nombre"] for r in client.get(f"{ruta}/ramas").json()["ramas"] if r["nombre"] != "alta")
    resp = client.post(f"{ruta}/ramas/{principal}/activar", headers=_headers())
    assert resp.status_code == 200, resp.text
    _aplicar(doc["id"], x_plato=60)
    resp = client.post(f"{ruta}/ramas/fusionar", json={"desde": "alta"}, headers=_headers())
    assert resp.status_code == 200, resp.text
    assert resp.json()["resultado"] == "fusionada", resp.json()
    plato = _fila(client.get(ruta).json()["disposiciones"], "plato")
    assert plato["bbox"][1] == pytest.approx(70, abs=0.01)  # x_plato de una rama
    assert plato["bbox"][2] == pytest.approx(-15, abs=0.01)  # alto de la otra, tumbado
