---
tipo: guia
titulo: Pruébala en tu espacio: ver la pieza a tamaño real con el teléfono
estado: vigente
revisado: 2026-12-08
fuentes: app/web/static/ar.html, app/web/static/js/ar.js, app/web/static/js/ar-qr.js, app/web/static/js/ar-core.js
---
# Pruébala en tu espacio

## Para qué sirve

Mirar una pieza a tamaño real sobre tu mesa o tu suelo con la cámara del teléfono, antes de imprimirla, para saber si cabe.

## Antes de empezar

Forja arriba y accesible desde el teléfono, y un documento con geometría abierto en el visor. La página usa realidad aumentada del navegador del teléfono, que normalmente exige una dirección HTTPS (el compose incluye el servicio `forja-https`, en el puerto 8711, con ese fin).

## Pasos

1. En el visor abre **Pruébala en tu espacio**: muestra un código QR con el enlace de la página `/static/ar.html?doc=<id>`.
2. Escanéalo con el teléfono y pulsa **Ver en mi espacio**.
3. Apunta a la mesa o al suelo, toca para posar la pieza, arrástrala para moverla y gírala con dos dedos.
4. Modo **Posar**: ajusta **Giro** y **Altura**; **Recolocar** vuelve a ubicarla y **Fijar** la deja quieta.
5. Modo **Probar**: baja el deslizador **Corte** para ver el interior sobre el objeto real.

## Qué puede salir mal

- La cámara ubica con cerca de 1 cm de error: sirve para saber si la pieza cabe, no para holguras finas.
- El QR no abre en el teléfono: la dirección que lleva es `localhost` o no está en tu red. Comprueba la dirección con la que accedes a Forja ([Configuración](../referencia/configuracion.md)).

## Ver también

- [Primeros pasos](primeros-pasos.md)
- [Ensambles](ensambles.md)
