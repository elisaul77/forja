"""ADR 0040: las rutas abiertas que modifican solo aceptan la pagina de Forja.

El cliente hermetico usa ``Host: localhost`` (no ``testserver``): el filtro de
Host se prueba tal cual en produccion, sin atajo. Las demas suites que usan
``testserver`` lo declaran con ``FORJA_NOMBRES`` (ver tests/conftest.py).
"""
from __future__ import annotations

import io
import json

import pytest
from fastapi.routing import iter_route_contexts
from fastapi.testclient import TestClient
from starlette.requests import Request

import origen
from kernel import b123d_kernel, mesh
from main import app

TEXTO_ORIGEN = "Esta acción solo se acepta desde la página de Forja."
TEXTO_HOST = (
    "Forja no reconoce el nombre de equipo de esta dirección. "
    "Entra por la IP del equipo o añade el nombre a FORJA_NOMBRES."
)

client = TestClient(app, base_url="http://localhost")


@pytest.fixture(autouse=True)
def _entorno(monkeypatch):
    monkeypatch.delenv("FORJA_NOMBRES", raising=False)
    monkeypatch.delenv("FORJA_PUBLIC_URL", raising=False)


def _stl() -> bytes:
    return mesh.to_stl_bytes(mesh.tessellate_to_trimesh(b123d_kernel.make_box(10, 10, 10), tolerance=0.05))


def _subir(headers=None):
    return client.post("/documentos", files={"file": ("cubo_origen.stl", io.BytesIO(_stl()), "application/sla")}, headers=headers or {})


def _doc() -> str:
    r = _subir()
    assert r.status_code == 200, r.text
    return r.json()["id"]


_NOTA = {"comentario": "x", "referencia": {"tipo": "punto", "punto": [1.0, 2.0, 3.0]}}
_TRAZO = {"tipo": "libre", "puntos": [[0, 0, 0], [1, 0, 0], [2, 0, 0]], "plano_origen": [0, 0, 0], "plano_normal": [0, 0, 1]}
_PRES = {"documento_id": None, "pieza": None, "panel": None, "camara": None}


def _llamadas(doc: str):
    """Las 10 parejas ruta/metodo cubiertas: (nombre, funcion(cabeceras)->respuesta)."""
    def f(metodo, ruta, **kw):
        return lambda h: client.request(metodo, ruta, headers=h, **kw)
    return [
        ("documentos", lambda h: _subir(h)),
        ("nota-post", f("POST", f"/documentos/{doc}/notas", json=_NOTA)),
        ("nota-del", f("DELETE", f"/documentos/{doc}/notas/n0")),
        ("nota-patch", f("PATCH", f"/documentos/{doc}/notas/n0", json={"visible": False})),
        ("trazo-post", f("POST", f"/documentos/{doc}/trazos", json=_TRAZO)),
        ("trazo-del", f("DELETE", f"/documentos/{doc}/trazos/t0")),
        ("trazo-patch", f("PATCH", f"/documentos/{doc}/trazos/t0", json={"visible": False})),
        ("intent", f("POST", f"/documentos/{doc}/design/intents", json={"text": "hola"})),
        ("intent-user", f("POST", f"/documentos/{doc}/design/intents/i0/user", json={"action": "x"})),
        ("presencia", f("POST", "/agente/presencia", json=_PRES)),
        ("errores", f("POST", "/cliente/errores", content=json.dumps({"tipo": "error", "mensaje": "m"}), )),
    ]


def _nombres():
    return [n for n, _ in _llamadas("x")]


@pytest.fixture(scope="module")
def doc_id():
    return _doc()


def _rechazada(r):
    return r.status_code == 403 and r.json() == {"detail": TEXTO_ORIGEN}


def _json(h=None):
    return {"Content-Type": "application/json", **(h or {})}


@pytest.mark.parametrize("idx", range(11))
@pytest.mark.parametrize("cab,esperado", [
    ({"Sec-Fetch-Site": "cross-site"}, False),
    ({"Sec-Fetch-Site": "same-site"}, False),
    ({"Sec-Fetch-Site": "none"}, False),
    ({"Sec-Fetch-Site": "raro"}, False),
    ({"Sec-Fetch-Site": ""}, False),
    ({"Origin": "http://evil.example"}, False),
    ({"Origin": "http://localhost:9999"}, False),
    ({"Origin": "null"}, False),
    # same-origin gana aunque el Origin no coincida: Sec-Fetch-Site lo pone el navegador
    ({"Sec-Fetch-Site": "same-origin"}, True),
    ({"Origin": "http://localhost"}, True),
    ({"Origin": "https://LOCALHOST:443"}, True),  # 80/443 se normalizan
    ({}, True),
])
def test_tabla_cabeceras_por_ruta(doc_id, idx, cab, esperado):
    nombre, llamar = _llamadas(doc_id)[idx]
    r = llamar(_json(cab) if nombre not in ("documentos",) else cab)
    if esperado:
        assert r.status_code != 403, (nombre, r.status_code, r.text)
    else:
        assert _rechazada(r), (nombre, r.status_code, r.text)


def test_origen_igual_al_host_con_puerto_y_sin_esquema():
    for host, origin in [
        ("localhost:8710", "http://localhost:8710"),
        ("192.168.1.80:8711", "https://192.168.1.80:8711"),
        ("[::1]:8710", "http://[::1]:8710"),
        ("forja.lan:443", "https://forja.lan"),
        ("forja.lan", "https://FORJA.lan:443"),
        ("localhost", "http://localhost:80"),
        ("LocalHost.:8710", "http://localhost:8710"),
    ]:
        assert origen.motivo_rechazo(host, None, origin) is None, (host, origin)
    for host, origin in [
        ("localhost:8710", "http://localhost:8711"),
        ("localhost:8710", "http://127.0.0.1:8710"),
        ("localhost:8710", "http://localhost:8710/ruta"),
        ("localhost:8710", "http://u@localhost:8710"),
        ("localhost:8710", "localhost:8710"),
        ("localhost:8710", ""),
        ("localhost:8710", "null"),
        ("localhost:8710", "http://localhost:8710."+"x"),
    ]:
        assert origen.motivo_rechazo(host, None, origin) == TEXTO_ORIGEN, (host, origin)


@pytest.mark.parametrize("host", [
    "localhost", "localhost:8710", "LOCALHOST", "localhost.", "localhost.:8710",
    "127.0.0.1", "127.0.0.1:8710", "192.168.1.80:8711", "10.0.0.5",
    "[::1]", "[::1]:8710", "[fe80::1]:8710", "[2001:DB8::1]:8711",
    "forja.lan", "forja.lan:8711", "FORJA.LAN", "forja.lan.",
])
def test_hosts_aceptados(host):
    assert origen.motivo_rechazo(host, None, None) is None


@pytest.mark.parametrize("host", [
    "evil.example", "evil.example:8710", "localhost.evil.example", "forja.lan.evil.example",
    "xlocalhost", "", "   ", "localhost:abc", "localhost:99999999", "a b", "localhost@evil.example",
    "evil.example#localhost", "[::1", "::1", "0x7f.1", "localhost,evil.example", "testserver",
    "127.0.0.1.evil.example", "1.2.3.4.5",
])
def test_hosts_rechazados_sin_repetir_el_nombre(host):
    for sfs in (None, "same-origin"):
        t = origen.motivo_rechazo(host, sfs, None)
        assert t == TEXTO_HOST
        assert host.strip() == "" or host not in t


def test_salto_de_linea_final_se_rechaza():
    assert origen.motivo_rechazo("localhost\n", None, None) == TEXTO_HOST
    assert origen.motivo_rechazo("localhost:8710\n", "same-origin", None) == TEXTO_HOST
    assert origen.motivo_rechazo("localhost:8710", None, "http://localhost:8710\n") == TEXTO_ORIGEN


def test_host_ausente_rechazado():
    assert origen.motivo_rechazo(None, None, None) == TEXTO_HOST


def test_host_repetido_rechazado(doc_id):
    # dos cabeceras Host: ambiguedad clasica de rebinding/smuggling
    scope = {"type": "http", "method": "POST", "path": "/x", "headers": [(b"host", b"localhost"), (b"host", b"evil.example")], "query_string": b""}
    assert origen.motivo_rechazo_peticion(Request(scope)) == TEXTO_HOST


def test_host_via_http_rechaza_y_no_escribe(doc_id):
    antes = client.get(f"/documentos/{doc_id}/notas").json()
    for host in ("evil.example:8710", "evil.example"):
        r = client.post(f"/documentos/{doc_id}/notas", json=_NOTA, headers={"Host": host, "Sec-Fetch-Site": "same-origin"})
        assert r.status_code == 403 and r.json() == {"detail": TEXTO_HOST}
        assert host not in r.text
    assert client.get(f"/documentos/{doc_id}/notas").json() == antes


def test_nada_se_escribe_si_se_rechaza(doc_id):
    n_docs = len(client.get("/documentos").json())
    antes = client.get(f"/documentos/{doc_id}/notas").json()
    assert _rechazada(_subir({"Sec-Fetch-Site": "cross-site"}))
    assert _rechazada(client.post(f"/documentos/{doc_id}/notas", json=_NOTA, headers={"Origin": "http://evil.example"}))
    assert _rechazada(client.post(f"/documentos/{doc_id}/trazos", json=_TRAZO, headers={"Sec-Fetch-Site": "same-site"}))
    assert _rechazada(client.post(f"/documentos/{doc_id}/design/intents", json={"text": "hola"}, headers={"Origin": "null"}))
    assert len(client.get("/documentos").json()) == n_docs
    assert client.get(f"/documentos/{doc_id}/notas").json() == antes
    # y con la cabecera del visor, la misma peticion si escribe
    r = client.post(f"/documentos/{doc_id}/notas", json=_NOTA, headers={"Sec-Fetch-Site": "same-origin", "Origin": "http://localhost"})
    assert r.status_code == 200, r.text


def test_subida_ajena_nunca_escribe(doc_id):
    # El cuerpo multipart lo analiza FastAPI antes que la dependencia (ver ADR 0040):
    # un cuerpo roto da 400 y uno valido 403; en ningun caso se crea un documento.
    n = len(client.get("/documentos").json())
    r = client.post("/documentos", content=b"no-multipart", headers={"Content-Type": "multipart/form-data; boundary=x", "Origin": "http://evil.example"})
    assert r.status_code in (400, 403)
    assert len(client.get("/documentos").json()) == n


def test_subida_same_origin_y_curl():
    assert _subir({"Sec-Fetch-Site": "same-origin"}).status_code == 200
    assert _subir().status_code == 200  # curl / fetch de Node: sin Origin ni Sec-Fetch-Site


def test_forja_nombres_y_public_url(monkeypatch):
    assert origen.motivo_rechazo("equipo.casa:8710", None, None) == TEXTO_HOST
    monkeypatch.setenv("FORJA_NOMBRES", " equipo.casa , Otro.Casa.,,")
    assert origen.motivo_rechazo("equipo.casa:8710", None, None) is None
    assert origen.motivo_rechazo("OTRO.casa", None, None) is None
    assert origen.motivo_rechazo("tercero.casa", None, None) == TEXTO_HOST
    monkeypatch.setenv("FORJA_PUBLIC_URL", "https://forja.mi-casa.net:9000")
    assert origen.motivo_rechazo("forja.mi-casa.net:8711", None, None) is None
    monkeypatch.setenv("FORJA_PUBLIC_URL", "no es una url")
    assert origen.motivo_rechazo("forja.mi-casa.net", None, None) == TEXTO_HOST
    # via HTTP con Origin igual al Host
    monkeypatch.setenv("FORJA_NOMBRES", "equipo.casa")
    r = client.post("/agente/presencia", json=_PRES, headers={"Host": "equipo.casa:8710", "Origin": "http://equipo.casa:8710"})
    assert r.status_code == 200


def test_proxy_https_caddy_8711(doc_id):
    # Caddy conserva Host y pasa Origin/Sec-Fetch-*; el navegador ve https://host:8711.
    for host in ("192.168.1.80:8711", "forja.lan:8711", "[::1]:8711", "localhost:8711"):
        cab = {"Host": host, "Origin": f"https://{host}", "Sec-Fetch-Site": "same-origin"}
        assert client.post("/agente/presencia", json=_PRES, headers=cab).status_code == 200, host
        solo_origin = {"Host": host, "Origin": f"https://{host}"}
        assert client.post("/agente/presencia", json=_PRES, headers=solo_origin).status_code == 200, host
    # pagina de otro puerto local (8710) hablando con 8711: mismo sitio, otro origen
    cab = {"Host": "192.168.1.80:8711", "Origin": "http://192.168.1.80:8710", "Sec-Fetch-Site": "same-site"}
    assert _rechazada(client.post("/agente/presencia", json=_PRES, headers=cab))


# ---- lo que no debe cambiar -------------------------------------------------

_HOSTILES = {"Sec-Fetch-Site": "cross-site", "Origin": "http://evil.example", "Host": "evil.example"}


def test_gets_intactos(doc_id):
    for ruta in ("/salud", "/documentos", f"/documentos/{doc_id}/notas", "/agente/presencia", f"/documentos/{doc_id}/design"):
        base = client.get(ruta)
        hostil = client.get(ruta, headers=_HOSTILES)
        assert hostil.status_code == base.status_code, ruta
        assert hostil.status_code != 403, ruta
        assert hostil.json() == base.json() or ruta == "/salud", ruta


def test_descarga_get_y_head_para_orca(doc_id):
    rutas = [r for r in iter_route_contexts(app.routes) if r.methods and "descarga" in r.path]
    assert rutas, "no hay rutas de descarga"
    for r in rutas:
        assert {"GET", "HEAD"} <= set(r.methods)
        assert origen.solo_desde_forja not in {d.call for d in r.dependant.dependencies}
    ruta = f"/documentos/{doc_id}/descarga/cubo_origen.stl"
    for metodo in ("GET", "HEAD"):
        a = client.request(metodo, ruta)
        b = client.request(metodo, ruta, headers=_HOSTILES)
        assert b.status_code == a.status_code != 403, (metodo, a.status_code, b.status_code)


def test_mcp_y_rutas_con_clave_intactas(doc_id):
    for cab in ({}, _HOSTILES):
        r = client.post("/mcp", json={}, headers=cab)
        assert r.status_code == 401, (cab, r.status_code, r.text)  # sin clave, como antes
        r2 = client.post(f"/documentos/{doc_id}/design/intents/i0/agent", json={"x": 1}, headers=cab)
        assert r2.status_code == 401
        assert TEXTO_ORIGEN not in r.text + r2.text and TEXTO_HOST not in r.text + r2.text


def test_tabla_de_rutas_con_el_guarda():
    esperadas = {
        ("POST", "/documentos"),
        ("POST", "/documentos/{doc_id}/notas"), ("DELETE", "/documentos/{doc_id}/notas/{nota_id}"),
        ("PATCH", "/documentos/{doc_id}/notas/{nota_id}"),
        ("POST", "/documentos/{doc_id}/trazos"), ("DELETE", "/documentos/{doc_id}/trazos/{trazo_id}"),
        ("PATCH", "/documentos/{doc_id}/trazos/{trazo_id}"),
        ("POST", "/documentos/{doc_id}/design/intents"), ("POST", "/documentos/{doc_id}/design/intents/{iid}/user"),
        ("POST", "/agente/presencia"),
        # ADR 0039: abrir y cerrar la sesion del navegador, misma guarda
        ("POST", "/acceso/sesion"), ("DELETE", "/acceso/sesion"),
        # ADR 0041: reclamar la configuracion con el codigo de un solo uso
        ("POST", "/acceso/configurar"),
        # ADR 0058: entrar con un enlace de un solo uso
        ("POST", "/acceso/vinculo/usar"),
        ("POST", "/version/buscar"),
        # ADR 0047: ensayar un cambio no guarda nada; sin clave, solo desde Forja
        ("POST", "/documentos/{doc_id}/design/ensayo"),
        # ADR 0050: corta dos mallas que manda el visor y no guarda nada
        ("POST", "/mallas/recortar"),
        # ADR 0053: recados en memoria entre el telefono y el ordenador
        ("POST", "/enlace"), ("POST", "/agente/cabeza"), ("POST", "/agente/cabeza/olvidar"), ("POST", "/agente/encargo"), ("POST", "/agente/charla/vaciar"), ("POST", "/agente/charla/visto"), ("POST", "/agente/objeto"), ("POST", "/enlace/{clave}/{lado}"),
    }
    con_guarda = set()
    for r in iter_route_contexts(app.routes):
        dependant = getattr(r, "dependant", None)
        if dependant is None or not r.methods:
            continue
        calls = {d.call for d in dependant.dependencies}
        if origen.solo_desde_forja in calls:
            for m in r.methods:
                assert m not in ("GET", "HEAD", "OPTIONS"), r.path
                con_guarda.add((m, r.path))
            assert not r.path.startswith("/mcp")
    assert con_guarda == esperadas


def test_mismo_origen_estricto_para_la_via_de_cookie():
    f = origen.motivo_rechazo_estricto
    assert f("localhost", "POST", "same-origin", None) is None
    assert f("localhost", "POST", "same-site", None) == TEXTO_ORIGEN
    assert f("localhost", "POST", None, "http://localhost") is None
    assert f("localhost", "POST", None, None) == TEXTO_ORIGEN
    assert f("localhost", "GET", None, None) is None
    assert f("localhost", "HEAD", None, None) is None
    assert f("localhost", "GET", "cross-site", None) == TEXTO_ORIGEN
