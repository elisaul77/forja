import test from 'node:test';
import assert from 'node:assert/strict';
import { nodo } from './_dom.mjs';
import {
  crearSelectorDisposicion, fichaEnDisposicion, rotuloDisposicion, textoDisposicion,
} from '../../app/web/static/js/disposiciones.js';

const fila = (nombre, extra = {}) => ({
  nombre, principal: nombre === 'puesta', piezas: 2, solidos: 3, volumen: 10, bbox: [0, 1, 0, 2, 0, 3], ausentes: [], ...extra,
});
const informe = (extra = {}) => ({
  principal: 'puesta', impresion: 'plato', desajustes: [], sin_usar: [],
  disposiciones: [fila('puesta', { ausentes: ['casco'] }), fila('plato', { ausentes: ['muneca'], solidos: 7 })], ...extra,
});
const montar = (alElegir = () => {}) => crearSelectorDisposicion({ createElement: nodo }, alElegir);

test('rótulos legibles', () => {
  assert.equal(rotuloDisposicion('plato_1'), 'Plato 1');
  assert.equal(rotuloDisposicion('puesta'), 'Puesta');
});

test('dice qué pieza falta en lo que se está viendo', () => {
  assert.match(textoDisposicion(informe(), null).texto, /Aquí no está: casco/);
  const plato = textoDisposicion(informe(), 'plato');
  assert.match(plato.texto, /Aquí no está: muneca/);
  assert.match(plato.texto, /Solo vista/);
  assert.equal(plato.aviso, false);
});

test('una pieza flexible que no coincide sale como aviso', () => {
  const { texto, aviso } = textoDisposicion(informe({ desajustes: [{ pieza: 'falda', motivo: 'volumen distinto' }] }), null);
  assert.match(texto, /falda no coincide entre disposiciones \(volumen distinto\)/);
  assert.equal(aviso, true);
});

test('el selector solo aparece cuando hay disposiciones y marca la que se ve', () => {
  const pedidas = [];
  const { caja, actualizar } = montar(n => pedidas.push(n));
  actualizar({ id: 'a' }, null);
  assert.equal(caja.hidden, true);
  actualizar({ id: 'a', disposiciones: informe() }, 'plato');
  assert.equal(caja.hidden, false);
  const botones = caja.children[0].children;
  assert.deepEqual(botones.map(b => [b.textContent, b.attrs['aria-pressed']]), [['Puesta', 'false'], ['Plato', 'true']]);
  botones[0].onclick();
  assert.deepEqual(pedidas, ['puesta']);
  actualizar({ id: 'a', disposiciones: informe() }, null, true);
  assert.ok(caja.children[0].children.every(b => b.disabled));
});

test('geometría que perdió sus disposiciones: aviso sin botones', () => {
  const { caja, actualizar } = montar();
  actualizar({ id: 'a', aviso_disposiciones: 'vuelve a aplicar los parámetros' }, null);
  assert.equal(caja.hidden, false);
  assert.equal(caja.children[0].hidden, true);
  assert.match(caja.children[1].textContent, /vuelve a aplicar/);
});

test('la barra de estado mide lo que se ve', () => {
  const ficha = { nombre: 'x', bbox: [0, 9, 0, 9, 0, 9], solidos: 1, volumen: 1, disposiciones: informe() };
  assert.equal(fichaEnDisposicion(ficha, 'plato').solidos, 7);
  assert.equal(fichaEnDisposicion(ficha, null), ficha);
});
