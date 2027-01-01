---
tipo: guia
titulo: Actualizar Forja
estado: vigente
revisado: 2027-01-01
fuentes: app/novedades.py, app/web/static/js/novedades.js, scripts/actualizar.sh, scripts/publicar.sh
---
# Actualizar Forja

## Para qué sirve

Para saber cuándo hay una versión nueva, ver qué trae y ponerla sin arriesgar tus piezas.

## Antes de empezar

Forja instalada desde GitHub con `git clone`. Si la instalaste antes de la 0.3.0, ponte al día una vez a mano, en su carpeta; desde entonces avisa sola:

```bash
git pull && docker compose up -d --build
```

## Pasos

1. Cuando sale una versión verás **Forja X.Y.Z** arriba y una tarjeta en el Almacén. Pulsa **Ver qué trae**.
2. Decide: actualizar, **Más tarde** o **Saltar esta versión**.
3. Para actualizar, en la carpeta de Forja:

   ```bash
   sh scripts/actualizar.sh
   ```

Forja construye y prueba la versión nueva aparte, copia tus documentos en `respaldos/` y cambia. Solo deja de responder unos segundos, al final. Si la nueva no funciona, vuelve sola la que tenías.

### Otras opciones

| Comando | Qué hace |
|---|---|
| `sh scripts/actualizar.sh --mirar` | Dice si hay versión nueva. No cambia nada |
| `sh scripts/actualizar.sh --volver` | Vuelve a la versión anterior |
| `sh scripts/actualizar.sh --sin-copia` | Actualiza sin copiar antes tus documentos |
| `sh scripts/actualizar.sh --con-boton` | Pone un botón **Actualizar** en la página (Linux con systemd) |
| `sh scripts/actualizar.sh --sin-boton` | Lo quita |

La versión que tienes, y buscar otra al momento, están en **Acceso → Versión**.

### No recibir avisos

Pon `FORJA_AVISAR_VERSION=0` en `.env` y ejecuta `docker compose up -d`. Forja deja de preguntar a GitHub.

### Publicar una versión

Para quien mantiene Forja o una copia propia. Escribe los cambios en `CHANGELOG.md`, bajo `## [Unreleased]`; lo que pongas en `### Destacado` se ve primero. Después:

```bash
sh scripts/publicar.sh 0.3.1
```

Sube los cambios a `main`, crea la versión en GitHub y cada Forja instalada lo sabe en menos de doce horas. Subir commits sin publicar no avisa a nadie.

## Qué puede salir mal

- **«Cambiaste archivos que la versión nueva también cambia»**: no se ha tocado nada. Guarda tu cambio aparte, deshazlo y repite.
- **No aparece el aviso**: Forja pregunta cada 12 horas. En **Acceso → Versión** puedes buscar ahora.
- **El botón no hace nada**: comprueba en el equipo `systemctl --user status forja-actualizar.path`.
- **«Falta espacio en disco»**: borra las copias viejas de `respaldos/` que ya no necesites.

## Ver también

- [Primeros pasos](primeros-pasos.md)
- [Configuración](../referencia/configuracion.md)
- [ADR 0059](../../decisions/0059-avisar-y-actualizar.md)
