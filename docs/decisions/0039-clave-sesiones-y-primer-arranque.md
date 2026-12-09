---
tipo: decision
titulo: Clave del agente, sesiones del navegador y primer arranque
estado: aceptada
revisado: 2026-12-08
sustituye: 0005-mcp-backend-http-boundary.md, 0008-mcp-http-transport.md, 0013-sandbox-y-secretos.md
sustituida_por:
---
# ADR 0039: Clave del agente, sesiones del navegador y primer arranque

## Contexto

Forja tiene una sola credencial: la clave del agente (`X-Forja-Token`, ADR 0005, 0008 y 0013). El visor la pide en un cuadro de diálogo y la guarda en `sessionStorage`, así que la persona la escribe una vez por pestaña, y cualquier script de la página (los nombres de documentos, sólidos y notas se pintan en ella) o un agente que maneje el navegador puede leerla. Revocar un dispositivo obliga a cambiar la clave, lo que rompe el agente. La comparación (`hmac.compare_digest` sobre los bytes crudos) delata la longitud, porque termina antes cuando las longitudes difieren, y no hay límite de intentos. Una instalación nueva genera la clave sola y no ofrece ninguna forma soportada de dársela a la persona.

## Decisión

Dos credenciales separadas, unidas en un solo punto: se presenta la clave del agente para abrir una sesión en un navegador nuevo.

**Sesión del navegador** (`app/sesiones.py`, `app/acceso.py`):

1. `POST /acceso/sesion` con `{"clave", "nombre_dispositivo"?}` (JSON, ≤ 2 KB, validado a mano para que el 422 por defecto de FastAPI nunca repita la clave) abre la sesión y responde con la cookie `forja_sesion=<secrets.token_urlsafe(32)>; Max-Age=34560000; Path=/; HttpOnly; SameSite=Strict`. No lleva `Domain`. Lleva `Secure` solo si la página llegó por HTTPS: esquema propio, `X-Forwarded-Proto: https` (Caddy en 8711) u `Origin` https. Esas cabeceras no dan acceso: falsearlas sobre HTTP solo hace que el propio navegador descarte la cookie. `__Host-` exige `Secure` y no sirve en 8710.
2. El servidor guarda de cada sesión solo `sha256(valor)` en hexadecimal, con `id` (`s_` y 16 hex), nombre (sacado del User-Agent, por ejemplo «Firefox · Linux», o el que dé la persona, ≤ 40 caracteres y sin controles), origen y fechas. Archivo: `FORJA_SESIONES_FILE`; si no está definida, `sesiones.json` junto al secreto (`/run/secrets`, volumen `secretos`); si ese directorio no existe, `.sesiones.json` en el directorio de datos. Escritura atómica (`mkstemp` + `fsync` + `os.replace`) con permisos 0600. Se relee cuando cambia su inodo, fecha o tamaño: borrarlo cierra todas las sesiones sin reiniciar.
3. Caduca tras 90 días sin uso. `ultimo_uso` se escribe como mucho cada 10 min y una vez al día la respuesta reenvía la cookie para que su Max-Age se deslice. Como mucho hay 32 sesiones; se expulsa la usada hace más tiempo.
4. `requiere_token` conserva su nombre y sus rutas. Si llega `X-Forja-Token`, solo cuenta esa cabecera. Si no, vale la cookie, siempre que la sesión exista **y** la petición pase `origen.mismo_origen_estricto` (Host permitido; `Sec-Fetch-Site: same-origin`; sin esa cabecera, un `GET`/`HEAD` pasa y el resto necesita un `Origin` igual al `Host`). Las cookies no distinguen puertos, así que otro puerto del mismo equipo es «same-site» y recibiría una cookie SameSite=Strict: por eso la cookie sola no basta. Una cookie desconocida (falsa, revocada, caducada o basura) recibe 401 y un `Set-Cookie` que la borra. Si no, 401 «token requerido», con el texto de siempre.
5. `/mcp` nunca acepta la cookie; solo lee cabeceras. Si una página del mismo sitio pudiera usarla, cerrar los navegadores rompería o mantendría vivo al agente sin que nadie lo notara.
6. Rutas: `GET /acceso/estado`, `POST|DELETE /acceso/sesion`, `GET /acceso/dispositivos`, `DELETE /acceso/dispositivos/{id}` y `POST /acceso/dispositivos/cerrar-todas` (esta solo con la sesión: la clave del agente no cierra navegadores). Ninguna toca el historial.

**Comparación y límite de intentos** (`app/auth.py`, `app/limitador.py`):

- Siempre `hmac.compare_digest(sha256(candidato), sha256(clave))`: 32 bytes contra 32 bytes, de modo que no se filtra ni el contenido ni la longitud.
- Dos limitadores en memoria. El de *agente* cubre `X-Forja-Token` en REST y `X-Forja-Token`/Bearer en `/mcp`; el de *acceso*, la clave escrita para abrir una sesión. Cada uno admite 10 valores incorrectos **distintos** por IP y por minuto y 60 en total, con como mucho 256 IP y 1024 huellas. La huella es un HMAC con sal del proceso, de 8 bytes, solo en memoria. Repetir el mismo valor incorrecto no cuenta otra vez, así que un agente con una clave vieja no bloquea a la persona que comparte su IP (la pasarela de Docker). Con un cubo vacío llega 429 «Demasiados intentos. Espera {n} segundos.» con `Retry-After`, solo para un valor incorrecto. Una petición sin credencial nunca cuenta, y la cookie no pasa por estos cubos.

  **Una clave correcta nunca se limita; solo los valores incorrectos consumen el cupo.** Se compara primero (en tiempo constante, sobre huellas); si coincide, la petición sigue sin consultar ni gastar el cubo. Solo un valor incorrecto lo consulta: con el cubo vacío recibe 429 con `Retry-After` en lugar de 401, y si no, se anota. Así quien envíe diez claves basura por minuto no puede dejar fuera al dueño ni al agente, y el límite de intentos por minuto sigue siendo el mismo. Esto vale para REST, `/mcp` y `POST /acceso/sesion`.

**Primer arranque y rotación** (fases siguientes del mismo plan, decididas por el dueño):

- *D-A:* una instalación sin clave (`sin_configurar`) ya no la genera sola. Se configura desde el visor con un código de un solo uso que Forja escribe en su salida, y la clave se muestra una sola vez con el comando de registro.
- *D-B:* la clave se rota desde el visor, con una sesión abierta y confirmación. La clave vieja deja de valer al instante y las sesiones siguen abiertas. Si `FORJA_TOKEN` fija la clave, la rotación responde 409.
- *D-C:* entrar desde la red local por HTTP plano (8710) está permitido, con un aviso que enlaza a HTTPS en 8711.
- Un comando de restablecimiento que exige una terminal real cubre la clave perdida sin ningún navegador con sesión.

**Implantación.** Esta fase (P2) entrega las sesiones, la comparación sobre huellas y los limitadores. Mientras no lleguen las pantallas, el visor sigue enviando `X-Forja-Token` desde `sessionStorage` y funciona igual que antes: no hay día de corte. La generación automática de la clave, `GET /acceso/estado` = `sin_configurar` solo cuando no hay ninguna fuente de clave, la configuración inicial, la rotación y el restablecimiento llegan en P3/P4.

Sustituye en parte: del ADR 0005 §2, que la clave sea la única credencial de las rutas que modifican y que se genere sola (esto último cuando llegue P3); del ADR 0008, «rotar = borrar el archivo» (P4 da la rotación); del ADR 0013, la viñeta «si no hay ninguno, genera uno» de `auth.py` (P3). El resto de los tres sigue vigente y no se editan.

## Alternativas consideradas

- Guardar la clave en `localStorage`: la clave cruda quedaría para siempre al alcance de cualquier script, de un agente que maneje el navegador y de los archivos del perfil. Revocar un dispositivo obligaría a rotarla.
- Confiar en lo que llega del propio equipo: con la NAT de Docker todo proceso del anfitrión (agentes incluidos) llega como la pasarela, y en Docker Desktop también la red local. Sería acceso total sin credencial.
- Aceptar la cookie en `/mcp`: una página del mismo sitio podría usarla, y cerrar navegadores afectaría al agente.
- Cookie sola sin comprobar el origen: otro puerto del mismo equipo la recibe (mismo sitio) y podría escribir.
- Contar cada intento incorrecto, también los repetidos: un agente con la clave vieja bloquearía a la persona en la misma IP.

## Consecuencias

- La persona escribe la clave una vez por navegador. Ningún almacenamiento legible desde JavaScript guarda la clave cuando las pantallas usen la sesión.
- Un script inyectado en la página puede **usar** la sesión mientras la página está abierta, pero no leerla. Un agente que controle el navegador por CDP puede leer la cookie: es una sesión revocable y solo vale para REST, no la clave.
- La cookie también viaja a otros servicios del mismo nombre de equipo (otros puertos). Por HTTP plano (8710) la cookie y el cuerpo con la clave viajan en claro por la WiFi, como ya viajaba `X-Forja-Token`.
- Un navegador que tenga una cookie `Secure` puesta por 8711 no puede guardar la de 8710 en el mismo equipo (los navegadores no dejan que un origen inseguro pise una cookie `Secure`): debe seguir entrando por 8711.
- Por 8711 todos los clientes comparten el cubo de IP del proxy.
- Supone un solo proceso de uvicorn: los limitadores viven en memoria.
- Se comprueba con `tests/test_sesiones.py`, `tests/test_limitador.py`, `tests/test_rutas_contrato.py` (marca `sesion`) y `tests/test_mismo_origen.py`.
