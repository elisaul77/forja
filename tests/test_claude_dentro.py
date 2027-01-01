"""El Claude que trae Forja (ADR 0056): reparto, versiones, cuenta prestada y lo que se ve en directo."""
from __future__ import annotations

import hashlib
import io
import json
import os
import shutil
import stat
import tarfile
import threading
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import auth
import charla
import claude_dentro
from claude_motor import motor, portero
from main import app

client = TestClient(app, headers={"X-Forja-Token": auth.obtener_token()})
sin_clave = TestClient(app)
LLAVE = "llave-de-prueba-del-motor"
FALSO = Path(__file__).with_name("claude_falso.py")


@pytest.fixture(autouse=True)
def _limpio(tmp_path, monkeypatch):
    monkeypatch.setattr(charla, "RUTA", tmp_path / ".taller" / "charla.json")
    monkeypatch.setattr(claude_dentro, "_llave", LLAVE)
    for nombre, valor in (("_motor", {}), ("_latido_t", -1e9), ("_vivos", {}), ("_ajustes", None), ("_orden", None), ("_parar", set())):
        monkeypatch.setattr(claude_dentro, nombre, valor)
    charla.olvidar_todo()
    yield
    charla.olvidar_todo()


def _motor(ruta: str, **cuerpo) -> dict:
    r = client.post(f"/motor/{ruta}", headers={"X-Forja-Motor": LLAVE}, json=cuerpo)
    assert r.status_code == 200, r.text
    return r.json()


def _late(**mas) -> dict:
    return _motor("latido", **({"arranque": "a", "version": "1.2.3", "cuenta": {"tipo": "prestada", "vale": True},
                                "modelos": [{"id": "opus", "nombre": "Opus 9", "real": "claude-opus-9", "esfuerzos": ["low", "medium", "high"]},
                                            {"id": "sonnet", "nombre": "Sonnet 9", "real": "claude-sonnet-9", "esfuerzos": ["low"]}]} | mas))


def _pide(texto: str, **mas) -> str:
    return client.post("/agente/encargo", json={"texto": texto, "sobre": "libre", **mas}).json()["id"]


def _entradas() -> list[dict]:
    return client.get("/agente/charla").json()["entradas"]


# ------------------------------------------------------------ la llave
def test_la_llave_del_motor_abre_lo_suyo_y_nada_mas():
    assert client.post("/motor/latido", json={"arranque": "a"}).status_code == 401
    assert client.post("/motor/latido", headers={"X-Forja-Motor": auth.obtener_token()}, json={"arranque": "a"}).status_code == 401
    assert client.post("/documentos/script", headers={"X-Forja-Token": LLAVE}, json={"codigo": "x=1"}).status_code in (401, 429)
    with TestClient(app) as vivo:
        claude_dentro._llave = LLAVE  # el arranque la vuelve a mirar, y aquí no hay volumen
        cuerpo = {"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}}
        cab = {"Accept": "application/json, text/event-stream"}
        assert vivo.post("/mcp", headers=cab | {"X-Forja-Token": LLAVE}, json=cuerpo).status_code == 200
        assert vivo.post("/mcp", headers=cab | {"X-Forja-Token": "otra"}, json=cuerpo).status_code == 401


def test_la_llave_se_crea_sola_una_vez_y_solo_la_lee_su_dueno(tmp_path, monkeypatch):
    monkeypatch.setattr(claude_dentro, "LLAVE", tmp_path / "agente" / "llave")
    claude_dentro.preparar_llave()
    assert claude_dentro._llave is None  # sin volumen no hay Claude dentro
    (tmp_path / "agente").mkdir()
    claude_dentro.preparar_llave()
    primera = claude_dentro._llave
    claude_dentro.preparar_llave()
    assert primera and len(primera) > 30 and claude_dentro._llave == primera
    assert stat.S_IMODE((tmp_path / "agente" / "llave").stat().st_mode) == 0o400


def test_gastar_la_cuenta_de_alguien_pide_la_clave_de_forja(monkeypatch):
    encargo = {"texto": "una caja", "sobre": "libre"}
    assert sin_clave.post("/agente/encargo", json=encargo).status_code == 401
    assert sin_clave.put("/agente/claude/ajustes", json={"auto": True}).status_code == 401
    assert sin_clave.post("/agente/claude/parar", json={}).status_code == 401
    monkeypatch.setattr(claude_dentro, "_llave", None)  # sin Claude dentro, como siempre: nadie gasta nada
    assert sin_clave.post("/agente/encargo", json=encargo).status_code == 200


# ------------------------------------------------------------ repartir
def test_un_encargo_va_con_su_modelo_y_vuelve_contestado():
    clave = _pide("quiero un casco samurái con cuernos")
    t = _late()["trabajos"]
    assert [(x["id"], x["modelo"], x["esfuerzo"], x["sesion"]) for x in t] == [(clave, "opus", "high", None)]
    assert "casco samurái" in t[0]["texto"]
    assert _late(en_marcha=[clave])["trabajos"] == []
    _motor("vivo", encargo=clave, fase="escribiendo", lineas=12, codigo="casco = Sphere(90)")
    assert client.get("/agente/vivo").json()["vivos"][clave]["lineas"] == 12
    _motor("dice", encargo=clave, texto="Empiezo por la cúpula.")
    assert client.get("/agente/vivo").json()["vivos"] == {}
    p = client.post("/agente/paso", headers={"X-Forja-Token": auth.obtener_token()},
                    json={"herramienta": "ejecutar_script", "texto": "Modela", "encargo": clave}).json()
    client.post("/agente/paso", headers={"X-Forja-Token": auth.obtener_token()},
                json={"id": p["id"], "herramienta": "ejecutar_script", "estado": "hecho", "documento_id": "abc", "encargo": clave})
    _motor("fin", encargo=clave, ok=True, texto="Ahí lo tienes.", sesion="1" * 8 + "-1111-1111-1111-" + "1" * 12, modelo="claude-opus-9", esfuerzo="high", s=61.5)
    e = _entradas()
    assert [x["texto"] for x in e] == ["quiero un casco samurái con cuernos", "Empiezo por la cúpula.", "Modela", "Ahí lo tienes."]
    assert e[0]["estado"] == "hecho" and e[-1]["documento_id"] == "abc"
    assert e[-1]["con"] == {"modelo": "Opus 9", "esfuerzo": "high", "s": 61.5, "porque": "Es una pieza nueva"}
    _pide("píntalo de rojo", documento_id="abc")
    sigue = _late()["trabajos"][0]
    assert (sigue["modelo"], sigue["esfuerzo"]) == ("sonnet", "low") and sigue["sesion"].startswith("1111") and "abc" in sigue["texto"]


def test_sin_cuenta_o_sin_programa_no_se_lleva_nada():
    _pide("una caja")
    assert _late(cuenta={"tipo": "prestada", "vale": False})["trabajos"] == []
    assert client.get("/agente/claude").json()["listo"] is False
    assert _late(version=None)["trabajos"] == []
    assert len(_late()["trabajos"]) == 1


def test_varios_mensajes_seguidos_son_un_solo_encargo():
    _pide("una caja")
    b = _pide("con tapa", hilo=_entradas()[0]["hilo"])
    t = _late()["trabajos"]
    assert len(t) == 1 and t[0]["id"] == b and "una caja" in t[0]["texto"] and "con tapa" in t[0]["texto"]
    _motor("fin", encargo=b, ok=True, texto="Hecho")
    assert {x["estado"] for x in _entradas() if x["de"] == "persona"} == {"hecho"}


def test_lo_que_se_pierde_por_el_camino_se_repite_una_vez(monkeypatch):
    clave = _pide("una caja")
    _late()
    monkeypatch.setattr(claude_dentro, "HUERFANO_S", 0.0)
    assert [x["id"] for x in _late()["trabajos"]] == [clave]
    assert _late()["trabajos"] == []
    assert _entradas()[-1]["fallo"] == "otro"


def test_elegir_a_mano_y_solo_lo_que_hay():
    _late()
    assert client.put("/agente/claude/ajustes", json={"auto": False, "modelo": "inventado"}).status_code == 422
    d = client.put("/agente/claude/ajustes", json={"auto": False, "modelo": "sonnet", "esfuerzo": "max"}).json()
    assert d["ajustes"] == {"auto": False, "modelo": "sonnet", "esfuerzo": "max"}
    _pide("un casco enorme")
    t = _late()["trabajos"][0]
    assert (t["modelo"], t["esfuerzo"], t["porque"]) == ("sonnet", "low", None)  # lo máximo que admite
    claude_dentro._ajustes = None  # como tras reiniciar
    assert client.get("/agente/claude").json()["ajustes"]["modelo"] == "sonnet"


def test_parar():
    clave = _pide("una caja")
    _late()
    assert client.post("/agente/claude/parar", json={}).json() == {"parados": 1}
    assert _late(en_marcha=[clave])["parar"] == [clave]
    _motor("fin", encargo=clave, ok=False, parado=True)
    assert _entradas()[-1]["texto"] == "Parado." and "fallo" not in _entradas()[-1]
    assert _late()["trabajos"] == []


def test_tres_ideas_cada_una_con_sus_pasos_y_se_elige_una():
    padre = _pide("un jarrón", ideas=3)
    t = _late()["trabajos"]
    assert len(t) == 3 and all(x["aparte"] and x["esfuerzo"] == "medium" for x in t) and len({x["texto"] for x in t}) == 3
    ids = [x["id"] for x in t]
    for n, i in enumerate(ids):
        p = client.post("/agente/paso", headers={"X-Forja-Token": auth.obtener_token()}, json={"herramienta": "ejecutar_script", "texto": "Modela", "encargo": i}).json()
        client.post("/agente/paso", headers={"X-Forja-Token": auth.obtener_token()},
                    json={"id": p["id"], "herramienta": "ejecutar_script", "estado": "hecho", "documento_id": f"doc{n}", "encargo": i})
    _motor("dice", encargo=ids[0], texto="Voy")
    assert charla.por_elegir("doc1") and not charla.por_elegir("otro")  # ninguna se abre sola
    for n, i in enumerate(ids):
        assert next(x for x in _entradas() if x["id"] == padre)["estado"] == "en_ello"
        _motor("fin", encargo=i, ok=n != 2, texto="Ya", sesion=f"{n}" * 8 + "-1111-1111-1111-111111111111", error=None if n != 2 else {"tipo": "otro", "texto": "No"})
    assert not charla.por_elegir("doc1")
    e = {x["id"]: x for x in _entradas()}
    assert e[padre]["estado"] == "hecho" and [e[i]["documento_id"] for i in ids] == ["doc0", "doc1", "doc2"]
    assert [e[i]["estado"] for i in ids] == ["hecho", "hecho", "fallo"]
    assert client.post(f"/agente/idea/{ids[1]}/elegir").json()["documento_id"] == "doc1"
    assert [next(x for x in _entradas() if x["id"] == i)["elegida"] for i in ids] == [False, True, False]
    _pide("más alto", documento_id="doc1")
    assert _late()["trabajos"][0]["sesion"].startswith("1" * 8)


def _sesion(n: int) -> str:
    return f"{n}" * 8 + "-1111-1111-1111-111111111111"


def _hace(clave: str, doc: str, herramienta: str = "ejecutar_script") -> None:
    cab = {"X-Forja-Token": auth.obtener_token()}
    p = client.post("/agente/paso", headers=cab, json={"herramienta": herramienta, "texto": "Modela", "encargo": clave}).json()
    client.post("/agente/paso", headers=cab, json={"id": p["id"], "herramienta": herramienta, "estado": "hecho", "documento_id": doc, "encargo": clave})


def _completa(texto: str, doc: str, n: int, **mas) -> dict:
    clave = _pide(texto, **mas)
    t = _late()["trabajos"][0]
    assert t["id"] == clave
    _hace(clave, doc)
    _motor("fin", encargo=clave, ok=True, texto=f"Ya: {texto}", sesion=_sesion(n))
    return t


def test_cada_diseno_tiene_su_propia_memoria():
    """ADR 0061: lo que se habló de una pieza no llega a otra, y volver a ella sigue donde estaba."""
    assert _completa("un dragón", "dragon", 1)["sesion"] is None
    barco = _completa("un barco", "barco", 2)
    assert barco["sesion"] is None and "dragón" not in barco["texto"]
    assert _completa("más alas", "dragon", 1, documento_id="dragon")["sesion"] == _sesion(1)
    assert _completa("más velas", "barco", 2, documento_id="barco")["sesion"] == _sesion(2)


def test_lo_de_otro_diseno_espera_su_turno():
    a = _pide("más alas", documento_id="dragon")
    b = _pide("más velas", documento_id="barco")
    c = _pide("y cola", documento_id="dragon")
    t = _late()["trabajos"]
    assert [x["id"] for x in t] == [c] and "más alas" in t[0]["texto"] and "velas" not in t[0]["texto"]
    assert _late(en_marcha=[c])["trabajos"] == []
    assert [h["estado"] for h in sorted(client.get("/agente/charla").json()["hilos"], key=lambda h: h["hilo"])] == ["espera", "trabajando"]
    assert client.post("/agente/claude/parar", json={"hilo": "barco"}).json() == {"parados": 1}  # quitarlo de la cola no para lo otro
    assert _late(en_marcha=[c])["parar"] == []
    _motor("fin", encargo=c, ok=True, texto="Ya", sesion=_sesion(1))
    estados = {x["id"]: x["estado"] for x in _entradas() if x["de"] == "persona"}
    assert estados == {a: "hecho", b: "hecho", c: "hecho"} and _late()["trabajos"] == []


def test_la_pieza_que_sale_de_otra_recuerda_de_donde_viene_sin_volver_a_mezclarse():
    _completa("una caja", "caja", 1)
    _completa("hazme un dragón", "dragon", 1, documento_id="caja")
    t = _completa("más alas", "dragon", 3, documento_id="dragon")
    assert t["sesion"] == _sesion(1) and t["aparte"]  # sigue desde ahí, en una sesión suya
    t = _completa("con cola", "dragon", 3, documento_id="dragon")
    assert t["sesion"] == _sesion(3) and not t["aparte"]
    assert _completa("con tapa", "caja", 1, documento_id="caja")["sesion"] == _sesion(1)


def test_si_claude_no_estaba_se_le_cuenta():
    _completa("una caja", "caja", 1)
    charla.ficha("caja")["sesion"] = None  # una conversación de antes de tener memoria propia
    t = _completa("con tapa", "caja", 2, documento_id="caja")
    assert "Persona: una caja\nTú: Ya: una caja" in t["texto"] and t["texto"].endswith("con tapa")
    assert "una caja" not in _completa("roja", "caja", 2, documento_id="caja")["texto"]
    _completa("pon la caja en azul", "caja", 9)  # pedido desde otra conversación, que acaba siendo la de la caja
    assert "pon la caja en azul" in (t := _completa("y mate", "caja", 2, documento_id="caja"))["texto"] and t["sesion"] == _sesion(2)


def test_vaciar_empieza_de_cero_solo_ahi():
    _completa("una caja", "caja", 1)
    _completa("un barco", "barco", 2)
    client.post("/agente/charla/vaciar", json={"hilo": "caja"})
    t = _completa("más alta", "caja", 3, documento_id="caja")
    assert t["sesion"] is None and "una caja" not in t["texto"]
    assert _completa("más velas", "barco", 2, documento_id="barco")["sesion"] == _sesion(2)


def test_cambiar_de_idea_antes_y_despues_de_seguir_hablando():
    _pide("un jarrón", ideas=3)
    ids = [x["id"] for x in _late()["trabajos"]]
    for n, i in enumerate(ids):
        _hace(i, f"doc{n}")
        _motor("fin", encargo=i, ok=True, texto="Ya", sesion=_sesion(n + 4))
    assert client.get("/agente/charla").json()["hilos"][0]["estado"] == "elige"
    client.post(f"/agente/idea/{ids[0]}/elegir")
    client.post(f"/agente/idea/{ids[1]}/elegir")
    de = lambda h: [e["de"] for e in client.get("/agente/charla", params={"hilo": h}).json()["entradas"] if e["de"] != "paso"]  # noqa: E731
    assert de("doc0") == [] and de("doc1") == ["persona", "idea", "idea", "idea"]
    assert _completa("más alto", "doc1", 5, documento_id="doc1")["sesion"] == _sesion(5)
    client.post(f"/agente/idea/{ids[2]}/elegir")  # con la otra ya se siguió: cada una se queda con lo suyo
    assert de("doc2") == ["enlace"] and len(de("doc1")) == 6
    assert _completa("más bajo", "doc2", 6, documento_id="doc2")["sesion"] == _sesion(6)


def test_cambiar_de_cuenta_pide_la_clave_de_forja():
    assert sin_clave.post("/agente/claude/cuenta", json={"que": "entrar"}).status_code == 401
    assert client.post("/agente/claude/cuenta", headers={"X-Forja-Token": auth.obtener_token()}, json={"que": "entrar"}).status_code == 409


# ------------------------------------------------------------ el portero
def test_el_portero_solo_presta_el_permiso_temporal(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(portero, "ORIGEN", tmp_path / "suyo.json")
    monkeypatch.setattr(portero, "DESTINO", tmp_path / "permiso.json")
    vez = portero.una_vuelta(None)
    assert not (tmp_path / "permiso.json").exists()
    (tmp_path / "suyo.json").write_text(json.dumps({"claudeAiOauth": {"accessToken": "TEMPORAL", "refreshToken": "RENOVAR", "expiresAt": 2_000, "subscriptionType": "max"}}))
    vez = portero.una_vuelta(vez)
    prestado = (tmp_path / "permiso.json").read_text()
    assert json.loads(prestado) == {"permiso": "TEMPORAL", "caduca": 2.0, "plan": "max"} and "RENOVAR" not in prestado
    assert stat.S_IMODE((tmp_path / "permiso.json").stat().st_mode) == 0o600
    (tmp_path / "suyo.json").unlink()
    portero.una_vuelta(vez)
    assert not (tmp_path / "permiso.json").exists()
    assert "TEMPORAL" not in capsys.readouterr().out


# ------------------------------------------------------------ el motor
class _ForjaFalsa(motor.Forja):
    def __init__(self) -> None:
        super().__init__("http://forja")
        self.dicho: list[tuple[str, dict]] = []

    def llave(self) -> str:
        return LLAVE

    def manda(self, ruta, cuerpo, plazo=15.0):
        self.dicho.append((ruta, cuerpo))
        return {}

    def de(self, ruta: str) -> list[dict]:
        return [c for r, c in self.dicho if r == ruta]


@pytest.fixture
def casa(tmp_path):
    prestada = tmp_path / "permiso.json"
    prestada.write_text(json.dumps({"permiso": "TEMPORAL", "caduca": time.time() + 3600, "plan": "max"}))
    return tmp_path, motor.Cuenta(tmp_path, prestada)


def _trabajo(casa, texto="una caja", **orden) -> tuple[motor.Trabajo, _ForjaFalsa]:
    forja = _ForjaFalsa()
    return motor.Trabajo({"id": "a" * 12, "texto": texto, "modelo": "opus", "esfuerzo": "low", **orden}, FALSO, casa[1], forja), forja


def test_un_encargo_de_principio_a_fin_se_cuenta_en_directo(casa):
    t, forja = _trabajo(casa)
    fin = t.hacer()
    assert fin["ok"] and fin["texto"] == "Listo con opus y low." and fin["modelo"] == "claude-opus-9" and len(fin["sesion"]) == 36
    assert forja.de("/motor/dice") == [{"encargo": "a" * 12, "texto": "Voy con ello."}]
    assert t.uso == {"cinco_horas": {"usado": 0.25, "vuelve": 5}}


def test_lo_que_piensa_se_cuenta_frase_a_frase(casa):
    t, forja = _trabajo(casa, "piensa")
    t.hacer()
    assert [c["texto"] for c in forja.de("/motor/vivo") if c["fase"] == "pensando" and c.get("texto")][:1] == ["Primero miro lo que hay."]


def test_claude_arranca_limpio_y_atado(casa):
    t, _ = _trabajo(casa)
    a = t.argumentos(Path("/x/mcp.json"))
    assert a[a.index("--setting-sources") + 1] == "" and a[a.index("--tools") + 1] == "" and "--strict-mcp-config" in a
    assert "mcp__forja__borrar_documento" in a[a.index("--disallowedTools") + 1]
    assert LLAVE not in " ".join(a)
    entorno = casa[1].entorno()
    assert entorno["CLAUDE_CODE_OAUTH_TOKEN"] == "TEMPORAL" and not {k for k in entorno if k.startswith("FORJA")}


def test_parar_corta_enseguida_y_lo_escrito_se_ve(casa):
    t, forja = _trabajo(casa, "espera")
    salida: list[dict] = []
    hilo = threading.Thread(target=lambda: salida.append(t.hacer()))
    empezo = time.monotonic()
    hilo.start()
    while not any(c.get("codigo") for c in forja.de("/motor/vivo")) and time.monotonic() - empezo < 10:
        time.sleep(0.05)
    assert forja.de("/motor/vivo")[-1]["codigo"] == "from build123d import *\nresultado = Bo"
    t.parar()
    hilo.join(8)
    assert salida and salida[0]["parado"] and not salida[0]["ok"] and "error" not in salida[0]


def test_una_conversacion_que_ya_no_existe_se_empieza_de_nuevo(casa):
    t, _ = _trabajo(casa, sesion="00000000-0000-0000-0000-000000000000")
    fin = t.hacer()
    assert fin["ok"] and not fin["sesion"].startswith("0000")


def test_si_forja_se_reinicia_a_mitad_sigue_donde_estaba(casa, monkeypatch):
    t, forja = _trabajo(casa)
    monkeypatch.setattr(forja, "esperar", lambda: True)
    textos: list[str] = []
    una = t._una_vez

    def vez() -> int:
        textos.append(t.orden["texto"])
        if len(textos) == 1:
            forja.caida_t = time.monotonic()
        return una()

    monkeypatch.setattr(t, "_una_vez", vez)
    fin = t.hacer()
    assert fin["ok"] and len(textos) == 2 and "reiniciado" in textos[1] and t.orden["sesion"] == fin["sesion"]


def test_una_cuenta_rechazada_no_se_insiste_hasta_que_cambie(casa):
    t, forja = _trabajo(casa, "sin sesion")
    fin = t.hacer()
    assert fin["error"]["tipo"] == "cuenta"
    cuenta = casa[1]
    assert cuenta.estado()["vale"]
    cuenta.rechazar()
    assert not cuenta.estado()["vale"]
    (casa[0] / "permiso.json").write_text(json.dumps({"permiso": "OTRO", "caduca": time.time() + 3600}))
    assert cuenta.estado()["vale"]
    (casa[0] / "permiso.json").write_text(json.dumps({"permiso": "VIEJO", "caduca": time.time() - 5}))
    assert cuenta.estado() == {"tipo": "prestada", "vale": False, "plan": None, "caduca": pytest.approx(time.time() - 5, abs=3)}


def test_entrar_con_su_propia_cuenta(casa):
    e = motor.Entrada()

    def hasta(que):
        fin = time.monotonic() + 10
        while not que() and time.monotonic() < fin:
            time.sleep(0.05)
        return que()

    e.empezar(FALSO, casa[1])
    assert hasta(lambda: e.enlace) == "https://claude.ai/oauth/authorize?prueba=1"
    e.codigo("malo")
    assert hasta(lambda: e.resultado) == "mal" and not casa[1].propia()
    e.empezar(FALSO, casa[1])
    hasta(lambda: e.enlace)
    e.codigo("codigo-bueno")
    assert hasta(lambda: e.resultado) == "bien"
    assert casa[1].estado()["tipo"] == "propia" and "CLAUDE_CODE_OAUTH_TOKEN" not in casa[1].entorno()


@pytest.fixture
def almacen(tmp_path):
    """Un sitio de descargas como el de Anthropic, en una carpeta."""
    sitio = tmp_path / "sitio"

    def publicar(v: str, contenido: bytes, suma: str | None = None) -> None:
        d = sitio / v / motor.Versiones.plataforma()
        d.mkdir(parents=True)
        (d / "claude").write_bytes(contenido)
        (sitio / v / "manifest.json").write_text(json.dumps({"platforms": {motor.Versiones.plataforma(): {
            "checksum": suma or hashlib.sha256(contenido).hexdigest(), "size": len(contenido)}}}))
        (sitio / "latest").write_text(v)

    return publicar, motor.Versiones(tmp_path / "casa", sitio.as_uri(), (tmp_path / "npm").as_uri())


def test_siempre_la_ultima_y_si_no_arranca_la_anterior(almacen, casa):
    publicar, versiones = almacen
    m = motor.Motor(_ForjaFalsa(), versiones, casa[1])
    publicar("1.0.0", FALSO.read_bytes())
    m.poner_al_dia()
    assert versiones.actual == "1.0.0"
    m.mirar_modelos()
    assert [x["nombre"] for x in m.modelos] == ["Opus 9", "Viejo"] and "no@debe.salir" not in json.dumps(m.estado())
    publicar("1.1.0", b"#!/bin/sh\nexit 1\n")
    m.poner_al_dia()
    assert versiones.actual == "1.0.0" and versiones.malas == ["1.1.0"]
    publicar("1.2.0", FALSO.read_bytes(), suma="0" * 64)
    m.poner_al_dia()
    assert versiones.actual == "1.0.0" and not versiones.binario("1.2.0").exists()
    publicar("1.3.0", FALSO.read_bytes() + b"\n")
    m.poner_al_dia()
    assert (versiones.actual, versiones.anterior) == ("1.3.0", "1.0.0")
    assert versiones.descartar("1.3.0") and versiones.actual == "1.0.0"
    assert motor.Versiones(versiones.dir.parent, versiones.descargas, versiones.registro).actual == "1.0.0"


def test_la_primera_instalacion_insiste_aunque_tropiece(almacen, casa):
    publicar, versiones = almacen
    m = motor.Motor(_ForjaFalsa(), versiones, casa[1])
    publicar("1.0.0", FALSO.read_bytes())
    bueno = m.saludar
    m.saludar = lambda _: (_ for _ in ()).throw(ValueError("no contestó"))
    m.poner_al_dia()
    assert versiones.actual is None and m.aviso
    m.saludar = bueno
    m.poner_al_dia()
    assert versiones.actual == "1.0.0" and m.aviso is None


@pytest.mark.parametrize("dentro", [b"bueno", b"otra cosa"])
def test_npm_va_antes_pero_manda_la_suma_de_anthropic(almacen, tmp_path, dentro):
    publicar, versiones = almacen
    publicar("2.0.0", b"bueno")
    nombre = f"claude-code-{motor.Versiones.plataforma()}"
    (tmp_path / "npm" / nombre / "-").mkdir(parents=True)
    with tarfile.open(tmp_path / "npm" / nombre / "-" / f"{nombre}-2.0.0.tgz", "w:gz") as t:
        ficha = tarfile.TarInfo("package/claude")
        ficha.size = len(dentro)
        t.addfile(ficha, io.BytesIO(dentro))
    (tmp_path / "sitio" / "2.0.0" / motor.Versiones.plataforma() / "claude").write_bytes(b"bueno" if dentro != b"bueno" else b"roto")
    assert versiones.traer("2.0.0").read_bytes() == b"bueno"


def test_el_guion_a_medias_se_lee_aunque_se_corte_en_cualquier_sitio():
    entero = json.dumps({"nombre": "x", "codigo": 'a = "ñ\\n"\nb = "😀"\n', "motivo": "y"})
    final = 'a = "ñ\\n"\nb = "😀"\n'
    for n in range(len(entero)):
        c = motor.codigo_parcial(entero[:n])
        assert c is None or final.startswith(c)
    assert motor.codigo_parcial(entero) == final


@pytest.mark.parametrize("tipo, texto, sale", [("authentication_failed", "", "cuenta"), (None, "You've hit your session limit", "limite"),
                                               ("overloaded", "", "ocupado"), ("model_not_found", "", "modelo"), (None, "", "otro")])
def test_los_fallos_se_cuentan_con_palabras(tipo, texto, sale):
    assert motor.motivo_de(tipo, texto)["tipo"] == sale


@pytest.mark.parametrize("real, sale", [("claude-opus-5-6", "Opus 5.6"), ("claude-fable-5-2[1m]", "Fable 5.2"), ("claude-nuevo-6", "Nuevo 6"),
                                        ("claude-haiku-5-5-20261001", "Haiku 5.5"), ("raro", "Como venga"), (None, "Como venga")])
def test_los_modelos_llevan_su_version(real, sale):
    assert motor.nombre_de("Como venga", real) == sale


def test_el_falso_se_puede_ejecutar():
    assert os.access(FALSO, os.X_OK) and shutil.which("python3")
