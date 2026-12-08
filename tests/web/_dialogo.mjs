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
