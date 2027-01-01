---
tipo: decision
titulo: "Forja con su propio Claude: limpio, al día y con el modelo justo"
estado: aceptada
revisado: 2026-12-31
sustituye:
sustituida_por:
---
# ADR 0056: Forja con su propio Claude

## Contexto

Para que alguien contestara en la conversación (ADR 0055) había que dejar una terminal abierta con `scripts/agente.sh`, y ese Claude era el de la persona, con sus conectores, sus habilidades y sus reglas. El ADR 0055 descartó lanzarlo desde Forja porque obligaba a meter las credenciales de la persona dentro de Forja.

## Decisión

**Dos contenedores al lado de Forja, no dentro.** `forja-agente` tiene Claude Code; `forja-portero` le presta la cuenta. El proceso que habla con internet y lleva una cuenta no ve los documentos ni la clave de Forja, y se actualiza o se cae sin tocar a Forja. Usan la misma imagen.

```mermaid
flowchart LR
    H["Carpeta de Claude<br/>del anfitrión"] -- "solo lectura" --> P["forja-portero<br/>sin red"]
    P -- "permiso de unas horas" --> A["forja-agente<br/>Claude Code"]
    A -- "espera larga, llave propia" --> F["forja<br/>/motor y /mcp"]
    A --> C["Anthropic"]
    N["Página"] <--> F
```

**La sesión se presta, no se copia.** El portero solo saca el permiso temporal. La llave que lo renueva vale una sola vez: usarla aquí desconectaría al Claude de la persona. Cuando ese Claude renueva su sesión, el portero presta el permiso nuevo. Si caduca sin que nadie lo use, la página lo dice y ofrece **conectar una cuenta propia** sin terminal: se abre una página de Claude y se pega un código. Esa sesión sí es de Forja y se renueva sola.

**Una llave que solo abre lo suyo.** Forja crea otra llave, distinta de la clave, que vale para `/mcp` y `/motor/*`. El motor no abre puertos: pregunta a Forja y espera.

**Limpio.** Un proceso por encargo, sin consola, sin archivos, sin internet, sin habilidades y sin la configuración de nadie. Solo tiene las herramientas de Forja, menos las de borrar piezas y las de ponerse a la escucha. Cada encargo continúa la conversación anterior.

**Siempre al día.** Mira si hay versión nueva al arrancar y cada hora. La baja, comprueba la suma que publica Anthropic y que arranca de verdad, y la estrena entre encargos. Si una versión falla, vuelve a la anterior. La descarga va primero por npm, donde está el mismo binario comprimido.

**El modelo justo para cada cosa.** En **Automático**, Forja elige modelo y esfuerzo según el mensaje y dice cuál y por qué: poco para un retoque o una pregunta, más para un cambio de forma, a fondo para una pieza nueva o si algo no salió (`app/modelo_auto.py`, sin llamadas a ningún modelo). A mano se elige entre los modelos de la cuenta, que los da el propio Claude Code.

**Se ve mientras lo hace.** Lo que piensa, lo que dice y el guion según lo escribe llegan por `GET /agente/vivo`, avisado por un evento en vivo. Son fotogramas: a quien va lento se le saltan.

**Tres ideas.** Un encargo lo hacen tres Claudes a la vez, cada uno con un enfoque. Cada paso va con el suyo porque el proceso dice qué encargo lleva. Se elige una y la conversación sigue donde la dejó ese Claude.

**Un reinicio de Forja no pierde el encargo.** El motor espera a que vuelva y Claude sigue donde estaba.

**Gastar pide la clave.** Con el Claude de dentro, dejar un encargo, pararlo o cambiar el modelo exige la sesión de Forja. Antes bastaba con abrir la página.

## Consecuencias

- Cada versión de Claude Code ocupa unos 330 MB y se guardan dos.
- «Tres ideas» gasta como tres encargos.
- Con la sesión prestada, el gasto cuenta en el mismo límite que el Claude del equipo. La página enseña cuánto queda.
- Sin `FORJA_CLAUDE_DIR` no se presta nada: la cuenta se conecta desde la página.
- El portero lee con el uid 1000. Si la carpeta es de otro usuario, hay que conectar la cuenta desde la página.
- `scripts/agente.sh` y los agentes por MCP siguen valiendo. Con los dos a la vez, cada mensaje lo atiende quien lo recoja antes.
- El contenedor del agente puede salir a la red de casa, como cualquier otro. Claude no tiene con qué: solo sabe llamar a Forja.

## Alternativas descartadas

- **Claude Code dentro del contenedor de Forja**: tendría al alcance los documentos y la clave, y actualizarlo obligaría a reiniciar Forja.
- **Montar la carpeta de Claude en el contenedor del agente**: dos programas renovando la misma sesión acaban cerrándola.
- **Instalarlo en la imagen**: se quedaría en la versión del día en que se construyó.
- **Un modelo que elija el modelo**: cuesta una llamada y un par de segundos en cada mensaje para decidir casi siempre lo mismo.
