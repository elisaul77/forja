"""La conversación con el agente (ADR 0055): lo que se pide, lo que contesta y cada paso que da."""
from __future__ import annotations

import json
import threading
import time

import pytest
from fastapi.testclient import TestClient

import auth
import charla
from main import app
from mcp_server import client as mcp_client
from mcp_server import pasos
from test_agente import _ClienteEnProceso

client = TestClient(app)


def _cab() -> dict[str, str]:
    return {"X-Forja-Token": auth.obtener_token()}


@pytest.fixture(autouse=True)
def _limpio(tmp_path, monkeypatch):
    monkeypatch.setattr(charla, "RUTA", tmp_path / ".taller" / "charla.json")
    charla.olvidar_todo()
    yield
    charla.olvidar_todo()


def _pide(texto: str, **mas) -> str:
    return client.post("/agente/encargo", json={"texto": texto, "sobre": "libre", **mas}).json()["id"]


def _leer(rev: int | None = None) -> dict:
    return client.get("/agente/charla", params={} if rev is None else {"rev": rev}).json()


def _paso(**cuerpo) -> dict:
    r = client.post("/agente/paso", headers=_cab(), json=cuerpo)
    assert r.status_code == 200, r.text
    return r.json()


def test_la_conversacion_entera_queda_en_orden_y_solo_viaja_cuando_cambia():
    clave = _pide("un jarrón")
    d = _leer()
    assert [e["texto"] for e in d["entradas"]] == ["un jarrón"] and d["agente"]["estado"] == "ausente"
    assert "entradas" not in _leer(d["rev"])
    client.post("/agente/encargos/recoger", headers=_cab())
    p = _paso(herramienta="ejecutar_script", texto="Modela la primera versión")
    d = _leer(d["rev"])
    assert d["agente"]["estado"] == "trabajando"
    assert client.get(f"/agente/encargo/{clave}").json()["paso"] == "Modela la primera versión"
    _paso(id=p["id"], herramienta="ejecutar_script", estado="hecho", detalle="1 pieza", documento_id="abc")
    assert _leer()["agente"]["estado"] == "pensando"
    client.post(f"/agente/encargo/{clave}/respuesta", headers=_cab(), json={"mensaje": "Ahí lo tienes", "documento_id": "abc"})
    entradas = _leer()["entradas"]
    assert [e["de"] for e in entradas] == ["persona", "paso", "agente"]
    assert entradas[1]["estado"] == "hecho" and entradas[1]["fin"] >= entradas[1]["t"]


def test_lo_que_se_escribe_a_mitad_de_trabajo_llega_con_el_paso_y_se_cierra_con_la_respuesta():
    primero = _pide("un casco")
    client.post("/agente/encargos/recoger", headers=_cab())
    p = _paso(herramienta="captura", texto="Mira cómo queda")
    segundo = _pide("con cuernos", hilo=f"nuevo-{primero}")
    de_otra = _pide("una taza")
    r = _paso(id=p["id"], herramienta="captura", estado="hecho", recoger=True)
    assert [e["id"] for e in r["encargos"]] == [segundo]
    client.post(f"/agente/encargo/{primero}/respuesta", headers=_cab(), json={"mensaje": "Con cuernos", "documento_id": "abc"})
    for clave in (primero, segundo):
        assert client.get(f"/agente/encargo/{clave}").json() | {"paso": None} == {
            "estado": "hecho", "mensaje": "Con cuernos", "documento_id": "abc", "paso": None}
    assert client.get(f"/agente/encargo/{de_otra}").json()["estado"] == "pendiente"  # ni se recoge ni se cierra con lo de otra


def test_otra_sesion_que_usa_forja_para_lo_suyo_no_se_lleva_los_encargos():
    clave = _pide("un casco")
    p = _paso(herramienta="captura", texto="Mira cómo queda")
    assert "encargos" not in _paso(id=p["id"], herramienta="captura", estado="hecho", recoger=True)
    assert client.get(f"/agente/encargo/{clave}").json()["estado"] == "pendiente"


def test_la_escucha_vuelve_en_cuanto_hay_algo_y_no_lo_ensena():
    assert client.get("/agente/escucha", params={"espera": 0}).json() == {"pendientes": 0}
    assert _leer()["agente"]["estado"] == "escuchando"
    threading.Timer(0.3, lambda: _pide("algo privado")).start()
    antes = time.monotonic()
    assert client.get("/agente/escucha", params={"espera": 20}).json() == {"pendientes": 1}
    assert time.monotonic() - antes < 5


def test_se_recuerda_al_reiniciar_y_un_paso_a_medias_queda_cortado():
    _pide("un casco")
    client.post("/agente/encargos/recoger", headers=_cab())
    _paso(herramienta="captura", texto="Mira cómo queda")
    charla._entradas = None
    charla._actividad_t = charla._escucha_t = -1e9
    d = _leer()
    assert [e.get("estado") for e in d["entradas"]] == ["en_ello", "cortado"] and d["agente"]["estado"] == "callado"
    charla._todas()[0]["t"] -= charla.OLVIDO_S
    assert _leer()["agente"] == {"estado": "ausente", "desde": None}


def test_los_pasos_piden_clave_y_vaciar_solo_borra_esa_conversacion():
    assert client.post("/agente/paso", json={"herramienta": "captura"}).status_code == 401
    _pide("un casco", documento_id="casco")
    _pide("una taza", documento_id="taza")
    assert client.post("/agente/charla/vaciar").status_code == 422
    assert client.post("/agente/charla/vaciar", json={"hilo": "casco"}).status_code == 200
    assert [e["texto"] for e in _leer()["entradas"]] == ["una taza"]
    assert [p.stem for p in charla._carpeta().glob("*.json")] == ["taza"]


# ------------------------------------------------------------ una conversación por diseño (ADR 0061)
def test_el_plan_es_uno_por_encargo_y_se_va_tachando():
    assert client.post("/agente/plan", headers=_cab(), json={"pasos": ["Cuerpo"]}).status_code == 409  # sin encargo no hay plan
    clave = _pide("un dinosaurio que ande")
    client.post("/agente/encargos/recoger", headers=_cab())
    assert client.post("/agente/plan", json={"pasos": ["Cuerpo"]}).status_code == 401
    assert client.post("/agente/plan", headers=_cab(), json={"van": 1}).status_code == 422
    r = client.post("/agente/plan", headers=_cab(), json={"pasos": ["Cuerpo  y patas", " ", "Que ande"]})
    assert r.json() == {"van": 0, "faltan": ["Cuerpo y patas", "Que ande"]}
    assert client.post("/agente/plan", headers=_cab(), json={"van": 1, "encargo": clave}).json()["faltan"] == ["Que ande"]
    planes = [e for e in _leer()["entradas"] if e["de"] == "plan"]
    assert len(planes) == 1 and planes[0]["van"] == 1 and planes[0]["fin"] is None and planes[0]["encargo"] == clave
    assert client.post("/agente/plan", headers=_cab(), json={"van": 9}).json() == {"van": 2, "faltan": []}
    assert [e for e in _leer()["entradas"] if e["de"] == "plan"][0]["fin"]


def _hilo(nombre: str) -> dict:
    return client.get("/agente/charla", params={"hilo": nombre}).json()


def _dichos(nombre: str) -> list[str]:
    return [e.get("texto") or f"{e['sentido']} {e['documento_id']}" for e in _hilo(nombre)["entradas"] if e["de"] != "paso"]


def _hace(clave: str, herramienta: str, doc: str) -> None:
    p = _paso(herramienta=herramienta, texto="Modela", encargo=clave)
    _paso(id=p["id"], herramienta=herramienta, estado="hecho", documento_id=doc, encargo=clave)


def _contesta(clave: str, mensaje: str, **mas) -> None:
    assert client.post(f"/agente/encargo/{clave}/respuesta", headers=_cab(), json={"mensaje": mensaje, **mas}).status_code == 200


def test_cada_diseno_con_lo_suyo():
    a, b = _pide("más alto", documento_id="jarron"), _pide("con asa", documento_id="taza")
    assert [e["id"] for e in client.post("/agente/encargos/recoger", headers=_cab()).json()] == [a]  # de una en una
    assert _hilo("taza")["agente"]["hilo"] == "jarron"
    _contesta(a, "Más alto")
    assert [e["id"] for e in client.post("/agente/encargos/recoger", headers=_cab()).json()] == [b]
    _contesta(b, "Con asa")
    assert (_dichos("jarron"), _dichos("taza"), _dichos("otra")) == (["más alto", "Más alto"], ["con asa", "Con asa"], [])
    assert [(h["hilo"], h["texto"], h["estado"], h["sin_leer"]) for h in _hilo("x")["hilos"]] == [("taza", "Con asa", "quieta", 1), ("jarron", "Más alto", "quieta", 1)]
    client.post("/agente/charla/visto", json={"hilo": "taza"})
    assert [h["sin_leer"] for h in _hilo("x")["hilos"]] == [0, 1]


def test_la_conversacion_de_algo_nuevo_pasa_a_ser_de_su_pieza_cuando_nace():
    r = client.post("/agente/encargo", json={"texto": "un dragón", "sobre": "libre"}).json()
    client.post("/agente/encargos/recoger", headers=_cab())
    _hace(r["id"], "captura", "ajena")
    assert _hilo(r["hilo"])["hilo"] == r["hilo"]  # mirar otra pieza no es hacerla
    _hace(r["id"], "ejecutar_script", "dragon")
    assert _hilo(r["hilo"])["hilo"] == "dragon" and _dichos("dragon") == ["un dragón"]  # quien la tenía abierta la sigue viendo
    despues = client.post("/agente/encargo", json={"texto": "con alas", "sobre": "libre", "hilo": r["hilo"]}).json()
    assert despues["hilo"] == "dragon"
    assert next(e for e in _hilo("dragon")["entradas"] if e["id"] == despues["id"])["documento_id"] == "dragon"
    charla._entradas = None  # como tras reiniciar
    assert _hilo(r["hilo"])["hilo"] == "dragon" and _dichos("dragon") == ["un dragón", "con alas"]


def test_si_de_una_pieza_sale_otra_cada_cosa_va_con_la_suya():
    _pide("más alta", documento_id="caja")
    a = client.post("/agente/encargos/recoger", headers=_cab()).json()[0]["id"]
    _hace(a, "parametros", "caja")
    _contesta(a, "Más alta", documento_id="caja")
    b = _pide("hazme un dragón", documento_id="caja")
    client.post("/agente/encargos/recoger", headers=_cab())
    _hace(b, "ejecutar_script", "dragon")
    _contesta(b, "Tu dragón", documento_id="dragon")
    assert _dichos("caja") == ["más alta", "Más alta", "sigue dragon"] and _dichos("dragon") == ["hazme un dragón", "Tu dragón"]
    c = _pide("y ahora la tapa", documento_id="caja")
    client.post("/agente/encargos/recoger", headers=_cab())
    _hace(c, "ejecutar_script", "tapa")
    _hace(c, "parametros", "caja")
    _hace(c, "parametros", "tapa")
    _contesta(c, "Caja y tapa", documento_id="tapa")
    assert _dichos("caja")[-2:] == ["y ahora la tapa", "Caja y tapa"] and _dichos("tapa") == ["viene caja"]


def test_algo_para_un_objeto_no_se_queda_en_la_conversacion_del_objeto():
    r = client.post("/agente/encargo", json={"texto": "un soporte", "sobre": "objeto", "documento_id": "taza"}).json()
    client.post("/agente/encargos/recoger", headers=_cab())
    _hace(r["id"], "ejecutar_script", "soporte")
    _contesta(r["id"], "Listo", documento_id="soporte")
    assert _dichos("taza") == [] and _dichos("soporte") == ["un soporte", "Listo"]
    sigue = client.post("/agente/encargo", json={"texto": "más ancho", "sobre": "objeto", "documento_id": "taza", "pieza_id": "soporte"}).json()
    assert sigue["hilo"] == "soporte"


def test_los_pasos_nunca_echan_lo_que_se_dijo(monkeypatch):
    monkeypatch.setattr(charla, "PASOS_MAXIMOS", 5)
    clave = _pide("un casco", documento_id="casco")
    client.post("/agente/encargos/recoger", headers=_cab())
    for _ in range(12):
        _hace(clave, "captura", "casco")
    _contesta(clave, "Hecho")
    entradas = _hilo("casco")["entradas"]
    assert _dichos("casco") == ["un casco", "Hecho"] and sum(e["de"] == "paso" for e in entradas) == 5


def test_la_conversacion_unica_de_antes_se_reparte_y_no_se_toca():
    def persona(i, **mas): return {"id": i, "de": "persona", "texto": i, "sobre": "libre", "documento_id": None, "pieza_id": None, "estado": "hecho", "mensaje": "", "t": 1, **mas}
    def paso(i, encargo, doc): return {"id": i, "de": "paso", "herramienta": "ejecutar_script", "texto": "Modela", "estado": "hecho", "documento_id": doc, "encargo": encargo, "sobre": None, "t": 2}
    antes = [persona("p1", hecho_id="gato"), paso("s1", "p1", "gato"), persona("p2", documento_id="perro"), paso("s2", "borrado", "pez"), persona("p3"), paso("s3", None, None)]
    charla.RUTA.parent.mkdir(parents=True, exist_ok=True)
    charla.RUTA.write_text(texto := json.dumps(antes))
    import shutil
    shutil.rmtree(charla._carpeta(), ignore_errors=True)
    charla._entradas = None
    assert {h["hilo"] for h in _hilo("x")["hilos"]} == {"gato", "perro", "nuevo-p3"}
    assert [e["id"] for e in _hilo("gato")["entradas"]] == ["p1", "s1"] and [e["id"] for e in _hilo("pez")["entradas"]] == ["s2"]
    assert sum(h["sin_leer"] for h in _hilo("x")["hilos"]) == 0
    charla._entradas = None
    assert len(_leer()["entradas"]) == 6 and charla.RUTA.read_text() == texto


def test_un_corte_a_mitad_de_cambiar_de_nombre_no_duplica_ni_pierde():
    r = client.post("/agente/encargo", json={"texto": "un dragón", "sobre": "libre"}).json()
    viejo = charla._carpeta() / f"{r['hilo']}.json"
    copia = viejo.read_text()
    client.post("/agente/encargos/recoger", headers=_cab())
    _hace(r["id"], "ejecutar_script", "dragon")
    assert not viejo.exists()
    viejo.write_text(copia)
    charla._entradas = None
    assert [e["texto"] for e in _leer()["entradas"] if e["de"] == "persona"] == ["un dragón"]


def test_una_herramienta_contada_no_cambia_de_firma_y_trae_lo_que_se_le_dice(monkeypatch):
    monkeypatch.setattr(mcp_client.httpx, "Client", _ClienteEnProceso)
    _pide("un casco", documento_id="abc")
    client.post("/agente/encargos/recoger", headers=_cab())

    def captura(id: str, azimut: float = 1.0) -> dict:
        _pide("más alto", documento_id="abc")
        return {"id": id, "ok": True}

    import inspect
    con = pasos.contada("captura", captura)
    assert inspect.signature(con) == inspect.signature(captura) and con.__name__ == "captura"
    r = con(id="abc")
    assert r["ok"] and [e["texto"] for e in r["mensajes_de_la_persona"]] == ["más alto"]
    paso = next(e for e in _leer()["entradas"] if e["de"] == "paso")
    assert (paso["texto"], paso["estado"], paso["documento_id"]) == ("Mira cómo queda", "hecho", "abc")


def test_contar_un_paso_nunca_estropea_la_herramienta(monkeypatch):
    monkeypatch.setattr(mcp_client, "anotar_paso", lambda c: {})
    assert pasos.contada("captura", lambda id: 7)(id="x") == 7
    with pytest.raises(RuntimeError):
        pasos.contada("captura", lambda id: (_ for _ in ()).throw(RuntimeError("no")))(id="x")


def test_como_acaba_un_paso():
    assert pasos.PASOS["parametros"][0]({"materiales": {"luna": {"color": "#fff"}}}) == "Cambia los colores"
    assert pasos.cierre("ejecutar_script", {}, {"id": "d", "solidos": 3, "bbox": [0, 10, 0, 20, 0, 30]}) == {
        "estado": "hecho", "detalle": "3 piezas · 10 × 20 × 30 mm", "documento_id": "d"}
    assert pasos.cierre("ejecutar_script", {}, {"error": True, "mensaje": "x"})["estado"] == "fallo"
    assert pasos.cierre("check_colisiones", {"id": "d"}, {"choques": []})["detalle"] == "Nada choca"
