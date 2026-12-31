---
tipo: guia
titulo: "A tu medida: piezas que encajan en tu cabeza"
estado: vigente
revisado: 2026-12-31
fuentes: app/web/static/js/medida.js, app/web/static/js/medida-core.js, app/web/static/js/cara.js, app/web/static/cara.html, app/enlace.py, scripts/cabeza/traer-fina.sh
---
# A tu medida

## Para qué sirve

Medir tu cabeza con la cámara del teléfono y hacer sobre ella gafas, antifaces, máscaras, coronas o lo que dibujes, y verlo puesto antes de imprimirlo.

## Antes de empezar

- El teléfono y el ordenador, en la misma red. La página se abre por `https://<tu-equipo>:8711`, que sirve `forja-https`; la primera vez el teléfono avisa del certificado y lo aceptas a mano.
- Luz de frente, sin gafas y con la frente despejada.
- Para medir con más detalle, ejecuta una vez `sh scripts/cabeza/traer-fina.sh` (baja 55 MB). Sin ello también funciona.

## Pasos

1. Pulsa **A tu medida** en el Almacén (con una pieza abierta también vale la tecla **R**), y escanea el código con el teléfono.
2. Mira a la cámara y gira la cabeza despacio hasta completar el aro. Tu busto aparece en el ordenador.
3. Elige **Gafas**, **Antifaz** o **Corona**, un estilo y un color, y mueve los mandos. Lo ves en el busto y en el espejo del teléfono a la vez.
4. En **A mano**, dibuja sobre la cara la zona que quieras cubrir. Los ojos quedan libres.
5. Pulsa **Forjar la pieza**. Se abre como un documento más, con sus deslizadores.

En **A mano** cada trazo se suma a los anteriores. Con la **goma** se borra lo que sobra y Ctrl+Z deshace el último.

Sin teléfono: **Usar una foto** (de frente; el perfil es aproximado) o **Cabeza de muestra**.

Para probarte una pieza que ya tienes, pulsa **Ponérmela** en el almacén o en la cinta Vista, o elígela en **Tus piezas**. Va a su sitio sola; con **A mi tamaño**, el casco de una figura se ajusta a tu cabeza. Si se hizo para otra cabeza, sale **Rehacerla a mi medida**.

## Pedir tu propio diseño

En **Pídeselo a tu agente**, escribe lo que quieras: «un casco de astronauta con visera». Lo hace tu Claude ([cómo conectarlo y que atienda solo](conectar-agente.md#hablar-con-tu-agente)). Se abre la conversación y ves cada paso que da. Comprueba que te entra y que te deja ver, y te lo pone en el busto y en la cara, en vivo por la cámara. Pide los cambios igual.

## Avatar y vídeo

En el teléfono, **Avatar** cambia tu cara por un personaje que copia tus gestos y lleva puestos tus diseños. **Vídeo** lo graba con tu voz, en vertical, listo para un Short. Se guarda en el teléfono.

## Afinar el tamaño

La forma sale de la cámara, pero el tamaño puede variar alrededor de un 3 %. Para gafas conviene afinarlo:

- escribe tu distancia entre pupilas, que está en cualquier receta de gafas, o
- pulsa **Afinar** en el teléfono y apoya una tarjeta de banco en la frente, tumbada y centrada.

## Qué se guarda

Las fotos no salen del teléfono. La forma y los colores de tu cabeza se quedan en el navegador hasta que pulses **Olvidar mi cabeza**. Una pieza forjada lleva dentro el relieve de la zona que toca.

## Qué puede salir mal

- «No hay enlace con el teléfono»: reinicia el servicio `forja` tras actualizar.
- La pieza aprieta: sube **Aire con la piel**, o **Sitio para el pelo** en la corona.
- «La pieza no cierra bien»: con esas medidas el sólido sale roto y no se guarda. Mueve un poco algún mando.
- Las gafas no llevan lentes graduadas ni protegen los ojos.

## Ver también

- [Pruébala en tu espacio](realidad-aumentada.md)
- [Traer algo real](traer-algo-real.md)
- [Cómo diseña tu agente](../../decisions/0054-tu-agente-y-el-mundo-real.md)
- [Por qué está hecho así](../../decisions/0053-a-tu-medida.md)
