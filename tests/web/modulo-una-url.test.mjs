// Guarda de ADR 0033: cada modulo propio se referencia con UNA sola URL en todo
// el visor. Dos URLs para un mismo modulo son dos instancias con estado propio.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const web = path.join(raiz, 'app/web');

function archivos() {
  const out = [path.join(web, 'index.html')];
  for (const dir of ['static', 'static/js']) {
    for (const f of fs.readdirSync(path.join(web, dir))) {
      if (/\.(html|m?js)$/.test(f)) out.push(path.join(web, dir, f));
    }
  }
  return out;
}

// Literales "./x.js", "/static/js|css|icons/x" entre comillas, con su query.
const RX = /(["'`])((?:\.\/|\/static\/(?:js|css|icons)\/)[\w./-]+\.(?:js|css|svg))(\?[^"'`]*)?\1/g;

function referencias() {
  const mapa = new Map(); // modulo -> Set de URLs completas
  for (const f of archivos()) {
    const base = path.posix.join('/static', path.relative(web, path.dirname(f)).replace(/^static\/?/, ''));
    for (const m of fs.readFileSync(f, 'utf8').matchAll(RX)) {
      const ruta = m[2].startsWith('/') ? m[2] : path.posix.join(base, m[2]);
      if (!mapa.has(ruta)) mapa.set(ruta, new Set());
      mapa.get(ruta).add(`${ruta}${m[3] ?? ''}`);
    }
  }
  return mapa;
}

test('cada modulo propio se referencia con una sola URL', () => {
  const mapa = referencias();
  assert.ok(mapa.size > 20, 'el escaneo no encontro modulos');
  const dobles = [...mapa].filter(([, urls]) => urls.size > 1).map(([r, u]) => `${r}: ${[...u]}`);
  assert.deepEqual(dobles, []);
});

test('todas las URLs propias comparten el mismo token ?v=', () => {
  const tokens = new Set();
  for (const urls of referencias().values()) {
    for (const u of urls) tokens.add(u.split('?')[1] ?? '(sin query)');
  }
  assert.equal(tokens.size, 1, `tokens: ${[...tokens]}`);
});
