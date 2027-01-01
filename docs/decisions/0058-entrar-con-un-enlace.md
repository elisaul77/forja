---
tipo: decision
titulo: Entrar desde otro navegador con un enlace de un solo uso
estado: aceptada
revisado: 2026-12-31
sustituye:
sustituida_por:
---
# ADR 0058: Entrar desde otro navegador con un enlace de un solo uso

## Contexto

Cada navegador nuevo pide la clave (ADR 0039). En el celular eso significa pasar 43 caracteres de un equipo a otro, y quien no la tiene guardada solo puede rotarla, lo que desconecta al agente. El ADR 0042 dejó previsto el origen de sesión «vínculo».

## Decisión

**Un enlace `{base}/#vincular=<código>` abre una sesión de navegador**, igual a las que abre la clave: cookie `HttpOnly`, visible en «Acceso» con origen «Vínculo» y revocable. El enlace no contiene la clave, y con una sesión no se puede leer.

- **Código:** 192 bits aleatorios, un solo uso, 15 minutos, como mucho 8 pendientes. En disco (`vinculos/` junto al secreto) solo queda su sha256, como nombre de un archivo 0600 con la hora en que caduca. Gastarlo es borrar ese archivo: si dos navegadores llegan a la vez, entra uno.
- **Crear desde el visor:** `POST /acceso/vinculo`, solo con una sesión (la clave del agente recibe 401). «Acceso → Vincular celular…» lo enseña como QR y avisa cuando alguien entra.
- **Crear desde el equipo de Forja:** `sh scripts/vincular.sh http://IP:8710`, para quien no tiene a mano ningún navegador con sesión.
- **Usar:** `POST /acceso/vinculo/usar`, solo desde la propia página de Forja. Un código vigente nunca se limita; uno que no vale gasta el limitador de acceso.
- **Pregunta antes de entrar.** El código viaja en el fragmento, que no llega al servidor ni a los registros, se borra de la barra de direcciones, y solo se gasta al pulsar «Entrar»: la vista previa de un chat no lo consume.
- Rotar o restablecer la clave, o cerrar sesiones, anula los enlaces pendientes.

**El script no exige una terminal**, a diferencia de `clave.sh`. Lo pidió el dueño para que un agente pueda pasarle el enlace por el chat cuando solo tiene el celular. Un agente lo ejecuta solo si la persona lo pide en esa conversación.

## Alternativas consideradas

- Enviar la clave por el chat: queda escrita para siempre y abre también `/mcp`.
- Un código corto para teclear: más cómodo de dictar, pero obliga a depender del límite de intentos.
- Exigir terminal real en el script: impide justo el caso que lo motivó, y quien puede ejecutar Docker en el equipo ya tiene acceso a todo.

## Consecuencias

- Quien vea el enlace antes de que se use puede entrar, si alcanza Forja por la red. Por eso dura poco, sirve una vez y la sesión aparece en la lista.
- Una sesión secuestrada puede invitar a otros navegadores; ya podía rotar la clave (ADR 0042). La salida es la misma: rotar y cerrar las demás sesiones.
- El enlace vale para el navegador que lo abre. Si una aplicación lo abre en su propio navegador interno, la sesión queda ahí.
- Por HTTP plano (8710) el código viaja en claro por la WiFi, como la clave; por la VPN va cifrado.
- Se comprueba con `tests/test_vinculos.py`, `tests/test_rutas_contrato.py`, `tests/test_mismo_origen.py` y `tests/web/vincular.test.mjs`.
