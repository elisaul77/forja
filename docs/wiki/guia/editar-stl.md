---
tipo: guia
titulo: Editar un STL de terceros con un script
estado: vigente
revisado: 2026-12-08
fuentes: app/malla_script.py, app/documents.py, app/sandbox/bootstrap.py, app/rasgos_malla.py, app/agente.py, mcp_server/tools.py
---
# Editar un STL de terceros con un script

## Para qué sirve

Modificar un STL descargado (añadir una base, hacer un agujero, cortar una zona) sin rehacerlo desde cero. Un STL no tiene caras ni cotas, así que se edita combinándolo con geometría nueva mediante booleanas exactas.

## Antes de empezar

Un documento STL abierto en Forja y el agente conectado ([Conectar un agente](conectar-agente.md)). Las unidades son milímetros. Si la malla es muy imperfecta, mira el último apartado.

## Pasos

1. Pide al agente que lea los rasgos de la malla con `rasgos_malla(id)`: devuelve las caras planas (hacia dónde miran y en qué cota) y los cilindros (agujeros y salientes con diámetro, eje, centro y largo), además de `admite_booleanas` y dónde están las `partes_rotas`. Es un reconocimiento sobre triángulos, con diámetros de ±0,1 mm; los hexágonos y las formas libres no salen.
2. El agente ejecuta `ejecutar_script` con el `documento_id` del STL. El script recibe la malla original como `referencia()` y cuatro funciones: `unir(a, b, ...)`, `restar(base, h1, ...)`, `intersecar(a, b, ...)` y `a_malla(forma)`. Aceptan mallas y formas build123d mezcladas. Ejemplo:

   ```python
   resultado = restar(unir(referencia(), Pos(0, 0, -2) * Box(60, 40, 4)), Pos(10, 0, 0) * Cylinder(2.1, 30))
   ```

3. Si `resultado` es una malla, el documento sigue siendo un STL y antes de escribir se guarda una instantánea restaurable en el historial.
4. Para probar antes de aplicar, `ensayo=true` ejecuta y devuelve lo que saldría sin cambiar nada.
5. Si cambias los `PARAMETROS` del script o lo vuelves a ejecutar, el resultado parte siempre del STL original y nunca acumula ediciones. Forja guarda ese original sin tocar en `.origen/<id>/<sha>.stl` la primera vez ([Formatos de datos](../referencia/formatos-de-datos.md)); la respuesta dice en `base` desde qué malla partió.

### Volver paramétrico un STL

Con `referencia_id=<id del STL>` y sin `documento_id`, `ejecutar_script` crea un documento nuevo (un sólido) cuyo script puede medir la plantilla con `referencia()`. Con `ensayo=true` la respuesta trae `desviacion` contra la plantilla. El agente puede medirlo por su cuenta con `comparar_con_referencia(id, referencia_id, tolerancia=0.2)`: devuelve `veredicto` (`coincide`, `cerca` o `lejos`), la desviación media, p95 y máxima en mm, y las zonas donde falta o sobra material. Las dos piezas deben estar en la misma posición; si no, `desplazamiento_de_cajas` lo avisa. Se itera hasta que coincida.

### Mallas imperfectas

Un STL descargado suele traer alguna parte abierta. Forja no lo rechaza entero: las partes sanas se cortan (los agujeros pequeños se tapan solos) y las partes rotas viajan intactas hasta la exportación. Solo da error si una operación toca una parte rota, y `intersecar` exige la malla entera sana.

## Qué puede salir mal

- «no es un volumen cerrado»: la malla está abierta o tiene aristas compartidas por más de dos caras. Repárala antes (rasgo de reparar malla en `preparar_candidato`) o usa otra referencia.
- «la operación toca una parte rota de la malla»: aparta la herramienta de esa zona (el error da su caja) o repara la malla.
- «dejó la pieza vacía»: las piezas no se tocan, o la resta se llevó todo.
- Volver a ejecutar el script da 409 «no se regenera: la malla se editó después del script» si la malla cambió por otra vía; vuelve a ejecutar el script con `documento_id` para tomar la malla actual como base.
- Un script de un documento STL que devuelve un sólido (no una malla) se rechaza con 400; para remodelarlo como sólido usa `referencia_id` sin `documento_id`.
- El resultado puede tener como máximo 500 000 triángulos.
- Si cambias `app/sandbox/` o el kernel, reconstruye la imagen: el sandbox usa el `/app` de la imagen ([Configuración](../referencia/configuracion.md)).

## Ver también

- [Herramientas MCP](../referencia/mcp-herramientas.md)
- [Formatos de datos](../referencia/formatos-de-datos.md)
- [Historial y ramas](historial-y-ramas.md)
