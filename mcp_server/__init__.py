"""Forja MCP server package.

The MCP server is served by the `forja` container itself over Streamable
HTTP at `/mcp` (ADR-0008, ADR-0035); see `mcp_server/http_app.py`. Register
it with:

    claude mcp add --transport http forja-http http://localhost:8710/mcp --header "X-Forja-Token: <token>"

The stdio transport (`docker exec -i forja python -m mcp_server.server`) is
retired: `python -m mcp_server.server` exits with an error (ADR-0035).

`mcp_server.client` talks to the FastAPI backend over `http://localhost:8000`
(loopback inside the container); the tools never import `app/documents.py`
in-process. See `mcp_server/client.py`.
"""
