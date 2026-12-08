"""Los archivos del visor se revalidan siempre (ADR 0033): `Cache-Control:
no-cache` + ETag/Last-Modified, y una peticion condicional devuelve 304."""
from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from main import app

client = TestClient(app)

RUTAS = ["/static/js/api.js", "/static/ar.html", "/static/css/forja-base.css", "/"]


@pytest.mark.parametrize("ruta", RUTAS)
def test_respuesta_con_no_cache(ruta):
    r = client.get(ruta)
    assert r.status_code == 200
    assert r.headers["cache-control"] == "no-cache"
    assert r.headers.get("etag") or r.headers.get("last-modified")


@pytest.mark.parametrize("ruta", RUTAS)
def test_peticion_condicional_devuelve_304(ruta):
    primera = client.get(ruta)
    cond = {}
    if primera.headers.get("etag"):
        cond["If-None-Match"] = primera.headers["etag"]
    if primera.headers.get("last-modified"):
        cond["If-Modified-Since"] = primera.headers["last-modified"]
    r = client.get(ruta, headers=cond)
    assert r.status_code == 304
    assert r.content == b""
    assert r.headers["cache-control"] == "no-cache"


