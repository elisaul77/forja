---
tipo: decision
titulo: El MCP de Forja se sirve solo por HTTP; el transporte stdio se retira
estado: aceptada
revisado: 2026-12-08
sustituye: 0004-mcp-process-model.md, 0008-mcp-http-transport.md
sustituida_por:
---
# ADR 0035: El MCP de Forja se sirve solo por HTTP

## Contexto

El ADR 0004 definió el servidor MCP como un proceso por sesión lanzado con `docker exec -i forja python -m mcp_server.server` (stdio). El ADR 0008 añadió el transporte HTTP sin estado en `/mcp` y dejó stdio «como respaldo». Ese respaldo tiene tres problemas: muere con cada reinicio del contenedor y obliga a reconectar; corre como root dentro del contenedor; y obtiene la clave de Forja por su cuenta, de modo que actúa con ella sin que la haya presentado quien lo registró (ADR 0013).

## Decisión

El único transporte es Streamable HTTP en `POST /mcp` (`mcp_server/http_app.py`), con la clave en cabecera. `python -m mcp_server.server` ya no arranca ningún transporte, no lee la clave, imprime «transporte stdio retirado: registra forja-http» con el camino a la guía y sale con código distinto de cero. `crear_servidor()` y el `mcp` del módulo se conservan sin cambios (los usan HTTP y los tests); las 47 herramientas no cambian.

Esta decisión sustituye de 0004 la parte del proceso stdio por sesión vía `docker exec -i` y su comando de registro, y de 0008 la frase de que stdio queda como respaldo. El resto de 0004, 0005 y 0008 (mismo kernel, frontera HTTP loopback, HTTP sin estado, autenticación por cabecera) sigue vigente. 0004 y 0008 no se editan.

## Alternativas consideradas

- Mantener stdio «para depurar en local»: conserva el camino que actúa con la clave sin presentarla y deja un registro que muere en cada reinicio.
- Borrar `main()`: rompe `python -m mcp_server.server` con un error de Python opaco; un mensaje explícito dice qué hacer.

## Consecuencias

- Reiniciar o reconstruir `forja` no exige reconectar: una llamada durante el reinicio falla una vez y la siguiente funciona; el agente comprueba `GET /salud`, reintenta y nunca pide la clave.
- Quien tenga el registro antiguo debe quitarlo él mismo con `claude mcp remove forja`; la guía [conectar-agente](../wiki/guia/conectar-agente.md) lo explica.
- Se comprueba con `tests/test_mcp_solo_http.py` (la salida de `main()`, sin tocar la clave) y `tests/test_mcp_http.py` (el endpoint sigue listando las herramientas).
