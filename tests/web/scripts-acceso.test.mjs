// ADR 0041 (fase P3): scripts/configurar.sh y scripts/clave.sh con `docker` y
// `curl` falsos en el PATH (el repo se monta de solo lectura: los falsos van a
// os.tmpdir()). Nunca tocan el contenedor vivo. Los codigos son inventados.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const RAIZ = resolve(new URL('../..', import.meta.url).pathname);
const CONFIGURADA = '{"estado":"configurada","clave_fija":false,"sesion":false,"dispositivo":null}';
const SIN_CONFIGURAR = '{"estado":"sin_configurar","clave_fija":false,"sesion":false,"dispositivo":null}';
const linea = (codigo) => `forja  | [acceso] Forja sin configurar. Abre http://localhost:8710/#configurar=${codigo} (código ${codigo}). Deja de valer al configurar.`;
const LINEA_SIN_CODIGO = 'forja  | [acceso] Forja sin configurar. Usa el código que mostró el comando de restablecer, o reinicia Forja para obtener uno nuevo.';
const CONFIGURADA_LOG = 'forja  | [acceso] Forja configurada (dispositivo s_0123456789abcdef, ip=ab12cd)';

function entorno({ estado = SIN_CONFIGURAR, logs = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'forja-scripts-'));
  const registro = join(dir, 'docker.args');
  writeFileSync(join(dir, 'estado.json'), estado);
  writeFileSync(join(dir, 'logs.txt'), logs.map((l) => `${l}\n`).join(''));
  writeFileSync(join(dir, 'docker'), `#!/bin/sh
printf '%s\\n' "$*" >> "${registro}"
if [ "$1 $2" = "compose logs" ]; then cat "${join(dir, 'logs.txt')}"; fi
exit 0
`);
  writeFileSync(join(dir, 'curl'), `#!/bin/sh
for a in "$@"; do url="$a"; done
case "$url" in
  */salud) exit 0 ;;
  */acceso/estado) cat "${join(dir, 'estado.json')}" ;;
  *) exit 22 ;;
esac
`);
  writeFileSync(join(dir, 'sleep'), '#!/bin/sh\nexit 0\n');
  for (const f of ['docker', 'curl', 'sleep']) chmodSync(join(dir, f), 0o755);
  return {
    dir,
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, FORJA_URL: 'http://localhost:8710' },
    llamadas: () => (existsSync(registro) ? readFileSync(registro, 'utf8').trim().split('\n') : []),
    limpiar: () => rmSync(dir, { recursive: true, force: true }),
  };
}

function correr(e, script, args = []) {
  return spawnSync('sh', [join(RAIZ, 'scripts', script), ...args], { env: e.env, encoding: 'utf8', input: '' });
}

// Terminal real (pty) con script(1): solo para el camino que exige `[ -t 0 ] && [ -t 1 ]`.
function correrConTerminal(e, orden) {
  return spawnSync('script', ['-qec', orden, '/dev/null'], { env: e.env, encoding: 'utf8', input: '', cwd: RAIZ });
}

test('configurar.sh: configurada -> lo dice, sin leer el registro ni mostrar un codigo', () => {
  const e = entorno({ estado: CONFIGURADA, logs: [linea('AAAAA-AAAAA')] });
  try {
    const r = correr(e, 'configurar.sh');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Forja ya está configurada\. Inicia sesión con tu clave en http:\/\/localhost:8710/);
    assert.ok(!/#configurar=|AAAAA/.test(r.stdout + r.stderr));
    assert.deepEqual(e.llamadas(), []);
  } finally { e.limpiar(); }
});

test('configurar.sh: sin configurar -> el enlace de la ULTIMA linea', () => {
  const e = entorno({ logs: [linea('AAAAA-AAAAA'), 'forja  | INFO: otra cosa', linea('BBBBB-CCCCC')] });
  try {
    const r = correr(e, 'configurar.sh');
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.stdout.includes('http://localhost:8710/#configurar=BBBBB-CCCCC'));
    assert.ok(!r.stdout.includes('AAAAA'));
    assert.deepEqual(e.llamadas(), ['compose logs --no-color forja']);
  } finally { e.limpiar(); }
});

test('configurar.sh: ultima linea sin codigo (tras restablecer) o configurada despues -> pide un codigo nuevo', () => {
  for (const logs of [[linea('AAAAA-AAAAA'), LINEA_SIN_CODIGO], [linea('AAAAA-AAAAA'), CONFIGURADA_LOG], []]) {
    const e = entorno({ logs });
    try {
      const r = correr(e, 'configurar.sh');
      assert.equal(r.status, 1);
      assert.match(r.stderr, /sh scripts\/clave\.sh codigo/);
      assert.ok(!/#configurar=|AAAAA/.test(r.stdout + r.stderr));
      assert.deepEqual(e.llamadas(), ['compose logs --no-color forja']);
    } finally { e.limpiar(); }
  }
});

test('configurar.sh con terminal y sin codigo vigente -> scripts/clave.sh codigo', () => {
  const e = entorno({ logs: [LINEA_SIN_CODIGO] });
  try {
    const r = correrConTerminal(e, `sh ${join(RAIZ, 'scripts', 'configurar.sh')}`);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(e.llamadas(), [
      'compose logs --no-color forja',
      'compose exec --user 1000:1000 forja python -m clave codigo',
    ]);
  } finally { e.limpiar(); }
});

test('clave.sh sin terminal -> se niega y nunca llama a docker', () => {
  for (const args of [[], ['restablecer'], ['codigo']]) {
    const e = entorno();
    try {
      const r = correr(e, 'clave.sh', args);
      assert.equal(r.status, 1);
      assert.match(r.stderr, /terminal real/);
      assert.deepEqual(e.llamadas(), []);
    } finally { e.limpiar(); }
  }
});

test('clave.sh con una orden desconocida -> uso, exit 2, sin docker', () => {
  const e = entorno();
  try {
    const r = correr(e, 'clave.sh', ['borrar']);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /Uso: sh scripts\/clave\.sh/);
    assert.deepEqual(e.llamadas(), []);
  } finally { e.limpiar(); }
});

test('clave.sh con terminal -> docker compose exec como 1000:1000', () => {
  for (const [args, orden] of [['', 'restablecer'], [' codigo', 'codigo']]) {
    const e = entorno();
    try {
      const r = correrConTerminal(e, `sh ${join(RAIZ, 'scripts', 'clave.sh')}${args}`);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.deepEqual(e.llamadas(), [`compose exec --user 1000:1000 forja python -m clave ${orden}`]);
    } finally { e.limpiar(); }
  }
});

test('los scripts de acceso nunca usan set -x', () => {
  for (const f of ['clave.sh', 'configurar.sh']) {
    const texto = readFileSync(join(RAIZ, 'scripts', f), 'utf8');
    assert.match(texto, /^set -eu$/m, f);
    assert.ok(!/^\s*set -[a-z]*x/m.test(texto), f);
  }
});
