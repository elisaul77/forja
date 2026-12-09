import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { documentoQueResponde, fetchConAcceso } from './_dialogo.mjs';
import { conSesion } from './_dom.mjs';
import { listarEjemplos, abrirEjemplo } from '../../app/web/static/js/ejemplos.js';

test('listar ejemplos pide GET /ejemplos sin token', async () => {
  const llamadas = [];
  globalThis.fetch = async (url, opciones) => {
    llamadas.push({ url, opciones });
    return { ok: true, json: async () => [{ id: 'caja_tapa_encaje' }] };
  };
  assert.deepEqual(await listarEjemplos(), [{ id: 'caja_tapa_encaje' }]);
  assert.equal(llamadas[0].url, '/ejemplos');
  assert.equal(llamadas[0].opciones, undefined);
});

test('abrir sin token cancela sin enviar ninguna petición', async () => {
  let enviadas = 0;
  conSesion(false);
  documentoQueResponde(() => null);
  globalThis.fetch = fetchConAcceso(async () => { enviadas++; return { ok: true }; });
  await assert.rejects(abrirEjemplo('caja_tapa_encaje'), /cancelada/);
  assert.equal(enviadas, 0);
});

test('abrir envía POST autorizado solo por la cookie y devuelve la ficha creada', async () => {
  const llamadas = [];
  conSesion(true);
  globalThis.fetch = async (url, opciones) => {
    llamadas.push({ url, opciones });
    return { ok: true, json: async () => ({ id: 'nuevo', nombre: 'Ejemplo — Caja.step' }) };
  };
  const ficha = await abrirEjemplo('caja_tapa_encaje');
  assert.equal(ficha.id, 'nuevo');
  assert.equal(llamadas[0].url, '/ejemplos/caja_tapa_encaje/abrir');
  assert.equal(llamadas[0].opciones.method, 'POST');
  assert.equal(llamadas.length, 1, 'con sesión no hay diálogo ni consulta de acceso');
  assert.equal(JSON.stringify(llamadas[0].opciones.headers ?? {}).includes('Forja-Token'), false);
});

test('401 olvida la sesión (el siguiente intento pregunta de nuevo); un 404 la conserva', async () => {
  conSesion(true);
  globalThis.fetch = async () => ({ ok: false, status: 401, statusText: 'Unauthorized', json: async () => ({ detail: 'token requerido' }) });
  await assert.rejects(abrirEjemplo('caja_tapa_encaje'), /401 token requerido/);
  let dialogos = 0;
  documentoQueResponde(() => { dialogos++; return null; });
  globalThis.fetch = fetchConAcceso(async () => { throw new Error('no debe enviarse'); });
  await assert.rejects(abrirEjemplo('caja_tapa_encaje'), /cancelada/);
  assert.equal(dialogos, 1);

  conSesion(true);
  globalThis.fetch = async () => ({ ok: false, status: 404, statusText: 'Not Found', json: async () => ({ detail: 'ejemplo no encontrado' }) });
  await assert.rejects(abrirEjemplo('no-existe'), /404 ejemplo no encontrado/);
  await assert.rejects(abrirEjemplo('no-existe'), /404 ejemplo no encontrado/);
});

// Bienvenida con la galería: el contenedor es desplazable y arranca desde
// arriba. Centrar el contenido con flex (align-items/justify-content:center)
// recorta el título y los botones por encima del viewport, que no se pueden
// alcanzar con el scroll; por eso el bloque se centra con margin:auto.
const raizWeb = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const cssBase = fs.readFileSync(path.join(raizWeb, 'app/web/static/css/forja-base.css'), 'utf8');

function declaracionesDe(selector) {
  const escapado = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const bloques = [...cssBase.matchAll(new RegExp(`(?:^|\\n)${escapado}\\s*\\{([^}]*)\\}`, 'g'))];
  return bloques.map(m => m[1]).join(';');
}

test('la bienvenida no se centra con flex (recorta arriba y no se puede desplazar)', () => {
  const vacio = declaracionesDe('.fj-main__vacio');
  assert.doesNotMatch(vacio, /align-items\s*:\s*center/);
  assert.doesNotMatch(vacio, /justify-content\s*:\s*center/);
  assert.match(declaracionesDe('.fj-welcome'), /margin\s*:\s*auto/);
});

test('las tarjetas de bienvenida se ordenan en 3 columnas', () => {
  assert.match(declaracionesDe('.fj-welcome .fj-ejemplos__lista'), /repeat\(3,/);
});
