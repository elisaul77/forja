# ADR 0031 - Registro de errores del navegador

Date: 2026-12-08. Status: Accepted. Se aparta de ADR-0005 (toda escritura exige `X-Forja-Token`) para una sola ruta; ADR-0005 no se edita.

## Decision

`POST /cliente/errores` (`app/errores_cliente.py`) NO exige token. Solo escribe una linea en el logger `forja.cliente` (nivel WARNING, stderr del contenedor, que uvicorn captura; sin archivo ni base de datos). No toca documentos ni historial, no es herramienta MCP, no anade CORS. Cliente: `app/web/static/js/errores-cliente.js` (sin imports, cargado antes de `app.js`, nunca usa `api.js`/`auth.js` ni envia `X-Forja-Token`).

Por que sin token: los errores ocurren muchas veces antes de que el usuario escriba la clave (o durante el propio dialogo); exigirla los haria invisibles. Es aceptable porque la ruta solo escribe una linea acotada, con ritmo limitado y todo saneado.

## Limites

| Limite | Valor |
|---|---|
| Cuerpo | 4096 bytes; `Content-Length` declarado mayor -> 413; el flujo se lee con tope duro (sin `Content-Length` o mintiendo tambien -> 413) |
| Tipo de contenido | `application/json` o `text/plain`; otro -> 400 |
| Esquema | cerrado (`extra="forbid"`): tipo (`error`/`promesa`/`recurso`), mensaje <=300, origen <=200, linea/columna 0..10 000 000, pila <=1500, pagina <=120, panel <=32; invalido -> 422; JSON roto -> 400 |
| Ritmo por IP | 10/min (rafaga 10), maximo 256 cubos (se expulsa el mas antiguo); exceso -> 429 con `Retry-After` |
| Ritmo global | 60/min |
| Descartes | una sola linea de resumen por minuto |
| Dedup | `(tipo, mensaje, origen, linea)` una vez por 60 s; la siguiente linea lleva `repeticiones=N`; 128 claves maximo |
| Cliente | maximo 5 reportes por carga de pagina, sin repetir, ignora `ResizeObserver loop` |

El limitador va antes de leer el cuerpo, de modo que un flujo de peticiones invalidas tambien gasta fichas.

## Saneado y lo que nunca se registra

Antes de registrar: caracteres de control (`\x00-\x1f`, `\x7f-\x9f`, U+2028/2029) y saltos -> un espacio; `origen` y `pagina` se reducen a la ruta (sin host, consulta ni fragmento); redaccion a `[redactado]` de `Bearer ...`, `X-Forja-Token`, `fj_token`, `forja_token`, `Authorization`, `Cookie` (con su valor), `token=...` y cualquier racha de 32 o mas caracteres `[A-Za-z0-9_-]`; cada texto se escribe con `json.dumps`. Nunca se registran cabeceras, cookies, cadena de consulta, almacenamiento del navegador ni nombres de documentos; la IP solo como prefijo de 6 hex de su hash (`ip=ab12cd`).

## IP detras de forja-https

Se usa `request.client.host` y NO `X-Forwarded-For`. Uvicorn (por defecto `--forwarded-allow-ips=127.0.0.1`) solo confia en esas cabeceras si vienen de localhost; el proxy Caddy es otro contenedor, asi que por `:8711` todos comparten la IP del proxy: ese cubo por IP equivale al global. Por `:8710` directo se ve la IP de la LAN (segun la NAT de Docker). Aceptado.

## Alternativas descartadas

- Exigir token: invisibiliza los errores previos a la clave.
- Solo consola del navegador: los agentes no pueden observarla.
- Libreria de limitacion de ritmo (p. ej. slowapi): una dependencia mas para unas 40 lineas.

## Consecuencias

Un cliente de la LAN puede llenar el log hasta 60 lineas por minuto como maximo (~1,5 KB cada una); la rotacion del log json-file de Docker es asunto del anfitrion. Limite conocido: un modulo cuyo `import` falla (404 de una URL `?v=`) no llega a `window.onerror`; el oyente de recursos solo cubre cargas fallidas de `<script>`/`<link>`/`<img>`. Los limites se pueden ajustar aqui si resultan estrechos en una sesion real. El log de acceso de uvicorn registra la linea de peticion de TODAS las rutas (incluida la consulta); esta ruta no la usa.
