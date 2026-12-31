---
tipo: decision
titulo: "A tu medida: medir una cabeza con el teléfono y diseñar sobre ella"
estado: aceptada
revisado: 2026-12-31
sustituye:
sustituida_por:
---
# ADR 0053: A tu medida, medir una cabeza con el teléfono y diseñar sobre ella

## Contexto

Lo que se lleva puesto es lo más difícil de diseñar en un CAD: no hay cotas de una nariz. Un escáner cuesta dinero y deja una malla con agujeros sobre la que no se puede modelar. Google publicó en 2026 GNM Head, un modelo paramétrico de cabeza humana con licencia Apache 2.0: con unos pocos números describe una cabeza entera, cerrada y en milímetros. Todos los teléfonos llevan una cámara capaz de encontrar esos números.

## Decisión

**El teléfono mide y el ordenador diseña.** El ordenador enseña un QR; el teléfono abre `cara.html`, guía el giro de la cabeza y elige las mejores vistas. De ellas salen 64 coeficientes de forma, una escala y un color por vértice.

**Se mide en dos pasos, los dos en el navegador** (`cara-obrero.js`). MediaPipe da 478 puntos en vivo; al acabar, un segundo lector más denso (GLR, 729 puntos) afina la forma. Un ajuste por mínimos cuadrados (`cabeza-core.js`) encuentra la cabeza que cuadra con todas las vistas a la vez.

**El tamaño sale del iris**, que mide casi lo mismo en todo el mundo (11,7 mm), combinado con el tamaño de cabeza más probable. Se dice el margen de error y hay dos formas de reducirlo: una tarjeta en la frente o escribir la distancia entre pupilas de una receta.

**Las piezas nacen de la cabeza, no se escalan a ella** (`medida-core.js`). El puente de las gafas copia la nariz y las patillas llegan a las orejas; el antifaz sigue la piel a la distancia que se pida; la corona rodea la frente. «A mano» convierte en pieza lo que se dibuja sobre la cara. La vista previa es una malla instantánea; al forjar se envía un script de build123d con `PARAMETROS`, por la misma ruta y con la misma clave que cualquier otro (ADR 0052). El script comprueba que el sólido cierra y, si no, lo dice en vez de guardarlo.

**El teléfono es un espejo** (`espejo.js`): la pieza se ve puesta sobre la imagen de la cámara, tapada por la propia cabeza donde toca y con la luz de la habitación. El busto del ordenador repite la postura y los gestos.

**Se hablan por un enlace en memoria** (`app/enlace.py`). Forja solo pasa recados de un lado al otro. No tocan el disco, caducan a los 20 minutos y el número del enlace es aleatorio.

**La cara es de quien la enseña.** Las imágenes no salen del teléfono, y la política de contenidos de `cara.html` impide que la página hable con nadie que no sea Forja. Al ordenador llegan la forma, la escala y los colores. Se guardan en `localStorage` y «Olvidar mi cabeza» los borra.

## Consecuencias

- Con una cabeza sintética conocida, el error del relieve de la cara fue de 1,7 mm de mediana y el del tamaño, del 5 %. No se ha medido con personas reales.
- El pelo no se mide: la cabeza sale como si estuviera rapada, y la corona trae un mando para dejarle sitio.
- El script de una pieza lleva dentro el trozo de relieve que necesita. Quien reciba esa pieza recibe esa parte de la cara.
- El lector fino pesa 55 MB y no va en el repositorio: lo baja `scripts/cabeza/traer-fina.sh`, que comprueba sus firmas. Sin él se mide igual, con algo menos de detalle.
- El modelo de cabeza (`vendor/cara/cabeza.bin`) es un resumen del original que regenera `scripts/cabeza/preparar.py`.
- La cámara del teléfono exige HTTPS, así que hace falta `forja-https` (puerto 8711), como en la realidad aumentada.

## Alternativas descartadas

- **Un escaneo libre (fotogrametría o LiDAR).** Da una malla abierta, tarda y depende del teléfono; no dice dónde están las pupilas ni las orejas.
- **Enviar las fotos al servidor.** Mediría algo más deprisa a cambio de guardar o mover imágenes de caras.
- **Un catálogo que se escala.** Es lo que ya hacen las tiendas: ajusta el ancho, no la nariz.
