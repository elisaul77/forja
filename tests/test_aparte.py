"""Lecturas pesadas en un proceso aparte (ADR 0049): dicen lo mismo que en `main`, tienen
límite de tiempo y no se llevan la clave del servidor."""

import json
import os
import subprocess
import sys
from pathlib import Path

import pytest
from build123d import Box, Compound, Pos
from fastapi.testclient import TestClient

import aparte
import medidas
import ramas_malla
from kernel import b123d_kernel
from main import app

client = TestClient(app)


@pytest.fixture
def conjunto(tmp_path):
    """Tres piezas: dos se tocan, dos chocan y una queda a 2 mm."""
    cajas = [Box(10, 10, 10), Pos(10, 0, 0) * Box(10, 10, 10), Pos(4, 0, 9) * Box(10, 10, 10), Pos(0, 12, 0) * Box(10, 10, 10)]
    ruta = tmp_path / "conjunto.step"
    b123d_kernel.export_to_step(Compound(children=cajas), ruta)
    entradas = []
    for indice, (nombre, caja) in enumerate(zip(("a", "b", "c", "d"), cajas)):
        bb = caja.bounding_box()
        entradas.append({"indice": indice, "nombre": nombre, "bbox": [bb.min.X, bb.max.X, bb.min.Y, bb.max.Y, bb.min.Z, bb.max.Z], "volumen": caja.volume})
    return ruta, entradas


def test_medir_aparte_dice_lo_mismo(conjunto):
    ruta, entradas = conjunto
    aqui = medidas._calcular_forma(b123d_kernel.import_from_step(ruta), entradas)
    alli = medidas.calcular_aparte(str(ruta), entradas)
    assert alli.pop("candidatos") == alli["calculos"]
    assert alli == aqui
    assert aqui["choques"] >= 1


def test_version_aparte_es_la_misma(conjunto, tmp_path):
    ruta, entradas = conjunto
    destino = tmp_path / "v.piezas"
    assert list(aparte.correr("version", {"ruta": str(ruta), "entradas": entradas, "destino": str(destino)}, 60)) == [{"ok": True}]
    assert destino.read_bytes() == ramas_malla.construir(ruta, entradas)


def test_sin_tiempo_se_queda_lo_medido(monkeypatch, conjunto):
    def a_medias(*_):
        yield {"solidos": 3, "inciertos": False, "candidatos": 9}
        yield {"par": [["a", "b", 0.0]], "volumen": None, "error": False}
        raise aparte.Agotado

    monkeypatch.setattr(aparte, "correr", a_medias)
    datos = medidas.calcular_aparte("x", [])
    assert (datos["completo"], datos["calculos"], datos["candidatos"]) == (False, 1, 9)
    assert datos["pares"] == [{"a": "a", "b": "b", "distancia_mm": 0.0, "estado": "contacto"}]


def test_sin_nada_medido_es_503_y_no_un_vacio(monkeypatch):
    def nada(*_):
        raise aparte.Agotado
        yield

    monkeypatch.setattr(aparte, "correr", nada)
    with pytest.raises(medidas.SinTiempo):
        medidas.calcular_aparte("x", [])


def _proceso_falso(monkeypatch, codigo: str, visto: dict | None = None):
    real = subprocess.Popen

    def popen(_orden, **kw):
        if visto is not None:
            visto.update(kw["env"])
        return real([sys.executable, "-c", codigo], **kw)

    monkeypatch.setattr(aparte.subprocess, "Popen", popen)


def test_el_limite_corta_y_suelta_el_turno(monkeypatch):
    _proceso_falso(monkeypatch, "import time;print('{\"n\":1}',flush=True);time.sleep(60)")
    lineas = []
    with pytest.raises(aparte.Agotado):
        for linea in aparte.correr("version", {}, 1.5):
            lineas.append(linea)
    assert lineas == [{"n": 1}]
    assert not aparte._turnos["version"].locked()


def test_si_se_cae_se_nota_y_no_lleva_la_clave(monkeypatch):
    visto: dict = {}
    _proceso_falso(monkeypatch, "raise SystemExit(3)", visto)
    with pytest.raises(RuntimeError):
        list(aparte.correr("medidas", {}, 10))
    assert "FORJA_TOKEN" in os.environ and not [k for k in visto if k.startswith("FORJA_TOKEN")]


def test_rutas_con_un_documento_grande(monkeypatch):
    """Con el umbral a cero, el mismo documento va por el otro camino y contesta igual."""
    step = Path(__file__).parent / "fixtures" / "tuerca_p5.step"
    doc = client.post("/documentos", files={"file": ("tuerca.step", step.read_bytes())}).json()["id"]
    normal = client.get(f"/documentos/{doc}/medidas").json()
    assert client.get(f"/documentos/{doc}/cotas", params={"ligera": True}).json().get("pesada") is None
    medidas.olvidar(doc)
    monkeypatch.setattr(aparte, "DESDE_BYTES", 0)
    grande = client.get(f"/documentos/{doc}/medidas")
    assert grande.status_code == 200
    assert grande.json()["pares"] == normal["pares"]
    assert client.get(f"/documentos/{doc}/cotas", params={"ligera": True}).json() == {
        "revision": normal["revision"], "cotas": [], "pesada": True}
    malla = client.get(f"/documentos/{doc}/comparar/malla", params={"ref": "main"})
    assert malla.status_code in (200, 404)
    json.dumps(grande.json())


def test_si_no_da_tiempo_a_medir_exacto_se_acaba_con_la_malla_y_nunca_se_calla():
    """ADR 0055: las parejas que faltan se miden con sus triangulos; si tampoco, se dice cuales son."""
    import solids
    from build123d import Box, Compound, Pos
    from checks import colisiones

    piezas = {"a": Box(10, 10, 10), "b": Pos(9, 0, 0) * Box(10, 10, 10), "c": Pos(0, 10, 0) * Box(10, 10, 10)}
    forma = Compound(children=list(piezas.values()))
    entradas = [{"nombre": n, "indice": k, "volumen": p.volume,
                 "bbox": [p.bounding_box().min.X, p.bounding_box().max.X, p.bounding_box().min.Y,
                          p.bounding_box().max.Y, p.bounding_box().min.Z, p.bounding_box().max.Z]}
                for k, (n, p) in enumerate(piezas.items())]
    exactas: list[dict] = []
    colisiones.recorrer(forma, entradas, 0.5, exactas.append)
    entero = colisiones.resumir(exactas)
    assert len(entero["choques"]) == 1 and entero["choques"][0]["vol"] == 100.0
    cortado = colisiones.resumir(exactas[:1])
    assert cortado["ok"] is False and len(cortado["sin_comprobar"]) == 3 and cortado["flotantes"] == []
    malla = exactas[:1]
    colisiones.recorrer_por_malla(forma, entradas, 0.5, exactas[0]["candidatos"], malla.append)
    acabado = colisiones.resumir(malla)
    assert [{**c, "aprox": None} for c in acabado["choques"]] == [{**c, "aprox": None} for c in entero["choques"]]
    assert acabado["aprox"] is True and "sin_comprobar" not in acabado and acabado["flotantes"] == []
