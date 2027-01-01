---
tipo: decision
titulo: "Dar vida con articulaciones definidas: se mueven las articulaciones, no las piezas"
estado: aceptada
revisado: 2027-01-01
sustituye:
sustituida_por:
---
# ADR 0060: Dar vida con articulaciones definidas

## Contexto

El ADR 0051 mueve piezas sueltas y las vuelve a juntar en cada paso. Con un robot de 58 piezas encajadas a 0,3 mm eso fallaba: al tirar de un brazo, las piezas salían disparadas a 10 m/s y los ejes se separaban hasta 70 mm. Había dos causas:

- Forja añadía uniones supuestas a las que el documento ya definía. Soldaba los pies a las espinillas y perdía los topes de las caderas.
- Corregir los choques deshacía las articulaciones y corregir las articulaciones volvía a clavar las piezas. Con tantas piezas juntas, las dos correcciones se alimentaban.

## Decisión

**Si el documento define articulaciones, el conjunto se mueve por ellas** (`vida-articulado.js`). La única incógnita es cuánto ha girado o se ha deslizado cada una. Cada pieza está donde la pone su cadena, así que no puede separarse de su eje. La mano, los motores, los topes y los choques se resuelven juntos sobre esas velocidades, contando la inercia de lo que arrastra cada articulación.

**Lo definido manda.** Forja solo supone dónde va lo que el documento no nombra. Esto vale también para el camino del ADR 0051.

**El conjunto se despliega solo.** Todas las articulaciones empujan hacia su tope más lejano y la que tropieza espera a que otra le deje sitio. Así sale el orden sin que nadie lo escriba. Si juntas se traban, se prueba por turnos. El recorrido se guarda, y el botón «Recoger» y la barra lo siguen en los dos sentidos.

**Si algo no llega a su tope, se dice** hasta dónde llega y con qué choca.

**El suelo levanta.** Cuando una pieza baja más que la base, sube todo el conjunto.

**Una pieza toca también con el centro de sus caras,** no solo con los cantos: dos caras iguales que se encuentran de frente se atravesaban.

## Consecuencias

- El mismo robot aguanta los tirones sin separarse nada y pisando 0,02 mm como mucho. Montarlo tarda unos 2 segundos, y encontrar cómo se abre, otros 4.
- Los conjuntos con motor, rueda libre o resorte siguen por contacto, como en el ADR 0051, aunque tengan articulaciones definidas.
- En este modo las piezas no se despegan.
- Dos piezas que ya se pisan más de 0,35 mm en reposo no chocan entre sí. Si no es un punto suelto, se avisa.
- No se calculan los efectos de girar muy deprisa; el movimiento está frenado a propósito.

## Alternativas descartadas

- **Dar más pasos al motor de contacto o limitar la velocidad.** Esconde la explosión y no la quita: las articulaciones seguirían abriéndose.
- **Quitar los choques.** Las piezas se atravesarían, y saber si el diseño se mueve de verdad es lo útil.
- **Abrir en el orden en que se definieron las articulaciones.** Ese orden no dice cuál estorba a cuál.
