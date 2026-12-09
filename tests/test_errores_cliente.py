"""E3 (ADR 0031): POST /cliente/errores, registro de errores del navegador.

Endpoint SIN token; cada limite se prueba aqui: cuerpo (declarado y real),
esquema cerrado, cubos por IP y global, dedup, caracteres de control y
redaccion. Tokens y secretos son cadenas ficticias."""
from __future__ import annotations

import hashlib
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
    assert "/static/js/a.js:12:3" in texto and 'pagina="/x"' in texto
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


# --- revision de seguridad de a85ee3b ---

@pytest.mark.parametrize("cuerpo", [b"[" * 4096, b'{"a":' * 819, b'[{"a":' * 680])
def test_json_anidado_profundo_400_sin_traza(caplog, cuerpo):
    caplog.set_level(logging.DEBUG)
    resp = _cliente().post(RUTA, content=cuerpo, headers={"Content-Type": "application/json"})
    assert resp.status_code == 400
    assert resp.json() == {"detail": "JSON no valido"}
    assert caplog.records == [] or all(r.exc_info is None and r.levelno < logging.ERROR for r in caplog.records)
    assert _registros(caplog) == []


def test_panel_con_espacios_no_falsifica_campos(caplog):
    caplog.set_level(logging.WARNING, logger=LOGGER)
    assert _enviar(_cliente(), {**OK, "panel": "a ip=abc repeticiones=0"}).status_code == 204
    linea = _registros(caplog)[0].getMessage()
    assert 'panel="a ip=abc repeticiones=0" ' in linea
    assert linea.count(" ip=") == 1 + 1  # el real y el que va dentro de las comillas del panel


@pytest.mark.parametrize("campo", ["origen", "pagina", "panel", "mensaje", "pila"])
def test_sustituto_suelto_no_rompe_el_log(caplog, campo):
    caplog.set_level(logging.WARNING, logger=LOGGER)
    cuerpo = '{"tipo":"error","mensaje":"m","%s":"a\\ud800b"}' % campo
    resp = _cliente().post(RUTA, content=cuerpo, headers={"Content-Type": "application/json"})
    assert resp.status_code in (204, 422)
    for r in _registros(caplog):
        r.getMessage().encode("utf-8")  # no debe lanzar


def test_pila_sin_query_ni_fragmento(caplog):
    caplog.set_level(logging.WARNING, logger=LOGGER)
    pila = "at f (http://h/static/app.js?v=1&abrir=ID-SECRETO:10:5) at g (/x/y.js#frag-PRIV:3:4)"
    assert _enviar(_cliente(), {**OK, "pila": pila}).status_code == 204
    texto = caplog.text
    assert "app.js:10:5" in texto
    for crudo in ("ID-SECRETO", "?v=1", "frag-PRIV"):
        assert crudo not in texto


@pytest.mark.parametrize("msg,crudo", [
    ("token = abc12", "abc12"),
    ("token:abc", "abc"),
    ("%74oken=abcXYZ", "abcXYZ"),
    ("password : hunter2", "hunter2"),
    ("csrf_token=zzTOP", "zzTOP"),
    ("api_key=KEY99", "KEY99"),
    ("Cookie: sid=abc; other=SECRETVAL", "SECRETVAL"),
    ("Authorization: Basic dXNlcjpwYXNz", "dXNlcjpwYXNz"),
])
def test_redaccion_ampliada(caplog, msg, crudo):
    caplog.set_level(logging.WARNING, logger=LOGGER)
    assert _enviar(_cliente(), {**OK, "mensaje": msg}).status_code == 204
    assert crudo not in caplog.text
    assert "[redactado]" in caplog.text


def test_redaccion_de_la_clave_exacta_y_del_codigo_de_configuracion(caplog, monkeypatch):
    """ADR 0041: una clave propia de 20-31 caracteres escapa al patron generico;
    se redacta la clave exacta, el codigo tal como se muestra y `configurar=`."""
    caplog.set_level(logging.WARNING, logger=LOGGER)
    propia = "Mi.clave~propia-24charsx"  # ficticia
    assert len(propia) == 24
    monkeypatch.setenv("FORJA_TOKEN", propia)
    mensaje = (f"fallo con {propia} al abrir; codigo ABCDE-FGHJK pegado y "
               "#configurar=QWERT-YUPAS mas configurar=ZZZZZ-ZZZZZ")
    assert _enviar(_cliente(), {**OK, "mensaje": mensaje, "pila": f"at x ({propia})"}).status_code == 204
    texto = caplog.text
    for crudo in (propia, "ABCDE-FGHJK", "QWERT", "YUPAS", "ZZZZZ"):
        assert crudo not in texto
    assert "[redactado]" in texto


_CLAVES_PROPIAS = ("A" * 40 + ".MiSecretoPropio2026xyz", "mi.clave.de.casa~" + "b" * 33)  # ficticias


@pytest.mark.parametrize("cual", [0, 1], ids=["larga-con-punto", "con-tilde"])
def test_la_clave_exacta_se_redacta_antes_que_los_patrones_genericos(caplog, monkeypatch, cual):
    """Revision P3 (ADR 0041): la clave exacta se sustituye justo tras decodificar y
    limpiar, ANTES de quitar consultas de URL y de los patrones genericos; si no, el
    patron de 32+ se come un trozo y el resto de la clave queda en el registro."""
    caplog.set_level(logging.WARNING, logger=LOGGER)
    propia = _CLAVES_PROPIAS[cual]  # por indice: un fallo de pytest no imprime la clave
    monkeypatch.setenv("FORJA_TOKEN", propia)
    codificada = propia.replace("~", "%7E").replace(".", "%2E")
    cuerpo = {**OK,
              "mensaje": f"fallo con {propia} al abrir",
              "pila": f"at x (http://h/static/{codificada}/app.js:1:2) y {propia}?q=1",
              "origen": f"/static/{propia}/tabs.js",
              "pagina": f"/#{propia}"}
    assert _enviar(_cliente(), cuerpo).status_code == 204
    texto = caplog.text
    fuga = any(propia[i:i + 6] in texto for i in range(len(propia) - 5))
    assert not fuga, "sobrevive en el registro un trozo de 6+ caracteres de la clave"
    hay_redaccion = "[redactado]" in texto
    assert hay_redaccion, "no se redacto nada"


@pytest.mark.parametrize("mensaje", [
    "fallo con codigo ABCDEFGHJK al abrir",
    "fallo con código: qwrtypasdf al abrir",
    "configurar 0123456789 al abrir",
    "codigo ABCDE FGHJK al abrir",
], ids=["codigo", "codigo-tilde-minusculas", "configurar", "con-espacio"])
def test_codigo_sin_guion_junto_a_codigo_o_configurar_se_redacta(caplog, mensaje):
    caplog.set_level(logging.WARNING, logger=LOGGER)
    assert _enviar(_cliente(), {**OK, "mensaje": mensaje}).status_code == 204
    texto = caplog.text
    for trozo in ("ABCDEFGHJK", "qwrtypasdf", "0123456789", "FGHJK"):
        assert trozo not in texto
    assert "[redactado]" in texto and "al abrir" in texto


def test_codigo_y_palabras_de_diez_letras_no_se_redactan(caplog):
    caplog.set_level(logging.WARNING, logger=LOGGER)
    mensaje = "codigo incorrecto; configurar componente"
    assert _enviar(_cliente(), {**OK, "mensaje": mensaje}).status_code == 204
    assert mensaje in caplog.text


def test_palabras_corrientes_no_se_redactan(caplog):
    caplog.set_level(logging.WARNING, logger=LOGGER)
    mensaje = "fallo de red al cargar la pieza soporte-movil 12345-6789 con el ensamble"
    assert _enviar(_cliente(), {**OK, "mensaje": mensaje}).status_code == 204
    assert mensaje in caplog.text


def test_redaccion_lineal_en_entradas_patologicas():
    import time
    t = time.perf_counter()
    errores_cliente._limpio("token " + " " * 1400 + "x" * 1400 + "=" * 1000, 1500)
    assert time.perf_counter() - t < 1.0


def test_sec_fetch_site_cross_site_rechazado(caplog):
    caplog.set_level(logging.WARNING, logger=LOGGER)
    c = _cliente()
    resp = c.post(RUTA, content=json.dumps(OK), headers={"Content-Type": "application/json", "Sec-Fetch-Site": "cross-site"})
    assert resp.status_code == 403
    assert resp.json() == {"detail": "Esta acción solo se acepta desde la página de Forja."}
    assert _registros(caplog) == []
    # ADR 0040: regla compartida; solo same-origin (o sin cabeceras) escribe
    for valor in ("same-site", "none", "raro"):
        r = c.post(RUTA, content=json.dumps(OK), headers={"Content-Type": "application/json", "Sec-Fetch-Site": valor})
        assert r.status_code == 403 and r.json() == resp.json()
    assert _registros(caplog) == []
    for i, valor in enumerate(("same-origin", None)):
        cab = {"Content-Type": "application/json"}
        if valor:
            cab["Sec-Fetch-Site"] = valor
        assert c.post(RUTA, content=json.dumps({**OK, "mensaje": f"sf{i}"}), headers=cab).status_code == 204
    assert len(_registros(caplog)) == 2


def test_huella_ip_con_sal_por_proceso(monkeypatch):
    sin_sal = hashlib.sha256(b"10.1.1.1").hexdigest()[:6]
    a = errores_cliente._huella_ip("10.1.1.1")
    assert a == errores_cliente._huella_ip("10.1.1.1")
    assert a != errores_cliente._huella_ip("10.1.1.2")
    assert a != sin_sal
    monkeypatch.setattr(errores_cliente, "_SAL", b"otra-sal")
    assert errores_cliente._huella_ip("10.1.1.1") != a


def test_recursionerror_de_json_loads_400_sin_traza(caplog, monkeypatch):
    """En el CPython de algunos anfitriones `[`*4096 lanza RecursionError; se fuerza igual."""
    def _explota(_):
        raise RecursionError("maximum recursion depth exceeded")
    monkeypatch.setattr(errores_cliente.json, "loads", _explota)
    caplog.set_level(logging.DEBUG)
    resp = _cliente().post(RUTA, content=b"[[[", headers={"Content-Type": "application/json"})
    assert resp.status_code == 400
    assert b"JSON no valido" in resp.content
    assert all(r.exc_info is None for r in caplog.records)
    assert _registros(caplog) == []
