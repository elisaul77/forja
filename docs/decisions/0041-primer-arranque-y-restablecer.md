---
tipo: decision
titulo: Primer arranque con código de configuración y restablecer desde la terminal
estado: aceptada
revisado: 2026-12-09
sustituye:
sustituida_por:
---
# ADR 0041: Primer arranque con código de configuración y restablecer desde la terminal

## Contexto

El ADR 0039 (D-A) decidió que una instalación sin clave ya no la genere sola y que se configure desde el visor con un código de un solo uso, y dejó los detalles para la fase P3. Hasta ahora `auth.obtener_token()` generaba la clave la primera vez que se pedía y, si no existía el directorio del secreto, la escribía en `documentos_data`, que está montado desde el anfitrión. La persona no tenía ninguna forma soportada de recibir esa clave, y perderla sin un navegador con sesión no tenía arreglo.

Este ADR fija los detalles de P3 y no edita el 0039, que sigue vigente.

## Decisión

**Ninguna generación automática.** `auth.obtener_token()` devuelve la clave (secreto, `FORJA_TOKEN` o archivo legado, en ese orden) o `None`. Sin clave, Forja está `sin_configurar`: todas las rutas con clave y `/mcp` responden 401 «token requerido», y `verificar_clave` no consulta ni gasta el limitador porque no hay nada que adivinar. El cliente MCP interno no envía la cabecera si no hay clave.

**Código de configuración** (`app/clave.py`):

1. Son 10 caracteres base32 de Crockford y se muestran como `ABCDE-FGHJK`. Antes de comparar se normalizan: mayúsculas, sin espacios ni guiones, `O`→`0`, `I`/`L`→`1`.
2. En `configuracion.codigo`, junto al secreto (`/run/secrets`), solo se guarda el sha256 hexadecimal del código normalizado, escrito de forma atómica y con permisos 0600. La comparación se hace sobre huellas con `hmac.compare_digest`. El archivo existe si y solo si la instalación está sin configurar.
3. Al arrancar sin configurar, Forja crea un código nuevo (sustituye al anterior), lo guarda en claro solo en la memoria del proceso y escribe **una** línea en su salida de errores:
   `[acceso] Forja sin configurar. Abre {FORJA_PUBLIC_URL}/#configurar={CÓDIGO} (código {CÓDIGO}). Deja de valer al configurar.`
   La línea usa un logger propio con su manejador hacia stderr (nivel INFO, sin propagar), porque uvicorn no configura el logger raíz y un `log.info` corriente de `forja.*` nunca llega a `docker logs`. Las líneas `[acceso]` de las sesiones (P2) pasan por el mismo logger. `FORJA_PUBLIC_URL` se valida con la misma regla que los enlaces del MCP.
4. Cada 15 minutos, mientras siga sin configurar, Forja repite la línea, pero solo con un código que haya generado ese mismo proceso. Si la huella del archivo es de otro (la escribió `restablecer`), la línea no lleva código. Si no hay archivo, genera uno nuevo y lo anuncia. Al arrancar ya configurada, borra un código viejo y no escribe nada más: no crea directorios ni archivos.

**Reclamar** con `POST /acceso/configurar` (`{"codigo","modo":"generar"|"propia","clave"?,"nombre_dispositivo"?}`, misma guarda de origen que `/acceso/sesion`, JSON de 2 KB como máximo y validado a mano). El orden es fijo: 415 → 400 → ya configurada 409 → limitador de acceso y código (403/429) → clave propia 422 → publicar.

- Un código incorrecto se informa antes de mirar la clave. Un 422 después de un código correcto no gasta el código.
- El código recibido **se compara siempre primero**, antes de consultar el limitador: un acierto vale aunque el cubo esté vacío. Es intencionado, para que un atacante que agota el cubo no pueda bloquear el código correcto de la persona. Solo un código incorrecto con el cubo vacío recibe 429, sin evaluarse ni contar.
- Un código incorrecto cuenta hacia la regeneración solo si gasta una ficha del limitador de acceso (`Limitador.fallo` devuelve `True`). Repetir el mismo código incorrecto deja la misma huella, no gasta ficha y no cuenta. Regenerar exige las dos cosas: **10 códigos incorrectos que gastaron ficha** y **al menos 15 minutos desde que se generó el código** (`MIN_INTERVALO_REGENERACION_S`, reloj monótono del proceso). Si los 10 fallos llegan antes del plazo, la cuenta sigue subiendo sin regenerar, y el primer fallo que gasta ficha pasado el plazo regenera el código una sola vez, anuncia una línea nueva y pone la cuenta a 0. Un código que no generó ese proceso (lo escribió `python -m clave`) empieza su plazo y su cuenta cuando el servidor lo ve por primera vez. Así **un código vale al menos 15 minutos** aunque lleguen fallos desde muchas IP, y hay como mucho una regeneración (y una línea en el registro) cada 15 minutos. Regenerar no protege contra la fuerza bruta, que ya frenan los 2^50 códigos posibles y el limitador; con solo el limitador, unas pocas IP de la red local forzaban hasta seis regeneraciones por minuto y la persona no llegaba a usar el suyo.
- La clave generada es `secrets.token_urlsafe(32)`. La propia debe tener entre 20 y 128 caracteres de `A-Z a-z 0-9 . _ ~ -`. Con `modo:"generar"` no se acepta `clave` (400).
- Se publica sin pisar nunca otra clave: temporal 0400 con `mkstemp` en el mismo directorio, `fsync` y `os.link` al secreto. Si el nombre ya existe, esa configuración perdió la carrera y recibe 409. Solo hay un ganador, también entre procesos. La clave se escribe **solo** en el secreto, nunca en el archivo legado de `documentos_data`. Si falta el directorio del secreto, se crea con 0700.
- Después se abre la sesión del navegador con origen `configuracion` y se borra el código. Si la sesión no se puede crear, se retira la clave y el código sigue valiendo, de modo que nunca queda una clave que nadie vio.
- La respuesta 200 lleva `{"clave","comando_registro","url_mcp","dispositivo"}` y la cookie de sesión, con `no-store`. Es el único sitio donde aparece la clave. El registro solo anota `[acceso] Forja configurada (dispositivo s_…, ip=<hash>)`.

**Restablecer desde la terminal** con `sh scripts/clave.sh`, que ejecuta `docker compose exec --user 1000:1000 forja python -m clave restablecer`:

- Se niega sin cambiar nada si la entrada y la salida no son una terminal, si corre como root, si `FORJA_TOKEN` fija la clave («La clave la fija FORJA_TOKEN; cámbiala en la configuración del contenedor.») o si no se escribe exactamente `RESTABLECER`.
- Borra el secreto, el archivo legado y `sesiones.json`, escribe la huella de un código nuevo y muestra el enlace y el código **solo en esa terminal**. Nunca lee ni imprime la clave.
- `python -m clave codigo` da un código nuevo en la terminal mientras no esté configurada, con las mismas comprobaciones de terminal y de root. Si ya está configurada, lo dice y sale con 0.

**Enlace de configuración:** `sh scripts/configurar.sh` espera a `/salud` (unos 120 s como máximo) y lee `/acceso/estado`. Si está configurada, lo dice y no lee el registro. Si no, muestra el enlace de la última línea `[acceso] Forja sin configurar` de `docker compose logs forja`. Si esa línea no lleva código, o si después hay una línea `Forja configurada`, recurre a `scripts/clave.sh codigo` cuando hay terminal o indica que se ejecute.

**Arranque como root** (`app/entrypoint.sh`): `sesiones.json` y `configuracion.codigo` reciben `rechazar_enlace` antes de `chown -h 1000:1000` y `chmod 0600`, y su contenido nunca se lee.

**Registro de errores del navegador:** `_limpio` sustituye la clave exacta en uso, sea cual sea su longitud, justo después de decodificar `%XX` y quitar los caracteres de control, **antes** del recorte de URLs y de los patrones genéricos. Una clave propia de 20 a 31 caracteres escapa al patrón genérico, y si el patrón de 32 o más caracteres o el recorte de URLs se comen antes una parte, lo que queda ya no es la clave exacta y se registraría. Después redacta también el código con la forma `XXXXX-XXXXX`, el código de 10 caracteres sin guion (o con un espacio) cuando va junto a «código» o «configurar», y `configurar=…`.

## Alternativas consideradas

- Guardar el código en claro en el archivo para repetirlo en el registro: tras `restablecer` el código aparecería en los registros, y RF-22 exige que solo se vea en esa terminal.
- Publicar con `O_CREAT|O_EXCL` directamente sobre el secreto: durante un instante el nombre final existiría vacío o a medias, y un lector concurrente lo tomaría por la clave.
- Si falta el directorio del secreto, caer al archivo legado de `documentos_data`: dejaría la clave en una carpeta del anfitrión. Se crea el directorio con 0700.
- Responder 500 cuando falta el directorio del secreto: rompería las instalaciones fuera de Docker sin ganar nada.
- `log.info` corriente o `WARNING` para la línea del código: el primero no llega a `docker logs` con uvicorn, y el segundo la presentaría como un problema.
- Que `restablecer` funcione con `FORJA_TOKEN`: borraría sesiones sin poder cambiar la clave, que sigue fijada en el entorno.

## Consecuencias

- Un clon nuevo no tiene clave hasta que alguien usa el código. Mientras no llegue la pantalla del visor (P3, UI), solo se puede configurar con `curl` y el código del registro.
- Quien vea la salida del contenedor mientras está sin configurar puede configurarlo. Es el mismo nivel de confianza que `docker compose logs`, que ya exige acceso a Docker.
- Un atacante en la red local puede forzar que el código se regenere enviando códigos incorrectos **distintos**, pero como mucho una vez cada 15 minutos (10 que gasten ficha y el plazo cumplido). Repetir un mismo código incorrecto no cuenta, y con el cubo vacío los intentos reciben 429 sin contar. Se acepta: cada código vale al menos 15 minutos, tiempo de sobra para ejecutar `scripts/configurar.sh`, copiar el enlace y enviarlo, y el código correcto nunca se limita. Si un ataque sostenido hace que la persona llegue tarde, puede volver a ejecutar `scripts/configurar.sh` (el código nuevo vuelve a durar 15 minutos), fijar la clave con `FORJA_TOKEN` o cerrar el puerto en el cortafuegos mientras configura. Por 8711 todos los clientes comparten el cubo del proxy.
- Mientras está sin configurar, una cookie de sesión que ya existía se sigue aceptando. Solo pasa si alguien borra a mano el archivo de la clave, porque `restablecer` borra también `sesiones.json`. Queda como seguimiento: rechazar las sesiones mientras esté `sin_configurar`.
- La comprobación de terminal de `restablecer` frena los errores, pero no es una frontera (`script -qc` la imita), y quien maneja Docker ya es root en la máquina. Es una acción solo para personas: borra la clave y las sesiones.
- Una instalación existente (secreto, archivo legado o `FORJA_TOKEN`) sigue configurada sin cambios, y el agente no lo nota.
- Se comprueba con `tests/test_configuracion.py` (incluye un uvicorn real sin `FORJA_TOKEN`), `tests/test_clave_cli.py` (pty), `tests/web/scripts-acceso.test.mjs`, `tests/test_errores_cliente.py`, `tests/test_rutas_contrato.py` y `tests/test_mismo_origen.py`.
