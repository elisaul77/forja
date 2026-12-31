"""La conversación con el agente (ADR 0055): lo que se pide, lo que contesta y cada paso que da."""
from __future__ import annotations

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
    segundo = _pide("con cuernos")
    r = _paso(id=p["id"], herramienta="captura", estado="hecho", recoger=True)
    assert [e["id"] for e in r["encargos"]] == [segundo]
    client.post(f"/agente/encargo/{primero}/respuesta", headers=_cab(), json={"mensaje": "Con cuernos", "documento_id": "abc"})
    for clave in (primero, segundo):
        assert client.get(f"/agente/encargo/{clave}").json() | {"paso": None} == {
            "estado": "hecho", "mensaje": "Con cuernos", "documento_id": "abc", "paso": None}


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


def test_los_pasos_piden_clave_y_vaciar_lo_borra_todo():
    assert client.post("/agente/paso", json={"herramienta": "captura"}).status_code == 401
    _pide("un casco")
    assert client.post("/agente/charla/vaciar").status_code == 200
    assert _leer()["entradas"] == []


def test_una_herramienta_contada_no_cambia_de_firma_y_trae_lo_que_se_le_dice(monkeypatch):
    monkeypatch.setattr(mcp_client.httpx, "Client", _ClienteEnProceso)
    _pide("un casco")
    client.post("/agente/encargos/recoger", headers=_cab())

    def captura(id: str, azimut: float = 1.0) -> dict:
        _pide("más alto")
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
