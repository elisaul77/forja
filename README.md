# 🔥 Forja — CAD 3D nativo para agentes de IA

![Banner](docs/img/banner.png)

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Python](https://img.shields.io/badge/python-3.12-3776AB.svg?logo=python&logoColor=white)](https://www.python.org/)
[![build123d](https://img.shields.io/badge/kernel-build123d%20%2F%20OpenCascade-f26b21.svg)](https://github.com/gumyr/build123d)
[![MCP](https://img.shields.io/badge/MCP-47%20herramientas-6f42c1.svg)](https://modelcontextprotocol.io/)
[![Docker](https://img.shields.io/badge/runtime-Docker-2496ED.svg?logo=docker&logoColor=white)](https://www.docker.com/)
[![three.js](https://img.shields.io/badge/visor-three.js-000000.svg?logo=threedotjs)](https://threejs.org/)

[![GitHub Sponsors](https://img.shields.io/badge/GitHub-Sponsors-pink?style=for-the-badge&logo=githubsponsors)](https://github.com/sponsors/elisaul77)
[![PayPal](https://img.shields.io/badge/PayPal-Donate-blue?style=for-the-badge&logo=paypal)](https://paypal.me/eflorezp)
[![Buy Me A Coffee](https://img.shields.io/badge/Buy%20Me%20A%20Coffee-Support-yellow?style=for-the-badge&logo=buymeacoffee)](https://buymeacoffee.com/elisaul77)

**Forja es un taller de diseño 3D pensado para que un agente de IA (Claude, por MCP) diseñe contigo.** El agente escribe la pieza en Python con [build123d](https://github.com/gumyr/build123d), Forja la construye con un kernel CAD real (OpenCascade), la verifica y la muestra en vivo en el navegador. Tú la ves, la marcas, dibujas indicaciones encima y la mandas a imprimir en OrcaSlicer con un clic.

```mermaid
flowchart LR
  A[Agente / Claude] -- MCP HTTP --> F
  N[Navegador · visor three.js] -- REST + SSE en vivo --> F
  subgraph Docker
    F[forja · FastAPI] -- socket --> S[forja-sandbox<br/>sin red · sin secretos]
    F --> D[(documentos_data<br/>STEP · historial · caché)]
  end
  N -- orcaslicer:// --> O[OrcaSlicer]
```

## 🚀 Puesta en marcha

```bash
git clone https://github.com/elisaul77/forja.git
cd forja
cp .env.example .env          # opcional: carpeta de modelos en solo lectura
docker compose up -d --build && sh scripts/configurar.sh
```

📖 **[Manual de instalación paso a paso](https://elisaul77.github.io/forja/)**: cada comando con la ventana de consola que verás, la pantalla de configuración y qué hacer si algo falla.

La primera vez, `scripts/configurar.sh` imprime un enlace con un código de un solo uso: ábrelo y la pantalla de configuración te da la clave y el comando para registrar tu agente. Después abre **http://localhost:8710**. Para que tu agente diseñe contigo, registra el servidor MCP una sola vez; HTTP es el único transporte (`http://localhost:8710/mcp`, cabecera `X-Forja-Token`): [Conectar un agente](docs/wiki/guia/conectar-agente.md).

## 📸 Capturas

| Diseño de un agente (F1 a escala 1:10) | Ensamble de 91 piezas con nombre |
|:---:|:---:|
| ![F1](docs/img/formula.png) | ![Ensamble](docs/img/ensamble.png) |

| Pizarra sobre plano con corte en vivo | Historial: grafo de ramas con miniaturas por paso |
|:---:|:---:|
| ![Corte](docs/img/corte.png) | ![Historial](docs/img/historial.png) |

## 🧭 Qué es y qué no

- **Es** geometría B-rep exacta, sólidos con nombre, historial de versiones con ramas y verificaciones medibles (colisiones, holguras, imprimibilidad FDM), todo en un solo contenedor Docker, con 47 herramientas MCP de respuestas compactas.
- **No es** un generador de mallas aproximadas ni «text-to-3D»: el agente escribe código y Forja lo comprueba con números del kernel.
- **No** ejecuta los scripts en el servidor principal: corren en un contenedor sandbox sin red ni secretos.

## 💡 Lo que no es obvio

- **Verificar con números, no con imágenes.** `percibir`, `check_colisiones` y `check_fdm` devuelven medidas por una fracción de los tokens de una captura.
- **Tu impresora, no una genérica.** Imprimes una probeta, anotas tus medidas y los diseños compensan solos; los cupones imprimen en minutos solo la zona donde encajan las piezas.
- **Nada de lo que el agente propone se aplica a ciegas.** Cada cambio es un candidato que revisas, y cada cambio aceptado es una versión restaurable en un repositorio git por documento.

## 🧪 Tests

`scripts/test.sh` corre la suite hermética en contenedor y `scripts/test.sh web` los tests de la interfaz y de la wiki. Nunca `docker exec forja python -m pytest`: ese contenedor sirve los documentos reales.

## 🔒 Seguridad

Las rutas que ejecutan código o modifican datos exigen un token que vive como secreto del contenedor; nadie lo lee, imprime ni pega en un chat. Detalle en [Configuración](docs/wiki/referencia/configuracion.md).

## 📚 Documentación

Toda la documentación está en la [wiki](docs/wiki/README.md):

- **Instalarla:** [manual de instalación con las ventanas de consola](https://elisaul77.github.io/forja/) (fuente en [docs/pages](docs/pages/index.html)).
- **Usarla:** [primeros pasos](docs/wiki/guia/primeros-pasos.md), [ciclo FDM](docs/wiki/guia/ciclo-fdm.md), [indicaciones](docs/wiki/guia/indicaciones.md), [abrir en OrcaSlicer](docs/wiki/guia/abrir-en-orca.md) y [ejemplos](docs/wiki/guia/ejemplos.md).
- **Referencia:** [herramientas MCP](docs/wiki/referencia/mcp-herramientas.md), [API HTTP](docs/wiki/referencia/api-http.md), [formatos de datos](docs/wiki/referencia/formatos-de-datos.md) y [configuración](docs/wiki/referencia/configuracion.md).
- **Por qué es así:** [decisiones de arquitectura](docs/wiki/decisiones.md) y [estado del arte](docs/wiki/producto/estado-del-arte.md).
- **Historia:** [CHANGELOG](CHANGELOG.md).

## ❤️ Apoya el proyecto

Si Forja te sirve, dale una estrella al repo o apóyalo con [GitHub Sponsors](https://github.com/sponsors/elisaul77), [Buy Me A Coffee](https://buymeacoffee.com/elisaul77) o [PayPal](https://paypal.me/eflorezp).

## 📄 Licencia

Distribuido bajo la licencia **MIT**. Consulta [LICENSE](LICENSE) para más detalles.
