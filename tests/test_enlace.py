"""El enlace entre el teléfono y el ordenador (ADR 0053): recados en memoria, sin clave, que caducan."""
import asyncio
import json

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

import enlace
from main import app

client = TestClient(app)


@pytest.fixture(autouse=True)
def _sin_enlaces():
    enlace._enlaces.clear()
    yield
    enlace._enlaces.clear()


def _abrir() -> str:
    return client.post("/enlace").json()["id"]


def _leer(clave: str, lado: str, cuantos: int, mientras=None) -> list[dict]:
    """Los primeros recados que oye ese lado."""

    async def oir():
        flujo = enlace._flujo(enlace._enlaces[clave], lado)
        await anext(flujo)
        if mientras:
            mientras()
        salida = []
        while len(salida) < cuantos:
            trozo = await asyncio.wait_for(anext(flujo), 2)
            if trozo.startswith("data: "):
                salida.append(json.loads(trozo[6:]))
        await flujo.aclose()
        return salida

    return asyncio.run(oir())


def test_cada_lado_oye_solo_al_otro_y_lo_ultimo_de_cada_tipo():
    clave = _abrir()
    for n in range(3):
        assert client.post(f"/enlace/{clave}/movil", json={"tipo": "pose", "n": n}).status_code == 204
    client.post(f"/enlace/{clave}/movil", json={"tipo": "cabeza", "escala": 1})
    client.post(f"/enlace/{clave}/mesa", json={"tipo": "diseno", "d": {}})
    assert _leer(clave, "mesa", 2) == [{"tipo": "pose", "n": 2}, {"tipo": "cabeza", "escala": 1}]
    assert _leer(clave, "movil", 1) == [{"tipo": "diseno", "d": {}}]
    assert not any(enlace._enlaces[clave].oyentes.values()), "al cerrar se deja de escuchar"


def test_un_recado_no_puede_romper_el_flujo():
    clave = _abrir()
    recado = {"tipo": "diseno", "texto": "a\n\ndata: falso\r\u2028"}
    client.post(f"/enlace/{clave}/movil", json=recado)
    assert _leer(clave, "mesa", 1) == [recado]


@pytest.mark.parametrize("cuerpo", [b"", b"[]", b"{", b'{"tipo": 3}', b'{"tipo": "Con Espacios"}', b'{"tipo": "pose", "x": NaN}', b"[" * 50_000])
def test_lo_que_no_se_entiende_se_rechaza(cuerpo):
    clave = _abrir()
    assert client.post(f"/enlace/{clave}/movil", content=cuerpo).status_code == 422
    assert enlace._enlaces[clave].recados["movil"] == {}


def test_topes_de_tamano_y_de_tipos():
    clave = _abrir()
    grande = json.dumps({"tipo": "cabeza", "x": "a" * enlace.BYTES_MAXIMOS})
    assert client.post(f"/enlace/{clave}/movil", content=grande).status_code == 413
    codigos = [client.post(f"/enlace/{clave}/movil", json={"tipo": "abcdefghij"[n]}).status_code for n in range(enlace.TIPOS_MAXIMOS + 1)]
    assert codigos == [204] * enlace.TIPOS_MAXIMOS + [422]


def test_un_enlace_que_no_existe_o_un_lado_inventado():
    assert client.post("/enlace/nadie/movil", json={"tipo": "pose"}).status_code == 404
    assert client.get("/enlace/nadie/mesa/eventos").status_code == 404
    assert client.post(f"/enlace/{_abrir()}/otro", json={"tipo": "pose"}).status_code == 422


def test_otra_pagina_no_puede_escribir():
    clave = _abrir()
    ajena = {"Sec-Fetch-Site": "cross-site", "Origin": "http://evil.example"}
    assert client.post("/enlace", headers=ajena).status_code == 403
    assert client.post(f"/enlace/{clave}/movil", json={"tipo": "pose"}, headers=ajena).status_code == 403


def test_caduca_callado_pero_no_mientras_alguien_escucha(monkeypatch):
    callado, oido = _abrir(), _abrir()
    enlace._enlaces[oido].oyentes["mesa"].add(enlace._Oyente())
    ahora = enlace.time.monotonic() + enlace.CADUCA_S + 1
    monkeypatch.setattr(enlace.time, "monotonic", lambda: ahora)
    enlace._limpiar()
    assert callado not in enlace._enlaces and oido in enlace._enlaces


def test_con_todos_ocupados_sale_el_mas_callado_y_nunca_uno_en_uso():
    primero = _abrir()
    for _ in range(enlace.MAXIMO):
        _abrir()
    assert len(enlace._enlaces) == enlace.MAXIMO and primero not in enlace._enlaces
    for e in enlace._enlaces.values():
        e.oyentes["mesa"].add(enlace._Oyente())
    assert client.post("/enlace").status_code == 429


def test_tope_de_oyentes_por_lado():
    clave = _abrir()
    enlace._enlaces[clave].oyentes["mesa"].update(enlace._Oyente() for _ in range(enlace.OYENTES_MAXIMOS))
    with pytest.raises(HTTPException) as fallo:
        asyncio.run(enlace.escuchar(clave, "mesa"))
    assert fallo.value.status_code == 429
