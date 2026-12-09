---
tipo: decision
titulo: Caché en memoria de la forma importada, una por revisión del documento
estado: aceptada
revisado: 2026-12-08
sustituye:
sustituida_por:
---
# ADR 0038: Caché en memoria de la forma importada, una por revisión del documento

## Contexto

Cada lectura geométrica de un documento STEP (`percibir`, `check_colisiones`, `captura`, `caras`, `caras_triangulos`, `check_fdm`, `medidas` y las consultas de diseño que pasan por `incorporar._grupos_origen`) volvía a leer el STEP del disco con `import_step`. Importar cuesta 0,05 s con un STEP de 0,4 MB, 1 s con uno de 5 MB y 14 s con uno de 80 MB (medido en un contenedor desechable con la imagen de `forja`). El visor pide varios paneles a la vez y un agente repite `percibir` y `check_colisiones` sobre la misma revisión mientras itera, así que el mismo archivo se analizaba una y otra vez.

Ya había cachés de resultados (la malla del visor en disco, `medidas` y las consultas de diseño por revisión), pero ninguna de la forma. Guardar la forma tiene dos riesgos: servir la de otra revisión, y que un lector cambie la forma que leerá el siguiente. OpenCascade escribe la triangulación dentro de las caras que malla (`captura`, `fdm`, `caras_triangulos` y las consultas de diseño teselan), una triangulación más fina que ya existe se reutiliza en un mallado posterior más grueso, y las operaciones booleanas pueden subir la tolerancia de sus argumentos (`colisiones`, los cortes de `percibir`). Una forma compartida haría que la respuesta de una lectura dependiera de la anterior, y FastAPI atiende las rutas síncronas en un pool de 40 hilos.

## Decisión

`app/formas.py` guarda, por documento, la forma importada de su revisión actual, y `formas.cargar(doc_id, ruta)` la entrega a todas esas lecturas.

- **Clave**: `(revision, ruta, st_dev, st_ino, st_size, st_mtime_ns)`. La revisión es el hash de contenido de `app/revision.py`; el `stat` del archivo cubre el intervalo en que un escritor ya reemplazó el STEP pero todavía no llamó a `confirmar_revision`. Tras importar se vuelven a leer revisión y `stat`: si cambió alguna, la forma se devuelve sin guardarse. Por eso no hay llamadas de invalidación repartidas por el código: todo lo que reescribe el STEP (script, parámetros, deshacer y rehacer, restaurar, cambio de rama, pose del ensamble, incorporar) cambia la clave. Restaurar desde la papelera devuelve el mismo archivo sin tocar, con la misma clave, y su forma es la correcta. Se guarda solo la última revisión de cada documento. Las entradas de documentos que salieron de `documents._registry` (borrados o en la papelera) se descartan en la siguiente llamada a `cargar`. Al reiniciar, la caché está vacía.
- **Copias, nunca el original**: cada lector recibe `copy.deepcopy` de la forma (en build123d, `BRepBuilderAPI_Copy` de geometría y topología, sin malla, con etiquetas, colores e hijos). El original no sale del módulo y solo se lee al copiar, con el candado de su entrada. Copiar cuesta alrededor de una décima parte de importar (0,08 s para 5 MB, 1,4 s para 80 MB). Se aplica a todos los lectores: los que hoy no mutan la forma (`caras`, distancias) también reciben copia, porque la diferencia de coste no justifica una clasificación que se rompería en silencio al cambiar un lector.
- **Una importación a la vez por documento**: si varios lectores fallan a la vez sobre el mismo documento, importa uno y los demás esperan y copian.
- **Memoria**: el tamaño estimado es `4 × bytes del STEP + 8 MiB`. El RSS medido de una importación fue 3,1 a 3,8 veces el archivo entre 17 y 80 MB, 5,8 veces con 5 MB y unos pocos MB con archivos pequeños. Hay un LRU por bytes estimados bajo `FORJA_CACHE_FORMAS_MB` (por defecto 512; `0` la desactiva y vacía lo guardado), y una forma estimada por encima de `FORJA_CACHE_FORMAS_ENTRADA_MB` (por defecto 384, así cabe el STEP real de 80 MB, unos 328 MB estimados) no se guarda nunca. Los dos valores se leen en cada llamada, y un valor inválido vuelve al de por defecto con un aviso en el log. `formas.estadisticas()` da aciertos, fallos, importaciones, desalojos y omitidas sin ruta nueva, y cada importación o desalojo deja una línea de log en `formas`.
- **Orden de candados**: `parametros.bloqueo(doc_id)` (lo toman `medidas` e `incorporar`), luego el candado de carga del documento y por último el de la tabla. El candado de la tabla es corto y nada se adquiere ni se calcula mientras se tiene. El candado de una entrada solo se toma solo, alrededor de la copia. `formas` nunca toma `parametros.bloqueo`.

Adoptan la caché las rutas de `app/rutas_analisis.py` (`fdm`, `colisiones`, `percibir`, el cargador de `medidas`, `captura`, `caras` y `caras_triangulos`) y `incorporar._grupos_origen`, que alimenta las consultas de diseño. Exportar, descargar, planos y `cupon` siguen importando por su cuenta hasta su propia fase.

## Alternativas consideradas

- **Un candado por forma en lugar de copias**: sirve la forma compartida en serie. No evita que la triangulación o la tolerancia que deja un lector cambien la respuesta del siguiente (habría que limpiar la forma tras cada uso), y pone en fila los paneles del visor durante segundos.
- **Clave solo con la revisión**: un lector que lee la revisión vieja mientras el escritor ya cambió el archivo guardaría la forma nueva bajo la revisión vieja, y un deshacer posterior a esa revisión la serviría. El `stat` cierra ese hueco.
- **Hash del contenido del archivo en cada lectura**: es exacto, pero cuesta leer el archivo entero en cada acierto (unos 0,1 s con 80 MB). El `stat` más la revisión, comprobados antes y después de importar, dan la misma garantía práctica.
- **Cachear solo las teselaciones**: `percibir` y `colisiones` necesitan el B-rep, no una malla. Queda como mejora posterior.
- **Serializar la forma (BinTools) en disco**: sobrevive a un reinicio, pero añade archivos al directorio de datos y su lectura no es mucho más barata que la copia en memoria. No hace falta mientras el proceso vive horas.

## Consecuencias

- Una segunda lectura de la misma revisión no importa. Medido con `TestClient` en un contenedor desechable (segundos; sin caché, primera lectura con caché, segunda lectura con caché):

  | Documento | Ruta | Sin caché | Fría | Caliente |
  |---|---|---|---|---|
  | dos cajas (0,03 MB) | `percibir` | 0,049 | 0,024 | 0,013 |
  | tuerca de las pruebas (0,39 MB) | `percibir` | 0,074 | 0,077 | 0,027 |
  | tuerca de las pruebas (0,39 MB) | `colisiones` | 0,076 | 0,074 | 0,026 |
  | tuerca de las pruebas (0,39 MB) | `fdm` | 1,035 | 1,022 | 0,944 |
  | STEP real de 17 MB, 49 sólidos | `percibir` (dos sólidos) | 5,84 | 6,33 | 0,69 |
  | STEP real de 17 MB, 49 sólidos | `captura` (un sólido) | 5,72 | 6,54 | 0,83 |
  | STEP real de 17 MB, 49 sólidos | `fdm` | 11,29 | 11,50 | 6,48 |

  Las respuestas fueron idénticas en las tres columnas. Cuando el cálculo domina, el ahorro se queda en la importación: `fdm` sobre un STEP real de 5 MB pasa de 47 s a 45 s, y `colisiones` sobre documentos de 38 y 49 sólidos tarda más de 7 minutos por el cálculo por pares, con caché o sin ella. El cambio no altera ninguna respuesta: `tests/test_cache_formas.py` compara byte a byte cada ruta con la caché apagada, en fallo y en acierto.
- `forja` reserva hasta 512 MB de su límite de 4 GB (ADR 0036) para formas en memoria. Un STEP cuya forma se estima por encima del tope por entrada se importa como antes.
- Una lectura en acierto paga una copia (alrededor del 10 % de importar) en lugar de nada. Es el precio de que ningún lector vea lo que dejó otro.
- Quien añada un lector de STEP debe usar `formas.cargar` y puede mutar la copia que recibe. Quien añada un escritor no tiene que hacer nada: cambiar el archivo cambia la clave.
- Se comprueba con `tests/test_cache_formas.py`: lecturas repetidas, nueva revisión, deshacer y rehacer, rama, papelera y borrado, desalojo, tope por entrada, interruptor, archivo cambiado durante la importación y lectores concurrentes que teselan mientras otros miden.
