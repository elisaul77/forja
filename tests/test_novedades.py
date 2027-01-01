"""ADR 0059: aviso de versión nueva. Nunca sale a la red: la respuesta de GitHub es inventada."""
from __future__ import annotations

import io
import json
import socket
import re
import urllib.error
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import novedades
import sesiones
from main import app

MISMO = {"Sec-Fetch-Site": "same-origin"}


def _rel(tag, **mas):
    return {"tag_name": tag, "published_at": "2027-01-02T10:00:00Z", "body": f"notas {tag}", "draft": False, "prerelease": False, **mas}


class _Respuesta(io.BytesIO):
    headers = {"ETag": '"abc"'}


@pytest.fixture(autouse=True)
def github(monkeypatch, tmp_path):
    """`github.dice` es lo que contestará; `github.preguntas`, lo que se le ha pedido."""
    class G:
        dice: object = []
        preguntas: list = []
    g = G(); g.preguntas = []

    def abrir(pet, timeout):
        g.preguntas.append(pet)
        if isinstance(g.dice, Exception):
            raise g.dice
        return _Respuesta(g.dice if isinstance(g.dice, bytes) else json.dumps(g.dice).encode())

    monkeypatch.delenv("FORJA_AVISAR_VERSION", raising=False)
    monkeypatch.setattr(novedades, "_abrir", abrir)
    monkeypatch.setattr(novedades, "VERSION", "0.3.0")
    monkeypatch.setattr(novedades, "TABLON", tmp_path / "tablon")
    monkeypatch.setattr(novedades, "buscador", novedades.Buscador())
    monkeypatch.setenv("FORJA_DATA_DIR", str(tmp_path))
    (tmp_path / "tablon").mkdir()
    sesiones.usar_almacen(tmp_path / "sesiones.json")
    yield g
    sesiones.usar_almacen(None)


def _cookie():
    token, _ = sesiones.almacen().crear("Mesa", "clave")
    return {**MISMO, "Cookie": f"{sesiones.COOKIE}={token}"}


def _version():
    return TestClient(app).get("/version").json()


def test_la_version_es_la_del_archivo_y_la_del_changelog():
    raiz = Path(novedades.__file__).parent
    real = (raiz / "VERSION").read_text().strip()
    assert novedades.numero(real) and novedades._leer_version() == real
    registro = next((p for p in (raiz.parent / "CHANGELOG.md", Path("/repo/CHANGELOG.md")) if p.is_file()), None)
    if registro:
        assert re.search(r"^## \[(\d[^\]]*)\]", registro.read_text(encoding="utf-8"), re.M).group(1) == real


def test_avisa_solo_de_lo_mas_nuevo(github):
    github.dice = [_rel("v0.2.1"), _rel("v0.10.0"), _rel("v0.3.1"), _rel("v0.3.0"),
                   _rel("v0.9.0", draft=True), _rel("v0.9.1", prerelease=True), _rel("v1.0.0-rc1"), _rel("nada"), 7]
    d = _version()
    assert d["version"] == "0.3.0" and d["avisa"] is True and d["boton"] is False and d["progreso"] is None
    assert [v["version"] for v in d["nuevas"]] == ["0.10.0", "0.3.1"]  # por número, no por letra
    assert d["nuevas"][1] == {"version": "0.3.1", "fecha": "2027-01-02", "notas": "notas v0.3.1",
                              "url": "https://github.com/elisaul77/forja/releases/tag/v0.3.1"}
    assert d["esta"]["version"] == "0.3.0"


def test_pregunta_poco_y_no_cuenta_nada_de_esta_forja(github, monkeypatch):
    ahora = [1_000_000.0]
    monkeypatch.setattr(novedades, "_reloj", lambda: ahora[0])
    github.dice = [_rel("v0.3.1")]
    for _ in range(3):
        _version()
    assert len(github.preguntas) == 1
    cab = {k.lower(): v for k, v in github.preguntas[0].header_items()}
    assert cab == {"user-agent": "forja", "accept": "application/vnd.github+json"} and github.preguntas[0].data is None
    ahora[0] += novedades.CADA_S
    github.dice = urllib.error.HTTPError("u", 304, "igual", {}, None)
    assert [v["version"] for v in _version()["nuevas"]] == ["0.3.1"]  # «igual que antes» no borra lo sabido
    assert len(github.preguntas) == 2 and github.preguntas[1].get_header("If-none-match") == '"abc"'


@pytest.mark.parametrize("malo", [urllib.error.URLError("sin red"), TimeoutError(), b"<html>", b'{"message":"limite"}', b"[" + b" " * 2_000_001 + b"]"])
def test_sin_github_todo_sigue(github, malo):
    github.dice = malo
    r = TestClient(app).get("/version")
    assert r.status_code == 200 and r.json()["nuevas"] == []
    assert len(github.preguntas) == 1
    _version()
    assert len(github.preguntas) == 1  # no insiste en cada página


def test_se_puede_apagar(github, monkeypatch):
    monkeypatch.setenv("FORJA_AVISAR_VERSION", "0")
    assert _version()["avisa"] is False
    TestClient(app).post("/version/buscar", headers=MISMO)
    assert github.preguntas == []


def test_buscar_a_mano(github):
    _version()
    github.dice = [_rel("v0.3.1")]
    assert TestClient(app).post("/version/buscar", headers=MISMO).json()["nuevas"] == []  # acaba de mirar
    novedades.buscador.intentado -= 61
    assert TestClient(app).post("/version/buscar", headers=MISMO).json()["nuevas"][0]["version"] == "0.3.1"
    assert TestClient(app).post("/version/buscar", headers={"Sec-Fetch-Site": "cross-site"}).status_code == 403


def test_pedir_la_actualizacion(github, tmp_path, monkeypatch):
    monkeypatch.setenv("FORJA_TOKEN", "clave-de-prueba-0123456789-abcdef")
    c = TestClient(app)
    github.dice = [_rel("v0.3.1")]
    _version()
    sin_boton = c.post("/version/actualizar", headers=_cookie())
    assert sin_boton.status_code == 409 and sin_boton.json()["detail"] == novedades.TEXTO_SIN_BOTON
    (tmp_path / "tablon" / "boton").touch()
    # La decide una persona: ni sin sesión, ni la clave del agente, ni otra página.
    assert c.post("/version/actualizar", headers=MISMO).status_code == 401
    assert c.post("/version/actualizar", headers={"X-Forja-Token": "clave-de-prueba-0123456789-abcdef"}).status_code == 401
    assert c.post("/version/actualizar", headers={**_cookie(), "Sec-Fetch-Site": "cross-site"}).status_code == 401
    assert not novedades.pedido().exists()
    assert c.post("/version/actualizar", headers=_cookie()).status_code == 202
    assert novedades.pedido().read_bytes() == b"" and _version()["pedida"] is True
    assert c.delete("/version/actualizar", headers=MISMO).status_code == 401
    assert c.delete("/version/actualizar", headers=_cookie()).status_code == 200
    assert not novedades.pedido().exists()
    monkeypatch.setattr(novedades, "VERSION", "0.3.1")
    al_dia = c.post("/version/actualizar", headers=_cookie())
    assert al_dia.status_code == 409 and al_dia.json()["detail"] == novedades.TEXTO_AL_DIA


def test_cuenta_como_va(tmp_path):
    estado = tmp_path / "tablon" / "estado.json"
    estado.write_text('{"fase":"construir","a":"0.3.1","paso":"construir","motivo":"","hora":1798782848}')
    assert _version()["progreso"] == {"fase": "construir", "a": "0.3.1", "paso": "construir", "motivo": "", "hora": 1798782848}
    for raro in ("{", "[]", '{"fase":"otra","a":"0.3.1"}', '{"fase":"bajar","a":"<b>"}'):
        estado.write_text(raro)
        assert _version()["progreso"] is None


def test_la_salud_dice_la_version():
    assert TestClient(app).get("/salud").json()["forja"] == "0.3.0"


def test_pide_trozos_pequenos_para_que_quepan_en_una_vpn():
    """Con los de 1460 que anuncia Docker, GitHub no contesta a quien sale por WireGuard."""
    class SinCifrar:
        def wrap_socket(self, canal, server_hostname):
            assert server_hostname == "127.0.0.1"
            return canal

    with socket.create_server(("127.0.0.1", 0)) as oye:
        con = novedades._Conexion("127.0.0.1", oye.getsockname()[1], timeout=3, context=SinCifrar())
        con.connect()
        try:
            assert con.sock.getsockopt(socket.IPPROTO_TCP, socket.TCP_MAXSEG) <= 1200
        finally:
            con.close()
