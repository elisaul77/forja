---
tipo: decision
titulo: "En la mano: Forja en el teléfono"
estado: aceptada
revisado: 2026-12-31
sustituye:
sustituida_por:
---
# ADR 0057: En la mano

## Contexto

La interfaz está hecha para un ratón: cinta de pestañas, panel a la derecha, atajos y ayudas al pasar por encima. En un teléfono todo eso se apretaba en una columna, la pieza se quedaba en un hueco y varias herramientas no funcionaban: la pizarra, por ejemplo, escuchaba al ratón y un dedo que arrastra no da esos eventos.

## Decisión

**La pieza ocupa la pantalla y los mandos van donde llega el pulgar.** Con `(max-width: 760px)` o un teléfono tumbado, `<html>` lleva la clase `en-mano` y `js/en-mano.js` pone encima otra forma de llegar a lo mismo. No hay otra página ni otras herramientas: cada botón ejecuta la misma acción que la cinta.

```mermaid
flowchart TD
    M["◈"] -- "tocar" --> R["Rueda abierta"]
    M -- "mantener y deslizar" --> E["Se hace al soltar"]
    M -- "más arriba" --> T["Todas las herramientas"]
    P["Tocar la pieza"] --> C["Cambios posibles,<br/>y una línea para decirlo"]
    B["Barra"] --> H["Bandejas: Ajustar, Ver, Agente"]
```

- **La rueda.** Siete cosas, siempre en el mismo sitio. Tocando se lee; con costumbre se hace en un solo gesto sin mirar.
- **Bandejas.** El panel, «Ver» y la conversación suben desde abajo, se arrastran y se quedan a media altura, arriba o se van. Solo hay una abierta. Tumbado, salen del lado.
- **La cámara no se mueve.** La pieza se centra en lo que queda libre cambiando qué trozo de la imagen se pinta (`camera.setViewOffset`). Quien mira no pierde su ángulo al abrir y cerrar.
- **Dos dedos.** Mientras se dibuja, un dedo traza y dos giran y acercan (`js/dos-dedos.js`). Fuera de ahí, un toque con dos dedos deshace y con tres rehace.
- **Nada se pierde.** Una prueba comprueba que toda acción de la cinta se alcanza desde el teléfono, salvo cinco que no tienen sentido con el dedo (abrir OrcaSlicer, pantalla completa de ventana…).
- **Lo que ya es el teléfono.** Donde había un código QR para pasar al teléfono, ahora hay un botón que abre la cámara.
- **«Atrás» cierra lo abierto** en vez de irse de Forja, en los navegadores con `CloseWatcher`.

## Descartado

- **Una aplicación aparte o una página `/movil`.** Dos interfaces que mantener y siempre una más pobre.
- **Encoger la cinta.** Cabía, pero eran 70 botones de 30 px.
- **Mover la cámara al abrir una bandeja.** Cambiaba la vista de quien estaba mirando un detalle.

## Consecuencias

- Una acción nueva de la cinta aparece sola en «Todas las herramientas»; si no encaja en ningún apartado, la prueba falla.
- Lo que escuche al lienzo usa eventos de puntero, nunca de ratón.
- En el ordenador no cambia nada, salvo que «¿Y si…?» ya no exige elegir pieza: sin ninguna elegida, parte de la mayor.
