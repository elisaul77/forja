"""ADR 0042 (fase P4): rotar la clave desde el visor y gestionar navegadores.

Solo rutas temporales (`tmp_path`) y claves inventadas: ningun test lee el
secreto real, y ninguno escribe el `SECRET_FILE` del conftest (tendria prioridad
sobre `FORJA_TOKEN` para el resto del worker). Los mensajes de las aserciones
nunca llevan una clave ni una cookie.
"""
from __future__ import annotations

import os
import re
import stat
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import auth
import clave
import errores_cliente
import sesiones
from main import app

MISMO = {"Sec-Fetch-Site": "same-origin"}
RUTA = "/acceso/clave/rotar"
VIEJA = "clave-vieja-de-prueba-0123456789-abcdef"  # nunca la real
TEXTO_401 = "token requerido"
TEXTO_403 = "La clave solo se rota desde el visor, con una sesión abierta."
TEXTO_400 = "Solicitud no válida."
TEXTO_CONFIRMAR = "Confirma la rotación."
TEXTO_FIJA = "La clave la fija FORJA_TOKEN en la configuración del contenedor; cámbiala allí."
TEXTO_SIN = "Forja aún no está configurada."
TEXTO_500 = "No se pudo guardar la clave nueva. La clave anterior sigue valiendo."
RE_CLAVE = re.compile(r"[A-Za-z0-9_-]{43}")
_ACCEPT = "application/json, text/event-stream"


@pytest.fixture(autouse=True)
def _aislar(monkeypatch, tmp_path):
    secreto_conftest = Path(os.environ["FORJA_SECRET_FILE"])
    monkeypatch.delenv("FORJA_TOKEN", raising=False)
    monkeypatch.setattr(auth, "SECRET_FILE", tmp_path / "secretos" / "forja_token")
    monkeypatch.setattr(auth, "TOKEN_FILE", tmp_path / "legado")
    monkeypatch.setenv("FORJA_SESIONES_FILE", str(tmp_path / "sesiones.json"))
    sesiones.usar_almacen(tmp_path / "sesiones.json")
    auth.limitador_agente.reiniciar()
    auth.limitador_acceso.reiniciar()
    clave.reiniciar()
    yield
    clave.reiniciar()
    auth.limitador_agente.reiniciar()
    auth.limitador_acceso.reiniciar()
    sesiones.usar_almacen(None)
    assert not secreto_conftest.exists(), "se escribio el SECRET_FILE del conftest"


def _poner_clave(valor: str = VIEJA) -> None:
    clave.publicar(valor)


def _sesion(nombre: str = "Prueba") -> tuple[str, str]:
    """(cookie, id) creados directamente en el almacen."""
    token, registro = sesiones.almacen().crear(nombre, "clave")
    return token, registro["id"]


def _cab(token: str | None = None, **extra) -> dict[str, str]:
    cab = dict(extra)
    if token:
        cab["Cookie"] = f"{sesiones.COOKIE}={token}"
    return cab


def _rotar(c: TestClient, token: str | None, cuerpo=None, **cab):
    return c.post(RUTA, json={"confirmar": True} if cuerpo is None else cuerpo, headers=_cab(token, **{**MISMO, **cab}))


def _sin_no_store(r) -> bool:
    return r.headers.get("cache-control") != "no-store" or r.headers.get("pragma") != "no-cache"


def _firma(ruta: Path) -> tuple[int, int, int]:
    s = ruta.stat()
    return s.st_ino, s.st_mtime_ns, s.st_size


def test_rotar_ok():
    _poner_clave()
    token, _ = _sesion()
    r = _rotar(TestClient(app), token)
    assert r.status_code == 200
    cuerpo = r.json()
    assert set(cuerpo) == {"clave", "comando_registro", "comando_quitar", "url_mcp"}
    nueva = cuerpo["clave"]
    assert RE_CLAVE.fullmatch(nueva) and nueva != VIEJA
    assert "forja-http" in cuerpo["comando_registro"] and cuerpo["url_mcp"] in cuerpo["comando_registro"]
    assert nueva in cuerpo["comando_registro"]
    assert cuerpo["comando_quitar"] == "claude mcp remove forja-http"
    assert cuerpo["url_mcp"].endswith("/mcp")
    assert stat.S_IMODE(auth.SECRET_FILE.stat().st_mode) == 0o400
    assert auth.obtener_token() == nueva
    assert "set-cookie" not in r.headers
    assert [p.name for p in auth.SECRET_FILE.parent.iterdir()] == ["forja_token"]


def test_rotada_al_instante():
    _poner_clave()
    token, _ = _sesion()
    with TestClient(app) as c:
        nueva = _rotar(c, token).json()["clave"]
        assert c.get("/acceso/dispositivos", headers={"X-Forja-Token": VIEJA}).status_code == 401
        assert c.get("/acceso/dispositivos", headers={"X-Forja-Token": nueva}).status_code == 200
        peticion = {"jsonrpc": "2.0", "id": 1, "method": "tools/list"}
        assert c.post("/mcp", json=peticion, headers={"X-Forja-Token": VIEJA, "Accept": _ACCEPT}).status_code == 401
        assert c.post("/mcp", json=peticion, headers={"X-Forja-Token": nueva, "Accept": _ACCEPT}).status_code != 401


def test_rotar_mantiene_sesiones():
    _poner_clave()
    a, _ = _sesion("A")
    b, _ = _sesion("B")
    c = TestClient(app)
    assert _rotar(c, a).status_code == 200
    for t in (a, b):
        r = c.get("/acceso/dispositivos", headers=_cab(t, **MISMO))
        assert r.status_code == 200 and len(r.json()["dispositivos"]) == 2


def test_revocar_no_toca_la_clave():
    _poner_clave()
    a, _ = _sesion("A")
    b, id_b = _sesion("B")
    c3, _ = _sesion("C")
    antes = _firma(auth.SECRET_FILE)
    c = TestClient(app)
    assert c.delete(f"/acceso/dispositivos/{id_b}", headers=_cab(a, **MISMO)).status_code == 204
    assert c.get("/acceso/dispositivos", headers=_cab(b, **MISMO)).status_code == 401
    r = c.post("/acceso/dispositivos/cerrar-todas", json={"incluida_esta": False}, headers=_cab(a, **MISMO))
    assert r.status_code == 200 and r.json() == {"cerradas": 1}
    assert c.get("/acceso/dispositivos", headers=_cab(c3, **MISMO)).status_code == 401
    assert _firma(auth.SECRET_FILE) == antes
    assert auth.obtener_token() == VIEJA


def test_rotar_solo_con_clave_403():
    _poner_clave()
    antes = _firma(auth.SECRET_FILE)
    c = TestClient(app)
    r = c.post(RUTA, json={"confirmar": True}, headers={**MISMO, "X-Forja-Token": VIEJA})
    assert r.status_code == 403 and r.json() == {"detail": TEXTO_403}
    for _ in range(25):  # un valor incorrecto tampoco gasta el limitador del agente
        r = c.post(RUTA, json={"confirmar": True}, headers={**MISMO, "X-Forja-Token": "otra-" + "x" * 30})
        assert r.status_code == 403
    assert auth.limitador_agente.espera("testclient") is None
    r = c.post(RUTA, json={"confirmar": True}, headers=MISMO)
    assert r.status_code == 401 and r.json() == {"detail": TEXTO_401}
    assert _firma(auth.SECRET_FILE) == antes


@pytest.mark.parametrize("cab", [
    {"Sec-Fetch-Site": "same-site"},
    {"Sec-Fetch-Site": "cross-site"},
    {"Origin": "http://evil.example"},
    {},
])
def test_rotar_origen(cab):
    _poner_clave()
    token, _ = _sesion()
    antes = _firma(auth.SECRET_FILE)
    r = TestClient(app).post(RUTA, json={"confirmar": True}, headers=_cab(token, **cab))
    assert r.status_code == 401 and r.json() == {"detail": TEXTO_401}
    assert _firma(auth.SECRET_FILE) == antes


def test_rotar_origen_host_malo_403():
    _poner_clave()
    token, _ = _sesion()
    r = TestClient(app, base_url="http://evil.example").post(RUTA, json={"confirmar": True}, headers=_cab(token, **MISMO))
    assert r.status_code == 403
    assert auth.obtener_token() == VIEJA


def test_rotar_clave_fija(monkeypatch):
    token, _ = _sesion()
    monkeypatch.setenv("FORJA_TOKEN", VIEJA)
    c = TestClient(app)
    r = _rotar(c, token)
    assert r.status_code == 409 and r.json() == {"detail": TEXTO_FIJA}
    assert auth.fuente_clave() == "entorno" and not auth.SECRET_FILE.exists()
    assert c.get("/acceso/estado", headers=_cab(token, **MISMO)).json()["clave_fija"] is True


def test_rotar_sin_configurar():
    token, _ = _sesion()  # sesion sin clave: la clave se borro a mano
    r = _rotar(TestClient(app), token)
    assert r.status_code == 409 and r.json() == {"detail": TEXTO_SIN}
    assert auth.fuente_clave() is None


def test_rotar_legado():
    auth.TOKEN_FILE.write_text(VIEJA)
    token, _ = _sesion()
    assert auth.fuente_clave() == "legado"
    r = _rotar(TestClient(app), token)
    assert r.status_code == 200
    assert auth.fuente_clave() == "secreto" and auth.obtener_token() == r.json()["clave"]
    assert not auth.TOKEN_FILE.exists()


@pytest.mark.parametrize("cuerpo", [{}, {"confirmar": "true"}, {"confirmar": 1}, {"confirmar": False}, {"confirmar": None}])
def test_rotar_confirmacion(cuerpo):
    _poner_clave()
    token, _ = _sesion()
    r = _rotar(TestClient(app), token, cuerpo)
    assert r.status_code == 400 and r.json() == {"detail": TEXTO_CONFIRMAR}
    assert auth.obtener_token() == VIEJA


def test_rotar_confirmacion_forma():
    _poner_clave()
    token, _ = _sesion()
    c = TestClient(app)
    r = c.post(RUTA, content=b"{}", headers=_cab(token, **MISMO, **{"Content-Type": "text/plain"}))
    assert r.status_code == 415
    r = c.post(RUTA, content=b"{" + b" " * 4000 + b"}", headers=_cab(token, **MISMO, **{"Content-Type": "application/json"}))
    assert r.status_code == 400 and r.json() == {"detail": TEXTO_400}
    r = c.post(RUTA, content=b"[1]", headers=_cab(token, **MISMO, **{"Content-Type": "application/json"}))
    assert r.status_code == 400 and r.json() == {"detail": TEXTO_400}
    assert auth.obtener_token() == VIEJA


class _Reloj:
    def __init__(self) -> None:
        self.t = 1000.0

    def __call__(self) -> float:
        return self.t


def test_rotar_limite(monkeypatch):
    reloj = _Reloj()
    monkeypatch.setattr(clave, "_reloj", reloj)
    _poner_clave()
    a, _ = _sesion("A")
    b, _ = _sesion("B")
    c = TestClient(app)
    # un 400 y un 409 no cobran
    assert _rotar(c, a, {}).status_code == 400
    for _ in range(5):
        assert _rotar(c, a).status_code == 200
    r = _rotar(c, a)
    assert r.status_code == 429 and int(r.headers["retry-after"]) >= 1
    assert "Demasiados intentos. Espera" in r.json()["detail"]
    for _ in range(5):  # la otra sesion tiene su propio cupo, hasta el tope global de 10
        assert _rotar(c, b).status_code == 200
    r = _rotar(c, b)
    assert r.status_code == 429 and int(r.headers["retry-after"]) >= 1
    nueva = auth.obtener_token()
    reloj.t += 3600
    r = _rotar(c, a)
    assert r.status_code == 200 and r.json()["clave"] != nueva


def test_rotar_limite_global_con_otra_sesion(monkeypatch):
    monkeypatch.setattr(clave, "_reloj", _Reloj())
    _poner_clave()
    c = TestClient(app)
    for i in range(10):
        token, _ = _sesion(f"S{i}")
        assert _rotar(c, token).status_code == 200
    token, _ = _sesion("extra")
    assert _rotar(c, token).status_code == 429


def test_rotar_concurrente():
    _poner_clave()
    token, _ = _sesion()
    c = TestClient(app)
    vistas: list[str | None] = []
    parar = threading.Event()

    def lector():
        while not parar.is_set():
            vistas.append(auth.obtener_token())

    hilo = threading.Thread(target=lector)
    hilo.start()
    try:
        with ThreadPoolExecutor(max_workers=5) as ex:
            resp = list(ex.map(lambda _: _rotar(c, token), range(5)))
    finally:
        parar.set()
        hilo.join()
    assert [r.status_code for r in resp] == [200] * 5
    claves = [r.json()["clave"] for r in resp]
    assert len(set(claves)) == 5
    assert auth.obtener_token() in claves
    assert vistas and all(v and (v == VIEJA or v in claves) for v in vistas)
    assert [p.name for p in auth.SECRET_FILE.parent.iterdir()] == ["forja_token"]


def test_rotar_falla_de_escritura(monkeypatch):
    _poner_clave()
    token, _ = _sesion()
    c = TestClient(app)

    def roto(*a, **k):
        raise OSError("disco de solo lectura")

    with monkeypatch.context() as m:
        m.setattr(os, "replace", roto)
        r = _rotar(c, token)
    assert r.status_code == 500 and r.json() == {"detail": TEXTO_500}
    assert auth.obtener_token() == VIEJA
    assert [p.name for p in auth.SECRET_FILE.parent.iterdir()] == ["forja_token"]
    assert _rotar(c, token).status_code == 200  # no cobro el intento fallido


def test_rotar_sustituye_un_archivo_0400_en_un_directorio_0700():
    """Reproduce el modo del volumen real: directorio 0700, clave 0400."""
    _poner_clave()
    auth.SECRET_FILE.parent.chmod(0o700)
    assert stat.S_IMODE(auth.SECRET_FILE.stat().st_mode) == 0o400
    inodo = auth.SECRET_FILE.stat().st_ino
    nueva = clave.rotar("s_0000000000000000")
    assert auth.obtener_token() == nueva
    assert stat.S_IMODE(auth.SECRET_FILE.stat().st_mode) == 0o400
    assert auth.SECRET_FILE.stat().st_ino != inodo


def test_rotar_sin_fugas(caplog, capsys):
    _poner_clave()
    token, id_ = _sesion()
    caplog.set_level("DEBUG")
    c = TestClient(app)
    r = _rotar(c, token)
    nueva = r.json()["clave"]
    assert r.headers["cache-control"] == "no-store" and r.headers["pragma"] == "no-cache"
    salida = capsys.readouterr()
    assert f"[acceso] clave rotada (dispositivo {id_})" in salida.err
    texto = salida.out + salida.err + caplog.text
    for secreto in (nueva, VIEJA, token):
        assert secreto not in texto
    assert nueva not in errores_cliente._limpio(f"fallo con {nueva} dentro", 500)
    vieja43 = "v" * 43
    assert vieja43 not in errores_cliente._limpio(f"fallo con {vieja43}", 500)
    for g in (c.get("/acceso/estado", headers=_cab(token, **MISMO)), c.get("/acceso/dispositivos", headers=_cab(token, **MISMO))):
        assert nueva not in g.text and token not in g.text


def test_rotar_fallo_no_registra_la_clave(monkeypatch, caplog, capsys):
    _poner_clave()
    token, _ = _sesion()

    def roto(*a, **k):
        raise OSError("fallo")

    with monkeypatch.context() as m:
        m.setattr(os, "replace", roto)
        _rotar(TestClient(app), token)
    salida = capsys.readouterr()
    assert VIEJA not in salida.err + caplog.text and "OSError" in salida.err


def test_no_store():
    _poner_clave()
    token, _ = _sesion()
    c = TestClient(app)
    respuestas = [
        _rotar(c, token),
        _rotar(c, token, {}),
        c.post(RUTA, content=b"x", headers=_cab(token, **MISMO, **{"Content-Type": "text/plain"})),
        c.post(RUTA, json={"confirmar": True}, headers=MISMO),
        c.post(RUTA, json={"confirmar": True}, headers={**MISMO, "X-Forja-Token": VIEJA}),
        c.post(RUTA, json={"confirmar": True}, headers=_cab("A" * 43, **MISMO)),
        TestClient(app, base_url="http://evil.example").post(RUTA, json={"confirmar": True}, headers=_cab(token, **MISMO)),
        c.post("/acceso/sesion", json={"clave": "x"}, headers={"Sec-Fetch-Site": "cross-site"}),
        c.post("/acceso/sesion", json={"clave": "x"}, headers={"Origin": "http://evil.example"}),
        c.delete("/acceso/sesion", headers={"Sec-Fetch-Site": "cross-site"}),
    ]
    assert [r.status_code for r in respuestas][:1] == [200]
    assert [r.status_code for r in respuestas[7:]] == [403, 403, 403]
    assert [i for i, r in enumerate(respuestas) if _sin_no_store(r)] == []


def test_no_store_clave_fija_y_limite(monkeypatch):
    token, _ = _sesion()
    monkeypatch.setenv("FORJA_TOKEN", VIEJA)
    r = _rotar(TestClient(app), token)
    assert r.status_code == 409 and not _sin_no_store(r)


def test_no_store_429_rotar(monkeypatch):
    monkeypatch.setattr(clave, "_reloj", _Reloj())
    _poner_clave()
    token, _ = _sesion()
    c = TestClient(app)
    for _ in range(5):
        assert _rotar(c, token).status_code == 200
    r = _rotar(c, token)
    assert r.status_code == 429 and not _sin_no_store(r)


def test_no_store_500_rotar(monkeypatch):
    _poner_clave()
    token, _ = _sesion()

    def roto(*a, **k):
        raise OSError("disco de solo lectura")

    with monkeypatch.context() as m:
        m.setattr(os, "replace", roto)
        r = _rotar(TestClient(app), token)
    assert r.status_code == 500 and not _sin_no_store(r)


def test_lista_sin_datos_personales():
    _poner_clave()
    token, _ = _sesion()
    _sesion("Otro")
    r = TestClient(app).get("/acceso/dispositivos", headers=_cab(token, **MISMO))
    assert r.status_code == 200
    for d in r.json()["dispositivos"]:
        assert set(d) == {"id", "nombre", "origen", "creada", "ultimo_uso", "actual"}
    texto = r.text.lower()
    for prohibido in ('"ip"', "huella", "agente", "user-agent", token.lower()):
        assert prohibido not in texto
