// Cliente CDP minimo (sin dependencias): node v22 con WebSocket global.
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
    excepciones: [], fallosRed: [], erroresConsola: [], respuestasError: [], respuestas: [], peticiones: [], dialogosNativos: [],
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
      throw new Error(`timeout esperando ${que}: ${cond} (ultimo: ${ultimo})`);
    },
    // Chrome aborta peticiones con ERR_NETWORK_CHANGED / ERR_ALPN_* cuando el host
    // cambia de interfaces (p. ej. otro contenedor docker arrancando): ruido del
    // entorno, no de Forja. `navegar` reintenta; el resto se anota en fallosRed.
    async navegar(destino, intentos = 4) {
      for (let n = 1; ; n++) {
        const antes = pagina.fallosRed.length;
        await pagina.send("Page.navigate", { url: destino });
        await pagina.esperar("document.readyState === 'complete'", 20000, "carga");
        await new Promise((r) => setTimeout(r, 400));
        const nuevos = pagina.fallosRed.slice(antes).filter((f) => f.tipo === "Document");
        if (!nuevos.length) return;
        if (n >= intentos) throw new Error(`navegacion fallida: ${JSON.stringify(nuevos)}`);
      }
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
  pagina.on("Network.requestWillBeSent", (p) => { metodos.set(p.requestId, p.request.method); pagina.peticiones.push(`${p.request.method} ${p.request.url}`); });
  pagina.on("Network.loadingFailed", (p) => { if (!p.canceled) pagina.fallosRed.push({ tipo: p.type, error: p.errorText }); });
  pagina.on("Network.responseReceived", (p) => {
    pagina.respuestas.push({ metodo: metodos.get(p.requestId), url: p.response.url, status: p.response.status });
    if (p.response.status >= 400) pagina.respuestasError.push(`${p.response.status} ${p.response.url}`);
  });
  pagina.on("Page.javascriptDialogOpening", (p) => {
    pagina.dialogosNativos.push(`${p.type}: ${p.message}`);
    pagina.send("Page.handleJavaScriptDialog", { accept: false }).catch(() => {});
  });
  for (const d of ["Page", "Runtime", "Log", "Network", "DOM"]) await pagina.send(`${d}.enable`);
  return pagina;
}
