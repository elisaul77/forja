// Cliente CDP minimo (sin dependencias): node v22 con WebSocket global.

/**
 * El navegador cancelo por su cuenta las peticiones fetch de la pagina (ERR_ABORTED sin navegacion ni
 * abort de la pagina). Ocurre cuando el host esta saturado de CPU (otras sesiones, compilaciones...):
 * no es un fallo de Forja. Se distingue de un timeout generico para no perseguir un fantasma.
 */
export class RuidoDelEntorno extends Error {
  constructor(mensaje) { super(mensaje); this.name = "RuidoDelEntorno"; }
}
export async function abrirPagina(puertoCdp, url = "about:blank") {
  const r = await fetch(`http://127.0.0.1:${puertoCdp}/json/new?${encodeURIComponent(url)}`, { method: "PUT" });
  if (!r.ok) throw new Error(`CDP /json/new fallo: ${r.status}`);
  const { webSocketDebuggerUrl } = await r.json();
  const ws = new WebSocket(webSocketDebuggerUrl);
  await new Promise((ok, ko) => { ws.onopen = ok; ws.onerror = () => ko(new Error("no abre el WebSocket CDP")); });
  let id = 0;
  const pendientes = new Map();
  const oyentes = new Map();
  const pagina = {
    navegaciones: 0, desde: { fallos: 0, navegaciones: 0 }, excepciones: [], consola: [], eventos: [], todosFallos: [], enVuelo: new Map(), fallosRed: [], erroresConsola: [], respuestasError: [], respuestas: [], peticiones: [], dialogosNativos: [],
    send(method, params = {}) {
      const n = ++id;
      ws.send(JSON.stringify({ id: n, method, params }));
      return new Promise((ok, ko) => pendientes.set(n, { ok, ko, method }));
    },
    on(evento, fn) { oyentes.set(evento, [...(oyentes.get(evento) || []), fn]); },
    async evaluar(expresion) {
      const r = await pagina.send("Runtime.evaluate", { expression: expresion, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(`evaluar fallo: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
      return r.result.value;
    },
    async esperar(cond, ms = 20000, que = "condicion") {
      const fin = Date.now() + ms;
      let ultimo;
      while (Date.now() < fin) {
        try { ultimo = await pagina.evaluar(cond); if (ultimo) return ultimo; } catch (e) { ultimo = e; }
        await new Promise((r) => setTimeout(r, 150));
      }
      const abortos = await pagina.abortosDelNavegador();
      const detalle = `timeout esperando ${que}: ${cond} (ultimo: ${ultimo}) | ${await pagina.diagnostico()}`;
      if (abortos.length) {
        throw new RuidoDelEntorno(`RUIDO DEL ENTORNO, no de Forja: el navegador cancelo ${abortos.length} fetch de la pagina `
          + `(net::ERR_ABORTED sin navegacion ni abort de la pagina; el host esta saturado de CPU) | ${detalle}`);
      }
      throw new Error(detalle);
    },
    // Estado de la pagina y del navegador en el momento de un fallo: para que un timeout diga QUE
    // estaba haciendo la pagina (peticiones, errores, DOM) en vez de quedarse en un mensaje generico.
    async diagnostico() {
      let dom;
      try {
        dom = await pagina.evaluar(`JSON.stringify({
          url: location.href, readyState: document.readyState,
          busy: document.getElementById('fj-main')?.getAttribute('aria-busy'),
          feedback: document.getElementById('fj-feedback')?.textContent, feedbackHidden: document.getElementById('fj-feedback')?.hidden,
          tabs: [...document.querySelectorAll('.fj-viewport[data-documento-id]')].map(c => c.dataset.documentoId),
          botones: document.querySelectorAll('button[aria-label="Explosionar"]').length,
          trazas: window.__trazas,
          input: { files: document.getElementById('fj-input-archivo')?.files?.length, value: document.getElementById('fj-input-archivo')?.value },
        })`);
      } catch (e) { dom = `DOM no disponible: ${e.message}`; }
      const reciente = (a, n = 8) => a.slice(-n);
      return JSON.stringify({
        dom, excepciones: pagina.excepciones, consola: reciente(pagina.consola, 10), erroresConsola: pagina.erroresConsola,
        fallosRed: pagina.fallosRed, todosFallos: pagina.todosFallos, eventos: reciente(pagina.eventos, 25), peticionesPendientes: [...pagina.enVuelo.values()], ultimasPeticiones: reciente(pagina.peticiones),
        ultimasRespuestas: reciente(pagina.respuestas),
      });
    },
    // Chrome aborta peticiones con ERR_NETWORK_CHANGED / ERR_ALPN_* cuando el host
    // cambia de interfaces (p. ej. otro contenedor docker arrancando): ruido del
    // entorno, no de Forja. `navegar` reintenta; el resto se anota en fallosRed.
    async navegar(destino, intentos = 4) {
      for (let n = 1; ; n++) {
        const antes = pagina.fallosRed.length;
        const previa = pagina.marca();
        // `Page.navigate` vuelve antes de que el documento nuevo se confirme y el viejo sigue en
        // readyState "complete": se marca el documento actual y se espera a uno que no la tenga.
        await pagina.evaluar(`(window.__e2eDocumentoViejo = true)`);
        await pagina.send("Page.navigate", { url: destino });
        await pagina.esperar("!window.__e2eDocumentoViejo && document.readyState === 'complete'", 20000, "carga del documento nuevo");
        await new Promise((r) => setTimeout(r, 400));
        pagina.desde = { fallos: previa.fallos, navegaciones: previa.navegaciones + 1 };
        const nuevos = pagina.fallosRed.slice(antes).filter((f) => f.tipo === "Document");
        // Si el navegador cancelo scripts o fetch del documento recien cargado, la app no arranco: se renavega.
        const abortos = nuevos.length ? [] : await pagina.abortosDelNavegador();
        if (!nuevos.length && !abortos.length) return;
        if (n >= intentos) {
          if (abortos.length) throw new RuidoDelEntorno(`RUIDO DEL ENTORNO, no de Forja: el navegador cancelo ${abortos.length} peticiones al cargar ${destino} en ${n} intentos (${abortos.map((x) => `${x.tipo} ${x.url}`).join("; ")})`);
          throw new Error(`navegacion fallida: ${JSON.stringify(nuevos)}`);
        }
      }
    },
    // Punto de referencia para `abortosDelNavegador`: cuantos fallos y navegaciones habia.
    marca() {
      return { fallos: pagina.todosFallos.length, navegaciones: pagina.navegaciones };
    },
    /**
     * Peticiones que el NAVEGADOR cancelo desde `desde` (por defecto, desde la ultima navegacion): ERR_ABORTED
     * del documento actual (sin otra navegacion), sin que la pagina haya llamado a abort/stop ni se descargara.
     * Las conexiones de EventSource se excluyen: se cierran legitimamente al navegar.
     */
    async abortosDelNavegador(desde = pagina.desde) {
      if (!desde || pagina.navegaciones !== desde.navegaciones) return [];
      const abortos = pagina.todosFallos.slice(desde.fallos).filter((f) => f.nav === desde.navegaciones && f.cancelada
        && f.error === "net::ERR_ABORTED" && !["EventSource", "Document"].includes(f.tipo));
      if (!abortos.length) return [];
      let trazas = [];
      try { trazas = await pagina.evaluar(`window.__trazas || []`); } catch { /* sin acceso a la pagina: no se puede descartar */ return []; }
      return trazas.some((t) => /AbortController\.abort|window\.stop|pagehide|unload/.test(t)) ? [] : abortos;
    },
    async subirArchivo(selector, ruta) {
      const { root } = await pagina.send("DOM.getDocument");
      const { nodeId } = await pagina.send("DOM.querySelector", { nodeId: root.nodeId, selector });
      if (!nodeId) throw new Error(`no existe ${selector}`);
      await pagina.send("DOM.setFileInputFiles", { files: [ruta], nodeId });
    },
    reiniciarRegistros() {
      pagina.peticiones.length = 0;
    },
    cerrar() { try { ws.close(); } catch { /* ya cerrado */ } },
  };
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pendientes.has(msg.id)) {
      const p = pendientes.get(msg.id); pendientes.delete(msg.id);
      if (msg.error) p.ko(new Error(`${p.method}: ${msg.error.message}`)); else p.ok(msg.result);
    } else if (msg.method) {
      for (const fn of oyentes.get(msg.method) || []) fn(msg.params);
    }
  };
  pagina.on("Runtime.exceptionThrown", (p) => pagina.excepciones.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text));
  pagina.on("Log.entryAdded", (p) => { if (p.entry.level === "error") pagina.erroresConsola.push(`${p.entry.text} ${p.entry.url || ""}`); });
  const metodos = new Map();
  pagina.on("Runtime.consoleAPICalled", (p) => pagina.consola.push(`${p.type}: ${(p.args || []).map((a) => a.value ?? a.description ?? a.type).join(" ")}`));
  pagina.on("Network.requestWillBeSent", (p) => { metodos.set(p.requestId, p.request.method); pagina.enVuelo.set(p.requestId, `${p.request.method} ${p.request.url}`); pagina.peticiones.push(`${p.request.method} ${p.request.url}`); });
  const t0 = Date.now();
  const anotar = (texto) => pagina.eventos.push(`+${((Date.now() - t0) / 1000).toFixed(2)}s ${texto}`);
  for (const ev of ["Page.frameNavigated", "Page.frameStartedLoading", "Page.frameStoppedLoading", "Page.frameDetached", "Page.navigatedWithinDocument", "Inspector.targetCrashed", "Inspector.detached"]) {
    pagina.on(ev, (p) => { if (ev === "Page.frameNavigated" && !p.frame.parentId) pagina.navegaciones++; anotar(`${ev} ${p?.frame?.url ?? p?.url ?? p?.reason ?? ""}`); });
  }
  pagina.on("Log.entryAdded", (p) => anotar(`log.${p.entry.level} ${p.entry.text}`));
  pagina.on("Network.loadingFinished", (p) => pagina.enVuelo.delete(p.requestId));
  pagina.on("Network.loadingFailed", (p) => {
    const url = pagina.enVuelo.get(p.requestId);
    pagina.enVuelo.delete(p.requestId);
    anotar(`loadingFailed ${p.errorText} canceled=${p.canceled} ${url}`);
    pagina.todosFallos.push({ tipo: p.type, error: p.errorText, cancelada: Boolean(p.canceled), bloqueo: p.blockedReason, url, nav: pagina.navegaciones });
    if (!p.canceled) pagina.fallosRed.push({ tipo: p.type, error: p.errorText, url });
  });
  pagina.on("Network.responseReceived", (p) => {
    pagina.respuestas.push({ metodo: metodos.get(p.requestId), url: p.response.url, status: p.response.status });
    if (p.response.status >= 400) pagina.respuestasError.push(`${p.response.status} ${p.response.url}`);
  });
  pagina.on("Page.javascriptDialogOpening", (p) => {
    pagina.dialogosNativos.push(`${p.type}: ${p.message}`);
    pagina.send("Page.handleJavaScriptDialog", { accept: false }).catch(() => {});
  });
  for (const d of ["Page", "Runtime", "Log", "Network", "DOM"]) await pagina.send(`${d}.enable`);
  // Trazas dentro de la pagina para distinguir "la pagina cancelo" de "el navegador cancelo": quien llama a
  // AbortController.abort / window.stop, que fetch fallan y los eventos de ciclo de vida.
  await pagina.send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
    const t0 = performance.now(); const log = (window.__trazas = []);
    const marca = (x) => log.push('+' + ((performance.now() - t0) / 1000).toFixed(2) + 's ' + x);
    const abort = AbortController.prototype.abort;
    AbortController.prototype.abort = function (...a) { marca('AbortController.abort ' + new Error().stack.split('\\n').slice(2, 5).join(' < ')); return abort.apply(this, a); };
    const stop = window.stop; window.stop = function () { marca('window.stop'); return stop.call(window); };
    const f = window.fetch;
    window.fetch = function (u, o) { return f.apply(this, arguments).catch((e) => { marca('fetch fallo ' + (o && o.method || 'GET') + ' ' + String(u).slice(0, 80) + ' ' + e.name + ': ' + e.message + (o && o.signal ? ' signal.aborted=' + o.signal.aborted : '')); throw e; }); };
    for (const ev of ['pagehide', 'pageshow', 'freeze', 'resume', 'visibilitychange', 'beforeunload', 'unload', 'offline', 'online']) window.addEventListener(ev, () => marca('evento ' + ev + ' ' + document.visibilityState));
  })();` });
  return pagina;
}
