"""ADR 0041 (fase P3): primer arranque con codigo de configuracion.

Una instalacion sin clave ya no la genera: escribe en su salida un codigo de un
solo uso, y `POST /acceso/configurar` con ese codigo publica la clave (generada o
la escrita por la persona) sin pisar ninguna, la devuelve UNA vez y abre sesion
en ese navegador.

Solo rutas temporales (`tmp_path`) y claves inventadas: ningun test lee el
secreto real. La guarda automatica comprueba que nadie crea el `SECRET_FILE`
del conftest: tendria prioridad sobre `FORJA_TOKEN` y cambiaria la clave de
prueba para el resto del worker. Los mensajes de las aserciones nunca llevan
una clave ni un codigo.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import socket
import stat
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

import auth
import clave
import ramas
import sesiones
from main import app
from mcp_server import client as cliente_mcp

MISMO = {"Sec-Fetch-Site": "same-origin"}
RUTA = "/acceso/configurar"
TEXTO_400 = "Solicitud no válida."
TEXTO_403 = "Código de configuración incorrecto."
TEXTO_409 = "Forja ya está configurada. Inicia sesión con tu clave."
TEXTO_415 = "Envía los datos como JSON."
TEXTO_422 = "La clave debe tener entre 20 y 128 caracteres: letras sin tilde, números y . _ ~ -"
TEXTO_401 = "token requerido"
CLAVE_FALSA = "CLAVE-FALSA-reconocible-ZX81-0000000001"  # nunca la real
PROPIA = "Mi.clave_propia~de-prueba-42"
LINEA = "[acceso] Forja sin configurar"
LINEA_SIN_CODIGO = (
    "[acceso] Forja sin configurar. Usa el código que mostró el comando de restablecer, "
    "o reinicia Forja para obtener uno nuevo."
)
_RE_CODIGO = re.compile(r"#configurar=([0-9A-Z]{5}-[0-9A-Z]{5}) \(código \1\)\. Deja de valer al configurar\.$")
_RE_COOKIE = re.compile(r"forja_sesion=[A-Za-z0-9_-]{43}; Max-Age=34560000; Path=/; HttpOnly; SameSite=Strict")
_ACCEPT = "application/json, text/event-stream"


@pytest.fixture(autouse=True)
def _aislar(monkeypatch, tmp_path):
    secreto_conftest = Path(os.environ["FORJA_SECRET_FILE"])
    habia_directorio = secreto_conftest.parent.exists()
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
    # Una configuracion perdida en el secreto del conftest envenenaria el resto del worker.
    assert not secreto_conftest.exists(), "se escribio el SECRET_FILE del conftest"
    if not habia_directorio:
        assert not secreto_conftest.parent.exists(), "se creo el directorio del secreto del conftest"


class _Reloj:
    """Reloj monotono de prueba para el plazo minimo entre regeneraciones."""

    def __init__(self) -> None:
        self.t = 1000.0

    def __call__(self) -> float:
        return self.t


@pytest.fixture
def reloj(monkeypatch) -> _Reloj:
    r = _Reloj()
    monkeypatch.setattr(clave, "_reloj", r)
    return r


# ------------------------------------------------------------------ utilidades

def _h(valor: str) -> str:
    return hashlib.sha256(valor.encode()).hexdigest()


def _archivo_codigo() -> Path:
    return auth.SECRET_FILE.parent / "configuracion.codigo"


def _archivos(raiz: Path) -> list[str]:
    return sorted(p.relative_to(raiz).as_posix() for p in raiz.rglob("*"))


def _lineas(texto: str) -> list[str]:
    return [linea for linea in texto.splitlines() if LINEA in linea]


def _codigo_de(linea: str) -> str:
    m = _RE_CODIGO.search(linea)
    assert m is not None, "la linea de configuracion no trae el codigo con el formato esperado"
    return m.group(1)


def _preparar(capsys) -> str:
    """Codigo tal como se muestra (`ABCDE-FGHJK`), que es lo que la persona escribe."""
    codigo = clave.preparar_arranque()
    assert codigo is not None, "sin configurar, el arranque debe dar un codigo"
    lineas = _lineas(capsys.readouterr().err)
    n_lineas = len(lineas)
    assert n_lineas == 1, "se esperaba una linea de configuracion"
    mostrado = _codigo_de(lineas[0])
    igual = clave.normalizar(mostrado) == codigo
    assert igual, "la linea no lleva el codigo del arranque"
    return mostrado


def _configurar(cuerpo, cliente: TestClient | None = None, **cab):
    c = cliente or TestClient(app)
    return c.post(RUTA, json=cuerpo, headers={**MISMO, **cab})


def _sin_cache(r) -> bool:
    return r.headers.get("cache-control") == "no-store" and r.headers.get("pragma") == "no-cache"


def _aparece(valor: str, *textos: str) -> bool:
    return any(valor in t for t in textos)


def _cabeceras(r) -> str:
    return "\n".join(f"{k}: {v}" for k, v in r.headers.multi_items())


# --------------------------------------------------------- sin configurar: 401

def test_sin_configurar_401_en_todo_y_nada_en_disco(tmp_path):
    c = TestClient(app)
    for _ in range(12):  # nunca cuenta en el limitador: sin clave no hay nada que adivinar
        r = c.post("/mcp", json={}, headers={"X-Forja-Token": CLAVE_FALSA})
        assert r.status_code == 401 and r.json() == {"detail": TEXTO_401}
    assert c.post("/mcp", json={}).status_code == 401
    for metodo, ruta, kw in (("GET", "/papelera", {}), ("GET", "/acceso/dispositivos", {}),
                             ("POST", "/documentos/script", {"json": {"codigo": "x = 1"}})):
        for cab in ({}, {"X-Forja-Token": CLAVE_FALSA}):
            r = c.request(metodo, ruta, headers=cab, **kw)
            assert r.status_code == 401, (metodo, ruta)
            assert r.json() == {"detail": TEXTO_401}
    assert auth.obtener_token() is None
    assert auth.clave_existente() is None
    assert auth.token_coincide(CLAVE_FALSA) is False
    assert auth.verificar_clave(CLAVE_FALSA, "10.9.9.9", auth.limitador_acceso) == auth.Veredicto(ok=False)
    assert auth.limitador_acceso.tamano() == (0, 0) and auth.limitador_agente.tamano() == (0, 0)
    assert _archivos(tmp_path) == []
    assert not (Path(os.environ["FORJA_DATA_DIR"]) / ".forja_token").exists()


def test_cliente_mcp_no_envia_cabecera_sin_clave(monkeypatch):
    assert cliente_mcp._headers_con_token() == {}
    monkeypatch.setenv("FORJA_TOKEN", CLAVE_FALSA)
    assert cliente_mcp._headers_con_token() == {"X-Forja-Token": CLAVE_FALSA}


@pytest.mark.parametrize("fuente", ["ninguna", "secreto", "legado", "entorno"])
def test_matriz_de_fuentes(fuente, monkeypatch, capsys):
    if fuente == "secreto":
        auth.SECRET_FILE.parent.mkdir(mode=0o700)
        auth.SECRET_FILE.write_text(CLAVE_FALSA)
    elif fuente == "legado":
        auth.TOKEN_FILE.write_text(CLAVE_FALSA)
    elif fuente == "entorno":
        monkeypatch.setenv("FORJA_TOKEN", CLAVE_FALSA)
    c = TestClient(app)
    e = c.get("/acceso/estado")
    assert e.status_code == 200 and _sin_cache(e)
    assert e.json()["estado"] == ("sin_configurar" if fuente == "ninguna" else "configurada")
    assert e.json()["clave_fija"] is (fuente == "entorno")
    if fuente == "ninguna":
        return
    assert c.get("/papelera", headers={"X-Forja-Token": CLAVE_FALSA}).status_code == 200
    assert c.post("/mcp", json={}, headers={"X-Forja-Token": CLAVE_FALSA}).status_code != 401
    # Configurada: el arranque no deja codigo y la configuracion responde 409 antes de mirar el codigo.
    assert clave.preparar_arranque() is None
    n_lineas = len(_lineas(capsys.readouterr().err))
    assert n_lineas == 0, "lineas de configuracion inesperadas"
    r = _configurar({"codigo": "ABCDE-FGHJK", "modo": "generar"}, c)
    assert r.status_code == 409 and r.json() == {"detail": TEXTO_409} and _sin_cache(r)
    assert not _archivo_codigo().exists()
    assert auth.obtener_token() == CLAVE_FALSA
    assert auth.limitador_acceso.tamano() == (0, 0)


# ------------------------------------------------------------------ reclamar

def test_reclamar_con_clave_generada(capsys):
    codigo = _preparar(capsys)
    assert _archivo_codigo().exists()
    c = TestClient(app)
    r = _configurar({"codigo": codigo, "modo": "generar", "nombre_dispositivo": "  Portátil\tde casa "}, c)
    assert r.status_code == 200 and _sin_cache(r)
    datos = r.json()
    k = datos["clave"]
    forma = re.fullmatch(r"[A-Za-z0-9_-]{43}", k) is not None
    assert forma, "la clave generada no tiene 43 caracteres URL-safe"
    url = cliente_mcp._base_publica() + "/mcp"
    assert datos["url_mcp"] == url
    comando_ok = datos["comando_registro"] == (
        f'claude mcp add --transport http forja-http {url} --header "X-Forja-Token: {k}"')
    assert comando_ok, "comando de registro inesperado"
    # La clave va en `clave` y dentro de `comando_registro`; en ningun otro sitio.
    veces = r.text.count(k)
    assert veces == 2, "la clave aparece fuera de clave/comando_registro"
    encontrado = _aparece(k, _cabeceras(r))
    assert not encontrado, "la clave aparece en una cabecera"
    cookies = r.headers.get_list("set-cookie")
    assert len(cookies) == 1 and _RE_COOKIE.fullmatch(cookies[0]) is not None
    dispositivo = datos["dispositivo"]
    assert set(datos) == {"clave", "comando_registro", "url_mcp", "dispositivo"}
    assert re.fullmatch(r"s_[0-9a-f]{16}", dispositivo["id"]) and dispositivo["nombre"] == "Portátil de casa"
    (registro,) = sesiones.almacen().listar()
    assert registro["id"] == dispositivo["id"] and registro["origen"] == "configuracion"
    assert not _archivo_codigo().exists()
    assert stat.S_IMODE(auth.SECRET_FILE.stat().st_mode) == 0o400
    assert stat.S_IMODE(auth.SECRET_FILE.parent.stat().st_mode) == 0o700
    misma = _h(auth.SECRET_FILE.read_text()) == _h(k)
    assert misma, "el secreto no guarda la clave devuelta"
    assert sorted(p.name for p in auth.SECRET_FILE.parent.iterdir()) == ["forja_token"]  # sin temporales
    assert not auth.TOKEN_FILE.exists()
    assert c.get("/acceso/estado").json()["estado"] == "configurada"
    estado = c.get("/papelera", headers={"X-Forja-Token": k}).status_code
    assert estado == 200
    token_cookie = cookies[0].split(";")[0].split("=", 1)[1]
    c.cookies.clear()
    estado = c.get("/papelera", headers={"Cookie": f"forja_sesion={token_cookie}", **MISMO}).status_code
    assert estado == 200
    salida = capsys.readouterr()
    assert "[acceso] Forja configurada (dispositivo s_" in salida.err
    encontrado = _aparece(k, salida.out, salida.err)
    assert not encontrado, "la clave aparece en la salida"
    encontrado = _aparece(codigo, salida.out, salida.err)
    assert not encontrado, "el codigo reaparece tras configurar"


def test_reclamar_con_clave_propia(capsys):
    codigo = _preparar(capsys)
    r = _configurar({"codigo": codigo, "modo": "propia", "clave": PROPIA})
    assert r.status_code == 200
    devuelta = r.json()["clave"] == PROPIA
    assert devuelta, "no devuelve la clave propia"
    guardada = _h(auth.SECRET_FILE.read_text()) == _h(PROPIA)
    assert guardada, "el secreto no guarda la clave propia"
    assert auth.fuente_clave() == "secreto"


def test_codigo_normalizado_minusculas_espacios_y_letras_confusas(capsys):
    assert clave.normalizar(" abcde-0o1il ") == "ABCDE00111"
    assert clave.normalizar("ab cd\te-fg") == "ABCDEFG"
    codigo = _preparar(capsys)
    escrito = codigo.lower().replace("-", " ").replace("0", "o").replace("1", "l")
    r = _configurar({"codigo": escrito, "modo": "generar"})
    assert r.status_code == 200


@pytest.mark.parametrize("mala", [
    "a" * 19,
    "a" * 129,
    "clave-con-eñe-xxxxxxxxxxxxxxx",
    'clave"con-comillas-xxxxxxxxxx',
    "clave$con-dolar-xxxxxxxxxxxxx",
    "clave con espacios xxxxxxxxxxx",
    "",
])
def test_clave_propia_invalida_422_sin_eco_y_el_codigo_sigue_valiendo(mala, capsys):
    codigo = _preparar(capsys)
    r = _configurar({"codigo": codigo, "modo": "propia", "clave": mala})
    assert r.status_code == 422 and r.json() == {"detail": TEXTO_422} and _sin_cache(r)
    if mala:
        encontrado = _aparece(json.dumps(mala)[1:-1], r.text, _cabeceras(r))
        assert not encontrado, "el 422 repite la clave"
    assert not auth.SECRET_FILE.exists()
    assert _archivo_codigo().exists()
    assert r.headers.get_list("set-cookie") == []
    estado = _configurar({"codigo": codigo, "modo": "generar"}).status_code
    assert estado == 200


def test_codigo_incorrecto_se_informa_antes_que_la_clave_invalida(capsys):
    _preparar(capsys)
    r = _configurar({"codigo": "ZZZZZ-ZZZZZ", "modo": "propia", "clave": "corta"})
    assert r.status_code == 403 and r.json() == {"detail": TEXTO_403} and _sin_cache(r)


# ------------------------------------------------------- codigos incorrectos

def test_diez_codigos_incorrectos_lo_regeneran(reloj, capsys):
    codigo = _preparar(capsys)
    reloj.t += clave.MIN_INTERVALO_REGENERACION_S  # el codigo ya tiene 15 min
    c = TestClient(app)
    for i in range(10):
        r = _configurar({"codigo": f"WWWWW-WWW{i:02d}", "modo": "generar"}, c)
        assert r.status_code == 403 and r.json() == {"detail": TEXTO_403} and _sin_cache(r)
        if i < 9:
            n_lineas = len(_lineas(capsys.readouterr().err))
            assert n_lineas == 0, "lineas de configuracion inesperadas"
    lineas = _lineas(capsys.readouterr().err)
    n_lineas = len(lineas)
    assert n_lineas == 1, "se esperaba una linea de configuracion"
    nuevo = _codigo_de(lineas[0])
    distinto = clave.normalizar(nuevo) != clave.normalizar(codigo)
    assert distinto, "el codigo regenerado es igual al anterior"
    estado = _configurar({"codigo": "WWWWW-WWW99", "modo": "generar"}, c).status_code
    assert estado == 429
    auth.limitador_acceso.reiniciar()
    estado = _configurar({"codigo": codigo, "modo": "generar"}, c).status_code
    assert estado == 403  # el viejo ya no vale
    estado = _configurar({"codigo": nuevo, "modo": "generar"}, c).status_code
    assert estado == 200


def test_el_mismo_codigo_incorrecto_repetido_no_regenera_y_el_limitador_lo_acota(reloj, capsys):
    """Revision P3: solo cuenta hacia MAX_FALLOS el fallo que gasta una ficha del
    limitador. Repetir UN codigo incorrecto (huella ya vista) no regenera nunca;
    los distintos agotan el cubo (una regeneracion como mucho) y luego 429; el
    codigo correcto sigue valiendo con el cubo vacio."""
    codigo = _preparar(capsys)
    reloj.t += clave.MIN_INTERVALO_REGENERACION_S  # el codigo ya tiene 15 min
    huella = _archivo_codigo().read_text()
    c = TestClient(app)
    estados = {_configurar({"codigo": "WWWWW-WWWWW", "modo": "generar"}, c).status_code for _ in range(60)}
    assert estados == {403}
    sin_cambio = _archivo_codigo().read_text() == huella
    assert sin_cambio, "un codigo incorrecto repetido regenero el codigo"
    n_lineas = len(_lineas(capsys.readouterr().err))
    assert n_lineas == 0, "lineas de configuracion inesperadas"
    estado = _configurar({"codigo": codigo, "modo": "propia", "clave": "corta"}, c).status_code
    assert estado == 422  # el codigo sigue valiendo (422 llega despues del codigo y no lo gasta)
    for i in range(9):  # 1 + 9 distintos: cubo de la IP vacio y una sola regeneracion
        r = _configurar({"codigo": f"WWWWW-WWW{i:02d}", "modo": "generar"}, c)
        assert r.status_code == 403
    lineas = _lineas(capsys.readouterr().err)
    n_lineas = len(lineas)
    assert n_lineas == 1, "se esperaba una sola regeneracion"
    nuevo = _codigo_de(lineas[0])
    for i in range(20):
        r = _configurar({"codigo": f"WWWWW-WWX{i:02d}", "modo": "generar"}, c)
        assert r.status_code == 429 and _sin_cache(r)
    estados = {_configurar({"codigo": "WWWWW-WWWWW", "modo": "generar"}, c).status_code for _ in range(20)}
    assert estados == {429}
    n_lineas = len(_lineas(capsys.readouterr().err))
    assert n_lineas == 0, "el limitador no acoto las regeneraciones"
    estado = _configurar({"codigo": nuevo, "modo": "generar"}, c).status_code
    assert estado == 200  # el correcto nunca se limita, ni con el cubo vacio


def test_sin_quince_minutos_los_fallos_no_regeneran(reloj, capsys):
    """Revision 2 de P3: regenerar exige MAX_FALLOS fallos que gastan ficha Y
    15 min desde que se genero el codigo. Antes de eso el codigo sigue valiendo
    aunque lleguen fallos desde muchas IP; pasado el plazo, el siguiente fallo
    que gasta ficha regenera una sola vez."""
    codigo = _preparar(capsys)
    huella = _archivo_codigo().read_text()
    c = TestClient(app)
    reloj.t += clave.MIN_INTERVALO_REGENERACION_S - 1
    for i in range(10):
        r = _configurar({"codigo": f"WWWWW-WWW{i:02d}", "modo": "generar"}, c)
        assert r.status_code == 403 and r.json() == {"detail": TEXTO_403}
    estado = _configurar({"codigo": "WWWWW-WWW99", "modo": "generar"}, c).status_code
    assert estado == 429
    auth.limitador_acceso.reiniciar()  # como si llegaran de otras IP
    for i in range(10, 15):  # 15 fallos que gastan ficha, todos dentro del plazo
        r = _configurar({"codigo": f"WWWWW-WWW{i:02d}", "modo": "generar"}, c)
        assert r.status_code == 403
    sin_cambio = _archivo_codigo().read_text() == huella
    assert sin_cambio, "se regenero el codigo antes de 15 min"
    n_lineas = len(_lineas(capsys.readouterr().err))
    assert n_lineas == 0, "lineas de configuracion inesperadas"
    estado = _configurar({"codigo": codigo, "modo": "propia", "clave": "corta"}, c).status_code
    assert estado == 422  # el codigo sigue valiendo (422 llega despues del codigo y no lo gasta)
    reloj.t += 1  # 15 min justos desde que se genero
    r = _configurar({"codigo": "WWWWW-WWX00", "modo": "generar"}, c)
    assert r.status_code == 403
    lineas = _lineas(capsys.readouterr().err)
    n_lineas = len(lineas)
    assert n_lineas == 1, "se esperaba una sola regeneracion"
    nuevo = _codigo_de(lineas[0])
    distinto = clave.normalizar(nuevo) != clave.normalizar(codigo)
    assert distinto, "el codigo regenerado es igual al anterior"
    r = _configurar({"codigo": "WWWWW-WWX01", "modo": "generar"}, c)
    assert r.status_code == 403
    n_lineas = len(_lineas(capsys.readouterr().err))
    assert n_lineas == 0, "se regenero mas de una vez"
    estado = _configurar({"codigo": codigo, "modo": "generar"}, c).status_code
    assert estado == 403  # el viejo ya no vale
    estado = _configurar({"codigo": nuevo, "modo": "generar"}, c).status_code
    assert estado == 200


def test_el_codigo_del_terminal_tambien_dura_quince_minutos(reloj, capsys):
    """Un codigo que escribio otro proceso (``clave.sh codigo``/``restablecer``)
    cuenta su plazo desde que este proceso lo ve por primera vez: un servidor
    arrancado hace horas no lo regenera con los primeros 10 fallos."""
    _preparar(capsys)
    reloj.t += 3600
    externo = clave.escribir_codigo_nuevo()  # lo que hace `python -m clave codigo`
    c = TestClient(app)
    for i in range(10):
        r = _configurar({"codigo": f"WWWWW-WWW{i:02d}", "modo": "generar"}, c)
        assert r.status_code == 403
    n_lineas = len(_lineas(capsys.readouterr().err))
    assert n_lineas == 0, "se regenero el codigo del terminal antes de 15 min"
    auth.limitador_acceso.reiniciar()
    estado = _configurar({"codigo": externo, "modo": "propia", "clave": "corta"}, c).status_code
    assert estado == 422  # sigue valiendo
    reloj.t += clave.MIN_INTERVALO_REGENERACION_S
    r = _configurar({"codigo": "WWWWW-WWX00", "modo": "generar"}, c)
    assert r.status_code == 403
    n_lineas = len(_lineas(capsys.readouterr().err))
    assert n_lineas == 1, "pasado el plazo, el siguiente fallo debia regenerar"


def test_codigo_correcto_nunca_429_y_el_incorrecto_con_cubo_vacio_no_cuenta(capsys):
    codigo = _preparar(capsys)
    huella = _archivo_codigo().read_text()
    for i in range(10):
        auth.limitador_acceso.fallo("testclient", f"agotar-{i}")
    c = TestClient(app)
    for _ in range(12):  # con el cubo vacio: 429, sin evaluar ni contar (no se regenera)
        r = _configurar({"codigo": "WWWWW-WWWWW", "modo": "generar"}, c)
        assert r.status_code == 429 and _sin_cache(r)
        assert r.json() == {"detail": auth.TEXTO_LIMITE.format(n=int(r.headers["retry-after"]))}
    assert _archivo_codigo().read_text() == huella
    n_lineas = len(_lineas(capsys.readouterr().err))
    assert n_lineas == 0, "lineas de configuracion inesperadas"
    estado = _configurar({"codigo": codigo, "modo": "generar"}, c).status_code
    assert estado == 200


def test_sin_archivo_de_codigo_al_reclamar_genera_uno_y_403(capsys):
    r = _configurar({"codigo": "ABCDE-FGHJK", "modo": "generar"})
    assert r.status_code == 403 and r.json() == {"detail": TEXTO_403}
    lineas = _lineas(capsys.readouterr().err)
    n_lineas = len(lineas)
    assert n_lineas == 1, "se esperaba una linea de configuracion"
    assert _archivo_codigo().exists()
    nuevo = _codigo_de(lineas[0])
    estado = _configurar({"codigo": nuevo, "modo": "generar"}).status_code
    assert estado == 200


# ------------------------------------------------------------------ carrera

def test_veinte_configuraciones_a_la_vez_un_solo_ganador(capsys):
    codigo = _preparar(capsys)

    def uno(i):
        r = TestClient(app).post(
            RUTA, json={"codigo": codigo, "modo": "propia", "clave": f"clave-del-hilo-{i:02d}-xxxxxxxx"}, headers=MISMO)
        return r.status_code, (r.json()["clave"] if r.status_code == 200 else None)

    with ThreadPoolExecutor(max_workers=20) as ex:
        resultados = list(ex.map(uno, range(20)))
    estados = sorted(e for e, _ in resultados)
    assert estados == [200] + [409] * 19
    ganadora = next(k for e, k in resultados if e == 200)
    es_la_ganadora = _h(auth.SECRET_FILE.read_text()) == _h(ganadora)
    assert es_la_ganadora, "el secreto no guarda la clave del ganador"
    assert sorted(p.name for p in auth.SECRET_FILE.parent.iterdir()) == ["forja_token"]
    assert len(sesiones.almacen().listar()) == 1


# ------------------------------------------------------- formas y origen

@pytest.mark.parametrize("cuerpo", [
    b"{",
    b"[]",
    b"{}",
    b'{"codigo": 5, "modo": "generar"}',
    b'{"codigo": "", "modo": "generar"}',
    b'{"codigo": "CODIGO", "modo": "otro"}',
    b'{"codigo": "CODIGO", "modo": ["generar"]}',
    b'{"codigo": "CODIGO"}',
    b'{"codigo": "CODIGO", "modo": "generar", "clave": "Mi.clave_propia~de-prueba-42"}',
    b'{"codigo": "CODIGO", "modo": "propia"}',
    b'{"codigo": "CODIGO", "modo": "propia", "clave": 5}',
    b'{"codigo": "CODIGO", "modo": "generar", "nombre_dispositivo": 7}',
    b'{"codigo": "CODIGO", "modo": "generar", "nombre_dispositivo": "' + b"x" * 41 + b'"}',
    b'{"codigo": "CODIGO", "modo": "generar", "relleno": "' + b"x" * 3000 + b'"}',
])
def test_cuerpo_invalido_400_sin_escribir_ni_gastar_el_codigo(cuerpo, capsys, tmp_path):
    codigo = _preparar(capsys)
    antes = _archivos(tmp_path), _archivo_codigo().read_text()
    r = TestClient(app).post(RUTA, content=cuerpo.replace(b"CODIGO", codigo.encode()),
                             headers={**MISMO, "Content-Type": "application/json"})
    assert r.status_code == 400 and r.json() == {"detail": TEXTO_400} and _sin_cache(r)
    encontrado = _aparece(codigo, r.text)
    assert not encontrado, "el 400 repite el codigo"
    assert (_archivos(tmp_path), _archivo_codigo().read_text()) == antes
    assert auth.limitador_acceso.tamano() == (0, 0)
    estado = _configurar({"codigo": codigo, "modo": "generar"}).status_code
    assert estado == 200


def test_tipo_de_contenido_415_y_origen_ajeno_403_sin_escribir(capsys, tmp_path):
    codigo = _preparar(capsys)
    antes = _archivos(tmp_path)
    c = TestClient(app)
    r = c.post(RUTA, content=f"codigo={codigo}&modo=generar",
               headers={**MISMO, "Content-Type": "application/x-www-form-urlencoded"})
    assert r.status_code == 415 and r.json() == {"detail": TEXTO_415} and _sin_cache(r)
    for cab in ({"Sec-Fetch-Site": "cross-site"}, {"Sec-Fetch-Site": "same-site"}, {"Origin": "http://evil.example"}):
        r = c.post(RUTA, json={"codigo": codigo, "modo": "generar"}, headers=cab)
        assert r.status_code == 403, cab
        assert r.json()["detail"] != TEXTO_403
        encontrado = _aparece(codigo, r.text)
        assert not encontrado, "un valor secreto aparece donde no debe"
        assert r.headers.get_list("set-cookie") == []
    assert _archivos(tmp_path) == antes
    assert not auth.SECRET_FILE.exists()
    # Sin Sec-Fetch-Site ni Origin (curl) pasa: el codigo es la guarda.
    estado = c.post(RUTA, json={"codigo": codigo, "modo": "generar"}).status_code
    assert estado == 200


def test_configurar_no_escribe_paso_de_historial(monkeypatch, capsys):
    llamadas = []
    monkeypatch.setattr(ramas, "registrar_pendientes", lambda lote: llamadas.append(lote))
    codigo = _preparar(capsys)
    estado = _configurar({"codigo": codigo, "modo": "generar"}).status_code
    assert estado == 200
    assert llamadas == []


def test_registro_de_una_configuracion_sin_clave(caplog, capsys):
    caplog.set_level("DEBUG")
    codigo = _preparar(capsys)
    caplog.clear()  # la linea del arranque lleva el codigo; aqui cuenta lo que venga despues
    r = _configurar({"codigo": codigo, "modo": "generar"})
    assert r.status_code == 200
    k = r.json()["clave"]
    salida = capsys.readouterr()
    encontrado = _aparece(k, caplog.text, salida.out, salida.err)
    assert not encontrado, "la clave aparece en el registro"
    encontrado = _aparece(codigo, caplog.text, salida.out, salida.err)
    assert not encontrado, "el codigo aparece tras configurar"


def test_publicar_nunca_pisa_una_clave(tmp_path):
    clave.publicar(PROPIA)
    with pytest.raises(FileExistsError):
        clave.publicar(CLAVE_FALSA)
    intacta = _h(auth.SECRET_FILE.read_text()) == _h(PROPIA)
    assert intacta, "publicar piso la clave existente"
    assert sorted(p.name for p in auth.SECRET_FILE.parent.iterdir()) == ["forja_token"]
    assert clave.validar_propia(PROPIA) and clave.validar_propia("a" * 20) and clave.validar_propia("a" * 128)
    assert not clave.validar_propia("a" * 19) and not clave.validar_propia(None)
    assert not clave.validar_propia("a" * 20 + "\n")


# ------------------------------------------------- arranque y recordatorio

def test_arranque_configurado_no_crea_nada(monkeypatch, tmp_path, capsys):
    monkeypatch.setenv("FORJA_TOKEN", CLAVE_FALSA)
    antes = _archivos(tmp_path)
    with TestClient(app) as c:
        assert c.get("/acceso/estado").json()["estado"] == "configurada"
    assert not auth.SECRET_FILE.parent.exists() and not auth.TOKEN_FILE.exists()
    assert _archivos(tmp_path) == antes
    n_lineas = len(_lineas(capsys.readouterr().err))
    assert n_lineas == 0, "lineas de configuracion inesperadas"


def test_arranque_configurado_borra_un_codigo_viejo(capsys):
    auth.SECRET_FILE.parent.mkdir(mode=0o700)
    auth.SECRET_FILE.write_text(CLAVE_FALSA)
    _archivo_codigo().write_text(_h("VIEJO"))
    with TestClient(app):
        pass
    assert sorted(p.name for p in auth.SECRET_FILE.parent.iterdir()) == ["forja_token"]
    assert auth.obtener_token() == CLAVE_FALSA
    n_lineas = len(_lineas(capsys.readouterr().err))
    assert n_lineas == 0, "lineas de configuracion inesperadas"


def test_arranque_sin_configurar_una_linea_y_solo_la_huella(capsys):
    with TestClient(app) as c:
        lineas = _lineas(capsys.readouterr().err)
        n_lineas = len(lineas)
        assert n_lineas == 1, "se esperaba una linea de configuracion"
        codigo = _codigo_de(lineas[0])
        con_enlace = f"Abre {cliente_mcp._base_publica()}/#configurar=" in lineas[0]
        assert con_enlace, "la linea no lleva el enlace esperado"
        texto = _archivo_codigo().read_text()
        en_claro = _aparece(codigo, texto) or _aparece(clave.normalizar(codigo), texto)
        assert not en_claro, "el archivo del codigo guarda el codigo en claro"
        solo_huella = texto == _h(clave.normalizar(codigo))
        assert solo_huella, "el archivo no guarda la huella del codigo normalizado"
        assert stat.S_IMODE(_archivo_codigo().stat().st_mode) == 0o600
        assert c.get("/acceso/estado").json()["estado"] == "sin_configurar"
        estado = _configurar({"codigo": codigo, "modo": "generar"}, c).status_code
        assert estado == 200
    assert not _archivo_codigo().exists()


def test_recordatorio(monkeypatch, capsys):
    codigo = _preparar(capsys)
    # 1. El codigo de este proceso: se repite la misma linea.
    clave.recordar()
    lineas = _lineas(capsys.readouterr().err)
    n_lineas = len(lineas)
    assert n_lineas == 1, "se esperaba una linea de configuracion"
    mismo = _codigo_de(lineas[0]) == codigo
    assert mismo, "el recordatorio cambio el codigo"
    # 2. Una huella que este proceso no genero (la escribio `restablecer`): linea sin codigo.
    _archivo_codigo().write_text(_h("OTROCODIGO"))
    clave.recordar()
    sin_codigo = _lineas(capsys.readouterr().err) == [LINEA_SIN_CODIGO]
    assert sin_codigo, "tras restablecer la linea no debe llevar codigo"
    # 3. Sin archivo: genera uno y lo anuncia.
    _archivo_codigo().unlink()
    clave.recordar()
    lineas = _lineas(capsys.readouterr().err)
    n_lineas = len(lineas)
    assert n_lineas == 1, "se esperaba una linea de configuracion"
    nuevo = _codigo_de(lineas[0])
    huella_nueva = _archivo_codigo().read_text() == _h(clave.normalizar(nuevo))
    assert huella_nueva, "el archivo no guarda la huella del codigo anunciado"
    # 4. Configurada: nada que recordar y el codigo viejo desaparece.
    monkeypatch.setenv("FORJA_TOKEN", CLAVE_FALSA)
    clave.recordar()
    n_lineas = len(_lineas(capsys.readouterr().err))
    assert n_lineas == 0, "lineas de configuracion inesperadas"
    assert not _archivo_codigo().exists()


def test_recordatorio_periodico_se_cancela(monkeypatch):
    import asyncio

    llamadas = []
    monkeypatch.setattr(clave, "INTERVALO_RECORDATORIO_S", 0.01)
    monkeypatch.setattr(clave, "recordar", lambda: llamadas.append(1))

    async def correr():
        tarea = asyncio.create_task(clave.recordatorio_periodico())
        for _ in range(200):
            if len(llamadas) >= 2:
                break
            await asyncio.sleep(0.01)
        tarea.cancel()
        with pytest.raises(asyncio.CancelledError):
            await tarea

    asyncio.run(correr())
    assert len(llamadas) >= 2


# ------------------------------------------------ proceso real (sin navegador)

def _puerto_libre() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _arrancar(env: dict, registro: Path, base: str) -> subprocess.Popen:
    with registro.open("w") as f:
        proc = subprocess.Popen(
            [sys.executable, "-m", "uvicorn", "main:app", "--host", "127.0.0.1", "--port", base.rsplit(":", 1)[1]],
            env=env, stdout=f, stderr=f)
    fin = time.monotonic() + 90
    with httpx.Client(base_url=base, timeout=5) as c:
        while True:
            try:
                if c.get("/salud").status_code == 200:
                    return proc
            except httpx.HTTPError:
                pass
            if proc.poll() is not None or time.monotonic() > fin:
                proc.kill()
                raise AssertionError("el backend de prueba no arranco (ver su registro en tmp_path)")
            time.sleep(0.2)


def _parar(proc: subprocess.Popen) -> None:
    proc.terminate()
    try:
        proc.wait(timeout=20)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait(timeout=10)


def test_primer_arranque_en_un_proceso_real(tmp_path):
    raiz = tmp_path / "real"
    secretos = raiz / "secretos"
    secretos.mkdir(parents=True, mode=0o700)
    (raiz / "datos").mkdir()
    base = f"http://127.0.0.1:{_puerto_libre()}"
    env = {k: v for k, v in os.environ.items()
           if k not in ("FORJA_TOKEN", "FORJA_TOKEN_VIVO", "FORJA_SESIONES_FILE")}
    env.update(FORJA_DATA_DIR=str(raiz / "datos"), FORJA_SECRET_FILE=str(secretos / "forja_token"),
               FORJA_HTTP_BASE_URL=base, FORJA_PUBLIC_URL=base)
    registro1, registro2 = raiz / "uno.log", raiz / "dos.log"
    proc = _arrancar(env, registro1, base)
    try:
        lineas = _lineas(registro1.read_text())
        n_lineas = len(lineas)
        assert n_lineas == 1, "se esperaba una linea de configuracion"
        codigo = _codigo_de(lineas[0])
        con_enlace = f"Abre {base}/#configurar=" in lineas[0]
        assert con_enlace, "la linea no lleva el enlace esperado"
        with httpx.Client(base_url=base, timeout=30) as c:
            assert c.post("/mcp", json={}).status_code == 401
            assert c.get("/papelera").status_code == 401
            r = c.post(RUTA, json={"codigo": "WWWWW-WWWWW", "modo": "generar"})
            assert r.status_code == 403
            r = c.post(RUTA, json={"codigo": codigo, "modo": "generar"})
            assert r.status_code == 200
            assert r.headers.get("set-cookie", "").startswith("forja_sesion=")
            k = r.json()["clave"]
            init = {"jsonrpc": "2.0", "id": 1, "method": "initialize",
                    "params": {"protocolVersion": "2025-06-18", "capabilities": {},
                               "clientInfo": {"name": "t", "version": "0"}}}
            cab = {"X-Forja-Token": k, "Accept": _ACCEPT, "Content-Type": "application/json"}
            c.cookies.clear()
            estado = c.post("/mcp", headers=cab, content=json.dumps(init)).status_code
            assert estado == 200
            assert c.post("/mcp", headers={"Accept": _ACCEPT}, json=init).status_code == 401
            estado = c.post(RUTA, json={"codigo": codigo, "modo": "generar"}).status_code
            assert estado == 409
            assert not (secretos / "configuracion.codigo").exists()
            assert c.get("/acceso/estado").json()["estado"] == "configurada"
    finally:
        _parar(proc)
    texto = registro1.read_text()
    assert "[acceso] Forja configurada (dispositivo s_" in texto
    encontrado = _aparece(k, texto)
    assert not encontrado, "la clave aparece en el registro del servidor"
    proc = _arrancar(env, registro2, base)
    try:
        n_lineas = len(_lineas(registro2.read_text()))
        assert n_lineas == 0, "lineas de configuracion inesperadas"
        with httpx.Client(base_url=base, timeout=30) as c:
            assert c.get("/acceso/estado").json()["estado"] == "configurada"
            estado = c.get("/papelera", headers={"X-Forja-Token": k}).status_code
            assert estado == 200
    finally:
        _parar(proc)
    assert not (secretos / "configuracion.codigo").exists()
    encontrado = _aparece(k, registro2.read_text())
    assert not encontrado, "la clave aparece en el registro del servidor"
