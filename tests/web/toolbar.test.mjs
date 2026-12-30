import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PESTANAS, ACCIONES } from '../../app/web/static/js/toolbar-actions.js';
import {
  estadoAccion, tooltipLineas, filtrarPaleta, claveDesdeEvento, debeIgnorarAtajo,
  buscarPorAtajo, validarRegistro, ATAJOS_RESERVADOS, repartirGrupos,
} from '../../app/web/static/js/toolbar.js';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const raiz = path.resolve(aqui, '..', '..');
const leer = (rel) => fs.readFileSync(path.join(raiz, rel), 'utf8');

const DOC_STEP = { formato: 'step' };
const DOC_STL = { formato: 'stl' };
const porId = (id) => ACCIONES.find((a) => a.id === id);

test('deshacer y rehacer (24a2): atajos y habilitación según el cursor del servidor', () => {
  const deshacer = porId('hist-deshacer');
  const rehacer = porId('hist-rehacer');
  assert.equal(deshacer.estado, 'listo');
  assert.equal(rehacer.estado, 'listo');
  assert.equal(deshacer.atajo, 'Ctrl+Z');
  assert.equal(rehacer.atajo, 'Ctrl+Shift+Z');
  assert.equal(rehacer.atajoAlterno, 'Ctrl+Y');
  assert.equal(buscarPorAtajo(ACCIONES, 'Ctrl+Z'), deshacer);
  assert.equal(buscarPorAtajo(ACCIONES, 'Ctrl+Y'), rehacer);
  assert.equal(buscarPorAtajo(ACCIONES, 'Ctrl+Shift+Z'), rehacer);
  assert.equal(typeof deshacer.ejecutar, 'function');
  assert.equal(typeof rehacer.ejecutar, 'function');

  const sinCursor = { documento: DOC_STEP, seleccion: null, historia: null };
  assert.equal(estadoAccion(deshacer, sinCursor).motivo, 'Cargando el historial…');
  const sinPasos = { documento: DOC_STEP, seleccion: null,
    historia: { puede_deshacer: false, puede_rehacer: false } };
  assert.equal(estadoAccion(deshacer, sinPasos).habilitada, false);
  assert.equal(estadoAccion(deshacer, sinPasos).motivo, 'No hay ninguna revisión anterior a la que volver.');
  assert.equal(estadoAccion(rehacer, sinPasos).habilitada, false);
  assert.equal(estadoAccion(rehacer, sinPasos).motivo, 'No hay nada que rehacer: una edición nueva borra el rehacer.');
  const conPasos = { documento: DOC_STEP, seleccion: null,
    historia: { puede_deshacer: true, puede_rehacer: true } };
  assert.equal(estadoAccion(deshacer, conPasos).habilitada, true);
  assert.equal(estadoAccion(rehacer, conPasos).habilitada, true);
  const conError = { documento: DOC_STEP, seleccion: null,
    historia: { error: 'No se pudo leer el historial: 500' } };
  assert.equal(estadoAccion(deshacer, conError).motivo, 'No se pudo leer el historial: 500');
  assert.deepEqual(validarRegistro(ACCIONES), []);
});

test('ids de acción únicos y pestañas válidas', () => {
  const ids = ACCIONES.map((a) => a.id);
  assert.equal(new Set(ids).size, ids.length, `ids repetidos: ${ids.filter((x, i) => ids.indexOf(x) !== i)}`);
  const pestanas = new Set(PESTANAS.map((p) => p.id));
  assert.equal(pestanas.size, PESTANAS.length);
  for (const a of ACCIONES) assert.ok(pestanas.has(a.pestana), `${a.id}: pestaña desconocida ${a.pestana}`);
});

test('atajos únicos, con formato válido y sin combinaciones reservadas por el navegador', () => {
  const atajos = ACCIONES.filter((a) => a.atajo).map((a) => a.atajo);
  assert.equal(new Set(atajos).size, atajos.length, `atajos repetidos: ${atajos.filter((x, i) => atajos.indexOf(x) !== i)}`);
  assert.deepEqual(validarRegistro(ACCIONES), []);
  for (const atajo of atajos) assert.ok(!ATAJOS_RESERVADOS.includes(atajo), `atajo reservado: ${atajo}`);
});

test('cada acción lista tiene ejecutar; las próximas tienen fase y no ejecutan', () => {
  for (const a of ACCIONES) {
    if (a.estado === 'listo') assert.equal(typeof a.ejecutar, 'function', `${a.id} sin ejecutar`);
    if (a.estado === 'proximamente') {
      assert.ok(a.fase, `${a.id} sin fase`);
      assert.equal(a.ejecutar, undefined, `${a.id} es próxima y no debe ejecutar`);
    }
    assert.ok(['listo', 'proximamente'].includes(a.estado), `${a.id}: estado ${a.estado}`);
  }
});

test('catálogo 24a: acciones EXISTS/UI_ONLY y placeholders de fases F18-F23 presentes', () => {
  for (const id of ['vista-ajustar', 'vista-frontal', 'vista-isometrica', 'vista-ortografica', 'vista-alambre',
    'vista-rejilla', 'vista-plano-corte', 'vista-aislar', 'vista-captura', 'inspec-seleccionar',
    'ens-articulacion', 'ens-reproducir', 'hist-deshacer', 'imp-exportar-3mf', 'imp-abrir-orca', 'claude-bandeja',
    'ens-barrido', 'ens-explosionada', 'vista-captura-enfocada', 'inspec-medir', 'planos-generar', 'inspec-cotas-vivas']) {
    assert.ok(porId(id), `falta ${id}`);
  }
  assert.equal(porId('ens-barrido').fase, 'F18');
  assert.equal(porId('inspec-medir').estado, 'listo');
  // F22 ya existe: los planos se descargan desde la cinta.
  assert.equal(porId('planos-generar').estado, 'listo');
  assert.equal(porId('planos-cotas').fase, 'F22');
});

test('Cotas (F23a, ADR-0023): listo, pide documento y llama a c.cotas() (abre Parámetros > Cotas del plano)', () => {
  const cotas = porId('inspec-cotas-vivas');
  assert.equal(cotas.estado, 'listo');
  assert.equal(cotas.etiqueta, 'Cotas');
  assert.equal(cotas.fase, undefined);
  assert.deepEqual(cotas.requiere, ['documento']);
  assert.equal(estadoAccion(cotas, { documento: null, seleccion: null }).habilitada, false);
  assert.equal(estadoAccion(cotas, { documento: DOC_STEP, seleccion: null }).habilitada, true);
  const llamadas = [];
  cotas.ejecutar({ cotas: () => llamadas.push('cotas') });
  assert.deepEqual(llamadas, ['cotas']);
});

test('Vista explosionada (F19, ADR-0027): listo, pide B-rep y delega en el botón del visor', () => {
  const expl = porId('ens-explosionada');
  assert.equal(expl.estado, 'listo');
  assert.equal(expl.fase, undefined);
  assert.deepEqual(expl.requiere, ['documento', 'b-rep']);
  assert.equal(estadoAccion(expl, { documento: null, seleccion: null }).habilitada, false);
  const stl = estadoAccion(expl, { documento: DOC_STL, seleccion: null });
  assert.equal(stl.habilitada, false);
  assert.match(stl.motivo, /B-rep/);
  assert.equal(estadoAccion(expl, { documento: DOC_STEP, seleccion: null }).habilitada, true);
  const clics = [];
  const boton = { click() { clics.push('explosion'); }, getAttribute: () => 'false' };
  expl.ejecutar({ entrada: () => ({ acciones: { explosion: boton } }) });
  assert.deepEqual(clics, ['explosion']);
  const pulsado = { getAttribute: () => 'true' };
  assert.equal(expl.activo({ entrada: () => ({ acciones: { explosion: pulsado } }) }), true);
});

test('habilitación: sin documento, STL, sin selección y próximas', () => {
  const ajustar = porId('vista-ajustar');
  const sinDoc = estadoAccion(ajustar, { documento: null, seleccion: null });
  assert.equal(sinDoc.habilitada, false);
  assert.match(sinDoc.motivo, /Abre un documento/);

  assert.equal(estadoAccion(ajustar, { documento: DOC_STEP, seleccion: null }).habilitada, true);

  const aislar = porId('vista-aislar');
  const sinPieza = estadoAccion(aislar, { documento: DOC_STEP, seleccion: null });
  assert.equal(sinPieza.habilitada, false);
  assert.match(sinPieza.motivo, /Selecciona una pieza/);
  assert.equal(estadoAccion(aislar, { documento: DOC_STEP, seleccion: 'eje' }).habilitada, true);

  // Las acciones solo-B-rep se prueban con un fixture: en 24a ninguna acción
  // listada necesita B-rep (los placeholders muestran su fase, no el motivo B-rep).
  const soloBrep = { id: 'x', etiqueta: 'X', estado: 'listo', requiere: ['documento', 'b-rep'], ejecutar() {} };
  const stl = estadoAccion(soloBrep, { documento: DOC_STL, seleccion: null });
  assert.equal(stl.habilitada, false);
  assert.match(stl.motivo, /B-rep/);
  assert.equal(estadoAccion(soloBrep, { documento: DOC_STEP, seleccion: null }).habilitada, true);

  // Medir (F21) abre el panel Medidas: necesita documento, no pieza.
  const medir = estadoAccion(porId('inspec-medir'), { documento: DOC_STEP, seleccion: null });
  assert.equal(medir.habilitada, true);
  const medirSinDoc = estadoAccion(porId('inspec-medir'), { documento: null, seleccion: null });
  assert.equal(medirSinDoc.habilitada, false);
  assert.match(medirSinDoc.motivo, /Abre un documento/);
});

test('tooltip: etiqueta con atajo, efecto y motivo en líneas separadas', () => {
  const ajustar = porId('vista-ajustar');
  const listo = tooltipLineas(ajustar, { documento: DOC_STEP, seleccion: null });
  assert.equal(listo[0], 'Ajustar a pantalla (F)');
  assert.equal(listo.length, 2);
  const cerrado = tooltipLineas(ajustar, { documento: null, seleccion: null });
  assert.equal(cerrado.length, 3);
  assert.equal(cerrado[2], 'Abre un documento primero');
});

test('paleta: filtra por etiqueta en español, sin distinguir tildes', () => {
  const todas = filtrarPaleta(ACCIONES, '');
  assert.equal(todas.length, ACCIONES.length);
  assert.ok(filtrarPaleta(ACCIONES, 'ajustar').some((a) => a.id === 'vista-ajustar'));
  const estandar = filtrarPaleta(ACCIONES, 'estandar').map((a) => a.id);
  assert.ok(estandar.includes('vista-frontal'));
  assert.deepEqual(filtrarPaleta(ACCIONES, 'zzzqqq'), []);
  assert.ok(filtrarPaleta(ACCIONES, 'AJUSTAR').some((a) => a.id === 'vista-ajustar'));
});

test('claveDesdeEvento normaliza teclas y modificadores', () => {
  assert.equal(claveDesdeEvento({ key: 'f' }), 'F');
  assert.equal(claveDesdeEvento({ key: 'Escape' }), 'Esc');
  assert.equal(claveDesdeEvento({ key: '?', shiftKey: true }), '?');
  assert.equal(claveDesdeEvento({ key: 'k', ctrlKey: true }), 'Ctrl+K');
  assert.equal(claveDesdeEvento({ key: 'Z', ctrlKey: true, shiftKey: true }), 'Ctrl+Shift+Z');
  assert.equal(claveDesdeEvento({ key: 'i', altKey: true }), 'Alt+I');
  assert.equal(buscarPorAtajo(ACCIONES, 'Ctrl+K'), undefined);
  assert.equal(buscarPorAtajo(ACCIONES, 'F')?.id, 'vista-ajustar');
});

test('atajos ignorados en campos, zonas editables y diálogos abiertos', () => {
  const body = { tagName: 'BODY', isContentEditable: false };
  const input = { tagName: 'INPUT', isContentEditable: false };
  const area = { tagName: 'TEXTAREA', isContentEditable: false };
  const editable = { tagName: 'DIV', isContentEditable: true };
  const evento = { key: 'f', ctrlKey: false, altKey: false };
  assert.equal(debeIgnorarAtajo(evento, { target: body, dialogoAbierto: false, zonaVisor: true }), false);
  assert.equal(debeIgnorarAtajo(evento, { target: input, dialogoAbierto: false, zonaVisor: true }), true);
  assert.equal(debeIgnorarAtajo(evento, { target: area, dialogoAbierto: false, zonaVisor: true }), true);
  assert.equal(debeIgnorarAtajo(evento, { target: editable, dialogoAbierto: false, zonaVisor: true }), true);
  assert.equal(debeIgnorarAtajo(evento, { target: body, dialogoAbierto: true, zonaVisor: true }), true);
  // Letras sueltas solo con el foco en el visor o en la cinta.
  assert.equal(debeIgnorarAtajo(evento, { target: body, dialogoAbierto: false, zonaVisor: false }), true);
  // Con Ctrl la letra sigue activa aunque el foco no esté en el visor.
  assert.equal(debeIgnorarAtajo({ key: 'k', ctrlKey: true }, { target: input, dialogoAbierto: false, zonaVisor: false }), true);
});

test('los módulos de la barra no usan innerHTML, fetch, CDN ni colores fijos', () => {
  const archivos = ['app/web/static/js/toolbar.js', 'app/web/static/js/toolbar-actions.js',
    'app/web/static/js/toolbar-ui.js', 'app/web/static/css/forja-toolbar.css'];
  for (const rel of archivos) {
    const texto = leer(rel);
    assert.doesNotMatch(texto, /innerHTML/, `${rel} usa innerHTML`);
    // Único URL permitido: el espacio de nombres SVG (identificador, no una petición de red).
    const sinNamespaceSvg = texto.split('http://www.w3.org/2000/svg').join('');
    assert.doesNotMatch(sinNamespaceSvg, /https?:\/\//, `${rel} referencia una URL externa`);
    if (rel.endsWith('.js')) assert.doesNotMatch(texto, /\bfetch\(/, `${rel} llama a fetch directamente`);
  }
  assert.doesNotMatch(leer('app/web/static/css/forja-toolbar.css'), /#[0-9a-fA-F]{3,8}\b/, 'color fijo en CSS');
});

test('la cinta es una sola fila (no envuelve) y los grupos ocultos y el «más» se ocultan con [hidden]', () => {
  const css = leer('app/web/static/css/forja-toolbar.css');
  const regla = css.match(/\.fj-cinta__grupos\s*\{[^}]*\}/)?.[0] ?? '';
  assert.match(regla, /flex-wrap:\s*nowrap/);
  assert.doesNotMatch(regla, /flex-wrap:\s*wrap/);
  assert.match(css, /\.fj-cinta__grupo\[hidden\]\s*\{[^}]*display:\s*none/);
  assert.match(css, /\.fj-cinta__mas-wrap\[hidden\]\s*\{[^}]*display:\s*none/);
});

test('repartirGrupos: los grupos que no caben pasan al «más» en orden, sin saltar huecos', () => {
  assert.deepEqual(repartirGrupos([200, 200, 200, 200], 700, 64), { visibles: 3, ocultos: [3] });
  // Todo cabe: no hay «más».
  assert.deepEqual(repartirGrupos([100, 100], 300, 64), { visibles: 2, ocultos: [] });
  // Justo cabe el total: tampoco hay «más».
  assert.deepEqual(repartirGrupos([100, 100], 200, 64), { visibles: 2, ocultos: [] });
  // El 50 cabría, pero no se salta al 300: el orden de la cinta manda.
  assert.deepEqual(repartirGrupos([100, 300, 50], 400, 64), { visibles: 1, ocultos: [1, 2] });
  // Ni el primero cabe junto al «más».
  assert.deepEqual(repartirGrupos([300], 200, 64), { visibles: 0, ocultos: [0] });
  // Sin medida (fila oculta o sin layout) todo se considera visible.
  assert.deepEqual(repartirGrupos([0, 0], 0, 64), { visibles: 2, ocultos: [] });
});

test('repartirGrupos rechaza medidas no finitas o negativas en vez de ocultar grupos en silencio', () => {
  assert.throws(() => repartirGrupos([Number.NaN], 100, 64), TypeError);
  assert.throws(() => repartirGrupos([-1], 100, 64), TypeError);
  assert.throws(() => repartirGrupos([10], Number.NaN, 64), TypeError);
  assert.throws(() => repartirGrupos([10], 100, -5), TypeError);
});

test('rehacer tiene su glifo en el sprite de la barra', () => {
  const sprite = leer('app/web/static/icons/forja-icons.svg');
  assert.equal(porId('hist-rehacer').icono, 'redo');
  assert.match(sprite, /<symbol id="i-redo"/);
});

test('visibleEnCinta: fuera las «próximamente» y las de la cabecera; siguen en la paleta', async () => {
  const { visibleEnCinta, pestanasConBotones, filtrarPaleta } = await import('../../app/web/static/js/toolbar.js');
  assert.equal(visibleEnCinta({ estado: 'listo' }), true);
  assert.equal(visibleEnCinta({ estado: 'proximamente', fase: 'F22' }), false);
  assert.equal(visibleEnCinta({ estado: 'listo', soloPaleta: true }), false);
  const ids = pestanasConBotones(PESTANAS, ACCIONES).map((p) => p.id);
  assert.ok(!ids.includes('claude'));
  // Croquis tiene ya una herramienta de verdad: esbozar (ADR 0052).
  assert.ok(ids.includes('croquis') && ids.includes('vista') && ids.includes('imprimir'));
  const enPaleta = filtrarPaleta(ACCIONES, '').map((a) => a.id);
  assert.ok(enPaleta.includes('vista-abrir') && enPaleta.includes('croq-plano'));
});

test('pistaDePestana: motivo común solo si apaga más de la mitad de la pestaña', async () => {
  const { pistaDePestana } = await import('../../app/web/static/js/toolbar.js');
  const pieza = { estado: 'listo', requiere: ['documento', 'seleccion'] };
  const libre = { estado: 'listo', requiere: ['documento'] };
  const conDoc = { documento: { formato: 'step' }, seleccion: null };
  assert.equal(pistaDePestana([pieza, pieza, libre], conDoc), 'Selecciona una pieza primero');
  assert.equal(pistaDePestana([pieza, libre, libre], conDoc), null);
  assert.equal(pistaDePestana([pieza, pieza], { ...conDoc, seleccion: 'brazo' }), null);
  assert.equal(pistaDePestana([], conDoc), null);
});
