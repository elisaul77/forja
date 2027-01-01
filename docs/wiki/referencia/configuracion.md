---
tipo: referencia
titulo: Configuración: variables de entorno, servicios y seguridad
estado: vigente
revisado: 2026-12-14
fuentes: docker-compose.yml, Dockerfile, .env.example, app/auth.py, app/bridges.py, app/documents.py, app/papelera.py, app/sandbox/protocolo.py, mcp_server/client.py, mcp_server/tools.py, app/errores_cliente.py, app/sesiones.py, app/formas.py
---
# Configuración

## Qué es

Las variables de entorno, los servicios de `docker-compose.yml` y las reglas de seguridad que gobiernan una instalación de Forja.

## Contrato

| Nombre | Dónde | Valor por defecto | Para qué |
|---|---|---|---|
| `FORJA_FUENTES` | `.env` | `./fuentes` | Carpeta del anfitrión que Forja puede abrir en solo lectura (`/data/fuentes`) |
| `FORJA_CLAUDE_DIR` | `.env` | `./deploy/sin-claude` (vacía) | Carpeta de Claude del anfitrión (`~/.claude`), para prestar su sesión al Claude de Forja. Solo la ve `forja-portero`, en solo lectura ([ADR 0056](../../decisions/0056-forja-con-su-propio-claude.md)) |
| `FORJA_LLAVE_MOTOR` | servicio `forja` | `/run/agente/llave` | Dónde guarda Forja la llave de su Claude; se crea sola. Sin la variable no hay Claude dentro |
| `FORJA_MAX_UPLOAD_MB` | servicio `forja` | `100` | Tamaño máximo de `POST /documentos`; por encima responde 413 |
| `FORJA_PUBLIC_URL` | servicio `forja` | `http://localhost:8710` | Base con la que se componen `url_descarga` y `enlace_orca`; solo `http\|https://host[:puerto]`, cualquier otro valor vuelve al predeterminado sin fallar |
| `FORJA_AVISAR_VERSION` | servicio `forja` | `1` | Con `0`, Forja no pregunta a GitHub si hay versión nueva ([ADR 0059](../../decisions/0059-avisar-y-actualizar.md)) |
| `FORJA_NOMBRES` | servicio `forja` | vacío | Nombres de equipo (separados por comas) con los que se entra a Forja además de IP, `localhost`, `forja.lan` y el de `FORJA_PUBLIC_URL`; las rutas que modifican sin clave rechazan cualquier otro `Host` ([ADR 0040](../../decisions/0040-mismo-origen-rutas-abiertas.md)) |
| `FORJA_DATA_DIR` | proceso | `/data/documentos` | Directorio de datos ([formatos](formatos-de-datos.md)) |
| `FORJA_TOKEN` | proceso | sin definir | Fija el token (las pruebas lo usan); si no, se genera uno. Con la clave fijada así, la pantalla «Acceso» no puede rotarla: el botón queda desactivado y `POST /acceso/clave/rotar` responde 409; se cambia en la configuración del contenedor ([ADR 0042](../../decisions/0042-rotacion-clave-y-dispositivos.md)) |
| `FORJA_SECRET_FILE` | proceso | `/run/secrets/forja_token` | Ruta del secreto del token |
| `FORJA_SESIONES_FILE` | proceso | `sesiones.json` junto a `FORJA_SECRET_FILE`; si ese directorio no existe, `.sesiones.json` en `FORJA_DATA_DIR` | Archivo de las sesiones del navegador: solo huellas SHA-256, permisos 0600; borrarlo cierra todas las sesiones ([ADR 0039](../../decisions/0039-clave-sesiones-y-primer-arranque.md)) |
| `FORJA_CENTINELA_DIR`, `FORJA_TOKEN_VIVO`, `FORJA_TEST_BACKEND`, `FORJA_TEST_BACKEND_DATOS` | solo pruebas | — | Los fija `tests/hermetico.sh` o `tests/conftest.py` (ver [Pruebas](../desarrollo/pruebas.md)); no son configuración de una instalación |
| `FORJA_HTTP_BASE_URL` | servidor MCP | `http://localhost:8000` | Backend HTTP al que llama el servidor MCP |
| `FORJA_HEAVY_TIMEOUT` | servidor MCP | `180` (s) | Tiempo máximo de las llamadas pesadas |
| `FORJA_STAGING_DIR` | proceso | `/staging` | Directorio del volumen `staging` que `forja` comparte con `forja-sandbox` (`app/sandbox/protocolo.py`) |
| `FORJA_SANDBOX_SOCKET` | proceso | `$FORJA_STAGING_DIR/ejecutor/ejecutor.sock` | Socket Unix del ejecutor del sandbox |
| `FORJA_SANDBOX_PRECALENTADO` | servicio `forja-sandbox` | `1` | `1`: cada trabajo sale por `fork` de una plantilla que ya importó build123d (≈ 0,1 s por trabajo en vez de ≈ 3 s), con las mismas protecciones por trabajo. `0` o cualquier otro valor: un intérprete nuevo por trabajo, como antes. Si la plantilla falla, los trabajos corren igualmente con un intérprete nuevo. La respuesta del ejecutor y su registro dicen `modo=caliente` o `modo=frio`. Como el sandbox usa el `/app` de la imagen, el cambio llega al reconstruirla y recrear `forja-sandbox` ([ADR 0037](../../decisions/0037-sandbox-precalentado.md)) |
| `FORJA_BORRADOR_HORAS` | servicio `forja` | `24` | Horas que vive un [borrador](../producto/glosario.md#borrador) desde su última modificación; un valor inválido vuelve al predeterminado y deja un aviso en el log |
| `FORJA_BARRIDO_MIN` | servicio `forja` | `15` | Cada cuántos minutos corre el barrido de borradores caducados; mismo tratamiento de valores inválidos |
| `FORJA_CACHE_FORMAS_MB` | servicio `forja` | `512` | Memoria (MB estimados) de la caché de formas importadas, una por revisión de documento, que usan `percibir`, `check_colisiones`, `captura`, `caras`, `check_fdm`, `medidas` y las consultas de diseño. `0` la desactiva. Un valor inválido vuelve al predeterminado y deja un aviso en el log ([ADR 0038](../../decisions/0038-cache-de-formas-por-revision.md)) |
| `FORJA_CACHE_FORMAS_ENTRADA_MB` | servicio `forja` | `384` | Tamaño estimado (4 × el STEP + 8 MB) por encima del cual una forma no se guarda en esa caché y se importa en cada lectura; mismo tratamiento de valores inválidos |
| `FORJA_<SERVICIO>_ENABLED` | servicio `forja` | `1` para `suspension`, `0` para el resto | Activa un puente de solo lectura a un servicio local |
| `FORJA_<SERVICIO>_URL` | servicio `forja` | `http://host.docker.internal:8683` (`suspension`), `http://host.docker.internal:8100` (`kybercore`) | URL base del puente a ese servicio |
| `FORJA_BLENDER_HOST`, `FORJA_BLENDER_PORT` | servicio `forja` | `host.docker.internal`, `9877` | Dónde está el puente a Blender |

Servicios de compose: `forja` (puerto 8710, FastAPI con uid 1000), `forja-sandbox` (ejecuta los scripts sin red, sin secretos y con la raíz de solo lectura, comunicado solo por el volumen `staging`), `forja-agente` (Claude Code, sin puertos, sin documentos y sin la clave de Forja), `forja-portero` (le presta la sesión de Claude del anfitrión; sin red), `forja-https` (Caddy en el puerto 8711, para la [realidad aumentada](../guia/realidad-aumentada.md)) y `test` (perfil `test`, solo para la suite).

## Límites

- **Token.** `POST /documentos/script` (ejecuta Python arbitrario) y `POST /documentos/desde_ruta` (lee una ruta del disco) exigen el token en `X-Forja-Token` ([ADR 0005](../../decisions/0005-mcp-backend-http-boundary.md)), y también la mayoría de las demás rutas que modifican. No lo exigen la subida `POST /documentos` del visor (ADR 0005), las notas y los trazos, las indicaciones de la persona (`POST .../design/intents` y `.../intents/{iid}/user`), `POST /agente/presencia` ni `POST /cliente/errores` ([ADR 0031](../../decisions/0031-registro-errores-cliente.md)); la lista con su motivo está en [API HTTP](api-http.md#rutas-que-modifican-y-no-piden-token). Las rutas `GET` están abiertas, salvo `GET /papelera`. El token vive en el volumen `secretos`, montado en `/run/secrets` con permisos 0400 para el uid 1000. La persona lo escribe una sola vez, a mano, en el comando de registro de su propia terminal. Un agente nunca lo lee, lo imprime, lo copia ni lo pone en un comando que ejecuta. Nadie lo pega en un chat ni lo deja en un log o en el repositorio. El servidor MCP lo usa por dentro ([ADR 0013](../../decisions/0013-sandbox-y-secretos.md)). Las rutas con token aceptan también la sesión de un navegador que presentó la clave una vez: una cookie `forja_sesion` propia, revocable y válida solo en peticiones del mismo origen, que `/mcp` nunca acepta. Las claves incorrectas tienen un límite de intentos ([ADR 0039](../../decisions/0039-clave-sesiones-y-primer-arranque.md), [API HTTP](api-http.md#acceso-sesiones-del-navegador)).
- **Exposición.** `forja` escucha en todas las interfaces (`0.0.0.0:8710`), de modo que se abre desde otros equipos de la red.
- **Sandbox.** `forja-sandbox` ejecuta los scripts con `user: 65534:65534`, `network_mode: none`, raíz de solo lectura (`read_only`), `/tmp` en `tmpfs` de 512 MB, `pids_limit: 128`, `cap_drop: [ALL]` y `no-new-privileges`; solo monta el volumen `staging`, sin datos, fuentes ni secretos (`docker-compose.yml`, [ADR 0013](../../decisions/0013-sandbox-y-secretos.md)). Usa el `/app` de la imagen, no el montaje de desarrollo: tras cambiar `app/sandbox/` hay que reconstruir la imagen. Cada trabajo sale de una plantilla precalentada con sus propios límites, sesión, entorno y Landlock, y nunca ve lo que dejó el anterior ([ADR 0037](../../decisions/0037-sandbox-precalentado.md)). Forja trata todo lo que devuelve como dato no confiable.
- **Servidor.** `app/entrypoint.sh` arranca como root solo para trasladar el token legado al volumen `secretos`, migrar una vez `documentos_data` al uid 1000 y preparar `staging`; después baja al uid 1000 con `setpriv`, sin capacidades y con `no_new_privs`.
- Los puentes solo admiten rutas de cálculo puro: URL por variable de entorno, tope de 256 KB y 8 s.

## Pila tecnológica

Lo que fija `Dockerfile` y `requirements.txt`: Python 3.12 (imagen `python:3.12-slim-bookworm`), `build123d` 0.13.0 sobre `cadquery-ocp` 8.0.1.0.0 (OpenCascade) como kernel, `manifold3d` 3.5.4 para las booleanas de mallas, `python-fcl` 0.7.0.11 para colisiones, `trimesh` 5.1.0, `numpy`, FastAPI con uvicorn, y el SDK `mcp` 2.2.0 para el servidor MCP. `git` está instalado en la imagen porque es el motor del historial ([ADR 0014](../../decisions/0014-git-como-historial.md)). El visor es JavaScript sin paso de compilación, con `three.js` y `qrcode.js` incluidos en `app/web/static/vendor/` ([ADR 0002](../../decisions/0002-frontend-stack.md)). `forja-https` usa la imagen `caddy:2.8-alpine`.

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
