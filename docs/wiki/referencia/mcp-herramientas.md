---
tipo: referencia
titulo: Herramientas MCP
estado: vigente
revisado: 2026-12-08
fuentes: mcp_server/server.py, mcp_server/tools.py, tests/test_mcp_http.py
---
# Herramientas MCP

## Qué es

El servidor MCP de Forja expone 52 herramientas en `/mcp` (transporte HTTP, ver [ADR 0008](../../decisions/0008-mcp-http-transport.md)). Esta tabla se genera a partir de las firmas y los docstrings de `mcp_server/tools.py`; el conjunto de nombres debe coincidir con el registrado en `mcp_server/server.py` y con el que fija `tests/test_mcp_http.py`, y `tests/web/wiki.test.mjs` lo comprueba.

## Contrato

La primera columna son los nombres exactos. Los parámetros llevan su valor por defecto cuando lo tienen (los que no, son obligatorios). La descripción es la primera frase del docstring de la herramienta; para el detalle de cada campo de la respuesta, lee el docstring completo en `mcp_server/tools.py`. Los errores llegan como `{"error": true, "mensaje": "..."}` cuando la herramienta los devuelve en el cuerpo; no se han verificado una a una por ejecución.

| Herramienta | Parámetros | Respuesta | Qué hace |
|---|---|---|---|
| `estado` | — | `dict` | Estado de Forja: versiones del kernel geometrico instaladas y numero de documentos abiertos actualmente. |
| `listar_documentos` | `incluir_borradores=False` | lista | Lista compacta de documentos abiertos: id, nombre, volumen y numero de solidos de cada uno (sin bbox ni malla). |
| `abrir_archivo` | `ruta`, `documento_id=None`, `nombre_solido=None` | `dict` | Abre un archivo STEP o STL como un nuevo documento de Forja, o lo importa dentro de un documento existente si pasas `documento_id`. |
| `resumen_documento` | `id`, `tope_solidos=30`, `umbral_astilla_mm3=1.0` | `dict` | Resumen compacto de un documento: nombre, bbox (mm), volumen (mm3), numero de solidos y si la geometria es valida. |
| `ejecutar_script` | `codigo=None`, `ruta=None`, `timeout=30.0`, `nombre=None`, `variables=None`, `documento_id=None`, `actualizar_si_existe=True`, `permanente=False`, `motivo=None`, `ensayo=False`, `referencia_id=None` | `dict` | Ejecuta codigo Python build123d (en mm) y crea un documento nuevo a partir de la figura resultante, o actualiza uno existente en su sitio. |
| `exportar` | `id`, `formato`, `por_solido=False`, `vistas=None`, `escala=None`, `papel=None`, `proyeccion=None`, `detalle=False` | `dict` | Exporta un documento a `stl`, `step`, `3mf` o un plano tecnico `svg`, `pdf`, `dxf` (solo lectura: no toca el documento ni su historial). |
| `captura` | `id`, `azimut=45.0`, `elevacion=25.0`, `ancho=512`, `alto=512`, `colores_por_solido=True`, `solidos=None`, `explosion=0.0`, `foco=None`, `radio=None` | imagen(es) o `dict` | Renderiza una imagen PNG del documento: un z-buffer por pixel en numpy (sin GPU/OpenGL, sin matplotlib) dentro del contenedor, un color estable por SOLIDO CON NOMBRE, sombreado por normal,. |
| `check_colisiones` | `id`, `tolerancia_mm3=0.5` | `dict` | Revisa un documento STEP con solidos nombrados en busca de choques, piezas partidas y piezas flotantes. |
| `percibir` | `id`, `capas='contactos'`, `cortes_z=None`, `eje='z'`, `resolucion=40`, `solidos=None`, `proximidad_mm=5.0` | `dict` | Percepcion espacial como TEXTO compacto -- relaciones medidas (que toca a que, a cuanto), no una imagen para interpretar. |
| `cupon` | `id`, `pieza=None`, `holgura_max=None`, `margen=None`, `caja=None` | `dict` | Cupon de prueba FDM: crea un documento NUEVO «Cupón — <nombre>» con solo las zonas donde las piezas encajan, para imprimirlas en minutos antes de la pieza larga. |
| `parametros` | `id`, `valores=None`, `materiales=None`, `confirmar_script=False`, `cotas=None`, `revision=None`, `motivo=None` | `dict` | Lee o cambia los parámetros de un documento paramétrico (`valores`, `materiales`, `cotas`); al aplicar `valores`, `motivo` queda en el paso del historial. |
| `check_fdm` | `id`, `boquilla=0.4`, `cama='220x220x250'`, `angulo_max=45.0` | `dict` | Revision de imprimibilidad FDM ANTES de laminar, por solido con nombre, cada pieza tal como se imprimiria sola (su orientacion actual, apoyada en su propio Z minimo). |
| `leer_notas` | `id`, `detalle=False` | `dict` o lista | Lista compacta de notas (pines) y trazos (pizarra) de un documento. |
| `crear_nota` | `id`, `comentario`, `referencia` | `dict` | Crea una nota (pin) sobre un documento. |
| `borrar_nota` | `id`, `nota_id` | `dict` | Borra una nota (pin) por su `n`. |
| `leer_historial` | `id` | `dict` o lista | Historial compacto de versiones de un documento: `[{id, fecha, mensaje}]`, uno por cada cambio aceptado (creacion, actualizacion por script, alta/baja de notas o trazos). |
| `restaurar` | `id`, `snapshot` | `dict` | Restaura un documento (archivo + notas) a un snapshot anterior de su `leer_historial`. |
| `rama` | `id`, `accion`, `nombre=None`, `desde=None`, `a=None`, `piezas=None`, `estrategia=None`, `forzar=False`, `simular=False` | `dict` o lista | Ramas y pasos de un diseño. |
| `ensamble` | `id`, `articulaciones=None`, `valores=None`, `quitar=False`, `barrido=None`, `detalle=False`, `captura_en_choque=False` | imagen(es) o `dict` | Ensamblaje de un documento: definirlo, posarlo, leerlo o quitarlo. |
| `suspension` | `subida_mm=None`, `cabeceo_deg=None`, `articulacion_deg=None`, `crudo=False` | `dict` | Suspension del mostertruck por el puente de SOLO LECTURA de Forja (`suspension-sim`): largo y compresion de cada amortiguador cuando la caja sube/baja con la rueda (`subida_mm`), cabecea sobre el eje de ruedas (`cabeceo_d. |
| `puentes` | — | `dict` | Estado de los tres puentes de Forja hacia servicios locales: `{suspension: {habilitado, disponible}, blender: {…}, kybercore: {…}}`, con `mensaje` cuando un servicio habilitado no responde. |
| `capacidades_diseno` | — | `dict` | Capacidades, límites y esquemas de diseño; consultar antes de operar. |
| `contexto_diseno` | `id` | `dict` | Objetivo, roles, requisitos, indicaciones (intents_view: texto, marcas, atención, propuestas y su comprobación), marcas sueltas (loose_marks) y revisiones. |
| `guardar_diseno` | `id`, `revision`, `state_revision`, `design` | `dict` | Reemplaza intención tras leer contexto: conservar campos no modificados. |
| `consultar_diseno` | `id`, `revision`, `queries`, `background=False` | `dict` | Hasta 16 consultas en una revisión: inspect, fit_plane/circle, align, clearance, section, evaluate, fdm, orientations, compare. |
| `responder_indicacion` | `id`, `indicacion`, `interpretacion=None`, `pregunta=None`, `mensaje=None` | `dict` | Registra tu lectura de una indicación del usuario (id de contexto_diseno -> intents_view). |
| `preparar_candidato` | `id`, `revision`, `state_revision`, `request_id`, `operations`, `indicacion=None`, `resumen=''` | `dict` | Prepara hasta 16 operaciones sin alterar el documento. |
| `candidato_diseno` | `id`, `accion='listar'`, `candidato=None` | `dict` | Lista candidatos o aplica/descarta uno. |
| `trabajo_diseno` | `id`, `cancelar=False` | `dict` | Consulta progreso/resultado o solicita cancelación cooperativa. |
| `exportar_diseno` | `id`, `formato='3mf'`, `postura=True` | `dict` | Verifica y exporta únicamente roles design, con postura guardada y mm. |
| `referencia_visual` | `id`, `imagen` | imagen | Muestra una foto adjunta a una indicación del usuario. |
| `borrar_documento` | `id` | `dict` | Manda un documento a la papelera de la galeria. |
| `papelera` | `accion='listar'`, `id=None` | `dict` o lista | Papelera de la galeria: `listar` los documentos borrados (sin id) o `restaurar` uno por su id; vuelve a aparecer con el mismo diseno e historial. |
| `conservar_documento` | `id` | `dict` | Conserva un borrador: deja de caducar y sale en la galeria. |
| `ponerse_al_dia` | `id=None` | `dict` | PRIMERA llamada al empezar a trabajar en un documento: una sola respuesta con lo que antes pedia cinco herramientas. |
| `vista_usuario` | — | `dict` | Que tiene el usuario delante AHORA en el visor: `{visor_abierto, documento_id, nombre, pieza_seleccionada, panel, camara: {posicion, objetivo, mira}, hace_s}`. |
| `mostrar_al_usuario` | `id`, `pieza=None`, `vista=None`, `mensaje=None` | `dict` | Ensenale algo al usuario en SU visor: selecciona y encuadra `pieza`, gira la camara a `vista` y muestra `mensaje` (maximo 300 caracteres) en la franja de estado. |
| `esperar_indicacion` | `id=None`, `espera_s=45.0` | `dict` | Espera (hasta `espera_s`, maximo 50 s) a que el usuario deje una indicacion que te toca atender, y la devuelve: `{documento_id, revision, state_revision, indicaciones: [{id, texto, pieza, marcas, fotos, ultimo_mensaje}]}`. |
| `resistencia` | `id`, `a`, `p`, `kg=5.0`, `direccion='-z'`, `material='PLA'`, `pieza=None` | `dict` | Estima si una pieza impresa en FDM aguanta una carga. |
| `montaje` | `id` | `dict` | Orden de montaje del ensamble: `{criterio, piezas, se_compran, pasos: [{n, piezas, sobre, union}], manual_web}`. |
| `ejemplo` | `id=None` | `dict` o lista | Scripts de referencia de Forja. |
| `taller` | `accion='leer'`, `tipo=None`, `texto=None`, `material=None`, `nominal_mm=None`, `medido_mm=None`, `documento_id=None`, `entrada=None` | `dict` o lista | Memoria de taller: lo aprendido al imprimir, que vale para todos los documentos. |
| `verificar_requisitos` | `id` | `dict` | Comprueba TODOS los requisitos del documento en la revision actual: `{requisitos, cumplen, fallan: [...], sin_comprobar: [...]}`. |
| `revisar_impresion` | `id`, `boquilla=0.4`, `cama='220x220x250'` | `dict` | Revision «como impresor» en una pasada: check_fdm + check_colisiones + verificar_requisitos. |
| `variantes` | `id`, `opciones`, `prefijo='variante'` | `dict` | Explora 2-4 variantes de un documento parametrico SIN perder la actual: crea una rama por variante, aplica sus `valores`, mide cada una igual (volumen, medidas, problemas FDM) y deja el documento en la rama de partida. |
| `rasgos_malla` | `id` | `dict` | Que tiene una malla (STL): `medidas`, `caja`, `estanca`, `admite_booleanas` (si se puede editar con unir/restar), `planos` (`mira_a` +x..-z, `en` = coordenada de la cara, `area_mm2`, `centro`, `medidas`) y `cilindros` (`tipo` aguj. |
| `comparar_con_referencia` | `id`, `referencia_id`, `tolerancia=0.2` | `dict` | Cuanto se aparta el documento `id` de su plantilla `referencia_id` (p. |
| `cabeza` | — | `dict` | La cabeza de quien está en «A tu medida»: medidas y puntos en mm, y si es de muestra. |
| `probar_en_cabeza` | `id`, `sitio='puesto'`, `mensaje=None` | `dict` | Le pone la pieza a la persona, en el ordenador y en el teléfono, y dice si aprieta, si entra y si deja ver. |
| `probar_con_objeto` | `id`, `objeto_id=None`, `uso='mesa'`, `mensaje=None` | `dict` | Pone la pieza junto al objeto escaneado, la enseña y comprueba si choca, si se quita, si sujeta y si vuelca. |
| `responder_encargo` | `encargo`, `mensaje`, `id=None`, `hecho=True` | `dict` | Contesta a un encargo de `esperar_indicacion` donde la persona lo pidió. |
| `plan` | `pasos=None`, `van=0` | `dict` | Enseña a la persona lo que vas a hacer, paso a paso, y lo tacha según avanzas ([ADR 0063](../../decisions/0063-posturas-que-se-mueven.md)). |

## Límites

- Todas las unidades son milímetros.
- En `ejecutar_script`, `cabeza()` y `objeto()` dan la cabeza medida y el objeto escaneado sin importar nada ([ADR 0054](../../decisions/0054-tu-agente-y-el-mundo-real.md)).
- Cada herramienta que se usa aparece como un paso en la conversación de Forja. Si la persona escribe mientras tanto, el resultado trae `mensajes_de_la_persona` ([ADR 0055](../../decisions/0055-hablar-con-tu-agente.md)).
- Las respuestas son compactas (ids, números y mensajes cortos); `captura` y `referencia_visual` devuelven imagen y las demás, JSON.
- Esta página no se ha reverificado herramienta a herramienta por ejecución: describe lo que dicen las firmas y los docstrings.

## Ejemplo

Una sesión típica empieza por `ponerse_al_dia`, que devuelve piezas, requisitos, indicaciones pendientes y últimos pasos en una sola respuesta, y sigue con `ejecutar_script` pasando siempre `motivo` al modificar.

## Ver también

- [Índice de decisiones](../decisiones.md)
- [Protocolo de documentación](../protocolo.md)
