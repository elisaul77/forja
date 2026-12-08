# ADR 0033 - El visor se revalida siempre y cada modulo tiene una sola URL

Date: 2026-12-08. Status: Accepted. Sustituye la parte de la cadena `?v=` manual de ADR 0011 (la 0011 no se edita); el resto de la 0011 sigue vigente.

## Contexto

El servidor estatico no enviaba `Cache-Control`, asi que el navegador cacheaba por heuristica. Para esquivarlo cada import llevaba un `?v=N` subido a mano en cadena (`index.html -> app.js -> tabs.js -> ...`). Se editaban modulos sin subirlo (el navegador servia archivos viejos) y algunos modulos se importaban con URLs distintas (`live-core.js` v=11 y v=12, `piece-data.js` con y sin `?v=`, `paginas.css` v=1/2/3). Dos URLs son dos instancias del modulo con estado separado.

## Decision

1. Toda respuesta de `/static/**` (JS, CSS, HTML, vendor, iconos) y de `/` lleva `Cache-Control: no-cache`: el navegador guarda la copia pero la revalida en cada uso; con `ETag`/`Last-Modified` el archivo sin cambios responde 304. Las rutas de la API no cambian. `deploy/Caddyfile` es un `reverse_proxy` sin directivas `header`, asi que no toca la cabecera.
2. Todas las URLs de archivos propios (modulos, `<script>`, `<link>`, `import()`, sprite de iconos) usan un unico token compartido, `?v=20261208`. Ya no hay que subirlo al editar: la revalidacion basta. Solo se cambia el token (en todos a la vez) si se renombra la estructura y hay que invalidar caches antiguas. Las rutas de `vendor/` no llevan token.
3. `tests/web/modulo-una-url.test.mjs` falla si un modulo propio se referencia con dos URLs o si hay mas de un token; `tests/test_cache_visor.py` comprueba la cabecera y el 304.

## Consecuencias

Cada carga cuesta una peticion condicional por archivo (304, sin cuerpo); aceptable en LAN. Los tests de `tests/web` importan por ruta sin query salvo que necesiten una instancia nueva a proposito.
