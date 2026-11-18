// Forja — lógica pura de la barra de herramientas (fase 24a): habilitación con
// motivo, líneas de tooltip, filtro de la paleta (Ctrl+K), atajos y reglas de
// cuándo ignorarlos. Sin DOM ni red: lo prueba tests/web/toolbar.test.mjs.
// El registro vive en toolbar-actions.js; el DOM en toolbar-ui.js.

// Combinaciones que el navegador usa antes que la página.
export const ATAJOS_RESERVADOS = ['Ctrl+W', 'Ctrl+T', 'Ctrl+N', 'Ctrl+R', 'Ctrl+L',
  'Ctrl+P', 'Ctrl+S', 'Ctrl+O', 'Ctrl+F', 'Ctrl+H', 'Ctrl+Q', 'Ctrl+D', 'Ctrl+U'];

const MOTIVO_SIN_DOCUMENTO = 'Abre un documento primero';
const MOTIVO_SIN_PIEZA = 'Selecciona una pieza primero';

const TECLAS_ESPECIALES = { Escape: 'Esc', Enter: 'Enter' };
const FORMATO_ATAJO = /^((Ctrl|Alt|Shift)\+)*([A-Z0-9]|\?|Esc|Enter)$/;

/**
 * Habilitación de una acción según el contexto.
 * `estado`: { documento: { formato: "step" | "stl" } | null, seleccion: string | null, historia }
 * `disponible(estado)` (opcional, 24a2): motivo como texto si no se puede ahora, null si sí.
 */
export function estadoAccion(accion, estado = {}) {
  if (accion.estado === 'proximamente') {
    return { habilitada: false, motivo: `Próximamente · ${accion.fase}` };
  }
  const requiere = accion.requiere ?? [];
  const documento = estado.documento ?? null;
  if (requiere.length && !documento) return { habilitada: false, motivo: MOTIVO_SIN_DOCUMENTO };
  if (requiere.includes('seleccion') && !estado.seleccion) return { habilitada: false, motivo: MOTIVO_SIN_PIEZA };
  if (requiere.includes('b-rep') && documento.formato !== 'step') {
    return { habilitada: false, motivo: 'Solo para sólidos B-rep (este documento es malla)' };
  }
  if (requiere.includes('malla') && documento.formato !== 'stl') {
    return { habilitada: false, motivo: 'Solo para documentos de malla (STL)' };
  }
  const motivoDisponible = accion.disponible?.(estado) ?? null;
  if (motivoDisponible) return { habilitada: false, motivo: motivoDisponible };
  return { habilitada: true, motivo: null };
}

/** Líneas del tooltip: «Etiqueta (atajo)», efecto y, si no está disponible, el motivo. */
export function tooltipLineas(accion, estado = {}) {
  const { habilitada, motivo } = estadoAccion(accion, estado);
  const cabeza = accion.atajo ? `${accion.etiqueta} (${accion.atajo})` : accion.etiqueta;
  const lineas = [cabeza];
  if (accion.tooltip) lineas.push(accion.tooltip);
  if (!habilitada) lineas.push(motivo);
  return lineas;
}

const normalizar = (texto) => String(texto).toLocaleLowerCase('es').normalize('NFD').replace(/\p{M}/gu, '');

/** Filtra acciones por palabras (sin tildes ni mayúsculas) sobre etiqueta, grupo y pestaña. */
export function filtrarPaleta(acciones, consulta) {
  const palabras = normalizar(consulta ?? '').split(/\s+/).filter(Boolean);
  if (palabras.length === 0) return [...acciones];
  return acciones.filter((accion) => {
    const texto = normalizar(`${accion.etiqueta} ${accion.grupo ?? ''} ${accion.pestana}`);
    return palabras.every((palabra) => texto.includes(palabra));
  });
}

/** Clave canónica del evento: «F», «Esc», «?», «Ctrl+K», «Ctrl+Shift+Z», «Alt+I». */
export function claveDesdeEvento(event) {
  let tecla = TECLAS_ESPECIALES[event.key] ?? event.key;
  if (/^[a-z]$/.test(tecla)) tecla = tecla.toUpperCase();
  const letra = /^[A-Z]$/.test(tecla);
  const modificadores = [];
  if (event.ctrlKey) modificadores.push('Ctrl');
  if (event.altKey) modificadores.push('Alt');
  if (event.shiftKey && letra) modificadores.push('Shift');
  return [...modificadores, tecla].join('+');
}

/** Acción cuyo atajo principal o alterno es `clave` (undefined si ninguna). */
export function buscarPorAtajo(acciones, clave) {
  return acciones.find((accion) => accion.atajo === clave || accion.atajoAlterno === clave);
}

/**
 * true si el atajo no debe ejecutarse: foco en campos o zonas editables, un
 * diálogo abierto, o una tecla suelta (letra o dígito) fuera del visor y la cinta.
 * `zonaVisor`: el foco está en el visor, la cinta o el cuerpo de la página.
 */
export function debeIgnorarAtajo(event, { target = {}, dialogoAbierto = false, zonaVisor = true } = {}) {
  if (dialogoAbierto) return true;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable) return true;
  const teclaSuelta = /^[A-Za-z0-9]$/.test(event.key) && !event.ctrlKey && !event.altKey;
  if (teclaSuelta && !zonaVisor) return true;
  return false;
}

/** Problemas del registro (lista vacía = correcto). */
export function validarRegistro(acciones) {
  const problemas = [];
  const ids = new Set();
  const atajos = new Set();
  for (const accion of acciones) {
    if (ids.has(accion.id)) problemas.push(`id repetido: ${accion.id}`);
    ids.add(accion.id);
    if (accion.atajo) {
      if (atajos.has(accion.atajo)) problemas.push(`atajo repetido: ${accion.atajo}`);
      atajos.add(accion.atajo);
      if (!FORMATO_ATAJO.test(accion.atajo)) problemas.push(`formato de atajo: ${accion.atajo}`);
      if (ATAJOS_RESERVADOS.includes(accion.atajo)) problemas.push(`atajo reservado por el navegador: ${accion.atajo}`);
    }
    if (accion.estado === 'listo' && typeof accion.ejecutar !== 'function') problemas.push(`sin ejecutar: ${accion.id}`);
    if (accion.estado === 'proximamente' && (!accion.fase || accion.ejecutar)) problemas.push(`placeholder mal formado: ${accion.id}`);
  }
  return problemas;
}

// ---------------- Cinta de una fila: reparto con «más» (fase 24a, revisión 2) ----------------
const medidaValida = (valor) => Number.isFinite(valor) && valor >= 0;

/**
 * Reparte los grupos de una pestaña en una sola fila. `anchos` es el ancho de cada grupo
 * en orden de cinta, `disponible` el de la fila y `anchoMas` la reserva del botón «más»
 * cuando algo no cabe. Devuelve cuántos grupos (desde el principio) caben y los índices
 * que pasan al menú «más»: nunca se salta un grupo para meter otro más pequeño.
 */
export function repartirGrupos(anchos, disponible, anchoMas) {
  if (!anchos.every(medidaValida)) throw new TypeError('ancho de grupo no válido');
  if (!medidaValida(disponible)) throw new TypeError('ancho de la cinta no válido');
  if (!medidaValida(anchoMas)) throw new TypeError('ancho del botón «más» no válido');
  const total = anchos.reduce((suma, ancho) => suma + ancho, 0);
  if (total <= disponible) return { visibles: anchos.length, ocultos: [] };
  let visibles = 0;
  let usado = 0;
  while (visibles < anchos.length && usado + anchos[visibles] <= disponible - anchoMas) {
    usado += anchos[visibles];
    visibles += 1;
  }
  return { visibles, ocultos: anchos.slice(visibles).map((_, indice) => visibles + indice) };
}

/**
 * ¿La acción ocupa un botón de la cinta? Las «próximamente» y las que ya tienen
 * sitio fijo en la cabecera (`soloPaleta`) no: siguen en la paleta (Ctrl+K), con
 * su motivo, y conservan sus atajos.
 */
export function visibleEnCinta(accion) {
  return accion.estado !== 'proximamente' && accion.soloPaleta !== true;
}

/** Pestañas de la cinta que tienen al menos un botón que mostrar (sin el bloque Claude). */
export function pestanasConBotones(pestanas, acciones) {
  const conBotones = new Set(acciones.filter(visibleEnCinta).map((a) => a.pestana));
  return pestanas.filter((p) => !p.cluster && conBotones.has(p.id));
}

/**
 * Pista de la pestaña: si la mayoría de sus botones están apagados por el mismo
 * motivo («Selecciona una pieza primero»), ese motivo; si no, null. Evita que una
 * pestaña entera en gris parezca rota.
 */
export function pistaDePestana(acciones, estado = {}) {
  if (acciones.length === 0) return null;
  const cuenta = new Map();
  for (const accion of acciones) {
    const { habilitada, motivo } = estadoAccion(accion, estado);
    if (!habilitada && motivo) cuenta.set(motivo, (cuenta.get(motivo) ?? 0) + 1);
  }
  let mejor = null;
  for (const [motivo, veces] of cuenta) if (!mejor || veces > mejor.veces) mejor = { motivo, veces };
  return mejor && mejor.veces * 2 > acciones.length ? mejor.motivo : null;
}
