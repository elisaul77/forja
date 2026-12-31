---
tipo: decision
titulo: "Tu agente diseña para el mundo real: tu cabeza y tus objetos"
estado: aceptada
revisado: 2026-12-31
sustituye:
sustituida_por:
---
# ADR 0054: Tu agente diseña para el mundo real, tu cabeza y tus objetos

## Contexto

El ADR 0053 mide una cabeza y ofrece unas cuantas piezas hechas. Faltaba lo importante: que cada cual pida lo que se le ocurra, un casco o un soporte para un juguete, y lo haga su agente. Para eso el agente necesita la forma a la que tiene que ajustarse, y saber si lo que ha hecho sirve antes de enseñarlo.

## Decisión

**Se pide desde Forja y lo hace el agente por MCP.** «Pedir un diseño» deja un encargo en memoria (`POST /agente/encargo`). El agente lo recoge con `esperar_indicacion` y contesta con `responder_encargo`. Forja no lleva ningún modelo dentro: el agente es el de la persona.

**La forma real entra en el script como una función.** `cabeza()` y `objeto()` están disponibles en `ejecutar_script` sin importar nada (`app/cabeza_script.py`, `app/objeto_script.py`). Dan medidas y sólidos listos para modelar: `cascara` (algo que se pone), `hueco` (lo que se resta para que encaje), `contorno`. Los datos viajan con las variables del documento, así que la pieza se puede recalcular aunque la cabeza o el objeto ya no estén.

**Se comprueba antes de enseñar.** `probar_en_cabeza` mira si aprieta, si entra y si deja ver. `probar_con_objeto` mira si choca, si se puede poner y quitar, hacia dónde sujeta y cuánto hay que inclinar la mesa para que vuelque. Las dos contestan con números y con frases que dicen qué corregir. Después la pieza aparece puesta, en el ordenador y en el teléfono, y cada cambio se ve al momento.

**Un objeto se escanea con una hoja impresa y silueta**, todo en el navegador:

1. La hoja de medir (`marcas-core.js`) lleva 34 marcas de tamaño conocido. De ellas salen la posición de la cámara, su focal y la escala. Da igual rodear el objeto o girar la hoja: solo importa cómo se ven uno respecto de la otra.
2. MagicTouch recorta la silueta en cada foto (`escaner-core.js`). Donde la mayoría de las fotos ve algo y una no, se le vuelve a preguntar justo ahí.
3. Se talla un volumen con todas las siluetas (`volumen-core.js`). Una foto que niega ella sola un trozo que las demás ven no talla; lo que varias fotos ven y quedó fuera se recupera.
4. La malla cerrada se sube como un STL más. Las fotos no salen del teléfono.

**El avatar se maneja con 52 gestos con nombre**, los de ARKit, que MediaPipe ya da. Se graba en vídeo en el teléfono.

## Consecuencias

- Medido con vídeos simulados de cuatro objetos: medidas exteriores a menos de 2,5 mm del original y error mediano de 0,2 a 0,7 mm. No se ha medido con objetos ni teléfonos reales.
- Una silueta no ve los huecos (el interior de una taza) ni la parte de abajo. Lo que ninguna foto ve se queda de más, nunca de menos: un soporte sale con más hueco, no con menos.
- Cabe lo que apoye en un círculo de 12 cm y no pase de unos 20 cm de alto. Lo brillante, lo transparente y lo del color del papel se recorta peor.
- Hace falta un agente conectado y a la escucha. Si no lo hay, el encargo espera y la interfaz lo dice.
- Los encargos y la última cabeza están en memoria: se pierden al reiniciar.
- `recortar.tflite` añade 6 MB al repositorio.

## Alternativas descartadas

- **Extender GNM a objetos**: solo describe cabezas humanas.
- **Fotogrametría (COLMAP) o nubes de puntos por red neuronal**: piden GPU y minutos, fallan en objetos lisos y no dan la escala.
- **LiDAR del teléfono**: solo lo tienen algunos, y su detalle es de centímetros.
- **Un modelo de lenguaje dentro de Forja**: obligaría a una clave y a un coste; la persona ya tiene su agente.
