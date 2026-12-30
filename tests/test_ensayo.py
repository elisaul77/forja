"""Ensayos de la cinta viva (ADR 0047): enseñan el resultado de un cambio sin guardarlo."""

import json
import struct

import pytest
import trimesh
from build123d import Box, Cylinder, export_step
from fastapi.testclient import TestClient

import auth, documents, ensayo
from main import app

client = TestClient(app)


def subir(tmp_path, nombre, forma):
    ruta = tmp_path / nombre
    if nombre.endswith(".step"):
        export_step(forma, str(ruta))
    else:
        forma.export(ruta)
    r = client.post("/documentos", files={"file": (nombre, ruta.read_bytes())})
    assert r.status_code == 200, r.text
    return r.json()["id"]


@pytest.fixture
def doc(tmp_path):
    creados = []

    def crear(nombre, forma):
        creados.append(subir(tmp_path, nombre, forma))
        return creados[-1]

    yield crear
    for d in creados:
        client.delete("/documentos/" + d, headers={"X-Forja-Token": auth.obtener_token()})


def contexto(d):
    return client.get(f"/documentos/{d}/design").json()


def topologia(d, pieza):
    r = client.get(f"/documentos/{d}/design/topologia", params={"pieza": pieza})
    assert r.status_code == 200, r.text
    return r.json()


def pedir(d, *operaciones, revision=None):
    revision = revision or contexto(d)["revision"]
    return client.post(f"/documentos/{d}/design/ensayo", json={"revision": revision, "operations": list(operaciones)})


def abrir(respuesta):
    assert respuesta.status_code == 200, respuesta.text
    datos = respuesta.content
    assert datos[:4] == b"FJE1"
    n = struct.unpack("<I", datos[4:8])[0]
    assert n % 4 == 0
    cabecera = json.loads(datos[8:8 + n])
    t = cabecera["triangulos"]
    assert len(datos) == 8 + n + t * 37
    return cabecera, datos[-t:]


def arriba(topo):
    return next(c for c in topo["caras"] if c["huella"]["direccion"][2] > 0.99)


def test_topologia_describe_caras_aristas_y_agujeros(doc):
    d = doc("placa.step", Box(40, 30, 10) - Cylinder(4, 10))
    pieza = contexto(d)["pieces"][0]["name"]
    topo = topologia(d, pieza)
    assert len(topo["caras"]) == 7
    tapa = arriba(topo)
    assert len(tapa["contorno"]) == 4 and len(tapa["huecos"]) == 1
    pared = next(c for c in topo["caras"] if c.get("radio"))
    assert pared["radio"] == pytest.approx(4) and pared["largo"] == pytest.approx(10)
    assert pared["hueco"] and pared["completo"]
    borde = topo["aristas"][tapa["huecos"][0]]
    assert borde["radio"] == pytest.approx(4) and len(borde["puntos"]) > 12


def test_ensayar_da_el_resultado_y_no_guarda_nada(doc):
    d = doc("caja.step", Box(20, 20, 10))
    antes = contexto(d)
    pieza = antes["pieces"][0]["name"]
    archivos = {p: p.stat().st_mtime_ns for p in documents.DOCUMENTOS_DIR.rglob("*") if p.is_file()}
    cabecera, nuevos = abrir(pedir(d, {"kind": "push_pull", "piece": pieza, "huellas": [arriba(topologia(d, pieza))["huella"]], "valor_mm": 5}))
    assert cabecera["volumen_antes"] == pytest.approx(4000)
    assert cabecera["volumen"] == pytest.approx(6000)
    assert cabecera["tope"] is None and 0 < sum(nuevos) < len(nuevos)
    assert contexto(d)["revision"] == antes["revision"]
    assert client.get(f"/documentos/{d}/design/candidates").json()["candidates"] == []
    assert {p: p.stat().st_mtime_ns for p in documents.DOCUMENTOS_DIR.rglob("*") if p.is_file()} == archivos


def test_si_no_cabe_ensena_el_mayor_que_si(doc):
    d = doc("caja.step", Box(20, 20, 10))
    pieza = contexto(d)["pieces"][0]["name"]
    topo = topologia(d, pieza)
    arista = topo["aristas"][arriba(topo)["contorno"][0]]["huella"]
    cabecera, _ = abrir(pedir(d, {"kind": "fillet", "piece": pieza, "huellas": [arista], "valor_mm": 40}))
    assert 5 < cabecera["tope"] < 20
    assert cabecera["volumen"] < cabecera["volumen_antes"]


def test_lo_imposible_y_lo_caducado_se_explican(doc):
    d = doc("caja.step", Box(20, 20, 10))
    pieza = contexto(d)["pieces"][0]["name"]
    fuera = {"kind": "subtract", "piece": pieza, "primitive": "cylinder", "size": [2, 2, 5], "center": [500, 0, 0]}
    r = pedir(d, fuera)
    assert r.status_code == 422 and "igual" in r.json()["detail"]
    assert pedir(d, fuera, revision="otra").status_code == 409


def test_mallas_tambien_se_ensayan(doc):
    d = doc("cubo.stl", trimesh.creation.box(extents=[20, 20, 10]))
    pieza = contexto(d)["pieces"][0]["name"]
    r = client.get(f"/documentos/{d}/design/topologia", params={"pieza": pieza})
    assert r.status_code == 422
    agujero = {"kind": "subtract", "piece": pieza, "primitive": "cylinder", "size": [4, 4, 30], "center": [0, 0, 0]}
    cabecera, nuevos = abrir(pedir(d, agujero))
    assert cabecera["volumen"] < cabecera["volumen_antes"]
    assert 0 < sum(nuevos) < len(nuevos)


def test_si_el_obrero_muere_el_siguiente_ensayo_funciona(doc):
    d = doc("caja.step", Box(20, 20, 10))
    pieza = contexto(d)["pieces"][0]["name"]
    escala = {"kind": "scale", "piece": pieza, "factor": [2, 2, 2]}
    abrir(pedir(d, escala))
    ensayo._obrero._proceso.kill()
    ensayo._obrero._proceso.wait()
    cabecera, _ = abrir(pedir(d, escala))
    assert cabecera["volumen"] == pytest.approx(32000)


def test_si_tarda_demasiado_se_corta_y_se_recupera(doc, monkeypatch):
    d = doc("caja.step", Box(20, 20, 10))
    pieza = contexto(d)["pieces"][0]["name"]
    escala = {"kind": "scale", "piece": pieza, "factor": [2, 2, 2]}
    abrir(pedir(d, escala))
    with monkeypatch.context() as m:
        m.setattr(ensayo, "LIMITE_S", 0)
        r = pedir(d, escala)
        assert r.status_code == 422 and "tarda" in r.json()["detail"]
    abrir(pedir(d, escala))
