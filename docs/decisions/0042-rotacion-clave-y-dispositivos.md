---
tipo: decision
titulo: Rotar la clave del agente y gestionar los navegadores con sesión desde el visor
estado: aceptada
revisado: 2026-12-14
sustituye:
sustituida_por:
---
# ADR 0042: Rotar la clave del agente y gestionar los navegadores con sesión desde el visor

## Contexto

El ADR 0039 (D-B) decidió que la clave del agente se pueda rotar desde el visor con una sesión abierta y una confirmación explícita, y el 0041 dejó preparada la escritura atómica del secreto (`clave.publicar`, «la rotación lo reutiliza»). Las rutas para listar y cerrar sesiones de navegador ya existen desde P2. Este ADR fija los detalles de la fase P4 y no edita los anteriores.

## Decisión

**Ruta nueva: `POST /acceso/clave/rotar`** con cuerpo `{"confirmar": true}` (el valor debe ser el booleano `true`).

- **Credencial: solo la sesión del navegador** (cookie, con la comprobación estricta de mismo origen y el filtro de Host). La clave del agente no puede rotarse a sí misma: una petición sin sesión válida pero con cabecera `X-Forja-Token` recibe 403 «La clave solo se rota desde el visor, con una sesión abierta.» sin evaluar el valor ni gastar el limitador del agente; sin ninguna credencial, 401 «token requerido». `requiere_sesion` no cambia (la clave sola da 401 en `cerrar-todas`); la rotación usa `auth.requiere_sesion_visor`.
- **Orden de comprobaciones:** Host y sesión (403/401) → 415 → cuerpo (400) → `confirmar` (400 «Confirma la rotación.») → 409 si no hay clave («Forja aún no está configurada.») o la fija `FORJA_TOKEN` → 429 → rotar. Solo una rotación ejecutada gasta el limitador.
- **Sustitución atómica.** `clave.rotar` genera `secrets.token_urlsafe(32)`, lo escribe en un temporal 0400 del mismo directorio (`_escribir_temporal`, compartido con `publicar`) y lo coloca con `os.replace`. Ninguna lectura ve el archivo vacío o a medias y la clave anterior deja de valer antes de responder; `/mcp` y el cliente MCP interno leen la clave en cada petición, así que no hace falta reiniciar. Si la escritura falla, 500 con texto fijo, la clave anterior sigue y no queda ningún temporal.
- **Clave fija (`FORJA_TOKEN`)**: 409 «La clave la fija FORJA_TOKEN en la configuración del contenedor; cámbiala allí.» Si solo existe el archivo legado, la clave nueva se publica en el secreto (que tiene prioridad) y el archivo legado se borra sin que un fallo impida la rotación.
- **Las sesiones de los navegadores siguen abiertas** tras rotar (son credenciales distintas de la clave). Quien rota por sospecha de un navegador comprometido cierra además las demás sesiones con la ruta existente.
- **Concurrencia:** las rotaciones se serializan con `clave._lock`; la última gana y cada respuesta contiene la clave que ella creó.
- **Límites:** 5 rotaciones por hora y sesión y 10 en total, en memoria (un reinicio los borra), con ventana deslizante; 429 con `Retry-After`. Se identifican por id de sesión y no por IP, porque detrás de Caddy todos los clientes comparten IP.
- **Respuesta 200:** `{"clave","comando_registro","comando_quitar","url_mcp"}`, con `Cache-Control: no-store`. `comando_quitar` es `claude mcp remove forja-http`. Es el único sitio donde aparece la clave nueva.
- **Registro:** `[acceso] clave rotada (dispositivo s_…)` por el registro visible en `docker logs`, sin la clave. El fallo anota solo el nombre de la excepción.
- **`no-store` en todo `/acceso/*`:** los 403 de la guarda de origen y del filtro de Host y el 401 de la autenticación llevan `Cache-Control: no-store` y `Pragma: no-cache` (cierra el seguimiento W3 del ADR 0040).
- **Navegadores con sesión:** la lista sigue devolviendo solo `id`, `nombre`, `origen`, `creada`, `ultimo_uso` y `actual`. `ultimo_uso` se escribe como mucho cada 10 minutos, así que un navegador activo puede parecer inactivo hasta ese plazo.

## Alternativas consideradas

- Rotar también con `X-Forja-Token`: una clave filtrada podría cambiarse a sí misma y dejar fuera a la persona.
- Cerrar las demás sesiones al rotar (o una opción `cerrar_otras`): rompe RF-25; el segundo clic cubre el caso.
- Limitar por IP: tras Caddy colapsa en un solo cubo.
- Un periodo de gracia con ambas claves: alarga la vida de una clave que quizá se filtró.
- `os.link` como en la configuración: falla si ya existe una clave, que es justo el caso de la rotación.

## Consecuencias

- Un asistente registrado con la clave anterior deja de conectar (401) hasta que la persona ejecuta los comandos mostrados (quitar y volver a añadir).
- Una sesión de navegador secuestrada puede rotar la clave, leer la nueva en la respuesta, abrir más sesiones con ella y gastar el tope global de 10 rotaciones por hora; la rotación de la persona recibe entonces 429 durante hasta una hora. La única recuperación inmediata es `sh scripts/clave.sh restablecer` en el equipo de Forja. Si se sospecha de un compromiso, primero se rota y después se pulsa «Cerrar las demás sesiones»: cerrar sesiones sin rotar no basta, porque quien tiene la clave puede abrir sesiones nuevas.
- Cerrar la única sesión sin tener la clave guardada solo se recupera con `sh scripts/clave.sh restablecer` en el equipo de Forja.
- Con rotaciones simultáneas desde dos pestañas, una se queda con una clave ya muerta (gana la última).
- La clave mostrada la ve cualquiera que mire la pantalla en ese momento o un agente que maneje el navegador de la persona; quien tiene acceso a Docker puede leer el archivo igualmente.
- La IP del cliente detrás de Caddy sigue siendo compartida para los limitadores por IP; no afecta a la rotación.
- No se comprobó en el volumen real que `os.replace` sustituya el archivo 0400 del volumen `secretos`: se razona por la semántica POSIX (decide el permiso del directorio, que es de uid 1000) y se prueba en un directorio temporal; si fallara, la ruta responde 500 y conserva la clave anterior.
- El bloqueo `clave._lock` y los límites suponen un único worker de uvicorn (el `Dockerfile` arranca uno); con varios, la serialización y el tope global dejan de valer.
- Los límites viven en memoria: un reinicio los borra y el tope empieza de cero.
- Tras el `os.replace` no se hace fsync del directorio: después de un corte de luz la clave anterior puede volver; el agente con la clave nueva recibe 401 y hay que rotar otra vez.
- Se comprueba con `tests/test_acceso_ajustes.py`, `tests/test_rutas_contrato.py` y `tests/test_mismo_origen.py`.
