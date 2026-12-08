"""MCP solo por HTTP (ADR-0035): el transporte stdio esta retirado.

`python -m mcp_server.server` ya no arranca ningun transporte, no lee el
secreto y sale con codigo distinto de cero y un mensaje que dice que hacer.
"""
from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

import auth
from main import app
from mcp_server import server

_ACCEPT = "application/json, text/event-stream"


def test_main_sale_con_error_y_mensaje(capsys, monkeypatch):
    def prohibido(*a, **k):
        raise AssertionError("main() no debe leer el token ni arrancar un transporte")

    monkeypatch.setattr(auth, "obtener_token", prohibido)
    monkeypatch.setattr(server.mcp, "run", prohibido)
    with pytest.raises(SystemExit) as exc:
        server.main()
    assert exc.value.code not in (0, None)
    err = capsys.readouterr().err
    assert "transporte stdio retirado" in err
    assert "forja-http" in err
    assert "conectar-agente" in err


def test_crear_servidor_y_mcp_siguen_ahi():
    assert server.crear_servidor() is not server.crear_servidor()
    assert server.mcp is not None


def test_http_sigue_listando_las_herramientas():
    with TestClient(app) as c:
        cab = {"X-Forja-Token": auth.obtener_token(), "Accept": _ACCEPT,
               "Content-Type": "application/json"}
        init = {"jsonrpc": "2.0", "id": 1, "method": "initialize",
                "params": {"protocolVersion": "2025-06-18", "capabilities": {},
                           "clientInfo": {"name": "t", "version": "0"}}}
        assert c.post("/mcp", headers=cab, content=json.dumps(init)).status_code == 200
        lista = {"jsonrpc": "2.0", "id": 2, "method": "tools/list"}
        r = c.post("/mcp", headers=cab, content=json.dumps(lista))
        assert r.status_code == 200
        assert len(r.json()["result"]["tools"]) == 47
