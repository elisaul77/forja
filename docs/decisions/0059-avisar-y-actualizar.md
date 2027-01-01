---
tipo: decision
titulo: Avisar de una versión nueva y que la persona decida
estado: aceptada
revisado: 2027-01-01
sustituye:
sustituida_por:
---
# ADR 0059: Avisar de una versión nueva y que la persona decida

## Contexto

Forja se instala clonando el repositorio y construyendo la imagen. Nadie se enteraba de que había cambios, y ponerse al día era un `git pull` a ciegas: sin copia, sin prueba previa y sin vuelta atrás. El contenedor no lleva `.git`, así que Forja tampoco sabía qué versión era.

## Decisión

**La versión es un archivo, `app/VERSION`, y la novedad es una versión publicada en GitHub.** Subir commits no avisa a nadie; publicar con `scripts/publicar.sh` sí. Las notas que lee la gente son la sección de esa versión en `CHANGELOG.md`.

- **Preguntar:** `GET /version` lee las versiones públicas de GitHub como mucho cada 12 horas, y solo si alguien tiene Forja abierta. No envía nada sobre la instalación. Si GitHub no contesta, Forja sigue igual. `FORJA_AVISAR_VERSION=0` lo apaga.
- **Avisar:** un botón discreto arriba, una tarjeta en el Almacén una vez por versión y una sección en «Acceso». «Más tarde» y «Saltar esta versión» se respetan.
- **Actualizar** es un guion del equipo, `scripts/actualizar.sh`. Construye la versión nueva en una carpeta aparte y la arranca sin red y sin documentos. Si funciona, copia los documentos a `respaldos/`, cambia y comprueba que contesta. Si no contesta, vuelve la de antes con su código y su imagen. Los archivos que la persona haya cambiado se conservan; si chocan, no se toca nada.
- **El botón de la página es opcional** (`--con-boton`). Forja deja un archivo de pedido y una unidad de systemd del usuario llama al guion. El contenido del pedido no se lee: solo importa que exista. Pedirlo exige la sesión de un navegador; la clave del agente recibe 401. El progreso llega por una carpeta que Forja solo puede leer.

## Alternativas consideradas

- **Actualizar solo, sin preguntar** (Watchtower y similares): cambia la herramienta a mitad de un trabajo.
- **Dar a un contenedor el socket de Docker** para que el botón funcione sin instalar nada: quien entre en ese contenedor manda en todo el equipo.
- **Avisar de cada commit de `main`**: ruido, y `main` no siempre está listo para la gente.
- **Publicar imágenes ya construidas**: actualizar sería descargar 2,6 GB y habría que mantener un registro. Se puede añadir después sin cambiar el aviso.

## Consecuencias

- Quien instaló antes de la 0.3.0 tiene que ponerse al día a mano una vez.
- Publicar es un acto aparte de subir código: una versión sin notas no se puede publicar.
- El botón solo existe donde hay systemd de usuario; en los demás equipos queda el comando.
- `respaldos/` crece con cada actualización; la guía dice cómo borrar copias.
