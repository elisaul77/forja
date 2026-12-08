---
tipo: bitacora
titulo: El agente describió el botón ◇ como vista explosionada sin leer su etiqueta
estado: vigente
revisado: 2026-12-08
fecha: 2026-12-08
agente: conductor
detectado_por: usuario
severidad: molestia
regla_en: producto
---
# El agente describió el botón ◇ como vista explosionada sin leer su etiqueta

## Qué pasó
El agente le explicó al usuario que el botón ◇ de la barra de vista activaba la vista explosionada. No era así: ◇ era la vista de malla (alambre), que muestra solo las aristas y no separa las piezas. Lo detectó el usuario al comparar la explicación con el visor.

## Causa
El agente dedujo la función del botón a partir del glifo y no leyó la etiqueta ni el manejador del control en el código. La barra de vista todavía no mostraba el nombre del control: ese nombre y su descripción llegaron después, en `33ed872`.

## Cómo se detectó
Lo detectó el usuario, en la conversación, al comparar lo que se le había dicho con lo que mostraba el visor.

## Regla que deja
Antes de describir un control de la interfaz, lee su etiqueta y su manejador en el código, o captúralo en pantalla; nunca deduzcas su función a partir del glifo.

## Evidencia
- `33ed872` (feat(web): barra de vista con nombres y ayuda al pasar el cursor): el control pasa a mostrar «Vista de alambre» con su descripción.
- `app/web/static/js/tabs.js:364`: estado actual del control (etiqueta, glifo y descripción).
- Una referencia anterior apuntaba a `tabs.js:369`; esa línea ya no contiene la etiqueta «Malla».
- La regla para el agente no está escrita en ningún archivo del repositorio; solo vive en esta entrada. La barra con nombres (`producto`) evita hoy el malentendido en la interfaz.
