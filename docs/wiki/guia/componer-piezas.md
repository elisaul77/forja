---
tipo: guia
titulo: Componer y modificar piezas desde la barra
estado: vigente
revisado: 2026-12-08
fuentes: app/design_operations.py, app/design_features.py, app/design_routes.py, app/web/static/js/toolbar-actions.js
---
# Componer y modificar piezas

## Para qué sirve

Mover, escalar, alinear, unir, restar y aplicar rasgos (filete, vaciado, simetría…) desde la barra del visor, sin escribir un script. Cada acción crea un **candidato**: nada cambia hasta que lo revisas y lo aplicas.

## Antes de empezar

Un documento abierto. Conviene conocer [Indicaciones y candidatos](indicaciones.md), porque ahí se revisan y aplican.

## Pasos

1. En **Sólido > Transformar**: **Mover / Rotar**, **Escalar** (por eje), **Alinear** (centros o caras por eje, o apilar sobre otra pieza) y **Apoyar sobre cama**.
2. En **Sólido > Crear**: caja, cilindro, esfera, cono, toro, cuña y tubo, que se añaden como apoyo.
3. En **Sólido > Booleanas**: une, resta o intersecta con una primitiva o con otra pieza del documento, que no cambia ([ADR 0026](../../decisions/0026-transformar-primitivas.md)).
4. En los grupos **Modificar** y **Patrón**: filete y chaflán sobre aristas, vaciado y desfase de cara sobre caras, dividir por plano, simetría, matriz lineal o circular y reparar malla (STL). El formulario elige la pieza, las aristas o caras (por su medida y posición) y los valores ([ADR 0029](../../decisions/0029-rasgos-modificacion.md)).
5. Cada acción abre **Preparar una alternativa manual** en Indicaciones: compara el candidato y aplícalo, o descártalo. **Pedir cambio con lo seleccionado** deja la indicación ligada a la pieza para el agente.

Por MCP y HTTP los rasgos son valores de `kind` del contrato (`fillet`, `chamfer`, `shell`, `push_pull`, `pattern`, `mirror`, `split`, `mesh_repair`); `GET /documentos/{id}/design/referencias?pieza=&tipo=arista` lista las referencias con su huella.

## Qué puede salir mal

- 422 al aplicar un rasgo: las referencias (aristas o caras) se resuelven contra la geometría actual y ya no existen. Vuelve a elegirlas.
- Siguen sin estar disponibles: combinar o separar cuerpos, malla a sólido, desmoldeo y sanar caras.

## Ver también

- [Indicaciones y candidatos](indicaciones.md)
- [Ciclo FDM](ciclo-fdm.md)
- [Referencia de la API HTTP](../referencia/api-http.md)
