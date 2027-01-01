---
tipo: guia
titulo: Primeros pasos: levantar Forja y abrir tu primera pieza
estado: vigente
revisado: 2026-12-30
fuentes: docker-compose.yml, .env.example, app/main.py, app/web/index.html, app/acceso.py, app/web/static/js/acceso-ajustes.js
---
# Primeros pasos

## Para qué sirve

Dejar Forja corriendo en tu equipo y ver una pieza en el visor. Forja es un taller de diseño 3D pensado para que un agente de IA diseñe contigo: el agente escribe la pieza en Python con build123d, Forja la construye con un kernel CAD real (OpenCascade), la verifica y la muestra en vivo en el navegador.

## Antes de empezar

Necesitas Docker con `docker compose`. Forja no se instala fuera de Docker.

## Pasos

1. Clona el repositorio y entra en la carpeta: `git clone https://github.com/elisaul77/forja.git && cd forja`.
2. Opcional: `cp .env.example .env` y ajusta `FORJA_FUENTES`, la carpeta de modelos que Forja puede abrir en solo lectura (`./fuentes` por defecto).
3. Levanta el servicio: `docker compose up -d --build`.
4. Abre `http://localhost:8710`.
5. En el almacén, la sección **Ejemplos** crea un documento nuevo a partir de cada ejemplo: ábrelo para ver cómo está construida la pieza ([Ejemplos](ejemplos.md)).
6. Conecta a tu agente para que diseñe contigo: [Conectar un agente](conectar-agente.md).

**El almacén** es la entrada: todas tus piezas en sus baldas. Escribe para buscar (también por el nombre de una pieza de dentro), pulsa **A escala real** para ver sus tamaños de verdad y haz clic en una para llevarla al banco. Se vuelve con el botón **Almacén** o la tecla B. También puedes soltar ahí un STEP o un STL.

**El banco** tiene tres sitios. Abajo, la barra con lo que puedes hacer con la pieza. A la derecha, las fichas de los paneles: pulsa una para abrirla y otra vez para cerrarla. Arriba, el cubo: arrástralo para girar o pulsa una cara, una arista o una esquina para mirar desde ahí. En la línea de estado, **Comparar tamaño** pone al lado una moneda, una pila, una tarjeta, una lata o un balón.

Con un documento abierto, la ficha **Piezas** muestra el árbol de piezas: puedes buscar por nombre, seleccionar una pieza en la lista o en la vista 3D, cambiar su visibilidad y encuadrarla. **Aislar selección** muestra solo esa pieza, **Salir de aislamiento** recupera la visibilidad anterior y **Mostrar todas** vuelve a mostrar el conjunto. La selección y la visibilidad se conservan por pestaña y solo cambian la vista. En un STEP con sólidos identificados se ven sus nombres; si no se pueden confirmar, Forja avisa y usa identificadores genéricos. Un STL se presenta como una malla completa.

En la barra de vista, **Encuadrar** ajusta la cámara a todo el modelo, **Rejilla** muestra u oculta la cuadrícula del suelo, **Alambre** deja solo las aristas y **Explosionar** separa las piezas con un deslizador de 0 a 100 %. **Vitrina** (tecla V) enseña la pieza sola, a pantalla completa y en movimiento; «Grabar vídeo» guarda un ciclo de 20 s y Esc te devuelve a la vista que tenías.

**Simular impresión** (en la barra de abajo o tecla L) enseña cómo se imprimiría lo que ves: cada pieza se apoya en su mejor cara, se reparte en platos de 220 × 220 mm y crece capa a capa; al final el conjunto se monta solo. Arrastra la barra para ir a una capa, pulsa **Capa a capa** para seguir la boquilla y espacio para pausar. El tiempo y el filamento son aproximados y no cuentan soportes: para el dato exacto, [abre la pieza en OrcaSlicer](abrir-en-orca.md) ([ADR 0045](../../decisions/0045-simular-impresion.md)).

**Cambiar la pieza tocándola.** Pasa el cursor por la pieza: te dice qué hay debajo y cuánto mide. Haz clic en una cara, una arista o el borde de un agujero y la cinta te enseña tu pieza con cada cambio ya hecho. Pasa por una imagen para verla en grande, arrástrala a los lados para cambiar la medida (o escríbela) y púlsala para quedártela; «Deshacer» sale al lado. Si una medida no cabe, verás la mayor que sí. También puedes decirlo: pulsa `/` y escribe «agujero de 5», «tornillo M4», «más alta 1 cm» o «¿cuánto aguanta?». Lo que Forja no sepa hacer sola se lo puedes pedir a Claude desde ahí mismo, con el sitio que hayas tocado.

**Poner a prueba** (en la barra de abajo o tecla T) deja agarrar la pieza y tirar de ella con el ratón o el dedo: se dobla, se pone al rojo donde sufre y, si te pasas, se parte. Verás la fuerza en kilos, con cuánto se rompe y cuánto cede, y lo que aguantaría impresa de pie o tumbada. «Cambiar sujeción» elige las caras o los agujeros por donde está fijada; «Romper» tira por ti hasta el final. Es un cálculo por elementos finitos que trata la pieza como maciza, con resistencias orientativas: sirve para comparar y encontrar el punto débil, no para certificar una carga.

**Aligerar** (en la barra de abajo o tecla A) quita el material que no trabaja. Empieza con la cara que mejor sujeta la pieza y un tirón de ejemplo; tira tú de donde vaya a cargar y se rehace para esa fuerza. **Otra fuerza** suma tirones, **Proteger caras** deja enteras las que toques y los agujeros redondos se respetan siempre. **Quedarme con esta** corta la pieza de verdad y vuelve a medir cuánto aguanta; **Guardar como pieza nueva** la abre como documento aparte. La original no cambia.

**Dibujar una pieza** (el botón **+**) empieza desde cero: traza el contorno en el suelo con el ratón o el dedo y Forja lo endereza y lo levanta. Con ↑ y ↓ pasa de placa a caja, bloque o marco; tira de ella para darle altura, o teclea «80x50x12». Tab la crea, con sus deslizadores.

**Esbozar** (en la barra de abajo o tecla E) dibuja sobre una cara plana. Empieza un círculo y Forja lo termina y lo coloca; **Tab** lo hace. Después propone lo siguiente, por ejemplo los otros tres agujeros: Tab otra vez, ↑ y ↓ para ver otra cosa, Esc para quitarla. Un toque repite la última forma. Fuera de la pieza se sigue girando la vista. Si no quieres propuestas, búscalo en la paleta (Ctrl+K): «Proponer el siguiente paso».

**¿Y si…?** (en la barra de abajo o tecla Q) enseña en qué más podría convertirse la pieza. Pasa por encima para verlo, arrastra para cambiar la medida y pulsa la que te guste. **Otras ideas** trae más.

**Dar vida** (en la barra de abajo o tecla D) mueve el conjunto sin que tengas que definir nada: Forja busca los ejes, las rótulas y los motores mirando cómo encajan las piezas. Coge cualquiera y muévela; las demás responden porque se tocan. Si hay un motor, arranca solo y verás a cuántas vueltas gira cada engranaje. Pulsa una pieza para **ponerle motor**, **fijarla** o **despegarla**. Si son eslabones sueltos, como un dragón articulado, la gravedad ya está puesta. **Conviene revisar** señala lo que no encaja: un eje que no llega, una pieza que baila o dos que se pisan. **Volver a montar** (tecla R) pone todo en su sitio; el documento no cambia nunca. No reconoce las roscas y las piezas no se doblan.

Si tu diseño tiene **posturas** (un T‑Rex de pie, andando y hecho un huevo), «Dar vida» va de una a otra él solo. Elige la que quieras en la fila de botones o con las teclas 1 a 9; con espacio para y sigue, y si hay un paso derecho y otro izquierdo, **Que camine**. Puedes coger cualquier pieza en todo momento. Lo que se atraviesa por el camino sale en **Conviene revisar**, y **Que lo arregle el agente** se lo cuenta por ti.

Si el conjunto tiene articulaciones definidas (las tuyas o las que puso el agente), además se despliega solo: Forja busca en qué orden se abre sin que nada choque. Con **Recoger** y la barra lo llevas a cualquier punto, y si algo no llega a su tope te dice con qué tropieza.

**Mezclar** (en la barra de abajo o tecla K) pone tu pieza en el centro de un mapa y sus versiones alrededor. Arrastra el punto y la pieza se transforma; cuando lo sueltas, Forja la fabrica con esas medidas exactas. El color del mapa dice cuánto material lleva cada zona y dónde la pieza no sale. **Quedarme con esta** la guarda como versión nueva sin tocar la tuya. Si aún no tienes versiones, usa las medidas de la pieza llevadas al extremo ([ADR 0062](../../decisions/0062-mezclar-versiones.md)).

¿Quieres versiones de verdad? Pulsa **3 variantes** o pídeselas al agente: salen en la conversación con su foto, y ahí eliges una o pulsas **Mezclarlas**.

**Tu agente** tiene una conversación por diseño: ves la de la pieza que tienes abierta y cambia con ella. Con **+** empiezas otra pieza. Mientras trabaja en una puedes seguir con otra; un punto en su pestaña y en el Almacén te dice si sigue o si ya está ([ADR 0061](../../decisions/0061-una-conversacion-por-diseno.md)).

El panel **Medidas** del visor lista los pares de sólidos más cercanos (contacto, choque, holgura) en mm y se actualiza solo cuando cambia el modelo o un parámetro; las cifras son las mismas que `percibir` ([ADR 0024](../../decisions/0024-medidas-vivas.md)). Cuando el agente cambia un documento, el visor se actualiza solo, sin recargar y sin mover tu cámara ([ADR 0012](../../decisions/0012-live-view-events.md)). Lo que cambió se pone al rojo y se enfría, y un aviso nombra las piezas; **Ver otra vez** lo repite ([ADR 0044](../../decisions/0044-metal-vivo.md)).

### Acceso: clave y sesiones de navegador

El botón **Acceso** de la barra superior abre «Acceso a Forja». Sin sesión en este navegador, ofrece **Entrar con la clave**. Con sesión tiene tres secciones:

- **Celular y otros navegadores**: **Vincular celular…** enseña un código QR. Escanéalo con el celular, abre el enlace y pulsa **Entrar**: ese navegador queda dentro sin escribir la clave. Sirve una sola vez y caduca en 15 minutos. Sin ningún navegador con sesión a mano, `sh scripts/vincular.sh http://IP-de-este-equipo:8710` da el mismo enlace en el equipo de Forja ([ADR 0058](../../decisions/0058-entrar-con-un-enlace.md)).
- **Clave del asistente**: **Rotar la clave…** pide confirmación y muestra la clave nueva una vez, con los comandos para volver a registrar al agente ([Conectar un agente](conectar-agente.md)). Las sesiones de navegador siguen abiertas. Con `FORJA_TOKEN` fijado en el contenedor el botón está desactivado.
- **Navegadores con sesión**: la lista de navegadores que entraron con la clave; el tuyo aparece como «Este navegador». Puedes cerrar uno, **Cerrar las demás sesiones** o **Cerrar todas, incluida esta**.

Si rotas porque alguien pudo ver la clave, rota primero y cierra después las demás sesiones. Si rotar responde «Demasiados intentos» o perdiste el acceso, ejecuta `sh scripts/clave.sh restablecer` en el equipo de Forja. Las rutas están en [API HTTP](../referencia/api-http.md#acceso-sesiones-del-navegador).

## Qué puede salir mal

- `http://localhost:8710` no responde: comprueba `GET /salud` y `docker compose ps`. Mira [Configuración](../referencia/configuracion.md).
- El puerto 8710 está ocupado: cambia el mapeo `ports` del servicio `forja` en `docker-compose.yml`.

## Ver también

- [Conectar un agente](conectar-agente.md)
- [Árbol de piezas y ensambles](ensambles.md)
- [Configuración](../referencia/configuracion.md)
