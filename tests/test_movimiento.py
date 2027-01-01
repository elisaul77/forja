"""Las articulaciones salen de las posturas del propio documento (ADR 0063)."""
from __future__ import annotations

import math

import numpy as np
import pytest
from fastapi.testclient import TestClient

import auth
import movimiento
from main import app


def _eje(eje, grados, en=(0, 0, 0)) -> np.ndarray:
    k = np.asarray(eje, float) / np.linalg.norm(eje)
    K = np.array([[0, -k[2], k[1]], [k[2], 0, -k[0]], [-k[1], k[0], 0]])
    a = math.radians(grados)
    m = np.eye(4)
    m[:3, :3] = np.eye(3) + math.sin(a) * K + (1 - math.cos(a)) * K @ K
    m[:3, 3] = np.asarray(en, float) - m[:3, :3] @ np.asarray(en, float)
    return m


def _mueve(x=0.0, y=0.0, z=0.0) -> np.ndarray:
    m = np.eye(4)
    m[:3, 3] = x, y, z
    return m


CAJAS = {"cuerpo": [0, 60, 0, 40, 0, 50], "brazo": [55, 120, 10, 30, 30, 45], "mano": [115, 150, 10, 30, 30, 45],
         "dedo": [148, 160, 10, 30, 30, 45], "dedo_2": [148, 160, 12, 28, 30, 34], "cajon": [5, 55, 2, 38, 5, 20]}
ENTRADAS = [{"nombre": n, "indice": i, "bbox": c, "volumen": float((c[1] - c[0]) * (c[3] - c[2]) * (c[5] - c[4]))} for i, (n, c) in enumerate(CAJAS.items())]
HOMBRO, CODO = ((0, 1, 0), (58, 20, 38)), ((0, 1, 0), (118, 20, 38))


def _postura(hombro, codo, cajon=0.0, todo=None) -> dict[str, np.ndarray]:
    todo = np.eye(4) if todo is None else todo
    brazo = todo @ _eje(HOMBRO[0], hombro, HOMBRO[1])
    mano = brazo @ _eje(CODO[0], codo, CODO[1])
    return {"cuerpo": todo, "brazo": brazo, "mano": mano, "dedo": mano, "dedo_2": mano, "cajon": todo @ _mueve(y=-cajon)}


def _en(postura) -> list[dict]:
    """Las mismas entradas, con cada caja donde la deja esa postura."""
    sal = []
    for e in ENTRADAS:
        m, c = postura.get(e["nombre"]), e["bbox"]
        if isinstance(m, np.ndarray):
            v = np.array([(m @ np.array([c[i], c[2 + j], c[4 + k], 1.0]))[:3] for i in (0, 1) for j in (0, 1) for k in (0, 1)])
            c = [float(x) for par in zip(v.min(0), v.max(0)) for x in par]
        sal.append({**e, "bbox": c})
    return sal


def _datos(**otras) -> dict:
    return {"principal": "quieto", "sin_usar": [], "solidos_por_forma": [],
            "otras": {d: {n: {"matriz": [float(x) for x in m[:3].ravel()]} if isinstance(m, np.ndarray) else m for n, m in f.items()} for d, f in otras.items()},
            "entradas": {d: _en(f) for d, f in otras.items()}, "informe": {"disposiciones": [{"nombre": n} for n in ("quieto", *otras)]}}


def _por_hijo(m) -> dict[str, dict]:
    return {a["hijo"]: a for a in m["articulaciones"]}


def _rehace(m, postura) -> dict[str, np.ndarray]:
    """Coloca cada pieza solo con las articulaciones y sus valores."""
    suya = {n: c[0] for c in m["cuerpos"] for n in c}
    raiz = np.eye(4)
    raiz[:3] = np.reshape(postura["raiz"], (3, 4))
    puesto = {m["raiz"]: raiz}
    for a in m["articulaciones"]:
        v = postura["valores"][a["id"]]
        puesto[a["hijo"]] = puesto[a["padre"]] @ (_eje(a["eje"], v, a["origen"]) if a["tipo"] == "giro" else _mueve(*(np.array(a["eje"]) * v)))
    return {n: puesto[suya[n]] for n in suya}


def test_dos_posturas_bastan_para_saber_donde_esta_cada_articulacion():
    m = movimiento.deducir(_datos(saluda=_postura(-70, -35, 30, _eje((1, 2, 3), 25, (9, 9, 9)))), ENTRADAS)
    assert sorted(map(sorted, m["cuerpos"])) == [["brazo"], ["cajon"], ["cuerpo"], ["dedo", "dedo_2", "mano"]]
    suyas = _por_hijo(m)
    assert {h: (a["padre"], a["tipo"]) for h, a in suyas.items()} == {
        "brazo": ("cuerpo", "giro"), "mano": ("brazo", "giro"), "cajon": ("cuerpo", "deslizamiento")}
    brazo = suyas["brazo"]
    assert abs(abs(brazo["eje"][1]) - 1) < 1e-6 and brazo["origen"][0] == pytest.approx(58, abs=1e-3) and brazo["origen"][2] == pytest.approx(38, abs=1e-3)
    assert brazo["limites"][1] - brazo["limites"][0] == pytest.approx(70, abs=0.01)


def test_las_articulaciones_rehacen_cada_postura_entera():
    posturas = {"uno": _postura(-70, -35, 30, _mueve(40, 0, 3)), "dos": _postura(20, 90, 0, _eje((0, 0, 1), 200)), "tres": _postura(-10, -35, 12)}
    datos = _datos(**posturas)
    for en in (None, "dos"):
        m = movimiento.deducir(datos, ENTRADAS, en)
        assert not m["omitidas"] and len(m["posturas"]) == 4
        for p in m["posturas"]:
            vuelta = posturas[en] if en else _postura(0, 0)
            buena = {n: x @ np.linalg.inv(vuelta[n]) for n, x in (posturas.get(p["nombre"]) or _postura(0, 0)).items()}
            for n, x in _rehace(m, p).items():
                assert np.abs(x - buena[n]).max() < 0.02, (en, p["nombre"], n)


def test_un_giro_de_mas_de_media_vuelta_va_por_donde_pasan_las_otras_posturas():
    m = movimiento.deducir(_datos(medio=_postura(0, 95), cerrado=_postura(0, 189)), ENTRADAS)
    mano = _por_hijo(m)["mano"]
    signo = 1 if mano["eje"][1] > 0 else -1
    assert [round(p["valores"]["mano"] * signo) for p in m["posturas"]] == [0, 95, 189]


def test_lo_que_no_es_una_postura_se_aparta_y_se_dice_por_que():
    suelta = _postura(10, 10)
    suelta["mano"] = _eje((1, 1, 0), 40, (3, 3, 3)) @ suelta["mano"]  # ni gira ni desliza sobre un solo eje
    plato = {n: _mueve(i * 200) for i, n in enumerate(CAJAS)}
    sin_mano = {n: m for n, m in _postura(5, 5).items() if n != "mano"}
    m = movimiento.deducir(_datos(saluda=_postura(-70, -35, 8), despiece=suelta, plato=plato, a_medias=sin_mano), ENTRADAS)
    assert [p["nombre"] for p in m["posturas"]] == ["quieto", "saluda"] and len(m["articulaciones"]) == 3
    assert {o["nombre"]: o.get("piezas") for o in m["omitidas"]}["a_medias"] == ["mano"]
    assert {o["nombre"] for o in m["omitidas"]} == {"despiece", "plato", "a_medias"}
    r = movimiento.resumen(m)
    assert r["articulaciones"] == 3 and {o["nombre"] for o in r["fuera"]} == {"despiece", "a_medias"} and "un solo eje" in r["aviso"]


def test_sin_posturas_no_se_inventa_nada():
    assert movimiento.deducir(None, ENTRADAS) is None
    plato = movimiento.deducir(_datos(plato={n: _mueve(i * 200) for i, n in enumerate(CAJAS)}), ENTRADAS)
    assert plato["articulaciones"] == [] and movimiento.resumen(plato) is None


SCRIPT = """
from build123d import Box, Cylinder, Pos, Rot
PARAMETROS = {"abre": {"valor": 80, "min": 10, "max": 120}}
def construir(p):
    return {"caja": Box(40, 30, 10), "tapa": Pos(0, 0, 7) * Box(40, 30, 3),
            "garras": Pos(-15, 0, 9.5) * Box(4, 4, 2) + Pos(15, 0, 9.5) * Box(4, 4, 2)}
def disposiciones(p, piezas):
    abre = Pos(0, 15, 5.5) * Rot(-p["abre"], 0, 0) * Pos(0, -15, -5.5)
    return {"cerrada": {n: Pos(0, 0, 0) for n in piezas}, "abierta": {"caja": Pos(0, 0, 0), "tapa": abre, "garras": abre}}
"""


def test_el_servidor_lo_cuenta_y_una_pieza_de_varios_cuerpos_se_articula():
    with TestClient(app) as c:
        cab = {"X-Forja-Token": auth.obtener_token()}
        r = c.post("/documentos/script", json={"codigo": SCRIPT}, headers=cab)
        assert r.status_code == 200, r.text
        doc = r.json()["id"]
        try:
            assert r.json()["se_mueve"]["articulaciones"] == 1 and r.json()["se_mueve"]["posturas"] == ["cerrada", "abierta"]
            base = f"/documentos/{doc}/ensamble"
            m = c.get(f"{base}/movimiento").json()["movimiento"]
            assert sorted(map(sorted, m["cuerpos"])) == [["caja"], ["garras", "tapa"]]
            assert c.get(f"{base}/movimiento", params={"disposicion": "abierta"}).json()["movimiento"]["base"] == "abierta"
            assert c.get(f"{base}/movimiento", params={"disposicion": "otra"}).status_code == 404
            assert c.get(base).json()["se_mueve"]["uniones"] == ["caja > tapa 80°"]
            # Antes: «nombre de solido repetido: 'garras'».
            j = {"tipo": "giro", "padre": "caja", "origen": [0, 15, 5.5], "eje": [1, 0, 0], "limites": [-90, 0], "valor": 0}
            r = c.post(base, headers=cab, json={"articulaciones": [{**j, "id": "tapa", "hijo": "tapa"}, {"id": "g", "tipo": "fijo", "padre": "tapa", "hijo": "garras"}]})
            assert r.status_code == 200, r.text
            r = c.post(f"{base}/pose", headers=cab, json={"valores": {"tapa": -45}})
            assert r.status_code == 200 and r.json()["solidos"] == 4, r.text
            nombres = [e["nombre"] for e in __import__("solids").cargar(doc)]
            assert nombres == ["caja", "tapa", "garras", "garras"]
        finally:
            c.delete(f"/documentos/{doc}", headers=cab)
