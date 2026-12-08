// Minimal DOM double for panel tests: enough for the viewer's `element()` helpers.
export function nodo(tag = 'div') {
  const clases = new Set();
  const n = {
    tag, children: [], dataset: {}, attrs: {}, style: {}, hidden: false, disabled: false, value: '',
    _texto: '',
    classList: {
      add: (...c) => c.forEach(x => clases.add(x)),
      remove: (...c) => c.forEach(x => clases.delete(x)),
      toggle: (c, f) => { const on = f ?? !clases.has(c); on ? clases.add(c) : clases.delete(c); return on; },
      contains: c => clases.has(c),
    },
    get className() { return [...clases].join(' '); },
    set className(v) { clases.clear(); String(v).split(/\s+/).filter(Boolean).forEach(x => clases.add(x)); },
    get textContent() { return n._texto + n.children.map(h => (typeof h === 'string' ? h : h.textContent)).join(''); },
    set textContent(v) { n._texto = String(v); n.children = []; },
    append(...hijos) { n.children.push(...hijos); },
    appendChild(h) { n.children.push(h); return h; },
    prepend(...hijos) { n.children.unshift(...hijos); },
    insertBefore(h) { n.children.push(h); return h; },
    replaceChildren(...hijos) { n._texto = ''; n.children = hijos; },
    setAttribute(k, v) { n.attrs[k] = String(v); },
    getAttribute(k) { return n.attrs[k] ?? null; },
    addEventListener(ev, fn) { n['on' + ev] = fn; },
    contains() { return false; },
    matches() { return false; },
    focus() {},
  };
  return n;
}

export function buscar(raiz, pred) {
  if (pred(raiz)) return raiz;
  for (const h of raiz.children || []) {
    if (typeof h === 'string') continue;
    const r = buscar(h, pred);
    if (r) return r;
  }
  return null;
}

/** Installs `globalThis.document` with panels by id. Returns the id → node map. */
export function instalarDocumento(ids = []) {
  const paneles = new Map(ids.map(id => [id, nodo('section')]));
  globalThis.document = {
    getElementById: id => paneles.get(id) ?? null,
    createElement: tag => nodo(tag),
    activeElement: null,
    addEventListener() {},
    body: { append() {} },
  };
  return paneles;
}

export function memoriaSesion(token) {
  const datos = new Map(token ? [['fj_token', token]] : []);
  return {
    getItem: c => datos.get(c) ?? null, setItem: (c, v) => datos.set(c, v),
    removeItem: c => datos.delete(c), has: c => datos.has(c),
  };
}

export function respuestaJson(cuerpo, estado = 200) {
  return { ok: estado < 400, status: estado, statusText: 'x', headers: { get: () => null }, json: async () => cuerpo, arrayBuffer: async () => new ArrayBuffer(0) };
}
