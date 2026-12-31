// A tu medida (ADR 0053): la cabeza paramétrica, medirla desde unos puntos y las piezas que nacen de ella.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as C from '../../app/web/static/js/cabeza-core.js';
import { entenderCabeza, resumir } from '../../app/web/static/js/cabeza-guardada.js';
import { DISENOS, entenderDiseno, hacer } from '../../app/web/static/js/medida-catalogo.js';
import * as M from '../../app/web/static/js/medida-core.js';

const crudo = readFileSync(new URL('../../app/web/static/vendor/cara/cabeza.bin', import.meta.url));
const modelo = C.leerModelo(crudo.buffer.slice(crudo.byteOffset, crudo.byteOffset + crudo.length));
let semilla = 11; const azar = () => { semilla = (semilla * 16807) % 2147483647; return semilla / 2147483647; };
const alguien = () => Array.from({ length: 64 }, () => (azar() + azar() + azar() + azar() - 2) * 1.5);
const cabezas = [[], alguien(), alguien()].map((forma) => M.preparar(modelo, C.vertices(modelo, forma)));
const cerca = (a, b, tol, que) => assert.ok(Math.abs(a - b) <= tol, `${que}: ${a} y no ${b}`);

/** Volumen con signo de una malla de triángulos sueltos: positivo si sus caras miran hacia fuera. */
function volumen(t) {
  let v = 0;
  for (let i = 0; i < t.length; i += 9) v += (t[i] * (t[i + 4] * t[i + 8] - t[i + 5] * t[i + 7]) - t[i + 1] * (t[i + 3] * t[i + 8] - t[i + 5] * t[i + 6]) + t[i + 2] * (t[i + 3] * t[i + 7] - t[i + 4] * t[i + 6])) / 6;
  return v;
}
/** Aristas que no casan de dos en dos y en sentidos contrarios: cero si la malla cierra. */
function sueltas(t) {
  const cuenta = new Map(); const id = (i) => [0, 1, 2].map((k) => Math.round(t[i + k] * 1000) + 0).join();
  for (let i = 0; i < t.length; i += 9) { const p = [id(i), id(i + 3), id(i + 6)]; for (let k = 0; k < 3; k++) { const [a, b] = [p[k], p[(k + 1) % 3]]; if (a === b) continue; const directa = a < b; const q = directa ? `${a}|${b}` : `${b}|${a}`; cuenta.set(q, (cuenta.get(q) ?? 0) + (directa ? 1 : -1)); } }
  return [...cuenta.values()].filter((n) => n !== 0).length;
}

test('la cabeza media mide lo que una cabeza, en milímetros', () => {
  const { pupilas, ancho, contorno } = cabezas[0].medidas;
  cerca(pupilas, 63, 4, 'entre pupilas'); cerca(ancho, 152, 12, 'ancho'); cerca(contorno, 560, 35, 'contorno');
});

/** Los puntos que vería una cámara: la cabeza `forma`, girada, a 45 cm. */
function mirar(forma, eje, lejos = 450) {
  const mk = C.persona(modelo, forma)._marcas; const R = C.giro(eje); const c = [0, 0, 60]; const puntos = [];
  const t = [0, 1, 2].map((i) => (i === 2 ? -lejos : 0) - (R[i * 3] * c[0] + R[i * 3 + 1] * c[1] + R[i * 3 + 2] * c[2]));
  for (let i = 0; i < mk.n; i++) { const p = [mk.base[i * 3], mk.base[i * 3 + 1], mk.base[i * 3 + 2]]; const [u, v, d] = C.proyectar(p, { R, t }, 900, 720, 1280); puntos[mk.cuales[i]] = [u, v, (d - lejos) * 900 / lejos]; }
  // Para el primer tanteo se miran además las esquinas de los ojos, la frente y la barbilla: sirven los extremos.
  const extremo = (e, signo) => mk.cuales[Array.from({ length: mk.n }, (_, i) => i).reduce((a, b) => (signo * mk.base[b * 3 + e] > signo * mk.base[a * 3 + e] ? b : a))];
  for (const [k, e, signo] of [[263, 0, 1], [33, 0, -1], [10, 1, 1], [152, 1, -1]]) puntos[k] ??= puntos[extremo(e, signo)];
  return { puntos, R, t };
}

test('la postura se recupera de los puntos de una imagen', () => {
  for (const eje of [[0, 0, 0], [0.1, 0.35, 0], [-0.2, -0.3, 0.15]]) {
    const { puntos, R } = mirar([], eje); const r = C.posar(C.persona(modelo, []), puntos, { ancho: 720, alto: 1280, f: 900 });
    const [a, b] = [C.angulos(R), C.angulos(r.R)]; for (const k of ['lado', 'arriba', 'ladeo']) cerca(b[k], a[k], 1.5, `${eje} ${k}`);
    assert.ok(r.error < 1, `error ${r.error}`);
  }
});

test('de varias vistas sale la forma de quien se mira, no la cabeza media', () => {
  const forma = alguien(); const vistas = [[0, 0, 0], [0.05, 0.4, 0], [0.05, -0.4, 0], [-0.25, 0, 0]].map((e) => mirar(forma, e));
  const r = C.ajustar(modelo, vistas, { ancho: 720, alto: 1280 }); assert.ok(r.error < 1.2, `error ${r.error}`);
  const [real, media, medida] = [forma, [], r.forma].map((q) => C.persona(modelo, q)._marcas.base);
  // Una cámara sola no ve el tamaño (de eso se ocupan el iris y la tarjeta): aquí se compara la forma.
  const lejos = (q) => { let [a, b] = [0, 0]; const m = (l, e) => l.filter((_, i) => i % 3 === e).reduce((x, y) => x + y) / (l.length / 3); const [cq, cr] = [q, real].map((l) => [0, 1, 2].map((e) => m(l, e))); const [u, w] = [q.map((x, i) => x - cq[i % 3]), real.map((x, i) => x - cr[i % 3])]; u.forEach((x, i) => { a += x * w[i]; b += x * x; }); return Math.sqrt(u.reduce((t, x, i) => t + (x * a / b - w[i]) ** 2, 0) / (q.length / 3)); };
  assert.ok(lejos(medida) < lejos(media) * 0.6, `${lejos(medida)} mm frente a ${lejos(media)} de la cabeza media`);
});

test('una tarjeta de banco en la frente da el tamaño', () => {
  const frente = [0, 60, 90]; const { R, t } = mirar([], [0, 0, 0]); const D = -(frente[2] + 1 + t[2]);
  const px = C.TARJETA_MM / 1.1 * 900 / D; // la cabeza de verdad es un 10 % mayor que la del modelo
  cerca(C.escalaTarjeta([360 - px / 2, 500], [360 + px / 2, 500], { R, t }, 900, frente).escala, 1.1, 0.005, 'escala');
});

test('cada diseño del catálogo da una malla cerrada en todas las cabezas y estilos', () => {
  for (const [que, d] of Object.entries(DISENOS)) for (const [nombre, p] of d.estilos) for (const c of cabezas) {
    const t = hacer(c, entenderDiseno({ que, p: { ...d.base, ...p } })).malla();
    assert.ok(t.every(Number.isFinite), `${que} ${nombre}: números`);
    // La vista previa de las gafas son partes que se cruzan (aro, bisagra, patillas); el sólido las une al forjar.
    if (que !== 'gafas') assert.equal(sueltas(t), 0, `${que} ${nombre}: cierra`);
    assert.ok(volumen(t) > 2000, `${que} ${nombre}: caras hacia fuera y con cuerpo (${volumen(t)})`);
  }
});

test('el antifaz no se mete en la piel', () => {
  for (const c of cabezas) {
    const contorno = M.contornoAntifaz(c, { cubre: 0.6, punta: 3 }); const cara = M.alejar(M.relieve(c), 1.2); const aire = [];
    for (let i = 0; i < modelo.n; i++) {
      const [x, y, z] = [c.v[i * 3], c.v[i * 3 + 1], c.v[i * 3 + 2]];
      if (modelo.zona[i] === 8 || y > c.s.oreja[1] - 20 || !M.dentroDe(contorno, [x, z])) continue;
      const h = M.alturaEn(cara, x, z); aire.push((h + y) / Math.hypot(1, M.alturaEn(cara, x + 1, z) - h, M.alturaEn(cara, x, z + 1) - h));
    }
    aire.sort((a, b) => a - b);
    assert.ok(aire[0] > -0.6, `lo más hundido: ${aire[0]}`); assert.ok(aire[Math.floor(aire.length * 0.01)] > 0.3); cerca(aire[aire.length >> 1], 1.3, 0.4, 'aire típico');
  }
});

test('en una banda estrecha los rombos y las ranuras de la corona no llegan al borde', () => {
  for (const banda of [6, 7, 11, 20]) for (const puntas of [3, 9, 17]) {
    const [, ...huecos] = M.corona(cabezas[0], { banda, puntas }).datos.lazos;
    assert.ok(huecos.flat().every(([, h]) => h > 1), `banda ${banda}, puntas ${puntas}`);
  }
});

test('lo dibujado a mano deja libres los ojos con marco, sea cual sea el sentido del trazo', () => {
  const c = cabezas[0]; const z = c.s.pupilaI[2]; const aro = (cx, cz, a, b, n = 40) => Array.from({ length: n }, (_, i) => { const t = i / n * 2 * Math.PI; return [cx + a * Math.cos(t), cz + b * Math.sin(t)]; });
  for (const trazo of [aro(0, z - 25, 55, 60), aro(0, z - 25, 55, 60).reverse()]) {
    const p = M.aMano(c, [{ que: 'zona', espejo: true, p: trazo }]); assert.equal(sueltas(p.malla()), 0);
    const texto = p.codigo(); const huecos = texto.match(/^HUECOS = [\s\S]*?\]\]/m)[0].split('],').length; assert.equal(huecos, 2);
    const leer = (s) => [...s.matchAll(/\((-?[\d.]+), (-?[\d.]+)\)/g)].map((m) => [Number(m[1]), Number(m[2])]);
    const borde = leer(texto.match(/^CONTORNO = .*$/m)[0]); const ojo = leer(texto.match(/^HUECOS = [\s\S]*?\]\]/m)[0]);
    assert.ok(Math.min(...ojo.map((o) => Math.min(...borde.map((b) => Math.hypot(o[0] - b[0], o[1] - b[1]))))) > 2.5, 'marco');
  }
  // Dibujado justo por el centro de los ojos: su marco se sale del trazo y aun así es una sola pieza entera.
  const justo = M.aMano(c, [{ espejo: true, p: aro(0, z - 6, c.s.pupilaI[0] + 5, 24) }]).codigo(); const ancho = [...justo.match(/^CONTORNO = .*$/m)[0].matchAll(/\((-?[\d.]+),/g)].map((m) => Number(m[1]));
  assert.ok(Math.min(...ancho) < -45 && Math.max(...ancho) > 45 && !/PARTES/.test(justo));
  const una = M.aMano(c, [{ p: aro(42, z - 40, 14, 12) }]); const dos = M.aMano(c, [{ espejo: true, p: aro(42, z - 40, 14, 12) }]);
  assert.equal(una.partes, 1); assert.equal(dos.partes, 2, 'en espejo sin cruzar el centro: una a cada lado'); assert.match(dos.codigo(), /^PARTES = \[/m); assert.ok(volumen(dos.malla()) > 1.9 * volumen(una.malla()));
  assert.equal(M.aMano(c, [{ p: aro(0, z, 2, 2) }]), null, 'un garabato no es una pieza');
});

test('a mano, cada trazo se suma a lo que había y la goma solo quita por donde pasa', () => {
  const c = cabezas[0]; const z = c.s.pupilaI[2]; const linea = (x0, z0, x1, z1) => Array.from({ length: 20 }, (_, i) => [x0 + (x1 - x0) * i / 19, z0 + (z1 - z0) * i / 19]);
  const poner = [{ que: 'linea', ancho: 9, p: linea(-30, z + 45, 30, z + 45) }, { que: 'linea', ancho: 9, p: linea(20, z - 60, 45, z - 45) }];
  const [una, dos] = [M.aMano(c, poner.slice(0, 1)), M.aMano(c, poner)]; assert.equal(una.partes, 1); assert.equal(dos.partes, 2, 'el segundo trazo no borra el primero');
  assert.ok(volumen(dos.malla()) > volumen(una.malla()) * 1.3); assert.equal(sueltas(dos.malla()), 0);
  const cruza = [...poner, { que: 'linea', ancho: 8, p: linea(0, z + 30, 0, z + 60), quita: true }];
  const cortada = M.aMano(c, cruza); assert.equal(cortada.partes, 3, 'la goma parte la línea en dos'); assert.ok(volumen(cortada.malla()) < volumen(dos.malla()));
  assert.ok(volumen(M.aMano(c, [...cruza, poner[0]]).malla()) > volumen(cortada.malla()), 'y encima se puede volver a pintar');
  assert.equal(M.aMano(c, [{ que: 'linea', quita: true, p: linea(0, z, 9, z) }]), null, 'solo goma no es nada');
});

test('los trazos que llegan de fuera se limpian, y los de antes siguen valiendo', () => {
  const p = Array.from({ length: 9 }, (_, i) => [i, 200]); const t = (x) => entenderDiseno({ que: 'mano', p: x }).p.trazos;
  assert.deepEqual(t({ simetrica: false, trazo: p }), [{ que: 'zona', quita: false, espejo: false, ancho: 8, p }]);
  assert.deepEqual(t({ trazos: [{ que: '__proto__', ancho: 1e9, quita: 1, p: [[1, NaN], ['a', 2], [3, 4]] }, null, {}] }), [{ que: 'zona', quita: false, espejo: false, ancho: 40, p: [[3, 4]] }]);
  assert.equal(t({ trazos: Array.from({ length: 99 }, () => ({ p })) }).length, 60);
  assert.equal(entenderDiseno({ doc: 'a', sitio: 'puesto', rev: 'r1' }).sitio, 'puesto'); assert.equal(entenderDiseno({ doc: 'a', sitio: '<b>' }).sitio, 'encima');
});

test('los scripts solo llevan números y texto fijo, y comprueban que el sólido cierra', () => {
  for (const que of ['gafas', 'antifaz', 'corona']) {
    const s = hacer(cabezas[1], entenderDiseno({ que, p: { grosor: '__import__("os")' } })).codigo();
    assert.ok(!s.includes('__import__') && !/NaN|undefined|Infinity/.test(s)); assert.match(s, /PARAMETROS = \{/); assert.match(s, /not resultado\.is_valid/);
    assert.ok(s.length < 200_000, `${que}: ${s.length}`);
  }
});

test('un sombrero cae hasta apoyarse y uno estrecho se queda arriba', () => {
  const c = cabezas[0]; const cima = c.v.reduce((m, x, i) => (i % 3 === 2 ? Math.max(m, x) : m), -Infinity);
  /** Tubo de radio `r` y alto 40, abierto. */
  const tubo = (r) => { const t = []; for (let i = 0; i < 48; i++) { const [a, b] = [i, i + 1].map((k) => k / 48 * 2 * Math.PI); const p = (q, h) => [r * Math.cos(q), r * Math.sin(q), h]; t.push(...p(a, 0), ...p(b, 0), ...p(b, 40), ...p(a, 0), ...p(b, 40), ...p(a, 40)); } return Float32Array.from(t); };
  const base = (r) => M.colocar(c, [-r, r, -r, r, 0, 40], 'encima', tubo(r))[0][11];
  cerca(base(140), c.s.frente[2] + 6, 0.5, 'el que se traga la cabeza para en la frente');
  assert.ok(base(20) > cima - 12 && base(20) < cima, `el estrecho: ${base(20)} de ${cima}`);
  assert.ok(base(70) < base(50) && base(50) < base(20));
});

test('en los ojos, unas gafas quedan con las patillas hacia atrás y un antifaz tumbado se pone de pie', () => {
  const c = cabezas[0]; const [gafas] = M.colocar(c, [-90, 90, 0, 145, 0, 45], 'ojos'); assert.deepEqual(gafas.slice(0, 3), [1, 0, 0]); assert.equal(gafas[10], 1);
  const delante = gafas[7]; assert.ok(delante < c.s.pupilaI[1] && delante > c.s.pupilaI[1] - 40, 'el frente (y = 0) queda ante los ojos');
  const [antifaz] = M.colocar(c, [-70, 70, 0, 60, 0, 40], 'ojos'); assert.equal(antifaz[9], 1); assert.equal(antifaz[6], -1);
});

test('una cabeza guardada vuelve igual y una estropeada no entra', () => {
  const color = Uint8Array.from({ length: modelo.n * 3 }, (_, i) => i % 256); const forma = alguien();
  const c = entenderCabeza(JSON.parse(JSON.stringify(resumir({ forma, escala: 1.03, sd: 0.02, error: 2, fina: true, color }))), modelo.n);
  cerca(c.escala, 1.03, 1e-3, 'escala'); assert.ok(c.forma.every((x, i) => Math.abs(x - forma[i]) < 0.01));
  for (const mala of [null, {}, { forma: 'x', escala: 1 }, { forma: [NaN], escala: 1 }, { forma: [1e9], escala: 1 }, { forma: [0], escala: 9 }]) assert.equal(entenderCabeza(mala, modelo.n) ?? null, null, JSON.stringify(mala));
});
