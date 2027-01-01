---
tipo: referencia
titulo: API HTTP de Forja
estado: vigente
revisado: 2026-12-14
fuentes: app/main.py, app/documents.py, app/ramas.py, app/fusion.py, app/historial_grafo.py, app/assembly_routes.py, app/design_routes.py, app/notes.py, app/perfiles.py, app/cupon.py, app/bridges.py, app/papelera_routes.py, app/galeria_ejemplos.py, app/agente.py, app/incorporar.py, app/errores_cliente.py, app/acceso.py, app/sesiones.py, app/limitador.py, app/auth.py, mcp_server/http_app.py
---
# API HTTP

## Qué es

Las rutas REST que usan el visor web y el servidor MCP. Todas escuchan en el puerto 8710. La columna **Token** indica si la ruta exige la clave: la cabecera `X-Forja-Token` o, desde el visor, una [sesión del navegador](#acceso-sesiones-del-navegador) con una petición del mismo origen. La mayoría de las rutas que modifican lo exigen, pero no todas: las que modifican y quedan abiertas están listadas por nombre al final del contrato. Las rutas `GET` están abiertas, salvo `GET /papelera`, que sí exige token. Para las herramientas MCP equivalentes, mira [Herramientas MCP](mcp-herramientas.md).

## Contrato

### Documentos y geometría

| Ruta | Token | Qué hace |
|---|---|---|
| `GET /salud` | no | Estado, versión de Forja (`forja`) y versiones del kernel |
| `GET /version` | no | `{"version", "avisa", "nuevas": [{"version", "fecha", "notas", "url"}], "esta", "mirado_hace_s", "sin_respuesta", "boton", "pedida", "progreso"}`. Pregunta a GitHub como mucho cada 12 h ([ADR 0059](../../decisions/0059-avisar-y-actualizar.md)) |
| `POST /version/buscar` | no, desde la página de Forja | Pregunta a GitHub ahora, como mucho una vez por minuto; responde como `GET /version` |
| `POST /version/actualizar` | solo sesión | 202 `{"pedida": true}`: deja el pedido para `scripts/actualizar.sh`. 401 con la clave del agente; 409 si el botón está apagado o no hay versión nueva |
| `DELETE /version/actualizar` | solo sesión | Retira el pedido que nadie ha recogido |
| `GET /eventos` | no | Flujo SSE en vivo (`documento_actualizado` y similares) |
| `GET /` | no | El visor web |
| `POST /mcp` | sí | Servidor MCP por HTTP. Exige el token en `X-Forja-Token` o en `Authorization: Bearer`; sin un token válido, 401 ([Conectar un agente](../guia/conectar-agente.md)). Nunca acepta la sesión del navegador; las claves incorrectas cuentan en el mismo límite que en REST |
| `GET /documentos`, `GET /documentos/{id}` | no | Lista y detalle |
| `POST /documentos` | no | Sube un archivo desde el visor; 413 por encima de `FORJA_MAX_UPLOAD_MB` |
| `POST /documentos/desde_ruta` | sí | Abre un archivo de una ruta permitida |
| `POST /documentos/script` | sí | Ejecuta un script build123d en el sandbox |
| `DELETE /documentos/{id}` | sí | Elimina el documento |
| `GET\|POST /documentos/{id}/parametros` | POST sí | Lee o cambia los parámetros |
| `GET /documentos/{id}/cotas`, `POST .../cotas/aplicar` | POST sí | Cotas editables |
| `GET\|POST /documentos/{id}/materiales` | POST sí | Material, color y extrusor por pieza (`null` quita) |
| `GET /documentos/{id}/fdm` | no | Comprobación de imprimibilidad |
| `GET /documentos/{id}/malla` | no | Malla para el visor, cacheada por revisión |
| `GET\|HEAD /documentos/{id}/descarga/{nombre}.{stl\|3mf}` | no | Descarga para Orca ([guía](../guia/abrir-en-orca.md)); 400 sin geometría, 404 desconocido, 413 por encima de 1 000 000 de triángulos |
| `GET /documentos/{id}/exportar` | no | Exportación a `stl`, `step`, `3mf`, `svg`, `pdf` y `dxf` |
| `GET /documentos/{id}/colisiones`, `.../percibir`, `.../medidas` | no | Colisiones, percepción espacial en texto y pares más cercanos |
| `GET /documentos/{id}/captura` | no | PNG; admite `explosion` (0 a 1), `foco` y `radio` |
| `disposicion=<nombre>` en `/malla`, `/captura`, `/colisiones`, `/percibir`, `/fdm` y `/exportar` | no | Lee otra disposición de las mismas piezas ([ADR 0043](../../decisions/0043-disposiciones.md)); 404 si no existe. Sin el parámetro, `/fdm` y las salidas `stl` y `3mf` usan el plato, si lo hay, y el resto la principal |
| `GET /documentos/{id}/caras`, `.../caras_triangulos` | no | Caras para selección en el visor |
| `POST /documentos/{id}/cupon` | sí | Cupón de prueba ([guía](../guia/ciclo-fdm.md)) |
| `POST /documentos/{id}/incorporar`, `.../incorporar_archivo` | sí | Mete la geometría de otro documento (`{desde, piezas?}`) o de un archivo |
| `GET /documentos/{id}/resistencia`, `.../montaje`, `.../rasgos`, `.../desviacion` | no | Análisis de resistencia, montaje, rasgos de malla y desviación |

### Historial, ramas y fusión

| Ruta | Token | Qué hace |
|---|---|---|
| `GET /documentos/{id}/historial` | no | Instantáneas de `main` |
| `POST .../restaurar` | sí | Restaura una instantánea |
| `GET .../deshacer`; `POST .../deshacer`, `.../rehacer` | POST sí | Cursor de deshacer (`puede_deshacer`, `puede_rehacer`, `cabeza`, `destino_*`); el `POST` lleva `{esperado}` y responde 409 si el historial cambió |
| `GET\|POST /documentos/{id}/ramas` | POST sí | Lista (`{activa, ramas}`) y crea (`{nombre, desde?}`) |
| `POST .../ramas/{rama}/activar`, `.../renombrar`; `DELETE .../ramas/{rama}` | sí | Cambiar, renombrar y borrar (ni `main` ni la activa) |
| `GET .../ramas/{rama}/pasos?limite=` | no | Pasos: `sha_corto`, fecha, autor, mensaje, revisión |
| `GET .../comparar?a=&b=` | no | Diferencias por pieza, Δvolumen, Δbbox, parámetros y materiales |
| `GET .../comparar/malla?ref=` | no | Malla de un paso para la vista superpuesta |
| `GET .../mezcla` | no | Qué versiones se pueden mezclar: `{sirve, porque}` o `{activa, valores, esquinas, distintas, medidas}` ([ADR 0062](../../decisions/0062-mezclar-versiones.md)) |
| `POST .../mezcla/ensayo` | sí | `{valores, malla?}` → sobre `FJM1`: lo que mide la pieza y su malla, con los mismos triángulos que la de ahora donde las caras casan; no cambia el documento |
| `POST .../mezcla` | sí | `{valores, porque?}` → rama nueva `mezcla-N`, activa |
| `POST .../ramas/fusionar` | sí | `{desde, piezas?, estrategia?, forzar?, simular?}` |
| `GET\|POST .../hitos`; `DELETE .../hitos/{nombre}` | POST y DELETE sí | Hitos con nombre sobre pasos |
| `GET .../ramas/{rama}/pasos_curados?vista=hitos\|visibles\|todos`; `POST .../pasos/ocultar` | POST sí | Vista curada sin reescribir la historia |
| `GET .../grafo?limite=&pieza=` | no | Todos los pasos de todas las ramas en orden topológico, con `padres`, `ramas`, `puntas`, `hitos` y `cambios` |
| `GET .../pasos/{sha}/miniatura.png?pieza=` | no | Miniatura de 256×192 cacheada |
| `POST .../piezas/{pieza}/restaurar` | sí | `{desde, forzar?, simular?}`: devuelve una pieza a ese paso |
| `POST .../pasos/{sha}/restaurar` | sí | El documento completo a ese paso, como paso nuevo |

### Ensamble y puentes

| Ruta | Token | Qué hace |
|---|---|---|
| `GET /documentos/{id}/ensamble` | no | Piezas, articulaciones y valores |
| `GET .../ensamble/movimiento` | no | Cómo se mueve el conjunto según sus posturas: `{movimiento}` con cuerpos, articulaciones y posturas, o `null`. `?disposicion=` mide desde otra ([ADR 0063](../../decisions/0063-posturas-que-se-mueven.md)) |
| `POST`, `DELETE /documentos/{id}/ensamble` | sí | Definir y quitar articulaciones |
| `POST .../ensamble/pose` | sí | Aplicar una pose |
| `GET .../ensamble/escenas`, `.../comprobar-posicion`, `.../captura-choque`; `POST .../comprobar-escena`, `.../comprobar-recorrido`, `.../barrido` | no | Comprobaciones de movimiento |
| `GET /puentes`, `GET /puentes/suspension/config`, `.../blender/escena`, `.../kybercore/salud` | no | Estado de los puentes de solo lectura |
| `POST /puentes/suspension/pose`, `.../punto` | sí | Consultas de cálculo al simulador de suspensión |

### Indicaciones (diseño)

| Ruta | Token | Qué hace |
|---|---|---|
| `GET /design/capabilities` | no | Métodos y límites |
| `GET\|PUT /documentos/{id}/design` | PUT sí | Estado de diseño |
| `POST .../design/query` | sí | Lote de consultas |
| `GET .../design/referencias?pieza=&tipo=` | no | Referencias de aristas o caras con su huella |
| `GET .../design/topologia?pieza=`; `POST .../design/ensayo` | no (solo desde el visor) | Caras y aristas de una pieza; resultado de un cambio sin guardarlo (sobre binario FJE1, [ADR 0047](../../decisions/0047-cinta-viva.md)) |
| `GET .../design/candidates`, `.../candidates/{key}/preview`; `POST .../design/candidates`, `.../candidates/{key}/apply`; `DELETE .../candidates/{key}` | POST y DELETE sí | Candidatos |
| `GET /design/jobs/{key}`; `POST /design/jobs/{key}/cancel` | cancelar sí | Trabajos en segundo plano |
| `GET .../design/export/{fmt}` | no | Exportación por roles y postura |
| `POST .../design/images`; `GET .../design/images/{key}` | subir sí | Fotos de referencia |
| `POST .../design/intents`, `POST .../intents/{iid}/user` | no | La persona crea una indicación y actúa sobre ella |
| `POST .../intents/{iid}/agent` | sí | Respuesta del agente a una indicación |

### Notas, perfiles, galería y agente

| Ruta | Token | Qué hace |
|---|---|---|
| `GET\|POST .../notas`; `DELETE\|PATCH .../notas/{id}` | no | Notas con pin |
| `POST .../trazos`; `DELETE\|PATCH .../trazos/{id}` | no | Trazos de pizarra |
| `GET /perfiles`, `GET /perfiles/{nombre}`; `POST /perfiles`, `POST /perfiles/probeta` | POST sí | Perfil de tolerancias y probeta |
| `GET /ejemplos`, `.../{id}/codigo`; `POST /ejemplos/{id}/abrir` | abrir sí | Galería de ejemplos |
| `POST .../papelera`, `.../conservar`; `GET /papelera`; `POST /papelera/{id}/restaurar`; `DELETE /papelera/{id}` | sí | Papelera y borradores |
| `GET\|POST /agente/presencia`; `GET /agente/senal` | no | Qué mira la persona (la publica el visor) |
| `POST /agente/senal` | sí | Lo que el agente le señala a la persona |
| `POST /agente/plan` | sí | `{pasos?, van, encargo?}`: el plan del encargo en marcha; lo tacha |
| `GET\|POST /taller`; `DELETE /taller/{id}` | POST y DELETE sí | Memoria de taller |

### Diseñar para una cabeza o un objeto

[ADR 0054](../../decisions/0054-tu-agente-y-el-mundo-real.md). La cabeza y el último objeto quedan en memoria; las conversaciones, una por diseño, en `.taller/charlas/`.

| Ruta | Token | Qué hace |
|---|---|---|
| `POST /agente/cabeza`, `POST /agente/cabeza/olvidar` | no (solo desde el visor) | La cabeza que hay medida, para el agente; y olvidarla |
| `GET /agente/cabeza` | sí | Sus medidas y puntos |
| `POST /agente/objeto` | no (solo desde el visor) | Qué documento es lo último que escaneó el teléfono |
| `POST /agente/encargo`; `GET /agente/encargo/{id}` | el `POST`, solo desde el visor, y con clave si está el Claude de Forja ([ADR 0056](../../decisions/0056-forja-con-su-propio-claude.md)) | Deja un encargo para el agente, y mira cómo va |
| `POST /agente/encargos/recoger`; `POST /agente/encargo/{id}/respuesta` | sí | El agente los recoge y contesta |
| `GET /agente/charla?hilo=&rev=`; `POST /agente/charla/vaciar`, `POST /agente/charla/visto` con `{hilo}` | no (los `POST`, solo desde el visor) | La conversación de un diseño (`hilo` es su documento), una línea de cada una de las demás y qué hace el agente; con la `rev` que ya se tiene, solo el estado. Vaciarla, o darla por leída ([ADR 0061](../../decisions/0061-una-conversacion-por-diseno.md)) |
| `GET /agente/escucha?espera=` | no | Vuelve cuando hay algo pendiente, o a los `espera` segundos (máximo 55): `{pendientes}`. No enseña el texto |
| `POST /agente/paso` | sí | Un paso del agente que empieza o acaba. Lo llama el servidor MCP |
| `GET /agente/claude` | no | El Claude de Forja: si está, versión, tipo de cuenta, modelos, límite gastado y ajustes ([ADR 0056](../../decisions/0056-forja-con-su-propio-claude.md)) |
| `PUT /agente/claude/ajustes` | sí | `{auto, modelo, esfuerzo}` |
| `POST /agente/claude/parar` | sí | Para `encargo`, o todo lo que tenga entre manos |
| `POST /agente/claude/cuenta` | sí | `entrar` (devuelve el enlace), `codigo`, `dejar`, `salir` o `actualizar` |
| `GET /agente/vivo` | no | Lo que piensa, dice o escribe en este instante, por encargo |
| `POST /agente/idea/{id}/elegir` | sí | Se queda con una de las tres ideas y sigue su conversación |
| `POST /motor/latido`, `/motor/vivo`, `/motor/dice`, `/motor/fin` | la llave del motor, en `X-Forja-Motor` | Lo que cuenta el contenedor `forja-agente`. La clave de Forja no vale aquí |
| `POST /agente/probar` | sí | Pone una pieza en la cabeza o junto al objeto, la enseña y devuelve cómo queda |

### Enlace con el teléfono

[ADR 0053](../../decisions/0053-a-tu-medida.md). `{lado}` es `movil` o `mesa`. Todo queda en memoria y caduca a los 20 minutos sin uso.

| Ruta | Token | Qué hace |
|---|---|---|
| `POST /enlace` | no (solo desde el visor) | Abre un enlace y devuelve `{"id"}`, un número aleatorio que viaja en el QR |
| `POST /enlace/{id}/{lado}` | no (solo desde el visor) | Deja un recado `{"tipo", …}` para el otro lado; 204. Hasta 96 KB; de cada tipo se guarda el último |
| `GET /enlace/{id}/{lado}/eventos` | no | Escucha lo que deja el otro lado (Server-Sent Events) |

### Acceso (sesiones del navegador)

Un navegador presenta la clave una vez y recibe una sesión propia, distinta de la clave ([ADR 0039](../../decisions/0039-clave-sesiones-y-primer-arranque.md)). Todas las respuestas de `/acceso/*`, y los 401 y 403 de los guardas de clave, llevan `Cache-Control: no-store`. Los cuerpos son JSON y los errores, textos fijos que nunca repiten lo enviado.

| Ruta | Token | Qué hace |
|---|---|---|
| `GET /acceso/estado` | no | `{"estado": "configurada"\|"sin_configurar", "clave_fija", "sesion", "dispositivo": {"id", "nombre"}\|null}`. `clave_fija` es verdadero si la clave la fija `FORJA_TOKEN`; `sesion`, si este navegador tiene sesión válida en una petición del mismo origen. Una cookie desconocida se borra |
| `POST /acceso/sesion` | la clave va en el cuerpo | `{"clave", "nombre_dispositivo"?}` → 200 `{"dispositivo": {"id", "nombre"}}` con la cookie `forja_sesion`. 400 «Solicitud no válida.» (JSON roto, más de 2 KB, tipos, nombre de más de 40 caracteres), 401 «Clave incorrecta.», 403 (origen o Host), 409 «Forja aún no está configurada.», 415 «Envía los datos como JSON.», 429 «Demasiados intentos. Espera {n} segundos.» con `Retry-After` |
| `DELETE /acceso/sesion` | no | Cierra la sesión de este navegador; siempre 204 y borra la cookie |
| `GET /acceso/dispositivos` | sí | `{"dispositivos": [{"id", "nombre", "origen", "creada", "ultimo_uso", "actual"}]}`, con fechas ISO-8601 en UTC; nunca huellas |
| `DELETE /acceso/dispositivos/{id}` | sí | 204 (si es el propio navegador, también borra su cookie); 404 «Ese navegador ya no tiene sesión.» |
| `POST /acceso/dispositivos/cerrar-todas` | solo sesión | `{"incluida_esta": bool}` → 200 `{"cerradas": n}`; con `incluida_esta`, también borra la cookie. La clave del agente sola da 401 |
| `POST /acceso/vinculo` | solo sesión | 200 `{"codigo", "caduca_s"}`: un código de un solo uso para entrar desde otro navegador con `/#vincular=<codigo>`. 401 sin sesión, también con la clave del agente; 409 sin configurar ([ADR 0058](../../decisions/0058-entrar-con-un-enlace.md)) |
| `POST /acceso/vinculo/usar` | el código va en el cuerpo | `{"codigo"}` → 200 `{"dispositivo"}` con la cookie `forja_sesion`. 400, 403 «Ese enlace ya se usó o caducó. Pide uno nuevo.» (o por el origen), 409 sin configurar, 415 y 429 como `POST /acceso/sesion` |
| `POST /acceso/clave/rotar` | solo sesión del navegador | `{"confirmar": true}` → 200 `{"clave", "comando_registro", "comando_quitar", "url_mcp"}`: la clave nueva sale solo en este cuerpo y la anterior deja de valer al instante, sin reiniciar; las sesiones de navegador siguen abiertas. 400 «Confirma la rotación.» (falta `confirmar: true`) o «Solicitud no válida.», 401 sin sesión, 403 si llega `X-Forja-Token` sin sesión (la clave del agente nunca se rota a sí misma), 409 «Forja aún no está configurada.» o «La clave la fija FORJA_TOKEN en la configuración del contenedor; cámbiala allí.», 415 «Envía los datos como JSON.», 429 «Demasiados intentos. Espera {n} segundos.» con `Retry-After`, 500 «No se pudo guardar la clave nueva. La clave anterior sigue valiendo.» (la anterior sigue válida) |

La cookie es `forja_sesion`: `HttpOnly`, `SameSite=Strict`, `Path=/`, sin `Domain`, `Max-Age` de 400 días, y `Secure` solo si la página llegó por HTTPS (8711). Caduca tras 90 días sin uso. Una ruta con token la acepta solo con `Sec-Fetch-Site: same-origin` o, si el navegador no lo manda, en un `GET`/`HEAD` o con un `Origin` igual al `Host`; si no, 401 «token requerido». Si llega `X-Forja-Token`, solo cuenta la cabecera. Una cookie falsa, revocada o caducada recibe 401 y un `Set-Cookie` que la borra.

Límite de rotaciones: 5 por hora y sesión, y 10 por hora en total. Solo una rotación ejecutada gasta cupo. Si agotas el cupo o pierdes el acceso, la salida es `sh scripts/clave.sh restablecer` en el equipo de Forja ([ADR 0042](../../decisions/0042-rotacion-clave-y-dispositivos.md)).

Límite de intentos: 10 claves incorrectas **distintas** por IP y minuto, y 60 en total, por separado para la clave del agente (REST y `/mcp`) y para `POST /acceso/sesion`. Repetir la misma clave incorrecta no cuenta otra vez. Agotado el cupo, la respuesta es 429 «Demasiados intentos. Espera {n} segundos.» con `Retry-After`, pero solo para una clave incorrecta nueva: una clave correcta nunca se limita ni gasta cupo. La sesión no pasa por ese límite. Tras entrar por HTTPS (8711), el navegador no envía esa cookie `Secure` a la dirección HTTP plana (8710) del mismo equipo: usa 8711 de forma constante.

### Rutas que modifican y no piden token

Estas rutas escriben algo y no piden clave, pero **solo se aceptan desde la propia página de Forja** ([ADR 0040](../../decisions/0040-mismo-origen-rutas-abiertas.md)):

- `Host` ha de ser una IP, `localhost`, `forja.lan`, el equipo de `FORJA_PUBLIC_URL` o un nombre de `FORJA_NOMBRES`; si no, 403 «Forja no reconoce el nombre de equipo de esta dirección. Entra por la IP del equipo o añade el nombre a FORJA_NOMBRES.»
- Si el navegador manda `Sec-Fetch-Site`, solo vale `same-origin`; `same-site` (otro puerto local), `cross-site` y `none` dan 403 «Esta acción solo se acepta desde la página de Forja.» Sin esa cabecera pero con `Origin`, ha de coincidir con el `Host` (por `http://IP:8710` y por `https://IP:8711`).
- Sin ninguna de las dos cabeceras (`curl`, el servidor MCP, scripts) se atiende como antes: la red local sigue siendo de confianza.

Los `GET`/`HEAD` (visor, página AR, descargas para OrcaSlicer, eventos) y `POST /mcp` no se comprueban.

| Ruta | Por qué no pide clave |
|---|---|
| `POST /documentos` (subida del visor) | [ADR 0005](../../decisions/0005-mcp-backend-http-boundary.md): solo ejecutar código y leer rutas arbitrarias exigen token; la subida se protege con el tope `FORJA_MAX_UPLOAD_MB` |
| `POST .../notas`, `DELETE\|PATCH .../notas/{id}`, `POST .../trazos`, `DELETE\|PATCH .../trazos/{id}` | `app/notes.py`: contenido de editor acotado por los modelos de entrada, no ejecuta código ni lee rutas |
| `POST .../design/intents`, `POST .../design/intents/{iid}/user` | `app/design_routes.py`: explicar una indicación es contenido de editor; solo `/agent` y las rutas que cambian geometría exigen token |
| `POST /agente/presencia` | Sin motivo documentado en un ADR; guarda en memoria qué mira la persona |
| `POST /acceso/sesion`, `DELETE /acceso/sesion` | [ADR 0039](../../decisions/0039-clave-sesiones-y-primer-arranque.md): abren y cierran la sesión del navegador; la primera exige la clave en el cuerpo |
| `POST /agente/cabeza`, `POST /agente/cabeza/olvidar`, `POST /agente/objeto`, `POST /agente/encargo` (sin el Claude de Forja) | [ADR 0054](../../decisions/0054-tu-agente-y-el-mundo-real.md): avisos del visor o del teléfono; no tocan documentos |
| `POST /agente/charla/vaciar`, `POST /agente/charla/visto` | [ADR 0061](../../decisions/0061-una-conversacion-por-diseno.md): borra la conversación de un diseño, o la da por leída; no toca documentos |
| `POST /enlace`, `POST /enlace/{id}/{lado}` | [ADR 0053](../../decisions/0053-a-tu-medida.md): recados en memoria entre el teléfono y el ordenador; no tocan documentos |
| `POST /cliente/errores` | [ADR 0031](../../decisions/0031-registro-errores-cliente.md): los errores del navegador ocurren antes de que la persona escriba la clave; solo escribe una línea acotada en el log |

Las rutas `POST .../ensamble/comprobar-escena`, `.../comprobar-recorrido` y `.../barrido` tampoco piden token, pero no modifican: son comprobaciones de solo lectura.

## Límites

- Las rutas abiertas, también las que modifican, están al alcance de cualquier cliente que no sea un navegador en la red local (`curl`): no pongas Forja en una red no confiable ([Configuración](configuracion.md)).
- Una edición que no se puede verificar responde 422 y no escribe nada; un cambio concurrente responde 409.
- `POST /cliente/errores` es interno del visor y no forma parte del contrato; se lista arriba solo porque modifica sin token.

## Ejemplo

```bash
curl -s http://localhost:8710/salud
curl -s "http://localhost:8710/documentos/<id>/captura?explosion=0.5" -o explosion.png
```

## Ver también

- [Herramientas MCP](mcp-herramientas.md)
- [Formatos de datos](formatos-de-datos.md)
- [Historial y ramas](../guia/historial-y-ramas.md)
