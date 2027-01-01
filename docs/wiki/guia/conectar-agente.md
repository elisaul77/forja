---
tipo: guia
titulo: Conectar un agente a Forja por MCP
estado: vigente
revisado: 2026-12-31
fuentes: mcp_server/server.py, mcp_server/client.py, app/auth.py, app/entrypoint.sh, docker-compose.yml, app/claude_dentro.py, app/claude_motor/motor.py, app/modelo_auto.py
---
# Conectar un agente a Forja

## Para qué sirve

Registrar Forja como servidor MCP en tu agente (por ejemplo Claude Code) para que cree y modifique piezas con las [52 herramientas](../referencia/mcp-herramientas.md).

## Antes de empezar

Forja arriba (`docker compose up -d`). El servidor MCP lo sirve el propio contenedor `forja` en `/mcp`; HTTP es el único transporte ([ADR 0035](../../decisions/0035-mcp-solo-http.md)).

## Pasos

1. Forja genera un token en el primer arranque y lo guarda como secreto del contenedor (volumen `secretos`, montado en `/run/secrets`). Eres tú quien lo registra, una sola vez, y tienes que tener la clave tú: el archivo es 0400 del uid 1000 del contenedor (`app/entrypoint.sh`, `app/auth.py`), el servidor MCP la usa por dentro y ninguna herramienta MCP la devuelve. La documentación de Forja y sus ADR no describen un comando ni una pantalla para mostrártela, así que esta guía no inventa uno: no se la pidas al agente ni le dejes leer el archivo ([ADR 0013](../../decisions/0013-sandbox-y-secretos.md)).
2. Registra el transporte HTTP: Streamable HTTP sin estado en `/mcp`, que sobrevive a `docker compose restart forja` sin reconectar ([ADR 0008](../../decisions/0008-mcp-http-transport.md)). El token viaja en la cabecera `X-Forja-Token` o como `Authorization: Bearer`; sin él, 401.

   ```bash
   claude mcp add --transport http forja-http http://localhost:8710/mcp --header "X-Forja-Token: <token>"
   ```

3. Pide al agente que empiece con `ponerse_al_dia`: una llamada que devuelve piezas, requisitos, indicaciones pendientes y últimos pasos.

El flujo típico del agente: `ejecutar_script` construye la pieza en el sandbox, `percibir`, `check_colisiones` y `check_fdm` devuelven números en lugar de imágenes, tú la ves en vivo y dejas notas o indicaciones que el agente lee con `leer_notas`, y `exportar` devuelve el enlace para [abrir en OrcaSlicer](abrir-en-orca.md).

### Del pedido a la impresora

```mermaid
sequenceDiagram
    autonumber
    actor U as Tú
    participant C as Claude (agente)
    participant F as Forja (API + MCP)
    participant S as Sandbox (sin red)
    participant V as Visor (navegador)
    participant O as OrcaSlicer

    U->>C: "Hazme una caja con tapa para este circuito"
    C->>F: ejecutar_script(codigo, nombre)
    F->>S: corre el script build123d aislado
    S-->>F: STEP + sólidos con nombre
    F->>F: valida, versiona y calcula la revisión
    F-->>V: evento SSE documento_actualizado
    V->>F: GET /malla (caché por revisión)
    F-->>V: malla nueva (la cámara no se mueve)
    F-->>C: {id, volumen, bbox, sólidos} (respuesta compacta)
    C->>F: check_fdm / check_colisiones / percibir
    F-->>C: solo los problemas, con números
    U->>V: dibuja una indicación sobre un plano con corte
    C->>F: leer_notas
    C->>F: ejecutar_script(documento_id) — corrige en el mismo documento
    F-->>V: el visor se actualiza solo
    U->>V: selecciona una pieza → "Abrir en Orca"
    V->>O: orcaslicer://open?file=…/descarga/pieza/x.3mf
    O->>F: descarga el 3MF (solo esa pieza)
```

## Hablar con tu agente

El botón **Tu agente**, arriba, abre la conversación. Pide una pieza o un cambio y verás qué piensa, el guion según lo escribe y la pieza dibujada según cambia. Puedes escribirle a mitad de trabajo, o pulsar **Parar**.

### El Claude que trae Forja

Forja tiene su propio Claude Code ([ADR 0056](../../decisions/0056-forja-con-su-propio-claude.md)): se instala solo, se pone al día solo y no carga nada de tu configuración. Solo necesita una cuenta. Elige una forma:

- **Prestarle la sesión de este equipo.** Una vez, en la carpeta de Forja, y vuelve a levantarla:

  ```bash
  echo "FORJA_CLAUDE_DIR=$HOME/.claude" >> .env
  docker compose up -d
  ```

- **Darle la suya.** En la conversación, abre el botón del modelo y pulsa **Conectar otra**. Se abre Claude, das permiso y pegas el código. No hace falta terminal.

El botón del modelo, junto a **Enviar**, decide quién piensa:

- **Automático** elige según lo que pidas: rápido para un retoque, a fondo para una pieza nueva. Cada respuesta dice con qué se hizo.
- También puedes fijar un modelo y cuánto lo piensa. Ahí mismo ves cuánto llevas gastado de tu límite.

**3 ideas** hace tres diseños distintos a la vez para que elijas uno. Gasta como tres encargos.

La primera vez que pides algo desde un navegador te pide la clave de Forja, porque gasta tu cuenta.

### Otras formas de que alguien escuche

- En una terminal, dentro de la carpeta de Forja: `sh scripts/agente.sh`. Usa el Claude de tu equipo.
- Desde un Claude abierto: «quédate a la escucha en Forja».

Si nadie escucha, la conversación lo dice y guarda tu mensaje hasta que alguien lo recoja ([ADR 0055](../../decisions/0055-hablar-con-tu-agente.md)).

## Qué puede salir mal

- «La sesión de este equipo ha caducado»: dura unas horas y solo la renueva el Claude de tu equipo. Úsalo una vez y vuelve sola, o conecta otra cuenta para Forja.
- «El Claude de Forja está apagado»: `docker compose up -d forja-agente forja-portero`. Qué le pasa: `docker compose logs forja-agente`; nunca imprime permisos ni llaves.
- El MCP deja de responder tras reiniciar el contenedor: el HTTP no guarda sesión, así que una llamada durante el reinicio falla una vez (conexión rechazada o 502) y la siguiente funciona sin reconectar. Comprueba `GET /salud`, espera al arranque y reintenta; el agente nunca te pide la clave. Si sigue caído, vuelve a registrarlo tú.
- Si registraste Forja por `docker exec`: ese registro ya no funciona; consulta la nota de abajo.
- El token lo escribes tú, una sola vez, a mano, en el comando de registro de tu propia terminal. Un agente nunca lo lee, lo imprime, lo copia ni lo pone en un comando que ejecuta. Nadie lo pega en un chat ni lo deja en un log o en el repositorio (ADR [0013](../../decisions/0013-sandbox-y-secretos.md)).
- Rotar la clave: en el visor, botón **Acceso** de la barra superior → **Rotar la clave…** → confirma. La clave nueva se muestra una sola vez, enmascarada, con dos comandos para tu propia terminal: 1. `claude mcp remove forja-http` y 2. el `claude mcp add …` con la clave nueva. Pulsa **Ya la guardé** cuando los hayas ejecutado. La clave anterior deja de valer al instante, sin reiniciar; el agente queda sin acceso hasta que lo registres de nuevo. Si rotas porque alguien pudo ver la clave, rota primero y cierra después las demás sesiones ([Acceso desde el visor](primeros-pasos.md#acceso-clave-y-sesiones-de-navegador)). Si responde «Demasiados intentos» o perdiste el acceso, ejecuta `sh scripts/clave.sh restablecer` en el equipo de Forja. Con `FORJA_TOKEN` fijado en el contenedor el botón está desactivado ([ADR 0042](../../decisions/0042-rotacion-clave-y-dispositivos.md)).
- Las acciones del visor que modifican algo y exigen token piden la clave en un cuadro de diálogo propio de Forja, no en el aviso del navegador; se conserva mientras dure la pestaña. Es la misma clave del registro. Otras acciones modifican sin pedirla (notas, trazos, indicaciones tuyas); la lista está en [API HTTP](../referencia/api-http.md#rutas-que-modifican-y-no-piden-token).

## Si registraste Forja por `docker exec`

El registro antiguo (`claude mcp add forja -- docker exec -i forja python -m mcp_server.server`) ya no funciona: `python -m mcp_server.server` sale con un error que apunta a esta guía. Se retiró porque moría en cada reinicio del contenedor, corría como root dentro del contenedor y actuaba con la clave sin que la presentara quien lo registró ([ADR 0035](../../decisions/0035-mcp-solo-http.md)). Quítalo tú, en tu propia terminal, con `claude mcp remove forja`, y registra `forja-http` como en el paso 2.

## Ver también

- [Herramientas MCP](../referencia/mcp-herramientas.md)
- [Indicaciones y candidatos](indicaciones.md)
- [Configuración](../referencia/configuracion.md)
