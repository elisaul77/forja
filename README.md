<div align="center">

<img src="docs/img/portada.webp" alt="Un casco samurái de 21 piezas se forja, gira y se abre en sus partes dentro de Forja" width="100%">

### El taller de diseño 3D donde tú y tu agente de IA trabajan sobre la misma pieza

Pídela con palabras. Tócala y cámbiala. Tira de ella hasta que se parta. Imprímela.<br>
Sólidos exactos con medidas, en tu propio equipo.

[![Versión](https://img.shields.io/github/v/release/elisaul77/forja?label=versi%C3%B3n&color=f26b21)](https://github.com/elisaul77/forja/releases)
[![Licencia MIT](https://img.shields.io/badge/licencia-MIT-f26b21.svg)](LICENSE)
[![Herramientas MCP](https://img.shields.io/badge/MCP-51%20herramientas-6f42c1.svg)](docs/wiki/referencia/mcp-herramientas.md)
[![Geometría](https://img.shields.io/badge/geometr%C3%ADa-build123d%20%2F%20OpenCascade-3776AB.svg)](https://github.com/gumyr/build123d)
[![Docker](https://img.shields.io/badge/se%20instala%20con-Docker-2496ED.svg?logo=docker&logoColor=white)](#-instálala-en-tres-pasos)

[**Instalarla**](#-instálala-en-tres-pasos) · [**Manual paso a paso**](https://elisaul77.github.io/forja/) · [**Guías**](docs/wiki/guia/README.md) · [**Novedades**](CHANGELOG.md)

</div>

---

Todo lo que se mueve en esta página está grabado en Forja con piezas reales. El casco de arriba son 21 sólidos con nombre: se abren, se miden y se imprimen por separado.

## 👆 Toca la pieza y elige el resultado

<img src="docs/img/cinta-viva.webp" alt="Al tocar una cara, la cinta enseña la pieza con cada cambio ya hecho: sacar la cara, un agujero o un tornillo" width="100%">

Toca una cara, una arista o un agujero. La cinta no te enseña iconos: te enseña **tu pieza con cada cambio ya hecho**, con sus medidas. Pulsa el que te guste. En la grabación, después del primer tornillo Forja propone los otros tres: **Tab** y listo.

## 🔥 Pruébala antes de imprimirla

<table>
<tr>
<td width="50%"><img src="docs/img/poner-a-prueba.webp" alt="Un gancho se dobla, se pone al rojo y se parte a los 20 kilos"><br><b>Rómpela.</b> Tira de ella y mira dónde sufre. Te dice con cuántos kilos se parte y en qué postura conviene imprimirla.</td>
<td width="50%"><img src="docs/img/aligerar.webp" alt="El mismo gancho pierde la mitad del peso"><br><b>Aligérala.</b> Forja quita el material que no trabaja. Aquí, de 60 a 30 gramos conservando el 88 % de la rigidez.</td>
</tr>
<tr>
<td width="50%"><img src="docs/img/dar-vida.webp" alt="Un tren de engranajes se mueve con su motor"><br><b>Dale vida.</b> Encuentra sola los ejes y el motor, y el mecanismo se mueve porque sus dientes se empujan. No defines nada.</td>
<td width="50%"><img src="docs/img/simular-impresion.webp" alt="Un jarrón se imprime capa a capa"><br><b>Mírala imprimirse.</b> Capa a capa, con el tiempo y el filamento aproximados. Después, un clic la lleva a OrcaSlicer.</td>
</tr>
</table>

Los cálculos de resistencia son orientativos: sirven para comparar y encontrar el punto débil, no para certificar una carga.

## 🤖 Pídela con palabras

<img src="docs/img/agente.webp" align="right" width="290" alt="Conversación con el agente: explica la arandela que ha hecho, la enseña y aconseja abrir el agujero a 8,4 mm">

- **Forja trae su propio Claude.** Le prestas la sesión de tu equipo o conectas tu cuenta desde la página, y le escribes. Ves lo que piensa, el guion y la pieza cambiando, y puedes pararlo cuando quieras.
- **¿No sabes cuál quieres?** Pídele **3 ideas** y quédate con una.
- **¿Ya usas tu agente?** Conéctalo por MCP: tiene 51 herramientas para construir, medir y comprobar. [Cómo se conecta](docs/wiki/guia/conectar-agente.md).

<img src="docs/img/f1.webp" width="500" alt="Un Fórmula 1 a escala 1:10"><br>
<sub>Un F1 a escala 1:10, diseñado por un agente.</sub>

<br clear="both">

## 📱 También en el bolsillo

<img src="docs/img/telefono.webp" alt="Forja en el teléfono: el almacén, un casco, el casco abierto y un gancho partiéndose" width="100%">

El mismo taller, pensado para el pulgar. Entras con un código QR, sin escribir la clave. Y con la cámara puedes:

- **medir tu cabeza** y hacer gafas, antifaces o coronas [a tu medida](docs/wiki/guia/a-tu-medida.md);
- **copiar un objeto de tu mesa** y [diseñar encima](docs/wiki/guia/traer-algo-real.md);
- **ver la pieza a tamaño real** [en tu espacio](docs/wiki/guia/realidad-aumentada.md).

## 🚀 Instálala en tres pasos

Necesitas Docker con `docker compose` (v2), `git`, unos 2,6 GB de disco y los puertos 8710 y 8711 libres.

**1. Descárgala y arráncala**

```bash
git clone https://github.com/elisaul77/forja.git
cd forja
cp .env.example .env
docker compose up -d --build && sh scripts/configurar.sh
```

**2. Abre el enlace que aparece en la terminal.** Ahí creas tu clave. Te la enseña una sola vez, junto al comando para conectar tu agente.

**3. Entra en <http://localhost:8710>** y toca una pieza de ejemplo.

¿Dudas? El **[manual paso a paso](https://elisaul77.github.io/forja/)** enseña cada comando con la ventana que verás y qué hacer si algo falla.

## 🔔 Siempre al día, cuando tú digas

<img src="docs/img/version-nueva.webp" align="right" width="340" alt="El aviso de versión nueva: qué trae, el comando para actualizar y los botones «Saltar esta versión» y «Más tarde»">

Cuando sale una versión, Forja te avisa y te cuenta qué trae. No cambia nada hasta que tú lo decides.

```bash
sh scripts/actualizar.sh
```

1. Prepara la versión nueva **aparte** y comprueba que arranca.
2. **Copia tus piezas.**
3. Cambia de versión. **Si algo falla, vuelve sola la que tenías.**

¿Prefieres un botón en la página? `sh scripts/actualizar.sh --con-boton`. ¿Te arrepientes? `--volver`. ¿No quieres avisos? `FORJA_AVISAR_VERSION=0`. El aviso solo lee las versiones públicas de GitHub y no envía nada sobre ti ni tus piezas. [Más en la guía](docs/wiki/guia/actualizar.md).

> **¿La instalaste antes de la 0.3.0?** Esa todavía no sabe avisar. Ponte al día una vez con `git pull && docker compose up -d --build`.

<br clear="both">

## 🧭 En qué se distingue

- **Es geometría de verdad.** El agente escribe la pieza en Python y el kernel OpenCascade la construye. Son sólidos con caras, aristas y medidas exactas, no mallas aproximadas.
- **Comprueba con números.** Choques, holguras, paredes finas y voladizos se miden. El agente no tiene que adivinarlo mirando una imagen.
- **Entiende lo que señalas.** Dibujas o anotas sobre la pieza y tu agente lo lee con su sitio y sus medidas.
- **Nada se pierde.** Cada cambio es un paso al que puedes volver, con ramas para probar otra idea.
- **Conoce tu impresora.** Imprimes una probeta, anotas lo que midió y los encajes siguientes se corrigen solos.
- **Es tuya.** Corre en tu equipo y tus piezas se guardan en él. Es libre, con licencia MIT.

## ⚙️ Por dentro

```mermaid
flowchart LR
  A[Tu agente] -- MCP --> F
  N[Navegador y teléfono] -- REST + avisos en vivo --> F
  subgraph T["Tu equipo, en Docker"]
    F[forja<br/>FastAPI] -- socket --> S[forja-sandbox<br/>sin red ni secretos]
    F --> D[(Tus piezas<br/>STEP e historial)]
    C[forja-agente<br/>Claude] --> F
  end
  N -- un clic --> O[OrcaSlicer]
```

| Medido | Valor | Cómo |
|---|---|---|
| Pruebas de Python | 2064 pasan, 1 omitida | `scripts/test.sh` |
| Pruebas de interfaz y wiki | 534 pasan | `scripts/test.sh web` |
| Escenarios completos en Chrome | 33 pasan | `sh scripts/e2e-ui.sh` |
| Ejecutar un guion, con el sandbox caliente | 0,07 s | [ADR 0037](docs/decisions/0037-sandbox-precalentado.md) |
| Actualizar a una versión nueva | 41 s | de la 0.3.0 a la 0.3.1 desde GitHub, con las dependencias ya descargadas |
| Espacio de la imagen | 2,6 GB | `docker images` |

## 🔒 Seguridad

- **Sin clave no se cambia nada.** Una instalación nueva no la genera sola: hasta que la creas con el código de configuración, todas las rutas con clave y `/mcp` responden 401.
- **La clave es un secreto del contenedor.** El agente la presenta en `X-Forja-Token`; el visor la cambia una vez por una cookie de sesión `HttpOnly` y nunca la guarda ni la reenvía. Los cambios desde el navegador solo se aceptan desde la propia página de Forja.
- **Los scripts del agente corren aparte**, en `forja-sandbox`: sin red, sin la clave, con límites de memoria, CPU y tiempo por trabajo.
- **Si pierdes la clave**, `sh scripts/clave.sh` la restablece desde una terminal real del equipo; se niega desde scripts, tuberías y agentes.

Detalle en [Configuración](docs/wiki/referencia/configuracion.md) y en las [decisiones de arquitectura](docs/wiki/decisiones.md).

## 📚 Documentación

Toda la documentación está en la [wiki](docs/wiki/README.md):

- **Instalarla:** [manual de instalación con las ventanas de consola](https://elisaul77.github.io/forja/) (fuente en [docs/pages](docs/pages/index.html)).
- **Usarla:** [primeros pasos](docs/wiki/guia/primeros-pasos.md), [en el teléfono](docs/wiki/guia/en-el-telefono.md), [actualizar](docs/wiki/guia/actualizar.md), [ciclo FDM](docs/wiki/guia/ciclo-fdm.md), [indicaciones](docs/wiki/guia/indicaciones.md), [abrir en OrcaSlicer](docs/wiki/guia/abrir-en-orca.md) y [ejemplos](docs/wiki/guia/ejemplos.md).
- **Referencia:** [herramientas MCP](docs/wiki/referencia/mcp-herramientas.md), [API HTTP](docs/wiki/referencia/api-http.md), [formatos de datos](docs/wiki/referencia/formatos-de-datos.md) y [configuración](docs/wiki/referencia/configuracion.md).
- **Por qué es así:** [decisiones de arquitectura](docs/wiki/decisiones.md) y [estado del arte](docs/wiki/producto/estado-del-arte.md).
- **Historia:** [CHANGELOG](CHANGELOG.md).

## 🛣️ Lo que falta

- **Trabajos largos asíncronos**, con progreso y botón de cancelar.
- **Proyectos:** documentos enlazados, subensambles e instancias.
- **Catálogo estándar** (tornillería, rodamientos, motores, placas), **lista de materiales con costo**, **orientación de impresión propuesta** y exportación **DXF/SVG** para láser y CNC.
- **Pieza con certificado:** los requisitos como contratos y un informe por revisión en cada exportación.

## 🤝 Contribuir

Issues y pull requests son bienvenidos. Antes de abrir uno: `scripts/test.sh` y `scripts/test.sh web` en verde, commits con [Conventional Commits](https://www.conventionalcommits.org/) y, si cambias una decisión, un ADR nuevo en `docs/decisions/` (los existentes no se editan). Cómo se construye y se prueba: [desarrollo](docs/wiki/desarrollo/como-se-construye.md).

```bash
scripts/test.sh            # suite completa, en contenedores propios
scripts/test.sh rapida     # tanda rápida mientras desarrollas
scripts/test.sh web        # interfaz y wiki
sh scripts/e2e-ui.sh       # de extremo a extremo en Chrome
```

Nunca `docker exec forja python -m pytest`: ese contenedor sirve tus piezas reales.

## ❤️ Apoya el proyecto

Si Forja te sirve, dale una estrella ⭐ o invítale un café:

[![GitHub Sponsors](https://img.shields.io/badge/GitHub-Sponsors-pink?style=for-the-badge&logo=githubsponsors)](https://github.com/sponsors/elisaul77)
[![PayPal](https://img.shields.io/badge/PayPal-Donar-blue?style=for-the-badge&logo=paypal)](https://paypal.me/eflorezp)
[![Buy Me A Coffee](https://img.shields.io/badge/Buy%20Me%20A%20Coffee-Invitar-yellow?style=for-the-badge&logo=buymeacoffee)](https://buymeacoffee.com/elisaul77)

Distribuido bajo la licencia **MIT**. Consulta [LICENSE](LICENSE).
