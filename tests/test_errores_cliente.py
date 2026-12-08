"""E3 (ADR 0031): POST /cliente/errores, registro de errores del navegador.

Endpoint SIN token; cada limite se prueba aqui: cuerpo (declarado y real),
esquema cerrado, cubos por IP y global, dedup, caracteres de control y
redaccion. Tokens y secretos son cadenas ficticias."""
from __future__ import annotations

import json
import logging

import pytest
from fastapi.testclient import TestClient

import errores_cliente
from main import app

RUTA = "/cliente/errores"
LOGGER = "forja.cliente"
OK = {"tipo": "error", "mensaje": "boom", "origen": "/static/js/tabs.js", "linea": 12, "columna": 3}


def _cliente(ip: str = "10.1.1.1") -> TestClient:
    return TestClient(app, client=(ip, 50000))


@pytest.fixture(autouse=True)
def _estado_limpio(monkeypatch):
    errores_cliente.reiniciar()
    reloj = {"t": 1000.0}
    monkeypatch.setattr(errores_cliente, "_reloj", lambda: reloj["t"])
    yield reloj
    errores_cliente.reiniciar()


def _registros(caplog) -> list[logging.LogRecord]:
    return [r for r in caplog.records if r.name == LOGGER]


def _enviar(c: TestClient, cuerpo: dict | None = None, **kw):
    return c.post(RUTA, content=json.dumps(cuerpo if cuerpo is not None else OK),
                  headers={"Content-Type": "application/json"}, **kw)


def test_valido_204_sin_token_y_una_linea(caplog):
    caplog.set_level(logging.WARNING, logger=LOGGER)
    resp = _enviar(_cliente())
    assert resp.status_code == 204
    assert resp.content == b""
    regs = _registros(caplog)
    assert len(regs) == 1
    linea = regs[0].getMessage()
    assert regs[0].levelno == logging.WARNING
    assert linea.startswith("cliente_error tipo=error ")
    assert "/static/js/tabs.js:12:3" in linea and 'mensaje="boom"' in linea
    assert "\n" not in linea


def test_text_plain_aceptado_otro_tipo_400(caplog):
    caplog.set_level(logging.WARNING, logger=LOGGER)
    c = _cliente()
    assert c.post(RUTA, content=json.dumps(OK), headers={"Content-Type": "text/plain;charset=UTF-8"}).status_code == 204
    assert c.post(RUTA, content=json.dumps(OK), headers={"Content-Type": "text/html"}).status_code == 400
    assert len(_registros(caplog)) == 1


def test_cuerpo_declarado_grande_413(caplog):
    caplog.set_level(logging.WARNING, logger=LOGGER)
    grande = {**OK, "mensaje": "x" * 5000}
    resp = _enviar(_cliente(), grande)
    assert resp.status_code == 413
    assert _registros(caplog) == []


def test_cuerpo_real_grande_sin_content_length_413(caplog):
    caplog.set_level(logging.WARNING, logger=LOGGER)

    def trozos():
        for _ in range(10):
            yield b"x" * 1000

    resp = _cliente().post(RUTA, content=trozos(), headers={"Content-Type": "application/json"})
    assert "content-length" not in resp.request.headers
    assert resp.status_code == 413
    assert _registros(caplog) == []


def test_content_length_mentiroso_no_evade_tope(caplog):
    caplog.set_level(logging.WARNING, logger=LOGGER)
    cuerpo = json.dumps({**OK, "mensaje": "y" * 6000}).encode()
    resp = _cliente().post(RUTA, content=cuerpo, headers={"Content-Type": "application/json", "Content-Length": "100"})
    assert resp.status_code in (400, 413)
    assert _registros(caplog) == []


def test_cuerpo_justo_en_el_tope_aceptado(caplog):
    caplog.set_level(logging.WARNING, logger=LOGGER)
    pila = "a b " * 375  # 1500 chars
    cuerpo = {"tipo": "error", "mensaje": "m " * 150, "pila": pila}
    assert len(json.dumps(cuerpo)) <= 4096
    assert _enviar(_cliente(), cuerpo).status_code == 204


@pytest.mark.parametrize("extra", [{"extra": 1}, {"tipo": "otro"}, {"mensaje": "x" * 301},
                                    {"linea": -1}, {"pila": "p" * 1501}, {"mensaje": None}])
def test_esquema_cerrado_422(caplog, extra):
    caplog.set_level(logging.WARNING, logger=LOGGER)
    resp = _enviar(_cliente(), {**OK, **extra})
    assert resp.status_code == 422
    assert _registros(caplog) == []
    assert "boom" not in resp.text and "extra" not in resp.text  # no hace eco


def test_json_invalido_400_sin_eco(caplog):
    caplog.set_level(logging.WARNING, logger=LOGGER)
    resp = _cliente().post(RUTA, content=b"{no es json SECRETO", headers={"Content-Type": "application/json"})
    assert resp.status_code == 400
    assert "SECRETO" not in resp.text
    resp = _cliente().post(RUTA, content=b"[1,2]", headers={"Content-Type": "application/json"})
    assert resp.status_code in (400, 422)
    assert _registros(caplog) == []


def test_saltos_y_control_una_sola_linea(caplog):
    caplog.set_level(logging.WARNING, logger=LOGGER)
    sucio = "a\nFAKE cliente_error tipo=x\r\n\t\x00\x1b[31m\x7f fin"
    assert _enviar(_cliente(), {**OK, "mensaje": sucio, "pila": "l1\nl2\nl3"}).status_code == 204
    regs = _registros(caplog)
    assert len(regs) == 1
    linea = regs[0].getMessage()
    for ch in "\n\r\t\x00\x1b\x7f ":
        assert ch not in linea
    assert len(linea.splitlines()) == 1


def test_redaccion_de_secretos(caplog):
    caplog.set_level(logging.WARNING, logger=LOGGER)
    larga = "AbC123_-" * 5  # 40 chars con forma de token
    cuerpo = {**OK, "mensaje": f"fallo {larga} y X-Forja-Token: secreto-ficticio",
              "pila": "Authorization: Bearer abc.def.ghi token=zzz9 forja_token fj_token=qq"}
    assert _enviar(_cliente(), cuerpo).status_code == 204
    texto = caplog.text
    assert "[redactado]" in texto
    for crudo in (larga, "secreto-ficticio", "abc.def.ghi", "zzz9", "qq"):
        assert crudo not in texto


def test_cabeceras_y_cookies_no_se_registran(caplog):
    caplog.set_level(logging.DEBUG)
    c = _cliente()
    resp = c.post(RUTA, content=json.dumps(OK), cookies={"sesion": "galleta-ficticia"},
                  headers={"Content-Type": "application/json", "X-Forja-Token": "token-ficticio-1",
                           "Authorization": "Bearer otro-ficticio", "User-Agent": "UA-ficticio"})
    assert resp.status_code == 204
    for crudo in ("galleta-ficticia", "token-ficticio-1", "otro-ficticio", "UA-ficticio", "10.1.1.1"):
        assert crudo not in caplog.text
    assert "ip=" in caplog.text


def test_query_se_quita_de_origen_y_pagina(caplog):
    caplog.set_level(logging.WARNING, logger=LOGGER)
    cuerpo = {**OK, "origen": "http://h/static/js/a.js?v=1&abrir=ID-SECRETO#frag", "pagina": "/x?y=PRIVADO#h"}
    assert _enviar(_cliente(), cuerpo).status_code == 204
    texto = caplog.text
    assert "/static/js/a.js:12:3" in texto and "pagina=/x " in texto
    for crudo in ("ID-SECRETO", "PRIVADO", "frag", "?v=1"):
        assert crudo not in texto


def test_query_de_la_peticion_no_se_registra(caplog):
    caplog.set_level(logging.DEBUG)
    assert _cliente().post(RUTA + "?t=QUERY-FICTICIA", content=json.dumps(OK),
                           headers={"Content-Type": "application/json"}).status_code == 204
    regs = _registros(caplog)  # el log del cliente httpx de pruebas no es el del servidor
    assert len(regs) == 1 and "QUERY-FICTICIA" not in regs[0].getMessage()


def test_limite_por_ip_429_y_un_resumen(caplog, _estado_limpio):
    caplog.set_level(logging.WARNING, logger=LOGGER)
    c = _cliente("10.2.2.2")
    for i in range(10):
        assert _enviar(c, {**OK, "mensaje": f"m{i}"}).status_code == 204
    for i in range(10, 15):
        resp = _enviar(c, {**OK, "mensaje": f"m{i}"})
        assert resp.status_code == 429
        assert int(resp.headers["Retry-After"]) >= 1
    assert len(_registros(caplog)) == 10 + 1  # 10 reportes + UN resumen
    assert "descartados" in _registros(caplog)[-1].getMessage()
    # otra IP sigue pasando; y pasado el minuto la primera vuelve
    assert _enviar(_cliente("10.3.3.3")).status_code == 204
    _estado_limpio["t"] += 61
    assert _enviar(c, {**OK, "mensaje": "otra"}).status_code == 204


def test_limite_global_60(caplog):
    caplog.set_level(logging.WARNING, logger=LOGGER)
    codigos = []
    for i in range(70):
        ip = f"10.9.{i // 5}.{i % 5}"
        codigos.append(_enviar(_cliente(ip), {**OK, "mensaje": f"g{i}"}).status_code)
    assert codigos[:60] == [204] * 60
    assert codigos[60:] == [429] * 10


def test_cubos_por_ip_acotados():
    for i in range(300):
        _enviar(_cliente(f"172.16.{i // 250}.{i % 250}"), {**OK, "mensaje": f"z{i}"})
    assert len(errores_cliente._cubos_ip) <= 256


def test_dedup_una_vez_por_minuto(caplog, _estado_limpio):
    caplog.set_level(logging.WARNING, logger=LOGGER)
    c = _cliente()
    for _ in range(5):
        assert _enviar(c).status_code == 204
    assert len(_registros(caplog)) == 1
    _estado_limpio["t"] += 61
    assert _enviar(c).status_code == 204
    regs = _registros(caplog)
    assert len(regs) == 2
    assert "repeticiones=4" in regs[1].getMessage()


def test_dedup_acotado_a_128_claves(_estado_limpio):
    c = _cliente("10.4.4.4")
    for i in range(130):
        _estado_limpio["t"] += 7  # el ritmo no frena; las claves distintas se acumulan
        assert _enviar(c, {**OK, "mensaje": f"d{i}"}).status_code == 204
    assert len(errores_cliente._vistos) <= 128


def test_metodo_get_405_y_no_toca_otras_rutas():
    c = _cliente()
    assert c.get(RUTA).status_code == 405
    # sin Access-Control-*: no se anade CORS
    resp = _enviar(c)
    assert not any(k.lower().startswith("access-control") for k in resp.headers)
    # las rutas con token siguen exigiendolo
    assert c.post("/documentos/script", json={"codigo": "x"}).status_code == 401
