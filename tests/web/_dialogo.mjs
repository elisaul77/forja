// Test double for Forja's own dialogs (auth.js): a minimal `document` whose
// <dialog> answers by itself when shown. `respuesta()` returns the text to
// submit, or null to cancel.
export function documentoQueResponde(respuesta) {
  let nodos = [];
  globalThis.document = {
    body: { append() {} },
    createElement(tag) {
      const nodo = {
        tag, value: '', children: [],
        append(...hijos) { this.children.push(...hijos); },
        setAttribute() {}, close() {}, remove() {}, focus() {},
        showModal() {
          const actuales = nodos;
          nodos = [];
          queueMicrotask(() => {
            const valor = respuesta();
            if (valor === null) return this.oncancel({ preventDefault() {} });
            actuales.find(n => n.tag === 'input').value = valor;
            actuales.find(n => n.tag === 'form').onsubmit({ preventDefault() {} });
          });
        },
      };
      nodos.push(nodo);
      return nodo;
    },
  };
}

/**
 * Test double for the access endpoints on top of a `fetch` mock: GET /acceso/estado and
 * POST /acceso/sesion are answered here (and never reach `delegado`); everything else goes
 * to `delegado`. `acceso.log` lists the access calls; `acceso.sesion` tells if the
 * "cookie" is open; `acceso.cuerpos` keeps the raw POST bodies.
 */
export function fetchConAcceso(delegado, { estado = 'configurada', sesion = false, clave = null, fallo = null } = {}) {
  const acceso = { sesion, log: [], cuerpos: [] };
  const json = (cuerpo, status = 200) => ({ ok: status < 400, status, statusText: 'x', headers: { get: () => null }, json: async () => cuerpo });
  const f = async (url, opciones) => {
    if (url === '/acceso/estado') {
      acceso.log.push('estado');
      return json({ estado, clave_fija: false, sesion: acceso.sesion, dispositivo: null });
    }
    if (url === '/acceso/sesion') {
      acceso.log.push('sesion');
      acceso.cuerpos.push(opciones.body);
      if (fallo) return json({ detail: fallo.detail }, fallo.status);
      if (JSON.parse(opciones.body).clave === clave) { acceso.sesion = true; return json({ dispositivo: {} }); }
      return json({ detail: 'Clave incorrecta.' }, 401);
    }
    return delegado(url, opciones);
  };
  f.acceso = acceso;
  return f;
}
