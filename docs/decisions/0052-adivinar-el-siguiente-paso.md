---
tipo: decision
titulo: "Esbozar a mano y adivinar el siguiente paso"
estado: aceptada
revisado: 2026-12-30
sustituye:
sustituida_por:
---
# ADR 0052: Esbozar a mano y adivinar el siguiente paso

## Contexto

En un CAD clásico, un agujero son cinco pasos: elegir un plano, abrir un croquis, acotarlo, cerrarlo y extruirlo. Los otros tres agujeros son otro patrón y otro diálogo. En los editores de código eso cambió cuando el propio editor empezó a proponer la línea siguiente. En Forja faltaba además poder empezar una pieza sin tener ya un archivo o un script.

## Decisión

**Se dibuja sobre la pieza y Forja termina el trazo** (`trazo-core.js`, `esbozo.js`). Con algo menos de media circunferencia ya se sabe qué círculo es. La forma se coloca sola en el centro, en línea con lo que ya hay o al mismo margen de los dos bordes, y dice por qué. Al soltar es un agujero, un cajeado o un bulto; ↑ y ↓ cambian de lectura, los números cambian la medida y tirar de ella cambia el fondo. Un toque sin arrastrar repite la última.

**Después de cada cambio se enseña el siguiente** (`adivino-core.js`, `adivino.js`): las copias que faltan, la cabeza del tornillo, los cantos. Tab lo hace, Esc lo quita y un clic en una sola copia hace solo esa. Vale también tras un cambio hecho desde la cinta, y al abrir una pieza con un patrón a medias.

**Son reglas sobre la geometría, no un modelo de lenguaje.** Responden al momento, sin red ni coste, y se puede decir el motivo de cada propuesta. Las que caben en un ensayo (ADR 0047) se ensayan en el servidor al enseñarlas, y si no salen se retiran.

**Aprende de quien lo usa, en su navegador** (`costumbres.js`). Cuenta qué se acepta, qué se rechaza y qué diámetros se usan. Se guarda en `localStorage` y no se envía. Se apaga desde la paleta de comandos.

**La hoja en blanco crea la pieza con un script** (`hoja-core.js`, `hoja.js`). Un contorno dibujado en el suelo se levanta como placa, caja, bloque, marco, cono, media esfera o jarrón torcido. El script lleva `PARAMETROS`, así que la pieza nace con sus deslizadores. Solo contiene números y texto fijo de Forja.

**«¿Y si…?» enseña en qué más podría convertirse la pieza** (`ysi-core.js`): ideas de familias distintas, cada una con su miniatura calculada de verdad y su medida, en las tarjetas de la cinta viva.

**El servidor no cambia.** Todo usa el ensayo, los candidatos y el script que ya existían, con su clave y su historial. Nada se aplica sin Tab, clic o Intro.

**Al rojo solo se pone la superficie nueva.** Taladrar una cara la trocea entera, y el brillo del ADR 0044 la pintaba toda y tapaba la propuesta siguiente.

## Consecuencias

- Solo se dibuja sobre caras planas. En una cara curva o muy de canto, arrastrar gira la vista como siempre.
- Sobre una pieza se reconocen círculos, rectángulos, ranuras, hexágonos y rectas. Los contornos libres solo valen en la hoja en blanco.
- Las propuestas de cantos necesitan las aristas del sólido: en un STL no aparecen.
- Un patrón de más de cuatro operaciones solo se ensaya en parte antes de aplicarlo. Si falla al aplicarlo, el documento no cambia y se dice.
- Tab deja de pasar al botón siguiente mientras hay una propuesta y nadie está escribiendo ni recorriendo botones.

## Alternativas descartadas

- **Pedir la propuesta a un modelo de lenguaje.** Tarda segundos y cuesta en cada cambio; para encargos abiertos ya está Claude.
- **Un croquis con restricciones.** Es más general, pero vuelve a poner el plano y las cotas antes que la idea.
- **Aplicar solo lo más probable.** Una predicción que se hace sin permiso es un error que hay que deshacer.
