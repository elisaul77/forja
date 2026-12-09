---
tipo: decision
titulo: Las rutas abiertas que modifican solo aceptan la propia página de Forja
estado: aceptada
revisado: 2026-12-08
sustituye:
sustituida_por:
---
# ADR 0040: Las rutas abiertas que modifican solo aceptan la propia página de Forja

## Contexto

El [ADR 0005](0005-mcp-backend-http-boundary.md) dejó abiertas, sin clave, la subida de documentos y las escrituras de contenido de editor, bajo el modelo de confianza de la red local. El [ADR 0031](0031-registro-errores-cliente.md) añadió `POST /cliente/errores` rechazando solo `Sec-Fetch-Site: cross-site`. Esas rutas no se defienden solas como las que llevan la cabecera de clave (que obliga a un preflight CORS): cualquier página que la persona visite puede subir un STL (un formulario multipart es una petición «simple»), anotar, crear indicaciones o mover la presencia en `localhost:8710` o en la IP del equipo. Otro puerto local (mismo sitio, otro origen) tampoco quedaba cubierto.

## Decisión

Un único módulo, `app/origen.py`, con una sola regla compartida (`solo_desde_forja`) para las rutas abiertas que modifican: `POST /documentos`; `POST`, `DELETE` y `PATCH` de `.../notas` y `.../trazos`; `POST .../design/intents` y `.../design/intents/{iid}/user`; `POST /agente/presencia`; y `POST /cliente/errores`, que pasa de «rechazar `cross-site`» a esta regla.

1. `Host` (sin puerto, sin punto final, sin distinguir mayúsculas) ha de ser una IP v4/v6, `localhost`, `forja.lan`, el equipo de `FORJA_PUBLIC_URL` o un nombre de la lista `FORJA_NOMBRES` (separada por comas). Si no, 403 «Forja no reconoce el nombre de equipo de esta dirección. Entra por la IP del equipo o añade el nombre a FORJA_NOMBRES.» Frena el DNS rebinding. Una cabecera `Host` repetida o ausente se rechaza.
2. `Sec-Fetch-Site` presente: solo `same-origin` pasa; `same-site`, `cross-site`, `none` y cualquier otro valor dan 403 «Esta acción solo se acepta desde la página de Forja.»
3. Sin `Sec-Fetch-Site` y con `Origin`: ha de ser `esquema://host[:puerto]` (no `null`, sin ruta ni usuario) y su `host[:puerto]` igual al `Host`; los puertos 80 y 443 se normalizan y el esquema se ignora, porque Caddy termina el TLS en 8711 y conserva `Host` y `Origin`.
4. Sin ninguna de las dos cabeceras (curl, el cliente MCP por loopback, `fetch` de Node, el arnés e2e): pasa. Es el modelo de confianza de la red local del ADR 0005, que sigue en pie.

Los textos son fijos: no repiten el `Host` ni el `Origin` recibidos y no se registra ninguna cabecera. No se tocan los `GET`/`HEAD` (visor, página AR, descargas para OrcaSlicer del [ADR 0011](0011-orca-handoff-and-token-free-download.md), eventos, mallas) ni `POST /mcp`, ni las rutas con clave. `app/origen.py` incluye además `mismo_origen_estricto` y `host_permitido`, aún sin usar, para quien necesite la variante con cookie o solo el filtro de `Host`.

Sustituye en parte: del ADR 0005, que la subida «se queda abierta» a cualquier origen; del ADR 0031, la regla «solo se rechaza `cross-site`». El resto de ambos sigue vigente; no se editan.

## Alternativas consideradas

- Exigir la clave también en estas rutas: rompe el visor antes de que la persona la escriba y el modelo del ADR 0005.
- Un middleware global: tocaría también los `GET` y `/mcp`; una dependencia por ruta deja la tabla de rutas comprobable por test.
- Rechazar las peticiones sin cabeceras: rompería curl, el cliente MCP y los tests.

## Consecuencias

- Una página ajena ya no puede escribir; un cliente que no es un navegador en la red local sí puede (límite aceptado, documentado en la [API HTTP](../wiki/referencia/api-http.md)).
- Quien entre por un nombre propio (por ejemplo `equipo.casa`) debe añadirlo a `FORJA_NOMBRES`.
- FastAPI analiza el cuerpo antes de evaluar la dependencia: una subida multipart ajena se lee (y se descarta) antes del 403; nada se escribe.
- Los tests herméticos usan `Host: testserver`; `tests/conftest.py` lo declara con `FORJA_NOMBRES`, sin atajo en producción.
- El esquema del `Origin` se ignora y los puertos 80 y 443 cuentan como el puerto por defecto: se acepta porque el TLS termina en el proxy y `http` y `https` llegan al mismo servicio.
- Se comprueba con `tests/test_mismo_origen.py`.
