---
tipo: decision
titulo: La cinta enseña resultados, no nombres de herramientas
estado: aceptada
revisado: 2026-12-30
sustituye:
sustituida_por:
---
# ADR 0047: La cinta enseña resultados, no nombres de herramientas

## Contexto

Una cinta de CAD pide tres cosas a quien la usa: saber cómo se llama la herramienta, imaginar el resultado antes de aplicarla y adivinar hasta dónde se puede llegar. En Forja, además, filete, chaflán y vaciado se pedían eligiendo aristas por coordenadas en una lista, y media pestaña Sólido estaba en gris hasta seleccionar una pieza.

## Decisión

**Señalar primero.** Al pasar por la pieza se resalta la cara o la arista bajo el cursor y se dice qué es y cuánto mide. Un clic la señala y la cinta pasa a mostrar lo que se le puede hacer a ese sitio.

**Cada botón es la propia pieza con el cambio hecho.** No es un icono ni una simulación aproximada: el servidor ejecuta las mismas operaciones que aplicaría y devuelve la malla con lo nuevo marcado. Las miniaturas giran con la cámara, y al pasar por una el cambio se ve en el visor a su tamaño. Arrastrar cambia la medida; pulsar la aplica.

**El límite lo dice la herramienta.** Si la medida no cabe, el servidor busca la mayor que sí y la tarjeta la muestra como máximo. Lo que no sale se aparta al final con su motivo.

**O decirlo.** Una línea en la cinta (tecla `/`) entiende frases como «agujero de 5» o «¿cuánto aguanta?» con reglas propias, sin red ni modelo. Lo que no sabe hacer se ofrece como encargo al agente, con el sitio señalado. En la paleta, las acciones anunciadas que aún no existen también se le pueden pedir.

**Ensayar no es aplicar.** `POST /documentos/{id}/design/ensayo` y `GET /documentos/{id}/design/topologia` no escriben, no crean candidatos ni publican eventos, así que no piden clave; solo aceptan peticiones desde Forja. Aplicar sigue el camino de siempre: candidato, comprobaciones, `apply` con clave y un paso en el historial.

**La geometría se ensaya en otro proceso** (`ensayo_obrero.py`), uno a la vez y con 6 segundos de límite. OpenCascade puede colgarse o tumbar el proceso con entradas legítimas (vaciar un tornillo roscado lo hace), y eso no puede llevarse por delante a Forja. Si pasa, la tarjeta lo dice y el siguiente ensayo arranca otro proceso.

## Consecuencias

- El primer ensayo tarda unos 3 segundos, lo que tarda en arrancar el proceso; los siguientes, entre 0,1 y 2 según la pieza. El proceso se va tras 15 minutos sin uso.
- En una malla (STL) no hay caras ni aristas: se ofrecen los cambios que solo necesitan un punto.
- Una pieza que se toca a sí misma en un borde se puede ensayar, pero `apply` la sigue rechazando; la cinta lo avisa antes.
- `desfasar_cara` comprueba que el volumen cambie lo que debe: con STEP importados devolvía a veces resultados inválidos sin avisar.
- Las piezas con más de 1500 caras o 4000 aristas no se pueden señalar por caras.

## Alternativas descartadas

- **Calcular en el navegador.** Una aproximación por malla no daría el filete ni el límite reales, y lo enseñado podría no coincidir con lo aplicado.
- **Interpretar las frases con un modelo.** Obliga a tener red y clave para algo que debe responder mientras se escribe.
