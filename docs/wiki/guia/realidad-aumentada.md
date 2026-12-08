---
tipo: guia
titulo: Pruébala en tu espacio: ver la pieza a tamaño real con el teléfono
estado: vigente
revisado: 2026-12-08
fuentes: app/web/static/ar.html, app/web/static/js/ar.js, app/web/static/js/ar-qr.js, app/web/static/js/ar-core.js, app/web/static/js/tabs.js, deploy/Caddyfile, docker-compose.yml
---
# Pruébala en tu espacio

## Para qué sirve

Mirar una pieza a tamaño real sobre tu mesa o tu suelo con la cámara del teléfono, antes de imprimirla, para saber si cabe.

## Antes de empezar

Forja arriba y accesible desde el teléfono (en la misma red), y un documento con geometría abierto en el visor. Hay dos requisitos, y la página no funciona sin ellos:

- **HTTPS por el puerto 8711.** La página se abre por `https://<tu-equipo>:8711/static/ar.html?doc=<id>`, que sirve el servicio `forja-https` del compose. Por el 8710 en claro la página se niega y dice «La realidad aumentada necesita HTTPS». El certificado es de la autoridad local de Caddy, así que el teléfono avisa una vez y lo aceptas a mano («Avanzado» y «Continuar»).
- **Chrome en un Android con ARCore.** En otro navegador o dispositivo la página dice «Este navegador no ofrece realidad aumentada».

## Pasos

1. En el riel izquierdo del visor pulsa el bloque **En tu espacio** («A tamaño real, con el teléfono»). Se abre el diálogo **Pruébala en tu espacio** con un código QR que lleva el enlace HTTPS de la página. Si abriste el visor por `localhost`, el diálogo te pide la dirección de tu equipo en la red, porque el teléfono no alcanza `localhost`.
2. Escanéalo con el teléfono y pulsa **Ver en mi espacio**.
3. Apunta a la mesa o al suelo, toca para posar la pieza, arrástrala para moverla y gírala con dos dedos.
4. Modo **Posar**: ajusta **Giro** y **Altura**; **Recolocar** vuelve a ubicarla y **Fijar** la deja quieta; con la pieza fijada el botón pasa a llamarse **Soltar** y los dedos ya no la mueven.
5. Modo **Probar**: baja el deslizador **Corte** para ver el interior sobre el objeto real.

## Qué puede salir mal

- La cámara ubica con cerca de 1 cm de error: sirve para saber si la pieza cabe, no para holguras finas.
- El QR no abre en el teléfono: la dirección que lleva es `localhost` o no está en tu red. Comprueba la dirección con la que accedes a Forja ([Configuración](../referencia/configuracion.md)).

## Ver también

- [Primeros pasos](primeros-pasos.md)
- [Ensambles](ensambles.md)
