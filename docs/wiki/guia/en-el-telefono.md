---
tipo: guia
titulo: Forja en el teléfono
estado: vigente
revisado: 2026-12-31
fuentes: app/web/static/js/en-mano.js, app/web/static/js/en-mano-core.js, app/web/static/js/dos-dedos.js, app/web/static/css/forja-en-mano.css
---
# Forja en el teléfono

## Para qué sirve

Para abrir tus piezas, cambiarlas, probarlas y hablar con tu agente desde el teléfono, con las mismas herramientas que en el ordenador.

## Antes de empezar

El teléfono tiene que estar en la misma red que Forja, o en su VPN. Para usar la cámara hace falta la dirección `https`.

## Pasos

1. Abre `http://<ip>:8710` en el teléfono, con la IP del equipo donde corre Forja. Para la cámara, `https://<ip>:8711`.
2. Abre una pieza del Almacén.
3. Tócala para ver qué cambios admite ahí, o pulsa ◈ para las herramientas.

### Lo que hay en la pantalla

- **Arriba**, el nombre y las medidas. Tócalos para cambiar entre las piezas que tienes abiertas. Al lado, deshacer.
- **Abajo**, Almacén, Ajustar, ◈, Ver y Agente.
- **◈** abre la rueda. Si lo mantienes pulsado y deslizas el dedo, lo que elijas se hace al soltar. Más arriba están todas las herramientas, con buscador.

### Con los dedos

| Gesto | Qué hace |
|---|---|
| Un dedo | Girar |
| Dos dedos | Acercar y mover |
| Tocar la pieza | Los cambios que admite ahí. Toca uno para verlo y otra vez para hacerlo |
| Tocar con dos dedos | Deshacer |
| Tocar con tres dedos | Rehacer |
| Dibujando, dos dedos | Girar y acercar sin soltar el lápiz |
| Arrastrar una bandeja | Hacerla grande, dejarla a medias o cerrarla |

Con el teléfono tumbado la barra pasa al lado derecho y las bandejas salen de ahí.

### Ponerla como una aplicación

En el menú del navegador elige «Añadir a pantalla de inicio».

## Qué puede salir mal

- **El navegador avisa del certificado** en la dirección `https`: es el de tu propio Forja. Pulsa «Avanzado» y «Continuar».
- **La cámara no se abre**: estás en la dirección `http`. Usa la que acaba en `8711`.
- **Un cambio pide la clave**: solo la primera vez en cada navegador. Para no escribirla, en el ordenador pulsa **Acceso → Vincular celular…** y escanea el código.

## Ver también

- [Primeros pasos](primeros-pasos.md)
- [Pruébala en tu espacio](realidad-aumentada.md)
- [A tu medida](a-tu-medida.md)
- [ADR 0057](../../decisions/0057-en-la-mano.md)
