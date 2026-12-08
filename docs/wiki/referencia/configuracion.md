---
tipo: referencia
titulo: Configuración: variables de entorno, servicios y seguridad
estado: vigente
revisado: 2026-12-08
fuentes: docker-compose.yml, .env.example, app/auth.py, app/bridges.py, app/documents.py, mcp_server/client.py
---
# Configuración

## Qué es

Las variables de entorno, los servicios de `docker-compose.yml` y las reglas de seguridad que gobiernan una instalación de Forja.

## Contrato

| Nombre | Dónde | Valor por defecto | Para qué |
|---|---|---|---|
| `FORJA_FUENTES` | `.env` | `./fuentes` | Carpeta del anfitrión que Forja puede abrir en solo lectura (`/data/fuentes`) |
| `FORJA_MAX_UPLOAD_MB` | servicio `forja` | `100` | Tamaño máximo de `POST /documentos`; por encima responde 413 |
| `FORJA_PUBLIC_URL` | servicio `forja` | `http://localhost:8710` | Base con la que se componen `url_descarga` y `enlace_orca`; solo `http\|https://host[:puerto]`, cualquier otro valor vuelve al predeterminado sin fallar |
| `FORJA_DATA_DIR` | proceso | `/data/documentos` | Directorio de datos ([formatos](formatos-de-datos.md)) |
| `FORJA_TOKEN` | proceso | sin definir | Fija el token (las pruebas lo usan); si no, se genera uno |
| `FORJA_SECRET_FILE` | proceso | `/run/secrets/forja_token` | Ruta del secreto del token |
| `FORJA_HTTP_BASE_URL` | servidor MCP | `http://localhost:8000` | Backend HTTP al que llama el servidor MCP |
| `FORJA_HEAVY_TIMEOUT` | servidor MCP | `180` (s) | Tiempo máximo de las llamadas pesadas |
| `FORJA_<SERVICIO>_ENABLED` | servicio `forja` | `1` para `suspension`, `0` para el resto | Activa un puente de solo lectura a un servicio local |
| `FORJA_BLENDER_HOST`, `FORJA_BLENDER_PORT` | servicio `forja` | `host.docker.internal`, `9877` | Dónde está el puente a Blender |

Servicios de compose: `forja` (puerto 8710, FastAPI con uid 1000), `forja-sandbox` (ejecuta los scripts sin red, sin secretos y con la raíz de solo lectura, comunicado solo por el volumen `staging`), `forja-https` (Caddy en el puerto 8711, para la [realidad aumentada](../guia/realidad-aumentada.md)) y `test` (perfil `test`, solo para la suite).

## Límites

- **Token.** `POST /documentos/script` (ejecuta Python arbitrario) y `POST /documentos/desde_ruta` (lee una ruta del disco), además de toda ruta que modifica, exigen el token en `X-Forja-Token` ([ADR 0005](../../decisions/0005-mcp-backend-http-boundary.md)). Vive en el volumen `secretos`, montado en `/run/secrets` con permisos 0400 para el uid 1000. Nunca se lee, imprime, copia a logs ni pone en una línea de comandos; el servidor MCP lo usa por dentro ([ADR 0013](../../decisions/0013-sandbox-y-secretos.md)). El resto de la API (GET, `/salud`, la subida `POST /documentos` del visor) está abierto sin token.
- **Exposición.** `forja` escucha en todas las interfaces (`0.0.0.0:8710`), de modo que se abre desde otros equipos de la red.
- **Sandbox.** Forja trata todo lo que devuelve el sandbox como dato no confiable.
- Los puentes solo admiten rutas de cálculo puro: URL por variable de entorno, tope de 256 KB y 8 s.

## Ejemplo

```bash
cp .env.example .env
docker compose up -d --build
curl -s http://localhost:8710/salud     # versiones del kernel y estado
```

## Ver también

- [Conectar un agente](../guia/conectar-agente.md)
- [Formatos de datos](formatos-de-datos.md)
- [Referencia de la API HTTP](api-http.md)
