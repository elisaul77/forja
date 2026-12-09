"""ADR 0039 (fase P2): sesiones del navegador separadas de la clave del agente.

Un navegador presenta la clave UNA vez (`POST /acceso/sesion`) y recibe la cookie
`forja_sesion`: un valor aleatorio propio, HttpOnly, SameSite=Strict, del que el
servidor guarda solo el sha256. Las rutas con `requiere_token` aceptan la clave
del agente en `X-Forja-Token` (como siempre) o esa cookie junto con una peticion
del mismo origen; `/mcp` nunca acepta la cookie.

Solo claves de prueba: la del entorno de pruebas (`FORJA_TOKEN`) o valores
inventados aqui. Ningun test lee el secreto real.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import logging
import os
import re
import stat
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from fastapi.routing import iter_route_contexts
from fastapi.testclient import TestClient

import acceso
import auth
import documents
import papelera_routes
import sesiones
from main import app

MISMO = {"Sec-Fetch-Site": "same-origin"}
CLAVE_FALSA = "CLAVE-FALSA-reconocible-ZX81-0000000001"  # nunca la real
TEXTO_401 = "token requerido"
_RE_TOKEN = re.compile(r"forja_sesion=([A-Za-z0-9_-]+)")


@pytest.fixture(autouse=True)
def _aislar(tmp_path):
    sesiones.usar_almacen(tmp_path / "sesiones.json")
    auth.limitador_agente.reiniciar()
    auth.limitador_acceso.reiniciar()
    yield
    auth.limitador_agente.reiniciar()
    auth.limitador_acceso.reiniciar()
    sesiones.usar_almacen(None)


def _cliente(**kw) -> TestClient:
    return TestClient(app, **kw)


def _set_cookies(resp) -> list[str]:
    return resp.headers.get_list("set-cookie")


def _entrar(clave: str | None = None, cliente: TestClient | None = None, **cab) -> tuple[object, str | None]:
    c = cliente or _cliente()
    r = c.post("/acceso/sesion", json={"clave": auth.obtener_token() if clave is None else clave}, headers={**MISMO, **cab})
    token = None
    for linea in _set_cookies(r):
        m = _RE_TOKEN.match(linea)
        if m:
            token = m.group(1)
    c.cookies.clear()
    return r, token


def _con_cookie(token: str, **cab) -> dict[str, str]:
    return {"Cookie": f"forja_sesion={token}", **cab}


# ------------------------------------------------------------------ abrir sesion

def test_abrir_sesion_con_la_clave_y_atributos_de_la_cookie():
    r, token = _entrar()
    assert r.status_code == 200, r.text
    cuerpo = r.json()
    assert set(cuerpo) == {"dispositivo"}
    assert set(cuerpo["dispositivo"]) == {"id", "nombre"}
    assert re.fullmatch(r"s_[0-9a-f]{16}", cuerpo["dispositivo"]["id"])
    [linea] = [x for x in _set_cookies(r) if x.startswith("forja_sesion=")]
    assert linea == f"forja_sesion={token}; Max-Age=34560000; Path=/; HttpOnly; SameSite=Strict"
    assert re.fullmatch(r"[A-Za-z0-9_-]{43}", token)
    assert "Domain" not in linea and "Secure" not in linea
    assert r.headers["cache-control"] == "no-store"
    assert r.headers["pragma"] == "no-cache"


@pytest.mark.parametrize("cab", [
    {"X-Forwarded-Proto": "https"},
    {"Origin": "https://testserver"},
])
def test_secure_solo_si_la_pagina_llego_por_https(cab):
    r, _ = _entrar(**cab)
    assert r.status_code == 200, r.text
    [linea] = [x for x in _set_cookies(r) if x.startswith("forja_sesion=")]
    assert linea.endswith("; Secure")


def test_secure_por_el_proxy_caddy_8711():
    c = _cliente(base_url="http://192.168.1.80:8711")
    r = c.post("/acceso/sesion", json={"clave": auth.obtener_token()},
               headers={"Origin": "https://192.168.1.80:8711", "X-Forwarded-Proto": "https"})
    assert r.status_code == 200, r.text
    assert any(x.startswith("forja_sesion=") and x.endswith("; Secure") for x in _set_cookies(r))


def test_http_plano_8710_sin_secure():
    c = _cliente(base_url="http://192.168.1.80:8710")
    r = c.post("/acceso/sesion", json={"clave": auth.obtener_token()}, headers={"Origin": "http://192.168.1.80:8710"})
    assert r.status_code == 200, r.text
    assert not any("Secure" in x for x in _set_cookies(r))


def test_nombre_del_dispositivo_por_agente_de_usuario_y_propio():
    ua = "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0"
    r, _ = _entrar(**{"User-Agent": ua})
    assert r.json()["dispositivo"]["nombre"] == "Firefox · Linux"
    r2 = _cliente().post("/acceso/sesion", json={"clave": auth.obtener_token(), "nombre_dispositivo": " Móvil\x00 de\tEli "}, headers=MISMO)
    assert r2.json()["dispositivo"]["nombre"] == "Móvil de Eli"
    r3 = _cliente().post("/acceso/sesion", json={"clave": auth.obtener_token(), "nombre_dispositivo": "x" * 41}, headers=MISMO)
    assert r3.status_code == 400 and r3.json() == {"detail": "Solicitud no válida."}


@pytest.mark.parametrize("ua,esperado", [
    ("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36", "Chrome · Android"),
    ("Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1", "Safari · iOS"),
    ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0", "Edge · Windows"),
    ("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15", "Safari · macOS"),
    ("curl/8.5.0", "Navegador"),
    (None, "Navegador"),
])
def test_nombre_desde_agente(ua, esperado):
    assert sesiones.nombre_desde_agente(ua) == esperado


def test_clave_incorrecta_401_sin_cookie():
    r, token = _entrar(CLAVE_FALSA)
    assert r.status_code == 401
    assert r.json() == {"detail": "Clave incorrecta."}
    assert token is None


def test_sin_configurar_409(monkeypatch, tmp_path):
    monkeypatch.delenv("FORJA_TOKEN", raising=False)
    monkeypatch.setattr(auth, "SECRET_FILE", tmp_path / "no" / "forja_token")
    monkeypatch.setattr(auth, "TOKEN_FILE", tmp_path / "no-legado")
    r, token = _entrar(CLAVE_FALSA)
    assert r.status_code == 409 and r.json() == {"detail": "Forja aún no está configurada."}
    assert token is None
    assert not (tmp_path / "no-legado").exists()  # nunca genera una clave por su cuenta
    e = _cliente().get("/acceso/estado").json()
    assert e["estado"] == "sin_configurar"


def test_tipo_de_contenido_415():
    r = _cliente().post("/acceso/sesion", content=f"clave={CLAVE_FALSA}", headers={**MISMO, "Content-Type": "application/x-www-form-urlencoded"})
    assert r.status_code == 415 and r.json() == {"detail": "Envía los datos como JSON."}


@pytest.mark.parametrize("cuerpo", [
    b"{",
    b"[]",
    b'{"clave": 5}',
    b'{"clave": ""}',
    b"{}",
    b'{"clave": "a", "nombre_dispositivo": 7}',
    b'{"clave": "' + b"A" * 3000 + b'"}',
])
def test_cuerpo_invalido_400(cuerpo):
    r = _cliente().post("/acceso/sesion", content=cuerpo, headers={**MISMO, "Content-Type": "application/json"})
    assert r.status_code == 400 and r.json() == {"detail": "Solicitud no válida."}


def test_origen_ajeno_403():
    for cab in ({"Sec-Fetch-Site": "cross-site"}, {"Sec-Fetch-Site": "same-site"}, {"Origin": "http://evil.example"}):
        r = _cliente().post("/acceso/sesion", json={"clave": auth.obtener_token()}, headers=cab)
        assert r.status_code == 403, cab
        assert not _set_cookies(r)


def test_sustituto_suelto_no_rompe_la_comparacion():
    r = _cliente().post("/acceso/sesion", content=b'{"clave": "\\ud800abc"}', headers={**MISMO, "Content-Type": "application/json"})
    assert r.status_code == 401


# ------------------------------------------------------------ nunca repetir la clave

def test_los_errores_nunca_repiten_la_clave(caplog, capsys, monkeypatch, tmp_path):
    caplog.set_level(logging.DEBUG)
    respuestas = []
    c = _cliente()
    j = {"Content-Type": "application/json"}
    respuestas.append(c.post("/acceso/sesion", json={"clave": CLAVE_FALSA}, headers=MISMO))  # 401
    respuestas.append(c.post("/acceso/sesion", content=f"clave={CLAVE_FALSA}", headers={**MISMO, "Content-Type": "text/plain"}))  # 415
    respuestas.append(c.post("/acceso/sesion", content=f'{{"clave": "{CLAVE_FALSA}"', headers={**MISMO, **j}))  # 400 JSON roto
    respuestas.append(c.post("/acceso/sesion", content=json.dumps({"clave": CLAVE_FALSA, "nombre_dispositivo": CLAVE_FALSA * 2}), headers={**MISMO, **j}))  # 400
    respuestas.append(c.post("/acceso/sesion", content=json.dumps({"clave": [CLAVE_FALSA]}), headers={**MISMO, **j}))  # 400
    respuestas.append(c.post("/acceso/sesion", json={"clave": CLAVE_FALSA}, headers={"Sec-Fetch-Site": "cross-site"}))  # 403
    respuestas.append(c.get("/papelera", headers={"X-Forja-Token": CLAVE_FALSA}))  # 401
    respuestas.append(c.post("/mcp", json={}, headers={"Authorization": f"Bearer {CLAVE_FALSA}"}))  # 401
    for i in range(12):  # hasta 429
        respuestas.append(c.post("/acceso/sesion", json={"clave": f"{CLAVE_FALSA}{i}"}, headers=MISMO))
        respuestas.append(c.get("/papelera", headers={"X-Forja-Token": f"{CLAVE_FALSA}{i}"}))
    assert {r.status_code for r in respuestas} >= {400, 401, 403, 415, 429}
    monkeypatch.delenv("FORJA_TOKEN", raising=False)
    monkeypatch.setattr(auth, "SECRET_FILE", tmp_path / "no" / "forja_token")
    monkeypatch.setattr(auth, "TOKEN_FILE", tmp_path / "no-legado")
    auth.limitador_acceso.reiniciar()
    r409 = c.post("/acceso/sesion", json={"clave": CLAVE_FALSA}, headers=MISMO)
    assert r409.status_code == 409
    respuestas.append(r409)
    for r in respuestas:
        assert "CLAVE-FALSA" not in r.text, r.status_code
        assert all("CLAVE-FALSA" not in v for _, v in r.headers.multi_items()), r.status_code
    salida = capsys.readouterr()
    assert "CLAVE-FALSA" not in caplog.text + salida.out + salida.err


def test_registro_de_un_flujo_completo_sin_clave_ni_cookie(caplog, capsys):
    caplog.set_level(logging.DEBUG)
    clave = auth.obtener_token()
    r, token = _entrar()
    assert r.status_code == 200
    c = _cliente()
    assert c.get("/papelera", headers=_con_cookie(token, **MISMO)).status_code == 200
    assert c.get("/acceso/dispositivos", headers=_con_cookie(token, **MISMO)).status_code == 200
    assert c.delete("/acceso/sesion", headers=_con_cookie(token, **MISMO)).status_code == 204
    salida = capsys.readouterr()
    texto = caplog.text + salida.out + salida.err
    assert clave not in texto and token not in texto
    assert hashlib.sha256(token.encode()).hexdigest() not in texto


# --------------------------------------------------------------- almacen en disco

def test_el_archivo_solo_guarda_huellas_y_es_0600(tmp_path):
    clave = auth.obtener_token()
    _, token = _entrar()
    ruta = tmp_path / "sesiones.json"
    contenido = ruta.read_text()
    assert token not in contenido and clave not in contenido
    assert hashlib.sha256(token.encode()).hexdigest() in contenido
    assert stat.S_IMODE(ruta.stat().st_mode) == 0o600
    datos = json.loads(contenido)
    [s] = datos["sesiones"]
    assert set(s) == {"id", "huella", "nombre", "origen", "creada", "ultimo_uso", "renovada"}
    assert s["origen"] == "clave"
    assert [p.name for p in tmp_path.iterdir() if p.name.startswith(".sesiones-")] == []  # sin temporales


def test_sobrevive_a_un_reinicio(tmp_path):
    _, token = _entrar()
    sesiones.usar_almacen(tmp_path / "sesiones.json")  # instancia nueva, mismo archivo
    r = _cliente().get("/papelera", headers=_con_cookie(token, **MISMO))
    assert r.status_code == 200


def test_ruta_por_defecto_en_el_volumen_de_secretos(monkeypatch, tmp_path):
    secretos = tmp_path / "secrets"
    secretos.mkdir()
    monkeypatch.delenv("FORJA_SESIONES_FILE", raising=False)
    monkeypatch.setenv("FORJA_SECRET_FILE", str(secretos / "forja_token"))
    assert sesiones.ruta_por_defecto() == secretos / "sesiones.json"
    monkeypatch.setenv("FORJA_SECRET_FILE", str(tmp_path / "no-existe" / "forja_token"))
    monkeypatch.setenv("FORJA_DATA_DIR", str(tmp_path / "datos"))
    assert sesiones.ruta_por_defecto() == tmp_path / "datos" / ".sesiones.json"
    monkeypatch.setenv("FORJA_SESIONES_FILE", str(tmp_path / "x.json"))
    assert sesiones.ruta_por_defecto() == tmp_path / "x.json"


def test_en_el_directorio_de_datos_no_se_sirve_ni_se_barre():
    """Respaldo sin volumen de secretos: `.sesiones.json` en el directorio de datos.
    Ni el listado, ni la recarga, ni la papelera, ni el barrido lo tocan."""
    ruta = documents.DOCUMENTOS_DIR / ".sesiones.json"
    sesiones.usar_almacen(ruta)
    try:
        _, token = _entrar()
        antes = ruta.read_bytes()
        documents.recargar_documentos()
        papelera_routes.barrer_borradores()
        c = _cliente()
        cab = {"X-Forja-Token": auth.obtener_token()}
        listado = c.get("/documentos").text + c.get("/papelera", headers=cab).text
        assert ".sesiones" not in listado
        for url in ("/documentos/.sesiones", "/documentos/.sesiones/exportar?formato=stl", "/static/../.sesiones.json",
                    "/documentos/.sesiones/descarga/x.stl"):
            r = c.get(url)
            assert r.status_code in (400, 404), (url, r.status_code)
            assert token not in r.text
        assert ruta.read_bytes() == antes
        assert stat.S_IMODE(ruta.stat().st_mode) == 0o600
    finally:
        ruta.unlink(missing_ok=True)


def test_inicios_concurrentes_no_pierden_sesiones(tmp_path):
    def uno(_):
        return _entrar()[0].status_code

    with ThreadPoolExecutor(max_workers=20) as ex:
        estados = list(ex.map(uno, range(20)))
    assert estados == [200] * 20
    datos = json.loads((tmp_path / "sesiones.json").read_text())
    assert len(datos["sesiones"]) == 20
    assert len({s["id"] for s in datos["sesiones"]}) == 20


def test_escrituras_concurrentes_del_almacen(tmp_path):
    alm = sesiones.AlmacenSesiones(tmp_path / "otro.json")
    tokens: list[str] = []
    candado = threading.Lock()

    def crear(_):
        t, _r = alm.crear("x", "clave")
        with candado:
            tokens.append(t)

    with ThreadPoolExecutor(max_workers=16) as ex:
        list(ex.map(crear, range(30)))
    assert len(alm.listar()) == 30
    nuevo = sesiones.AlmacenSesiones(tmp_path / "otro.json")
    assert all(nuevo.buscar(t) is not None for t in tokens)


def test_maximo_32_sesiones_expulsa_la_menos_usada(tmp_path):
    reloj = [1_000_000.0]
    alm = sesiones.AlmacenSesiones(tmp_path / "s.json", reloj=lambda: reloj[0])
    primera, _ = alm.crear("a", "clave")
    for i in range(32):
        reloj[0] += 1
        alm.crear(f"n{i}", "clave")
    assert len(alm.listar()) == 32
    assert alm.buscar(primera) is None


def test_caduca_tras_90_dias_sin_uso(tmp_path):
    reloj = [1_000_000.0]
    alm = sesiones.AlmacenSesiones(tmp_path / "s.json", reloj=lambda: reloj[0])
    token, _ = alm.crear("a", "clave")
    reloj[0] += 89 * 86400
    assert alm.usar(token) is not None  # el uso renueva la inactividad
    reloj[0] += 89 * 86400
    assert alm.usar(token) is not None
    reloj[0] += 90 * 86400 + 1
    assert alm.usar(token) is None
    assert alm.listar() == []


def test_reloj_hacia_atras_no_caduca(tmp_path):
    reloj = [1_000_000.0]
    alm = sesiones.AlmacenSesiones(tmp_path / "s.json", reloj=lambda: reloj[0])
    token, _ = alm.crear("a", "clave")
    reloj[0] -= 365 * 86400
    assert alm.usar(token) is not None


def test_ultimo_uso_se_escribe_como_mucho_cada_10_min_y_la_cookie_se_renueva_al_dia(tmp_path):
    reloj = [1_000_000.0]
    ruta = tmp_path / "s.json"
    alm = sesiones.AlmacenSesiones(ruta, reloj=lambda: reloj[0])
    token, _ = alm.crear("a", "clave")
    sello = ruta.stat().st_mtime_ns, ruta.stat().st_ino
    reloj[0] += 300
    _, renovar = alm.usar(token)
    assert not renovar
    assert (ruta.stat().st_mtime_ns, ruta.stat().st_ino) == sello  # sin escritura
    reloj[0] += 400
    _, renovar = alm.usar(token)
    assert not renovar
    assert (ruta.stat().st_mtime_ns, ruta.stat().st_ino) != sello
    reloj[0] += 86400
    _, renovar = alm.usar(token)
    assert renovar


def test_la_ruta_renueva_la_cookie_una_vez_al_dia(tmp_path, monkeypatch):
    reloj = [1_000_000.0]
    sesiones.usar_almacen(tmp_path / "sesiones.json", reloj=lambda: reloj[0])
    _, token = _entrar()
    c = _cliente()
    r = c.get("/papelera", headers=_con_cookie(token, **MISMO))
    assert not [x for x in _set_cookies(r) if x.startswith("forja_sesion=")]
    reloj[0] += 86400 + 1
    r = c.get("/papelera", headers=_con_cookie(token, **MISMO))
    assert r.status_code == 200
    assert f"forja_sesion={token}; Max-Age=34560000; Path=/; HttpOnly; SameSite=Strict" in _set_cookies(r)
    # tambien cuando la ruta devuelve su propio Response (FastAPI no fusiona esas cabeceras)
    reloj[0] += 86400 + 1
    r = c.get("/acceso/dispositivos", headers=_con_cookie(token, **MISMO))
    assert r.status_code == 200
    assert _set_cookies(r) == [f"forja_sesion={token}; Max-Age=34560000; Path=/; HttpOnly; SameSite=Strict"]


def test_archivo_ilegible_no_abre_nada_y_avisa(tmp_path, caplog):
    ruta = tmp_path / "sesiones.json"
    _, token = _entrar()
    ruta.write_text("{roto")
    caplog.set_level(logging.WARNING)
    r = _cliente().get("/papelera", headers=_con_cookie(token, **MISMO))
    assert r.status_code == 401
    assert "sesiones" in caplog.text


def test_borrar_el_archivo_cierra_todas(tmp_path):
    _, token = _entrar()
    (tmp_path / "sesiones.json").unlink()
    r = _cliente().get("/papelera", headers=_con_cookie(token, **MISMO))
    assert r.status_code == 401


# --------------------------------------------------- cookie en rutas con clave

def test_cookie_mismo_origen_aceptada_en_ruta_con_clave():
    _, token = _entrar()
    c = _cliente()
    assert c.get("/papelera").status_code == 401
    assert c.get("/papelera", headers=_con_cookie(token, **MISMO)).status_code == 200
    # GET sin Sec-Fetch-Site: SameSite=Strict ya protege la lectura
    assert c.get("/papelera", headers=_con_cookie(token)).status_code == 200
    # POST con Origin igual al Host y sin Sec-Fetch-Site
    r = c.delete("/documentos/no-existe-p2", headers=_con_cookie(token, Origin="http://testserver"))
    assert r.status_code == 404


@pytest.mark.parametrize("cab", [
    {"Sec-Fetch-Site": "cross-site"},
    {"Sec-Fetch-Site": "same-site"},
    {"Sec-Fetch-Site": "none"},
    {"Origin": "http://localhost:9999"},
    {},  # POST sin Sec-Fetch-Site ni Origin: con cookie no basta
])
def test_cookie_con_peticion_ajena_401(cab):
    _, token = _entrar()
    r = _cliente().delete("/documentos/no-existe-p2", headers=_con_cookie(token, **cab))
    assert r.status_code == 401 and r.json() == {"detail": TEXTO_401}
    assert not [x for x in _set_cookies(r) if x.startswith("forja_sesion=")]  # la cookie valida no se borra


def test_cookie_con_host_desconocido_401():
    _, token = _entrar()
    c = _cliente(base_url="http://evil.example")
    r = c.get("/papelera", headers=_con_cookie(token, **MISMO))
    assert r.status_code == 401


def test_cookie_en_mcp_401():
    _, token = _entrar()
    with _cliente() as c:
        for cab in (MISMO, {}):
            r = c.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"},
                       headers=_con_cookie(token, Accept="application/json, text/event-stream", **cab))
            assert r.status_code == 401
            assert r.json() == {"detail": TEXTO_401}


@pytest.mark.parametrize("valor", [
    b"A" * 43,                       # forma valida, no existe
    b"x",
    b"A" * 8000,
    b"%00%ff",
    "ñ".encode() * 43,               # bytes no ASCII en la cabecera
    b"A" * 42 + b"=",
])
def test_cookie_basura_401_y_se_borra(valor):
    r = _cliente().get("/papelera", headers={"Cookie": b"forja_sesion=" + valor, **MISMO})
    assert r.status_code == 401 and r.json() == {"detail": TEXTO_401}
    assert "forja_sesion=; Max-Age=0; Path=/; HttpOnly; SameSite=Strict" in _set_cookies(r)


def test_la_clave_del_agente_manda_sobre_la_cookie():
    _, token = _entrar()
    c = _cliente()
    r = c.get("/papelera", headers=_con_cookie(token, **MISMO, **{"X-Forja-Token": CLAVE_FALSA}))
    assert r.status_code == 401  # cabecera presente: solo cuenta la cabecera
    r = c.get("/papelera", headers=_con_cookie("A" * 43, **{"X-Forja-Token": auth.obtener_token()}))
    assert r.status_code == 200


def test_cabecera_vacia_cuenta_como_ausente():
    _, token = _entrar()
    r = _cliente().get("/papelera", headers=_con_cookie(token, **MISMO, **{"X-Forja-Token": ""}))
    assert r.status_code == 200


# ---------------------------------------- recorrido por todas las rutas con clave

def _depende_de(dependant, funcion) -> bool:
    return any(d.call is funcion or _depende_de(d, funcion) for d in dependant.dependencies)


def _rutas_con_clave() -> list[tuple[str, str]]:
    filas = []
    for r in iter_route_contexts(app.routes):
        dep = getattr(r, "dependant", None)
        if dep is None or not r.methods:
            continue
        if _depende_de(dep, auth.requiere_token):
            filas.extend((m, r.path) for m in sorted(r.methods))
    return filas


RUTAS_CON_CLAVE = _rutas_con_clave()
# Sin cuerpo ni parametros de ruta: aceptarla ejecuta la probeta en el sandbox. Usa la
# misma dependencia (`auth.requiere_token`, fijada por tests/test_rutas_contrato.py).
_EJECUTARIA = {("POST", "/perfiles/probeta")}


def _concreta(ruta: str) -> str:
    return re.sub(r"\{[^}]+\}", "no-existe-p2", ruta)


def _llamar(c, metodo, ruta, cab):
    kw = {"content": b"[]", "headers": {"Content-Type": "application/json", **cab}} if metodo in ("POST", "PUT", "PATCH") else {"headers": cab}
    return c.request(metodo, _concreta(ruta), **kw)


def test_hay_rutas_con_clave():
    assert len(RUTAS_CON_CLAVE) >= 45
    assert ("GET", "/acceso/dispositivos") in RUTAS_CON_CLAVE


@pytest.mark.parametrize("metodo,ruta", RUTAS_CON_CLAVE)
def test_todas_las_rutas_con_clave_rechazan_sin_credencial_valida(metodo, ruta):
    _, token = _entrar()
    c = _cliente()
    casos = [
        {},
        _con_cookie(token, **{"Sec-Fetch-Site": "cross-site"}),
        _con_cookie(token, **{"Sec-Fetch-Site": "same-site"}),
        _con_cookie("A" * 43, **MISMO),
        {"X-Forja-Token": CLAVE_FALSA},
    ]
    for cab in casos:
        r = _llamar(c, metodo, ruta, cab)
        assert r.status_code == 401, (metodo, ruta, r.status_code)
        assert r.json() == {"detail": TEXTO_401}


@pytest.mark.parametrize("metodo,ruta", [x for x in RUTAS_CON_CLAVE if x not in _EJECUTARIA])
def test_todas_las_rutas_con_clave_aceptan_cookie_igual_que_la_clave(metodo, ruta):
    _, token = _entrar()
    c = _cliente()
    con_clave = _llamar(c, metodo, ruta, {"X-Forja-Token": auth.obtener_token()})
    con_cookie = _llamar(c, metodo, ruta, _con_cookie(token, **MISMO))
    assert con_clave.status_code == con_cookie.status_code, (metodo, ruta, con_clave.status_code, con_cookie.status_code)
    assert con_clave.status_code not in (401, 403, 429) and con_clave.status_code < 500, (metodo, ruta, con_clave.status_code)


# ------------------------------------------------------- comparacion en tiempo constante

def test_comparacion_sobre_huellas_de_longitud_fija(monkeypatch):
    llamadas = []
    original = hmac.compare_digest

    def espia(a, b):
        llamadas.append((a, b))
        return original(a, b)

    monkeypatch.setattr(auth.hmac, "compare_digest", espia)
    clave = auth.obtener_token()
    for candidato in ("", "x", "y" * 7, clave[:-1], clave + "z", "ñ" * 200, clave):
        auth.token_coincide(candidato)
    _cliente().post("/acceso/sesion", json={"clave": "corta"}, headers=MISMO)
    _cliente().get("/papelera", headers={"X-Forja-Token": "otra-de-longitud-distinta"})
    assert llamadas
    for a, b in llamadas:
        assert isinstance(a, bytes) and isinstance(b, bytes)
        assert len(a) == len(b) == 32


def test_token_coincide_sigue_funcionando():
    assert auth.token_coincide(auth.obtener_token())
    assert not auth.token_coincide(None)
    assert not auth.token_coincide("")
    assert not auth.token_coincide(CLAVE_FALSA)


# ---------------------------------------------------------------- limite de ritmo

def test_diez_claves_distintas_dan_429_con_retry_after():
    c = _cliente()
    for i in range(10):
        r = c.post("/acceso/sesion", json={"clave": f"mala-{i}"}, headers=MISMO)
        assert r.status_code == 401
    assert c.post("/acceso/sesion", json={"clave": auth.obtener_token()}, headers=MISMO).status_code == 200  # la correcta nunca se limita
    r = c.post("/acceso/sesion", json={"clave": "mala-nueva"}, headers=MISMO)
    assert r.status_code == 429  # una incorrecta NUEVA con el cubo vacio si
    n = int(r.headers["retry-after"])
    assert n >= 1
    assert r.json() == {"detail": f"Demasiados intentos. Espera {n} segundos."}
    otro = _cliente(client=("10.0.0.2", 50000))
    assert otro.post("/acceso/sesion", json={"clave": auth.obtener_token()}, headers=MISMO).status_code == 200


def test_la_misma_clave_mala_repetida_nunca_bloquea():
    c = _cliente()
    for _ in range(50):
        assert c.post("/acceso/sesion", json={"clave": "clave-vieja"}, headers=MISMO).status_code == 401
        assert c.get("/papelera", headers={"X-Forja-Token": "clave-vieja-del-agente"}).status_code == 401
    assert c.post("/acceso/sesion", json={"clave": auth.obtener_token()}, headers=MISMO).status_code == 200
    assert c.get("/papelera", headers={"X-Forja-Token": auth.obtener_token()}).status_code == 200


def test_limitador_del_agente_en_rest_y_mcp():
    c = _cliente()
    for i in range(5):
        assert c.post("/mcp", json={}, headers={"Authorization": f"Bearer mala-{i}"}).status_code == 401
    for i in range(5, 10):
        assert c.get("/papelera", headers={"X-Forja-Token": f"mala-{i}"}).status_code == 401
    assert c.get("/papelera", headers={"X-Forja-Token": auth.obtener_token()}).status_code == 200  # la correcta nunca se limita
    r = c.get("/papelera", headers={"X-Forja-Token": "mala-nueva"})
    assert r.status_code == 429 and int(r.headers["retry-after"]) >= 1
    r = c.post("/mcp", json={}, headers={"X-Forja-Token": "mala-nueva-2"})
    assert r.status_code == 429 and int(r.headers["retry-after"]) >= 1
    otro = _cliente(client=("10.0.0.3", 50000))
    assert otro.get("/papelera", headers={"X-Forja-Token": auth.obtener_token()}).status_code == 200


def _agotar_agente(c) -> None:
    for i in range(10):
        assert c.get("/papelera", headers={"X-Forja-Token": f"mala-{i}"}).status_code == 401


def test_clave_correcta_con_cubo_agente_agotado_en_rest():
    c = _cliente()
    _agotar_agente(c)
    assert c.get("/papelera", headers={"X-Forja-Token": auth.obtener_token()}).status_code == 200


def test_clave_correcta_con_cubo_agente_agotado_en_mcp():
    c = _cliente()
    _agotar_agente(c)
    for cab in ({"X-Forja-Token": auth.obtener_token()}, {"Authorization": f"Bearer {auth.obtener_token()}"}):
        r = c.post("/mcp", json={}, headers=cab)
        assert r.status_code not in (401, 429), r.status_code


def test_clave_correcta_con_cubo_de_acceso_agotado_abre_sesion():
    c = _cliente()
    for i in range(10):
        assert c.post("/acceso/sesion", json={"clave": f"mala-{i}"}, headers=MISMO).status_code == 401
    r = c.post("/acceso/sesion", json={"clave": auth.obtener_token()}, headers=MISMO)
    assert r.status_code == 200 and any(_RE_TOKEN.match(x) for x in _set_cookies(r))


def test_incorrecta_nueva_con_cubo_agotado_sigue_dando_429():
    c = _cliente()
    _agotar_agente(c)
    r = c.get("/papelera", headers={"X-Forja-Token": "otra-mala"})
    assert r.status_code == 429 and int(r.headers["retry-after"]) >= 1
    r = c.post("/mcp", json={}, headers={"Authorization": "Bearer otra-mala"})
    assert r.status_code == 429 and int(r.headers["retry-after"]) >= 1
    r = c.post("/acceso/sesion", json={"clave": "x"}, headers=MISMO)
    assert r.status_code == 401
    for i in range(10):
        c.post("/acceso/sesion", json={"clave": f"m{i}"}, headers=MISMO)
    assert c.post("/acceso/sesion", json={"clave": "otra-mala"}, headers=MISMO).status_code == 429


def test_clave_correcta_no_gasta_fichas():
    c = _cliente()
    for _ in range(100):
        assert c.get("/papelera", headers={"X-Forja-Token": auth.obtener_token()}).status_code == 200
        assert c.post("/acceso/sesion", json={"clave": auth.obtener_token()}, headers=MISMO).status_code == 200
    for i in range(10):
        assert c.get("/papelera", headers={"X-Forja-Token": f"mala-{i}"}).status_code == 401
        assert c.post("/acceso/sesion", json={"clave": f"mala-{i}"}, headers=MISMO).status_code == 401
    assert c.get("/papelera", headers={"X-Forja-Token": "mala-10"}).status_code == 429
    assert c.post("/acceso/sesion", json={"clave": "mala-10"}, headers=MISMO).status_code == 429


def test_sin_credencial_nunca_cuenta():
    c = _cliente()
    for _ in range(40):
        assert c.get("/papelera").status_code == 401
        assert c.post("/mcp", json={}).status_code == 401
    assert c.get("/papelera", headers={"X-Forja-Token": auth.obtener_token()}).status_code == 200


def test_la_sesion_no_la_bloquea_un_agente_con_clave_vieja():
    """Persona y agente comparten la IP de la pasarela de Docker."""
    _, token = _entrar()
    c = _cliente()
    for i in range(12):
        c.get("/papelera", headers={"X-Forja-Token": f"mala-{i}"})
    assert c.get("/papelera", headers={"X-Forja-Token": "mala-nueva"}).status_code == 429
    assert c.get("/papelera", headers=_con_cookie(token, **MISMO)).status_code == 200


def test_limitadores_separados_agente_y_acceso():
    c = _cliente()
    for i in range(10):
        c.get("/papelera", headers={"X-Forja-Token": f"mala-{i}"})
    assert c.post("/acceso/sesion", json={"clave": auth.obtener_token()}, headers=MISMO).status_code == 200


# --------------------------------------------------------------- rutas de /acceso

def test_estado():
    c = _cliente()
    e = c.get("/acceso/estado")
    assert e.status_code == 200
    assert e.json() == {"estado": "configurada", "clave_fija": True, "sesion": False, "dispositivo": None}
    assert e.headers["cache-control"] == "no-store"
    r, token = _entrar()
    e = c.get("/acceso/estado", headers=_con_cookie(token, **MISMO)).json()
    assert e["sesion"] is True and e["dispositivo"] == r.json()["dispositivo"]
    # cookie valida desde otro sitio: no cuenta como sesion, y no se borra
    e2 = c.get("/acceso/estado", headers=_con_cookie(token, **{"Sec-Fetch-Site": "cross-site"}))
    assert e2.json()["sesion"] is False and not _set_cookies(e2)
    # cookie que no existe: se borra
    e3 = c.get("/acceso/estado", headers=_con_cookie("A" * 43, **MISMO))
    assert e3.json()["sesion"] is False
    assert "forja_sesion=; Max-Age=0; Path=/; HttpOnly; SameSite=Strict" in _set_cookies(e3)


def test_estado_con_secreto_no_es_clave_fija(monkeypatch, tmp_path):
    secreto = tmp_path / "forja_token"
    secreto.write_text(CLAVE_FALSA)
    monkeypatch.setattr(auth, "SECRET_FILE", secreto)
    assert _cliente().get("/acceso/estado").json()["clave_fija"] is False
    r, token = _entrar(CLAVE_FALSA)
    assert r.status_code == 200 and token


def test_cerrar_sesion_es_idempotente_y_borra_la_cookie():
    _, token = _entrar()
    c = _cliente()
    for _ in range(2):
        r = c.delete("/acceso/sesion", headers=_con_cookie(token, **MISMO))
        assert r.status_code == 204
        assert "forja_sesion=; Max-Age=0; Path=/; HttpOnly; SameSite=Strict" in _set_cookies(r)
    assert c.get("/papelera", headers=_con_cookie(token, **MISMO)).status_code == 401
    assert c.delete("/acceso/sesion", headers=MISMO).status_code == 204
    assert c.delete("/acceso/sesion", headers={"Sec-Fetch-Site": "cross-site"}).status_code == 403


def test_cerrar_sesion_ajena_no_cierra_nada():
    _, token = _entrar()
    r = _cliente().delete("/acceso/sesion", headers=_con_cookie(token, **{"Sec-Fetch-Site": "same-site"}))
    assert r.status_code == 403
    assert _cliente().get("/papelera", headers=_con_cookie(token, **MISMO)).status_code == 200


def test_listar_dispositivos():
    _, t1 = _entrar(**{"User-Agent": "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0"})
    _, t2 = _entrar()
    c = _cliente()
    r = c.get("/acceso/dispositivos", headers=_con_cookie(t1, **MISMO))
    assert r.status_code == 200 and r.headers["cache-control"] == "no-store"
    lista = r.json()["dispositivos"]
    assert len(lista) == 2
    for d in lista:
        assert set(d) == {"id", "nombre", "origen", "creada", "ultimo_uso", "actual"}
        assert d["origen"] == "clave"
        assert re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", d["creada"])
        assert re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", d["ultimo_uso"])
    assert [d["actual"] for d in lista].count(True) == 1
    assert next(d for d in lista if d["actual"])["nombre"] == "Firefox · Linux"
    assert t1 not in r.text and t2 not in r.text
    assert hashlib.sha256(t1.encode()).hexdigest() not in r.text
    # con la clave del agente: ninguno es el actual
    r = c.get("/acceso/dispositivos", headers={"X-Forja-Token": auth.obtener_token()})
    assert [d["actual"] for d in r.json()["dispositivos"]] == [False, False]
    assert c.get("/acceso/dispositivos").status_code == 401


def test_cerrar_un_dispositivo():
    r1, t1 = _entrar()
    r2, t2 = _entrar()
    c = _cliente()
    id2 = r2.json()["dispositivo"]["id"]
    r = c.delete(f"/acceso/dispositivos/{id2}", headers=_con_cookie(t1, **MISMO))
    assert r.status_code == 204
    assert not [x for x in _set_cookies(r) if x.startswith("forja_sesion=")]
    assert c.get("/papelera", headers=_con_cookie(t2, **MISMO)).status_code == 401
    assert c.get("/papelera", headers=_con_cookie(t1, **MISMO)).status_code == 200
    r = c.delete(f"/acceso/dispositivos/{id2}", headers=_con_cookie(t1, **MISMO))
    assert r.status_code == 404 and r.json() == {"detail": "Ese navegador ya no tiene sesión."}
    r = c.delete("/acceso/dispositivos/" + "z" * 300, headers=_con_cookie(t1, **MISMO))
    assert r.status_code == 404 and "z" * 20 not in r.text
    # el propio: tambien borra la cookie
    id1 = r1.json()["dispositivo"]["id"]
    r = c.delete(f"/acceso/dispositivos/{id1}", headers=_con_cookie(t1, **MISMO))
    assert r.status_code == 204
    assert "forja_sesion=; Max-Age=0; Path=/; HttpOnly; SameSite=Strict" in _set_cookies(r)
    # con la clave del agente tambien se puede
    _, t3 = _entrar()
    id3 = c.get("/acceso/dispositivos", headers=_con_cookie(t3, **MISMO)).json()["dispositivos"][0]["id"]
    assert c.delete(f"/acceso/dispositivos/{id3}", headers={"X-Forja-Token": auth.obtener_token()}).status_code == 204
    # cookie desde otro sitio: 401
    _, t4 = _entrar()
    id4 = c.get("/acceso/dispositivos", headers=_con_cookie(t4, **MISMO)).json()["dispositivos"][0]["id"]
    assert c.delete(f"/acceso/dispositivos/{id4}", headers=_con_cookie(t4, **{"Sec-Fetch-Site": "same-site"})).status_code == 401


def test_cerrar_todas():
    _, t1 = _entrar()
    _, t2 = _entrar()
    _, t3 = _entrar()
    c = _cliente()
    r = c.post("/acceso/dispositivos/cerrar-todas", json={"incluida_esta": False}, headers=_con_cookie(t1, **MISMO))
    assert r.status_code == 200 and r.json() == {"cerradas": 2}
    assert not [x for x in _set_cookies(r) if x.startswith("forja_sesion=")]
    assert c.get("/papelera", headers=_con_cookie(t1, **MISMO)).status_code == 200
    for t in (t2, t3):
        assert c.get("/papelera", headers=_con_cookie(t, **MISMO)).status_code == 401
    r = c.post("/acceso/dispositivos/cerrar-todas", json={"incluida_esta": True}, headers=_con_cookie(t1, **MISMO))
    assert r.status_code == 200 and r.json() == {"cerradas": 1}
    assert "forja_sesion=; Max-Age=0; Path=/; HttpOnly; SameSite=Strict" in _set_cookies(r)
    assert c.get("/papelera", headers=_con_cookie(t1, **MISMO)).status_code == 401


def test_cerrar_todas_exige_sesion_del_mismo_origen():
    _, t1 = _entrar()
    c = _cliente()
    clave = {"X-Forja-Token": auth.obtener_token()}
    r = c.post("/acceso/dispositivos/cerrar-todas", json={"incluida_esta": True}, headers=clave)
    assert r.status_code == 401  # la clave del agente no cierra los navegadores
    r = c.post("/acceso/dispositivos/cerrar-todas", json={"incluida_esta": True}, headers=_con_cookie(t1, **{"Sec-Fetch-Site": "same-site"}))
    assert r.status_code == 401
    r = c.post("/acceso/dispositivos/cerrar-todas", content="x", headers=_con_cookie(t1, **MISMO, **{"Content-Type": "text/plain"}))
    assert r.status_code == 415
    r = c.post("/acceso/dispositivos/cerrar-todas", json={"incluida_esta": "si"}, headers=_con_cookie(t1, **MISMO))
    assert r.status_code == 400
    assert c.get("/papelera", headers=_con_cookie(t1, **MISMO)).status_code == 200


def test_acceso_no_crea_pasos_de_historial():
    import ramas

    llamadas = []
    original = ramas.registrar_pendientes
    ramas.registrar_pendientes = lambda lote: llamadas.append(lote)
    try:
        _, token = _entrar()
        c = _cliente()
        c.get("/acceso/dispositivos", headers=_con_cookie(token, **MISMO))
        c.post("/acceso/dispositivos/cerrar-todas", json={"incluida_esta": True}, headers=_con_cookie(token, **MISMO))
        c.delete("/acceso/sesion", headers=MISMO)
    finally:
        ramas.registrar_pendientes = original
    assert llamadas == []
    fuente = Path(acceso.__file__).read_text() + Path(sesiones.__file__).read_text()
    assert "versioning" not in fuente and "import ramas" not in fuente


def test_las_respuestas_de_acceso_no_llevan_la_cookie_en_el_cuerpo():
    r, token = _entrar()
    assert token not in r.text
    assert os.environ["FORJA_TOKEN"] not in r.text
