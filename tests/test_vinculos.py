"""ADR 0058: enlaces de un solo uso. Solo rutas temporales y claves inventadas."""
from __future__ import annotations

import stat
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient

import auth
import clave
import sesiones
import vinculos
from main import app

MISMO = {"Sec-Fetch-Site": "same-origin"}
CLAVE = "clave-de-prueba-0123456789-abcdef"  # nunca la real


@pytest.fixture(autouse=True)
def _aislar(monkeypatch, tmp_path):
    monkeypatch.delenv("FORJA_TOKEN", raising=False)
    monkeypatch.setattr(auth, "SECRET_FILE", tmp_path / "secretos" / "forja_token")
    monkeypatch.setattr(auth, "TOKEN_FILE", tmp_path / "legado")
    sesiones.usar_almacen(tmp_path / "sesiones.json")
    auth.limitador_acceso.reiniciar()
    clave.reiniciar()
    clave.publicar(CLAVE)
    yield
    clave.reiniciar()
    auth.limitador_acceso.reiniciar()
    sesiones.usar_almacen(None)


def _cookie() -> dict[str, str]:
    token, _ = sesiones.almacen().crear("Mesa", "clave")
    return {**MISMO, "Cookie": f"{sesiones.COOKIE}={token}"}


def _usar(codigo, **cab):
    return TestClient(app).post("/acceso/vinculo/usar", json={"codigo": codigo}, headers={**MISMO, **cab})


def test_de_la_mesa_al_telefono():
    r = TestClient(app).post("/acceso/vinculo", headers=_cookie())
    assert r.status_code == 200 and r.headers["cache-control"] == "no-store"
    assert r.json()["caduca_s"] == vinculos.CADUCA_S and CLAVE not in r.text
    u = _usar(r.json()["codigo"], **{"User-Agent": "Mozilla/5.0 (Linux; Android 15) Chrome/140 Mobile"})
    assert u.status_code == 200 and CLAVE not in u.text
    assert u.json()["dispositivo"]["nombre"] == "Chrome · Android"
    galleta = u.headers["set-cookie"]
    assert "HttpOnly" in galleta and "SameSite=Strict" in galleta
    dentro = TestClient(app).get("/acceso/estado", headers={**MISMO, "Cookie": galleta.split(";")[0]})
    assert dentro.json()["sesion"] is True
    assert {s["origen"] for s in sesiones.almacen().listar()} == {"clave", "vinculo"}


def test_sirve_una_sola_vez():
    codigo = vinculos.crear()
    assert _usar(codigo).status_code == 200
    r = _usar(codigo)
    assert r.status_code == 403 and "set-cookie" not in r.headers


def test_dos_a_la_vez_entra_uno():
    codigo = vinculos.crear()
    with ThreadPoolExecutor(8) as ex:
        assert sum(ex.map(lambda _: vinculos.gastar(codigo), range(16))) == 1


def test_caduca(monkeypatch):
    codigo = vinculos.crear()
    ahora = vinculos._reloj()
    monkeypatch.setattr(vinculos, "_reloj", lambda: ahora + vinculos.CADUCA_S + 1)
    assert _usar(codigo).status_code == 403
    assert list(vinculos.directorio().iterdir()) == []


def test_solo_una_sesion_invita():
    c = TestClient(app)
    assert c.post("/acceso/vinculo").status_code == 401
    assert c.post("/acceso/vinculo", headers={"X-Forja-Token": CLAVE}).status_code == 401
    assert c.post("/acceso/vinculo", headers={**_cookie(), "Sec-Fetch-Site": "same-site"}).status_code == 401


def test_desde_otra_pagina_no_entra_ni_gasta():
    codigo = vinculos.crear()
    assert _usar(codigo, **{"Sec-Fetch-Site": "cross-site"}).status_code == 403
    assert _usar(codigo).status_code == 200


@pytest.mark.parametrize("malo", ["../forja_token", "x" * 32, "", 7, None, "ñ" * 32])
def test_codigos_que_no_valen(malo):
    assert _usar(malo).status_code in (400, 403)
    assert auth.obtener_token() == CLAVE


def test_probar_codigos_se_limita_y_el_bueno_entra():
    codigo = vinculos.crear()
    estados = [_usar(f"{i:032d}").status_code for i in range(12)]
    assert estados[:10] == [403] * 10 and estados[-1] == 429
    assert _usar(codigo).status_code == 200


def test_en_disco_no_queda_el_codigo():
    codigo = vinculos.crear()
    (ruta,) = vinculos.directorio().iterdir()
    assert stat.S_IMODE(ruta.stat().st_mode) == 0o600
    assert codigo not in ruta.name and codigo not in ruta.read_text()


def test_como_mucho_ocho_pendientes():
    codigos = [vinculos.crear() for _ in range(vinculos.MAXIMOS + 2)]
    assert len(list(vinculos.directorio().iterdir())) == vinculos.MAXIMOS
    assert vinculos.gastar(codigos[-1])


@pytest.mark.parametrize("ruta,cuerpo", [("/acceso/clave/rotar", {"confirmar": True}),
                                         ("/acceso/dispositivos/cerrar-todas", {"incluida_esta": False})])
def test_rotar_o_cerrar_sesiones_anula_los_pendientes(ruta, cuerpo):
    codigo = vinculos.crear()
    assert TestClient(app).post(ruta, json=cuerpo, headers=_cookie()).status_code == 200
    assert _usar(codigo).status_code == 403


def test_sin_configurar():
    codigo = vinculos.crear()
    auth.SECRET_FILE.unlink()
    assert _usar(codigo).status_code == 409


def test_terminal(capsys, monkeypatch):
    monkeypatch.setattr(vinculos.os, "geteuid", lambda: 1000)
    assert vinculos.main(["http://10.0.0.6:8710/"]) == 0
    salida = capsys.readouterr()
    enlace = salida.out.strip()
    assert enlace.startswith("http://10.0.0.6:8710/#vincular=") and CLAVE not in salida.out + salida.err
    assert vinculos.gastar(enlace.split("=")[1])
    for mala in ([], ["ftp://x"], ["http://x/ruta"], ["http://u:p@x"], ["http://x:99999"], ["http://x", "y"]):
        assert vinculos.main(mala) == 2
    monkeypatch.setattr(vinculos.os, "geteuid", lambda: 0)
    assert vinculos.main(["http://x"]) == 1
