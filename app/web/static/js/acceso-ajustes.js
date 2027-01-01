// ADR 0042 (P4): pantalla «Acceso a Forja». Desde un navegador con sesión se rota la clave
// del asistente y se ven y cierran las sesiones de los navegadores. La clave nueva vive solo
// en una variable de este cierre mientras está en pantalla; «Ya la guardé» la borra de la
// variable y del DOM. El visor nunca envía la clave: su credencial es la cookie de sesión.
import { TEXTOS, bloqueSecreto, conexionSinCifrar } from "./acceso.js?v=20261208";
import { TEXTOS_VINCULO, vistaVincular } from "./vincular.js?v=20261208";
import { forgetSessionToken, markSessionClosed, markSessionOpen, requestSessionToken, TEXTO_SIN_CONFIGURAR } from "./auth.js?v=20261208";

export const TEXTOS_ACCESO = {
  titulo: "Acceso a Forja",
  cargando: "Cargando…",
  sinSesion: "Este navegador no tiene sesión abierta. Escribe la clave para gestionar el acceso.",
  clave: "La clave conecta a tu asistente (Claude Code) con Forja. Los navegadores entran con su propia sesión: rotar la clave no los cierra.",
  claveFija: "La clave la fija FORJA_TOKEN en la configuración del contenedor; cámbiala allí y reinicia Forja.",
  sinCifrar: "Esta conexión no está cifrada: la clave nueva viajará en claro por la red. Si puedes, rota desde el propio equipo o por la dirección https (puerto 8711).",
  sinLista: "No se pudo cargar la lista.",
  tituloRotar: "¿Rotar la clave?",
  rotar: "Se crea una clave nueva y la actual deja de valer al instante. Tu asistente dejará de conectar hasta que lo registres de nuevo con el comando que verás. Los navegadores con sesión seguirán abiertos.",
  tituloNueva: "Guarda tu clave nueva",
  introNueva: "Forja no la vuelve a mostrar. La anterior ya no vale.",
  dosPestanas: "Si has abierto esta pantalla en dos pestañas, vale la última clave.",
  sospecha: "Si la rotaste porque alguien pudo ver la anterior, cierra ahora las demás sesiones: con la clave anterior se pudo abrir una.",
  propia: "Es tu sesión actual. Si no tienes la clave guardada, solo podrás recuperar el acceso con «sh scripts/clave.sh restablecer» en el equipo de Forja.",
  cerrada: "Sesión cerrada en este navegador.",
  sesionCaida: "La sesión de este navegador ya no vale. Cierra esta ventana y vuelve a entrar con la clave.",
  sesionCaidaConClave: "La sesión de este navegador ya no vale. Guarda primero la clave; después vuelve a entrar para cerrar las demás sesiones.",
};

const ORIGENES = { configuracion: "Primer arranque", clave: "Clave", vinculo: "Vínculo" };

function nodo(doc, tag, clase, texto) {
  const n = doc.createElement(tag);
  if (clase) n.className = clase;
  if (texto !== undefined) n.textContent = texto;
  return n;
}

function boton(doc, texto, clase = "fj-btn") {
  const b = nodo(doc, "button", clase, texto);
  b.type = "button";
  return b;
}

/** «hace 5 min», «hace 3 h», «hace 2 días»… El servidor anota el uso como mucho cada 10 minutos. */
export function tiempoRelativo(iso, ahora = Date.now()) {
  const t = Date.parse(iso || "");
  if (!Number.isFinite(t)) return "sin uso todavía";
  const min = Math.max(0, Math.floor((ahora - t) / 60000));
  if (min < 10) return "hace un momento";
  if (min < 60) return `hace ${min} min`;
  const horas = Math.floor(min / 60);
  if (horas < 24) return `hace ${horas} h`;
  const dias = Math.floor(horas / 24);
  return dias === 1 ? "hace 1 día" : `hace ${dias} días`;
}

function fecha(iso) {
  const t = Date.parse(iso || "");
  if (!Number.isFinite(t)) return "fecha desconocida";
  return new Date(t).toLocaleDateString("es", { day: "numeric", month: "short", year: "numeric" });
}

/** Una llamada a /acceso/*: `{ ok, status, datos, error }` con el texto fijo del servidor en los errores. */
export async function pedir(fetchFn, url, { method = "GET", cuerpo } = {}) {
  const opciones = { method, credentials: "same-origin", headers: { Accept: "application/json" } };
  if (cuerpo !== undefined) {
    opciones.headers["Content-Type"] = "application/json";
    opciones.body = JSON.stringify(cuerpo);
  }
  let resp;
  try {
    resp = await fetchFn(url, opciones);
  } catch {
    return { ok: false, status: 0, datos: null, error: TEXTOS.sinConexion };
  }
  let datos = null;
  try { datos = await resp.json(); } catch { /* 204 o sin cuerpo JSON */ }
  if (resp.ok) return { ok: true, status: resp.status, datos, error: "" };
  const detalle = datos && typeof datos.detail === "string" ? datos.detail : "";
  return { ok: false, status: resp.status, datos: null, error: detalle || `Forja respondió con un error (${resp.status}).` };
}

/**
 * Abre «Acceso a Forja». Resuelve al cerrarse: `"cerrada"` si este navegador cerró su propia
 * sesión, `""` en otro caso.
 */
export function abrirAcceso({ doc = document, fetchFn = (...a) => fetch(...a), ubicacion = globalThis.location,
  portapapeles = globalThis.navigator?.clipboard, pedirClave = requestSessionToken, avisar = () => {},
  ahora = () => Date.now(), version = null } = {}) {
  return new Promise((resolver) => {
    const dialogo = nodo(doc, "dialog", "fj-dialogo fj-acceso");
    dialogo.setAttribute("aria-labelledby", "fj-acceso-titulo");
    let clave = null;
    let comandoRegistro = null;
    let comandoQuitar = null;
    let cerrado = false;
    let reintento401 = false;
    // Una rotación en vuelo cuenta como «clave en pantalla»: si el panel se cerrara ahora, la clave
    // nueva ya existiría en el servidor y nadie la habría visto.
    let rotando = false;
    let pararVinculo = () => {};

    const borrarClave = () => { clave = null; comandoRegistro = null; comandoQuitar = null; };
    const terminar = (resultado = "") => {
      if (cerrado) return;
      cerrado = true;
      pararVinculo();
      borrarClave();
      dialogo.replaceChildren();
      dialogo.close();
      dialogo.remove();
      resolver(resultado);
    };
    // Con la clave en pantalla Esc no cierra: hay que confirmar con «Ya la guardé».
    // El navegador puede cerrar el diálogo por su cuenta: un Esc sin gesto previo, o un segundo
    // Esc seguido, llega como `cancel` NO cancelable y cierra igual. Con la clave en pantalla se
    // vuelve a abrir; sin ella se limpia todo.
    const trasCierreNativo = () => {
      if (cerrado) return;
      if (!clave && !rotando) { terminar(); return; }
      if (!dialogo.open) dialogo.showModal();
    };
    dialogo.oncancel = (e) => {
      e.preventDefault();
      if (!clave && !rotando) { terminar(); return; }
      if (e.cancelable === false) setTimeout(trasCierreNativo, 0);
    };
    dialogo.onclose = trasCierreNativo;

    const marco = (tituloTexto, ...hijos) => {
      const caja = nodo(doc, "div", "fj-dialogo__form fj-acceso__vista");
      const titulo = nodo(doc, "h2", "", tituloTexto);
      titulo.id = "fj-acceso-titulo";
      caja.append(titulo, ...hijos);
      dialogo.replaceChildren(caja);
      return caja;
    };
    const texto = (t, clase = "fj-acceso__texto") => nodo(doc, "p", clase, t);
    const alerta = (t = "") => {
      const p = nodo(doc, "p", "fj-pregunta__error", t);
      p.setAttribute("role", "alert");
      p.hidden = !t;
      return p;
    };
    const acciones = (...botones) => {
      const fila = nodo(doc, "div", "fj-dialogo__acciones");
      fila.append(...botones);
      return fila;
    };
    const cerrar = (etiqueta = "Cerrar") => {
      const b = boton(doc, etiqueta, "fj-btn fj-btn--ghost");
      b.onclick = () => terminar();
      return b;
    };
    /** Un 401 en cualquier llamada: la sesión ya no vale; se olvida y se vuelve a preguntar el estado. */
    const sesionPerdida = (r) => {
      if (r.status !== 401) return false;
      forgetSessionToken();
      if (reintento401) {
        // Ya se volvió a preguntar una vez y sigue el 401: no se insiste.
        const b = cerrar();
        marco(TEXTOS_ACCESO.titulo, alerta(TEXTOS_ACCESO.sesionCaida), acciones(b));
        b.focus();
        return true;
      }
      reintento401 = true;
      void cargar();
      return true;
    };

    // ---------- Carga y estados sin gestión ----------
    async function cargar(aviso = "") {
      marco(TEXTOS_ACCESO.titulo, texto(TEXTOS_ACCESO.cargando));
      const estado = await pedir(fetchFn, "/acceso/estado");
      if (cerrado) return;
      if (!estado.ok) {
        const reintentar = boton(doc, "Reintentar", "fj-btn fj-btn--primary");
        reintentar.onclick = () => { void cargar(); };
        marco(TEXTOS_ACCESO.titulo, alerta(estado.error), acciones(cerrar(), reintentar));
        return;
      }
      if (estado.datos?.estado === "sin_configurar") {
        const b = cerrar();
        marco(TEXTOS_ACCESO.titulo, texto(TEXTO_SIN_CONFIGURAR), acciones(b));
        b.focus();
        return;
      }
      if (!estado.datos?.sesion) {
        forgetSessionToken();
        const entrar = boton(doc, "Entrar con la clave", "fj-btn fj-btn--primary");
        entrar.onclick = async () => {
          const marca = await pedirClave("Vas a gestionar el acceso a Forja");
          if (marca && !cerrado) void cargar();
        };
        marco(TEXTOS_ACCESO.titulo, texto(TEXTOS_ACCESO.sinSesion), acciones(cerrar(), entrar));
        entrar.focus();
        return;
      }
      markSessionOpen();
      const lista = await pedir(fetchFn, "/acceso/dispositivos");
      if (cerrado || sesionPerdida(lista)) return;
      reintento401 = false;
      gestion(estado.datos, lista.ok ? lista.datos?.dispositivos || [] : null, aviso);
    }

    // ---------- Gestión: clave y navegadores ----------
    function gestion(estado, dispositivos, aviso = "") {
      const seccionClave = nodo(doc, "section", "fj-acceso__seccion");
      const rotar = boton(doc, "Rotar la clave…");
      rotar.disabled = Boolean(estado.clave_fija);
      rotar.onclick = () => confirmarRotacion(estado, dispositivos);
      seccionClave.append(nodo(doc, "h3", "", "Clave del asistente"), texto(TEXTOS_ACCESO.clave));
      if (estado.clave_fija) seccionClave.append(texto(TEXTOS_ACCESO.claveFija, "fj-dialogo__ayuda"));
      if (!estado.clave_fija && conexionSinCifrar(ubicacion)) {
        const sinCifrar = texto(`${TEXTOS_ACCESO.sinCifrar} `, "fj-configurar__aviso");
        const enlace = nodo(doc, "a", "", "Abrir por https");
        enlace.href = `https://${ubicacion.hostname}:8711/`;
        sinCifrar.append(enlace);
        seccionClave.append(sinCifrar);
      }
      const filaRotar = nodo(doc, "div", "fj-configurar__botones");
      filaRotar.append(rotar);
      seccionClave.append(filaRotar);

      const seccionLista = nodo(doc, "section", "fj-acceso__seccion");
      seccionLista.setAttribute("aria-live", "polite");
      seccionLista.append(nodo(doc, "h3", "", "Navegadores con sesión"));
      const estadoLista = nodo(doc, "p", "fj-configurar__estado", aviso);
      estadoLista.setAttribute("role", "status");
      const error = alerta();
      if (dispositivos === null) {
        const reintentar = boton(doc, "Reintentar");
        reintentar.onclick = () => { void cargar(); };
        const fallo = alerta(`${TEXTOS_ACCESO.sinLista} `);
        fallo.append(reintentar);
        seccionLista.append(fallo);
      } else {
        const ordenados = [...dispositivos].sort((a, b) => String(b.creada).localeCompare(String(a.creada)));
        const ul = nodo(doc, "ul", "fj-acceso__lista");
        for (const d of ordenados) {
          const li = nodo(doc, "li", "fj-acceso__fila");
          const datos = nodo(doc, "div", "fj-acceso__datos");
          const nombre = nodo(doc, "div", "fj-acceso__nombre");
          // Los nombres los escribe quien abre la sesión: siempre como texto, nunca como HTML.
          nombre.append(nodo(doc, "strong", "", String(d.nombre || "Navegador")));
          if (d.actual) nombre.append(nodo(doc, "span", "fj-badge fj-badge--run", "Este navegador"));
          datos.append(nombre, nodo(doc, "span", "fj-acceso__detalle",
            `${ORIGENES[d.origen] || "Clave"} · Abierta el ${fecha(d.creada)} · Último uso ${tiempoRelativo(d.ultimo_uso, ahora())}`));
          const cerrarFila = boton(doc, d.actual ? "Cerrar esta sesión" : "Cerrar sesión");
          cerrarFila.onclick = () => confirmarCierre({
            pregunta: `¿Cerrar la sesión de «${String(d.nombre || "Navegador")}»? Ese navegador tendrá que volver a escribir la clave.`,
            propia: Boolean(d.actual),
            ejecutar: () => pedir(fetchFn, `/acceso/dispositivos/${encodeURIComponent(d.id)}`, { method: "DELETE" }),
            hecho: "Sesión cerrada.",
          });
          li.append(datos, cerrarFila);
          ul.append(li);
        }
        const demas = boton(doc, "Cerrar las demás sesiones");
        demas.disabled = dispositivos.length < 2;
        demas.onclick = () => confirmarCierre({
          pregunta: "¿Cerrar las demás sesiones? Esos navegadores tendrán que volver a escribir la clave.",
          propia: false,
          ejecutar: () => pedir(fetchFn, "/acceso/dispositivos/cerrar-todas", { method: "POST", cuerpo: { incluida_esta: false } }),
          hecho: "Las demás sesiones quedaron cerradas.",
        });
        const todas = boton(doc, "Cerrar todas, incluida esta");
        todas.onclick = () => confirmarCierre({
          pregunta: "¿Cerrar todas las sesiones, incluida la de este navegador?",
          propia: true,
          ejecutar: () => pedir(fetchFn, "/acceso/dispositivos/cerrar-todas", { method: "POST", cuerpo: { incluida_esta: true } }),
          hecho: "",
        });
        const pie = nodo(doc, "div", "fj-configurar__botones");
        pie.append(demas, todas);
        seccionLista.append(ul, pie);
      }
      seccionLista.append(estadoLista, error);

      const salir = cerrar();
      const seccionVinculo = nodo(doc, "section", "fj-acceso__seccion");
      const vincular = boton(doc, "Vincular celular…", "fj-btn fj-btn--primary");
      const falloVinculo = alerta();
      vincular.onclick = async () => {
        vincular.disabled = true;
        falloVinculo.hidden = true;
        const r = await pedir(fetchFn, "/acceso/vinculo", { method: "POST" });
        if (cerrado || sesionPerdida(r)) return;
        vincular.disabled = false;
        if (r.ok) { mostrarVinculo(r.datos, dispositivos || []); return; }
        falloVinculo.textContent = r.error;
        falloVinculo.hidden = false;
      };
      const filaVinculo = nodo(doc, "div", "fj-configurar__botones");
      filaVinculo.append(vincular);
      seccionVinculo.append(nodo(doc, "h3", "", TEXTOS_VINCULO.seccion), texto(TEXTOS_VINCULO.invita), filaVinculo, falloVinculo);

      marco(TEXTOS_ACCESO.titulo, seccionVinculo, seccionClave, seccionLista, ...(version ? [version()] : []), acciones(salir));
      salir.focus();
    }

    // ---------- El código para el celular (ADR 0058) ----------
    function mostrarVinculo(datos, dispositivos) {
      const volver = (aviso = "") => { pararVinculo(); pararVinculo = () => {}; void cargar(aviso); };
      const vista = vistaVincular(doc, {
        codigo: datos.codigo, caducaS: datos.caduca_s, dispositivos, ubicacion, portapapeles,
        pedir: (url) => pedir(fetchFn, url),
        alEntrar: (d) => volver(`«${String(d.nombre || "Navegador")}» ya está dentro.`),
        alCaducar: () => volver("El código caducó sin usarse. Pide otro si lo necesitas."),
      });
      pararVinculo = vista.parar;
      const atras = boton(doc, "Volver", "fj-btn fj-btn--ghost");
      atras.onclick = () => volver();
      marco(TEXTOS_VINCULO.titulo, ...vista.nodos, acciones(vista.copiar, atras));
      atras.focus();
    }

    // ---------- Confirmar el cierre de una o varias sesiones ----------
    function confirmarCierre({ pregunta, propia, ejecutar, hecho }) {
      const error = alerta();
      const cancelar = boton(doc, "Cancelar", "fj-btn fj-btn--ghost");
      cancelar.onclick = () => { void cargar(); };
      const confirmar = boton(doc, "Cerrar sesión", "fj-btn fj-btn--primary");
      confirmar.onclick = async () => {
        confirmar.disabled = true;
        error.hidden = true;
        const r = await ejecutar();
        if (cerrado) return;
        confirmar.disabled = false;
        if (r.ok && propia) {
          markSessionClosed();
          avisar(TEXTOS_ACCESO.cerrada);
          terminar("cerrada");
          return;
        }
        if (r.ok) { void cargar(hecho); return; }
        if (sesionPerdida(r)) return;
        // 404: ese navegador ya no tenía sesión; la lista se refresca y lo dice.
        if (r.status === 404) { void cargar(r.error); return; }
        error.textContent = r.error;
        error.hidden = false;
      };
      const partes = [texto(pregunta)];
      if (propia) partes.push(texto(TEXTOS_ACCESO.propia, "fj-configurar__aviso"));
      marco("Cerrar sesión", ...partes, error, acciones(cancelar, confirmar));
      cancelar.focus();
    }

    // ---------- Confirmar la rotación ----------
    function confirmarRotacion(estado, dispositivos) {
      const error = alerta();
      const cancelar = boton(doc, "Cancelar", "fj-btn fj-btn--ghost");
      cancelar.onclick = () => gestion(estado, dispositivos);
      const confirmar = boton(doc, "Rotar la clave", "fj-btn fj-btn--primary");
      confirmar.onclick = async () => {
        confirmar.disabled = true;
        confirmar.textContent = "Rotando…";
        error.hidden = true;
        cancelar.disabled = true;
        rotando = true;
        const r = await pedir(fetchFn, "/acceso/clave/rotar", { method: "POST", cuerpo: { confirmar: true } });
        rotando = false;
        cancelar.disabled = false;
        if (cerrado) return;
        confirmar.disabled = false;
        confirmar.textContent = "Rotar la clave";
        if (r.ok && typeof r.datos?.clave === "string") {
          clave = r.datos.clave;
          comandoRegistro = ` ${r.datos.comando_registro || ""}`;
          comandoQuitar = ` ${r.datos.comando_quitar || ""}`;
          const urlMcp = String(r.datos.url_mcp || "/mcp");
          r.datos = null;
          resultado(urlMcp);
          return;
        }
        if (sesionPerdida(r)) return;
        error.textContent = r.ok ? "Forja no devolvió la clave nueva." : r.error;
        error.hidden = false;
      };
      marco(TEXTOS_ACCESO.tituloRotar, texto(TEXTOS_ACCESO.rotar), error, acciones(cancelar, confirmar));
      cancelar.focus();
    }

    // ---------- La clave nueva, una sola vez ----------
    function resultado(urlMcp) {
      const secreto = bloqueSecreto(doc, {
        leerClave: () => clave,
        portapapeles,
        etiquetaClave: "Clave nueva de Forja",
        comandos: [
          { etiqueta: "1. Quita el registro anterior", leer: () => comandoQuitar },
          {
            etiqueta: "2. Registra la clave nueva",
            leer: () => comandoRegistro,
            ayuda: `Pega los dos en una terminal, en ese orden. Al copiarlos empiezan con un espacio, para que no queden en el historial del shell. Servidor MCP: ${urlMcp}`,
          },
        ],
      });
      const estadoCierre = nodo(doc, "p", "fj-configurar__estado");
      estadoCierre.setAttribute("role", "status");
      const demas = boton(doc, "Cerrar las demás sesiones");
      demas.onclick = async () => {
        demas.disabled = true;
        const r = await pedir(fetchFn, "/acceso/dispositivos/cerrar-todas", { method: "POST", cuerpo: { incluida_esta: false } });
        if (cerrado) return;
        demas.disabled = false;
        if (!r.ok) { estadoCierre.textContent = r.status === 401 ? TEXTOS_ACCESO.sesionCaidaConClave : r.error; return; }
        const n = Number(r.datos?.cerradas) || 0;
        estadoCierre.textContent = n === 0 ? "No había más sesiones abiertas." : n === 1 ? "Se cerró 1 sesión." : `Se cerraron ${n} sesiones.`;
      };
      const listo = boton(doc, "Ya la guardé", "fj-btn fj-btn--primary");
      listo.onclick = () => { borrarClave(); void cargar(); };
      marco(TEXTOS_ACCESO.tituloNueva,
        texto(TEXTOS_ACCESO.introNueva),
        ...secreto.nodos,
        texto(TEXTOS_ACCESO.dosPestanas, "fj-dialogo__ayuda"),
        texto(TEXTOS_ACCESO.sospecha, "fj-configurar__aviso"),
        estadoCierre,
        acciones(demas, listo));
      secreto.ver.focus();
    }

    doc.body.append(dialogo);
    dialogo.showModal();
    void cargar();
  });
}

/** Cablea el botón «Acceso» de la barra superior. */
export function iniciarPanelAcceso({ boton: disparador, ...opciones } = {}) {
  if (!disparador) return;
  let abierto = false;
  disparador.onclick = async () => {
    if (abierto) return;
    abierto = true;
    try { await abrirAcceso(opciones); } finally { abierto = false; }
  };
}
