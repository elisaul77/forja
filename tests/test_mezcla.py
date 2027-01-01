"""Mezclar versiones (ADR 0062): qué hay en cada esquina, forjar un punto sin tocar el documento y guardarlo
en una rama nueva; y las variantes que el agente deja en la conversación."""
from __future__ import annotations

import json
import struct

import numpy as np
import pytest
from fastapi.testclient import TestClient

import auth
import documents
import git_store
import mezcla
import mezcla_caras
import solids
from main import app
from mcp_server import client as mcp_client
from mcp_server import pasos, tools

client = TestClient(app)

SCRIPT = (
    "from build123d import Box, Pos\n"
    "PARAMETROS = {'alto': {'valor': 10, 'min': 4, 'max': 60, 'unidad': 'mm', 'desc': 'Alto'},\n"
    "              'ancho': {'valor': 20, 'min': 10, 'max': 40, 'unidad': 'mm'},\n"
    "              'dientes': {'valor': 2, 'min': 1, 'max': 5, 'unidad': 'u'}}\n"
    "def construir(p):\n"
    "    if p['alto'] > 50 and p['ancho'] > 30:\n"
    "        raise ValueError('no sale')\n"
    "    piezas = {'base': Box(p['ancho'], 10, p['alto'])}\n"
    "    for i in range(int(p['dientes'])):\n"
    "        piezas[f'diente_{i + 1}'] = Pos(60 + i * 10, 0, 0) * Box(4, 4, 4)\n"
    "    return piezas\n"
)


def _h() -> dict[str, str]:
    return {"X-Forja-Token": auth.obtener_token()}


@pytest.fixture()
def doc():
    r = client.post("/documentos/script", json={"codigo": SCRIPT, "nombre": "mezcla_test"}, headers=_h())
    assert r.status_code == 200, r.text
    yield r.json()["id"]
    client.delete(f"/documentos/{r.json()['id']}", headers=_h())


def _rama(doc, nombre, **valores):
    assert client.post(f"/documentos/{doc}/ramas", json={"nombre": nombre}, headers=_h()).status_code == 200
    assert client.post(f"/documentos/{doc}/ramas/{nombre}/activar", headers=_h()).status_code == 200
    r = client.post(f"/documentos/{doc}/parametros", json={"valores": valores, "motivo": f"variante {nombre}: porque sí"}, headers=_h())
    assert r.status_code == 200, r.text
    assert client.post(f"/documentos/{doc}/ramas/main/activar", headers=_h()).status_code == 200


def _abrir(contenido: bytes) -> tuple[dict, bytes]:
    assert contenido[:4] == b"FJM1"
    n = struct.unpack_from("<I", contenido, 4)[0]
    return json.loads(contenido[8:8 + n]), contenido[8 + n:]


def _sueltas(contenido: bytes) -> tuple[list, dict[str, np.ndarray]]:
    n = struct.unpack_from("<I", contenido, 0)[0]
    indice, p, puntos = json.loads(contenido[4:4 + n]), 4 + n, {}
    for nombre, cuantos, _casa in indice:
        puntos[nombre] = np.frombuffer(contenido, "<f4", cuantos * 9, p).reshape(-1, 3, 3)
        p += cuantos * 36
    assert p == len(contenido)
    return indice, puntos


def _base(doc) -> dict[str, np.ndarray]:
    """Lo que dibuja el visor: los triángulos de cada pieza, en su orden."""
    b = client.get(f"/documentos/{doc}/malla", params={"componentes": True}).content
    n = struct.unpack_from("<I", b, 4)[0]
    stl = np.frombuffer(b, np.dtype([("n", "<3f4"), ("v", "<9f4"), ("a", "<u2")]), offset=8 + n + 84)["v"].reshape(-1, 3, 3)
    return {p["nombre"]: np.concatenate([stl[a:a + c] for a, c in p["rangos"]]) for p in json.loads(b[8:8 + n])["piezas"]}


# ------------------------------------------------------------ lo puro
def test_lo_que_cuenta_no_admite_medias_tintas():
    assert mezcla.es_entero({"valor": 7, "min": 3, "max": 12, "unidad": "u"})
    assert mezcla.es_entero({"valor": 1, "unidad": "mm"})  # un interruptor sin tope
    assert not mezcla.es_entero({"valor": 10, "min": 4, "max": 60, "unidad": "mm"})
    assert not mezcla.es_entero({"valor": 2.5, "min": 1, "max": 4})


def test_los_extremos_son_lo_que_se_nota():
    esquema = {
        "alto": {"valor": 10, "min": 4, "max": 60, "unidad": "mm"}, "ancho": {"valor": 20, "min": 10, "max": 40, "unidad": "mm"},
        "holgura": {"valor": 0.3, "min": 0.1, "max": 9, "unidad": "mm"}, "modo": {"valor": 1, "min": 1, "max": 3}, "suelto": {"valor": 5},
    }
    puntas = mezcla.extremos(esquema, {k: e["valor"] for k, e in esquema.items()}, 4)
    assert [p["mueve"] for p in puntas[:2]] == ["alto", "ancho"]  # ni holguras, ni modos, ni medidas sin tope
    assert {p["mueve"] for p in puntas} == {"alto", "ancho"}  # con pocas medidas, también el otro extremo
    assert puntas[0]["valores"] == {"alto": 56.0, "ancho": 20, "holgura": 0.3, "modo": 1, "suelto": 5}
    assert all(4 <= p["valores"]["alto"] <= 60 for p in puntas)


def test_nombres_para_leer():
    assert mezcla.titulo_de("variante-alas-grandes") == "Alas grandes"
    assert mezcla.titulo_de("main") == "La principal"
    assert mezcla.siguiente_nombre({"main", "mezcla-1", "mezcla-3"}) == "mezcla-2"


# ------------------------------------------------------------ las rutas
def test_sin_versiones_se_exageran_sus_medidas(doc):
    d = client.get(f"/documentos/{doc}/mezcla").json()
    assert d["sirve"] and d["activa"] == "main" and len(d["esquinas"]) >= 3
    assert all(e["rama"] is None and e["mueve"] for e in d["esquinas"])


def test_con_versiones_las_esquinas_son_ellas(doc):
    _rama(doc, "variante-alta", alto=40)
    _rama(doc, "variante-ancha", ancho=36)
    _rama(doc, "variante-dentada", dientes=4)
    d = client.get(f"/documentos/{doc}/mezcla").json()
    de_ramas = {e["rama"]: e for e in d["esquinas"] if e["rama"]}
    assert set(de_ramas) == {"variante-alta", "variante-ancha", "variante-dentada"}
    assert de_ramas["variante-alta"]["valores"]["alto"] == 40
    assert de_ramas["variante-alta"]["porque"] == "porque sí"


def test_una_pieza_sin_medidas_dice_por_que_no():
    r = client.post("/documentos/script", json={"codigo": "from build123d import Box\nresultado = Box(1, 2, 3)\n", "nombre": "fija"}, headers=_h())
    d = client.get(f"/documentos/{r.json()['id']}/mezcla").json()
    assert d["sirve"] is False and d["porque"]
    client.delete(f"/documentos/{r.json()['id']}", headers=_h())
    assert client.get("/documentos/" + "0" * 32 + "/mezcla").status_code == 404


def test_ensayar_mide_de_verdad_y_no_toca_nada(doc):
    antes = (documents._revisiones[doc], git_store.tip_rama(doc, "main"), documents._files[doc].read_bytes())
    r = client.post(f"/documentos/{doc}/mezcla/ensayo", json={"valores": {"alto": 25.5}}, headers=_h())
    cabecera, piezas = _abrir(r.content)
    assert cabecera["ok"] and cabecera["medidas"][2] == 25.5 and cabecera["valores"]["ancho"] == 20
    # Las mismas caras: la malla de ahora puesta en la otra, punto por punto y sin volver a mallar.
    indice, puntos = _sueltas(piezas)
    assert cabecera["malla"] == 0 and {n: casa for n, _, casa in indice} == {"base": True, "diente_1": True, "diente_2": True}
    antes_y_ahora = _base(doc)["base"], puntos["base"]
    assert antes_y_ahora[0].shape == antes_y_ahora[1].shape
    np.testing.assert_allclose(antes_y_ahora[1][:, :, 2], antes_y_ahora[0][:, :, 2] * 2.55, atol=1e-3)
    np.testing.assert_allclose(antes_y_ahora[1][:, :, :2], antes_y_ahora[0][:, :, :2], atol=1e-3)
    cabecera, piezas = _abrir(client.post(f"/documentos/{doc}/mezcla/ensayo", json={"valores": {"alto": 26}, "malla": False}, headers=_h()).content)
    assert cabecera["ok"] and piezas == b""
    assert (documents._revisiones[doc], git_store.tip_rama(doc, "main"), documents._files[doc].read_bytes()) == antes


def test_la_pieza_que_no_casa_se_malla_aparte():
    """Curvas y un agujero que aparece: lo igual se lleva exacto y lo que cambió de caras llega con su malla."""
    from build123d import Box, Cylinder, Pos
    entero = {"tubo": Cylinder(10, 20) - Cylinder(7, 20), "tapa": Pos(40, 0, 0) * Box(10, 10, 4)}
    otro = {"tubo": Cylinder(14, 33) - Cylinder(9, 33), "tapa": Pos(40, 0, 0) * (Box(10, 10, 4) - Cylinder(2, 4))}
    (a, ea), (b, eb) = _leer(entero), _leer(otro)
    llevadas = mezcla_caras.Base(a, ea).en(b, eb)
    assert set(llevadas) == {"tubo"}
    radios = np.linalg.norm(llevadas["tubo"].reshape(-1, 3)[:, :2], axis=1)
    assert np.all((abs(radios - 14) < 1e-3) | (abs(radios - 9) < 1e-3))
    sueltas = mezcla_caras.mallar(b, eb, set(llevadas))
    assert set(sueltas) == {"tapa"}
    indice, puntos = _sueltas(mezcla_caras.empaquetar(llevadas, sueltas))
    assert [(n, casa) for n, _, casa in indice] == [("tubo", True), ("tapa", False)]
    assert len(puntos["tapa"]) == len(sueltas["tapa"])


def _leer(piezas: dict):
    from build123d import Compound
    forma = Compound(children=list(piezas.values()))
    return forma, solids.construir_entradas(forma, list(piezas))


def test_lo_imposible_es_una_respuesta_y_lo_invalido_un_error(doc):
    r = client.post(f"/documentos/{doc}/mezcla/ensayo", json={"valores": {"alto": 55, "ancho": 38}}, headers=_h())
    cabecera, piezas = _abrir(r.content)
    assert r.status_code == 200 and not cabecera["ok"] and cabecera["porque"] and piezas == b""
    assert client.post(f"/documentos/{doc}/mezcla/ensayo", json={"valores": {"alto": 900}}, headers=_h()).status_code == 422
    assert client.post(f"/documentos/{doc}/mezcla/ensayo", json={"valores": {"nada": 1}}, headers=_h()).status_code == 422


def test_quedarse_hace_una_version_nueva_y_la_mia_sigue_igual(doc):
    mia = git_store.tip_rama(doc, "main")
    r = client.post(f"/documentos/{doc}/mezcla", json={"valores": {"alto": 33}, "porque": "Mitad Alta"}, headers=_h())
    assert r.status_code == 200, r.text
    assert (r.json()["rama"], r.json()["desde"]) == ("mezcla-1", "main")
    assert git_store.rama_activa(doc) == "mezcla-1" and git_store.tip_rama(doc, "main") == mia
    assert round(r.json()["bbox"][5] - r.json()["bbox"][4], 2) == 33
    assert client.post(f"/documentos/{doc}/mezcla", json={"valores": {"alto": 34}}, headers=_h()).json()["rama"] == "mezcla-2"


def test_si_no_sale_no_queda_una_rama_a_medias(doc):
    r = client.post(f"/documentos/{doc}/mezcla", json={"valores": {"alto": 55, "ancho": 38}}, headers=_h())
    assert r.status_code >= 400
    assert git_store.rama_activa(doc) == "main" and set(git_store.listar_ramas(doc)) == {"main"}


def test_forjar_y_guardar_piden_la_clave(doc):
    for ruta in ("mezcla", "mezcla/ensayo"):
        assert client.post(f"/documentos/{doc}/{ruta}", json={"valores": {"alto": 12}}).status_code == 401


# ------------------------------------------------------------ las variantes del agente
class _ClienteEnProceso:
    def __init__(self, *a, headers=None, **k):
        self._h = dict(headers or {})

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def __getattr__(self, metodo):
        def pedir(url, *, headers=None, **k):
            k.pop("timeout", None)
            return client.request(metodo.upper(), url, headers={**self._h, **(headers or {})}, **k)
        return pedir


def test_variantes_de_otra_forma_y_la_que_falla_no_deja_rastro(doc, monkeypatch):
    monkeypatch.setattr(mcp_client.httpx, "Client", _ClienteEnProceso)
    otra = SCRIPT.replace("Box(p['ancho'], 10, p['alto'])", "Box(p['ancho'], 30, p['alto'])")
    r = tools.variantes(doc, [{"nombre": "honda", "codigo": otra, "porque": "Más fondo"}, {"nombre": "imposible", "valores": {"alto": 55, "ancho": 38}}])
    honda, imposible = r["variantes"]
    assert honda["medidas"][1] == 30 and honda["porque"] == "Más fondo" and imposible["error"]
    assert set(git_store.listar_ramas(doc)) == {"main", "variante-honda"} and git_store.rama_activa(doc) == "main"
    cierre = pasos.cierre("variantes", {"id": doc, "opciones": [{}, {}]}, r)
    assert cierre["detalle"] == "1 lista para elegir"
    assert [(v["rama"], v["porque"]) for v in cierre["variantes"]] == [("variante-honda", "Más fondo")]


def test_la_conversacion_guarda_las_variantes(doc):
    paso = client.post("/agente/paso", json={"herramienta": "variantes", "texto": "Hace 2 variantes", "documento_id": doc}, headers=_h()).json()["id"]
    salieron = [{"rama": "variante-a", "porque": "Ligera", "medidas": [1, 2, 3], "volumen": 9.5}]
    assert client.post("/agente/paso", json={"id": paso, "herramienta": "variantes", "estado": "hecho", "documento_id": doc, "variantes": salieron},
                       headers=_h()).status_code == 200
    entradas = client.get("/agente/charla", params={"hilo": doc}).json()["entradas"]
    assert next(e for e in entradas if e["id"] == paso)["variantes"] == salieron


def test_los_pasos_de_ramas_se_cuentan():
    texto = pasos.PASOS["rama"][0]
    assert texto({"accion": "crear"}) == "Abre otra versión" and texto({"accion": "listar"}) is None
