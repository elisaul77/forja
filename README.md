# 🔥 Forja — CAD 3D nativo para agentes de IA

![Banner](docs/img/banner.png)

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Python](https://img.shields.io/badge/python-3.12-3776AB.svg?logo=python&logoColor=white)](https://www.python.org/)
[![build123d](https://img.shields.io/badge/kernel-build123d%20%2F%20OpenCascade-f26b21.svg)](https://github.com/gumyr/build123d)
[![MCP](https://img.shields.io/badge/MCP-47%20herramientas-6f42c1.svg)](https://modelcontextprotocol.io/)
[![Docker](https://img.shields.io/badge/runtime-Docker-2496ED.svg?logo=docker&logoColor=white)](https://www.docker.com/)
[![three.js](https://img.shields.io/badge/visor-three.js-000000.svg?logo=threedotjs)](https://threejs.org/)
[![Manual](https://img.shields.io/badge/manual-instalación-f26b21.svg?logo=gnubash&logoColor=white)](https://elisaul77.github.io/forja/)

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

Necesitas Docker con `docker compose` (v2), `git`, unos 2,6 GB de disco para la imagen y los puertos 8710 y 8711 libres. Nada más se instala en tu equipo.

```bash
git clone https://github.com/elisaul77/forja.git
cd forja
cp .env.example .env          # opcional: carpeta de modelos en solo lectura
docker compose up -d --build && sh scripts/configurar.sh
```

1. `configurar.sh` imprime un enlace con un código de un solo uso.
2. Ábrelo: la pantalla «Configura Forja» crea la clave, te la enseña una vez junto al comando para registrar tu agente y deja ese navegador con sesión.
3. Pega el comando en una terminal: registra el servidor MCP (`http://localhost:8710/mcp`, cabecera `X-Forja-Token`) una sola vez. Detalle en [Conectar un agente](docs/wiki/guia/conectar-agente.md).
4. Abre **http://localhost:8710** y pídele una pieza a tu agente.

📖 **[Manual de instalación paso a paso](https://elisaul77.github.io/forja/)**: cada comando con la ventana de consola que verás, la pantalla de configuración y qué hacer si algo falla.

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
- **La clave nunca pasa por el chat.** La creas tú en la pantalla de configuración, va solo en el comando de registro del agente y cada navegador la escribe una vez: después usa una sesión propia que puedes cerrar sin cambiar la clave.

## 📏 Medido, no estimado

| Qué | Valor | Cómo se midió |
|---|---|---|
| Pruebas de Python | 1785 + 57 pasan, 1 omitida | `scripts/test.sh`, suite hermética completa (~10 min) |
| Pruebas de interfaz y wiki | 366 pasan | `scripts/test.sh web` |
| Pruebas de extremo a extremo | 18 escenarios en Chrome | `sh scripts/e2e-ui.sh`, incluido el primer arranque completo |
| Herramientas MCP | 47 | registradas en `mcp_server/server.py`; una prueba compara el número con la wiki |
| Un trabajo en el sandbox precalentado | 0,07 s | sonda en vivo tras [ADR 0037](docs/decisions/0037-sandbox-precalentado.md) |
| Vida mínima del código de configuración | 15 min | ataque simulado desde 1 a 64 IP a la vez ([ADR 0041](docs/decisions/0041-primer-arranque-y-restablecer.md)) |
| Imagen y memoria | 2,6 GB de disco, 0,3 GB en reposo | instalación limpia desde GitHub, 10-dic-2026 |

## 🧪 Tests

```bash
scripts/test.sh            # suite hermética completa, en contenedores propios y en paralelo
scripts/test.sh rapida     # tanda rápida sin sandbox, mientras desarrollas
scripts/test.sh web        # interfaz y wiki (node:test)
sh scripts/e2e-ui.sh       # extremo a extremo en Chrome headless, con backends desechables
```

Nunca `docker exec forja python -m pytest`: ese contenedor sirve los documentos reales.

## 🔒 Seguridad

- **Sin clave no se cambia nada.** Una instalación nueva no la genera sola: hasta que la creas con el código de configuración, todas las rutas con clave y `/mcp` responden 401.
- **La clave es un secreto del contenedor.** El agente la presenta en `X-Forja-Token`; el visor la cambia una vez por una cookie de sesión `HttpOnly` y nunca la guarda ni la reenvía. Los cambios desde el navegador solo se aceptan desde la propia página de Forja.
- **Los scripts del agente corren aparte**, en `forja-sandbox`: sin red, sin la clave, con límites de memoria, CPU y tiempo por trabajo.
- **Si pierdes la clave**, `sh scripts/clave.sh` la restablece desde una terminal real del equipo; se niega desde scripts, tuberías y agentes.

Detalle en [Configuración](docs/wiki/referencia/configuracion.md) y en las [decisiones de arquitectura](docs/wiki/decisiones.md).

## 📚 Documentación

Toda la documentación está en la [wiki](docs/wiki/README.md):

- **Instalarla:** [manual de instalación con las ventanas de consola](https://elisaul77.github.io/forja/) (fuente en [docs/pages](docs/pages/index.html)).
- **Usarla:** [primeros pasos](docs/wiki/guia/primeros-pasos.md), [ciclo FDM](docs/wiki/guia/ciclo-fdm.md), [indicaciones](docs/wiki/guia/indicaciones.md), [abrir en OrcaSlicer](docs/wiki/guia/abrir-en-orca.md) y [ejemplos](docs/wiki/guia/ejemplos.md).
- **Referencia:** [herramientas MCP](docs/wiki/referencia/mcp-herramientas.md), [API HTTP](docs/wiki/referencia/api-http.md), [formatos de datos](docs/wiki/referencia/formatos-de-datos.md) y [configuración](docs/wiki/referencia/configuracion.md).
- **Por qué es así:** [decisiones de arquitectura](docs/wiki/decisiones.md) y [estado del arte](docs/wiki/producto/estado-del-arte.md).
- **Historia:** [CHANGELOG](CHANGELOG.md).

## 🛣️ Lo que falta

- **Acceso desde la interfaz:** cambiar la clave del agente y ver o cerrar los navegadores conectados; vincular el celular con un QR.
- **Trabajos largos asíncronos**, con progreso y botón de cancelar.
- **Proyectos:** documentos enlazados, subensambles e instancias.
- **Catálogo estándar** (tornillería, rodamientos, motores, placas), **lista de materiales con costo**, **orientación de impresión propuesta** y exportación **DXF/SVG** para láser y CNC.
- **Pieza con certificado:** los requisitos como contratos y un informe por revisión en cada exportación.

## 🤝 Contribuir

Issues y pull requests son bienvenidos. Antes de abrir uno: `scripts/test.sh` y `scripts/test.sh web` en verde, commits con [Conventional Commits](https://www.conventionalcommits.org/) y, si cambias una decisión, un ADR nuevo en `docs/decisions/` (los existentes no se editan). Cómo se construye y se prueba: [desarrollo](docs/wiki/desarrollo/como-se-construye.md).

## ❤️ Apoya el proyecto

Si Forja te sirve, dale una estrella al repo o apóyalo con [GitHub Sponsors](https://github.com/sponsors/elisaul77), [Buy Me A Coffee](https://buymeacoffee.com/elisaul77) o [PayPal](https://paypal.me/eflorezp).

## 📄 Licencia

Distribuido bajo la licencia **MIT**. Consulta [LICENSE](LICENSE) para más detalles.
