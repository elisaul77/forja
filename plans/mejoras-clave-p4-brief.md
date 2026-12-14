# Brief: KEY P4: «Acceso» screen (rotate the agent key, list and revoke browsers)

Refreshed 2026-12-14 against `main` `608f333` (working tree clean). Source plan: `plans/mejoras-clave-plan.md`
Phase 4 (lines 575-607), RF-24…RF-29 (lines 680-692), backend contract (lines 321-352). Case file:
`plans/mejoras-integrales-state.md`. P1 `f69b62a` (ADR 0040), P2 `986011a` `d8fe773` `b58d139` (ADR 0039) and
P3 `d910fca`..`15a606d` (ADR 0041) are merged, pushed and live. `graphify-out/` does not exist: targeted reads.

**Branch:** `phase-4-acceso` from `main`. **Operation:** feature. **Next free ADR:** `0042` (re-run
`ls docs/decisions` at start). Conventional Commits, CHANGELOG `[Unreleased]` entry per part.

**Split.**
- **Part A (backend + backend tests)** → implement-agent, model sonnet, size **M**.
- **Part B (screen, JS, CSS, web + e2e tests)** → Conductor's UI lane, after Part A is APPROVED, on the HTTP
  contract in §4. size **M**.

Owner invariants (override anything below).
- D-A: setup always needs the one-time code. **D-B: rotation needs an open browser session + explicit
  confirmation.** D-C: phone sign-in over plain 8710 allowed with a warning linking to 8711.
- Never read, print, copy or put on a command line the Forja key (`/run/secrets`, `forja_token`,
  `sesiones.json`, `configuracion.codigo` of the live install; no `docker exec … cat`, no `/proc`). Never remove
  auth. No agent ever sees the key: tests use throwaway keys in temp dirs, e2e uses the disposable backend.
- ADRs immutable: this phase is a new ADR 0042 that details 0039 (D-B) and 0041; it edits neither.
- Code/identifiers in English; user-facing text in Spanish. Docker-only. Tests only through `scripts/test.sh`,
  `scripts/test.sh web`, `scripts/test.sh rapida`, e2e through `sh scripts/e2e-ui.sh`. Never
  `docker exec forja python -m pytest`. Do not run `scripts/clave.sh` or `scripts/configurar.sh` against the live
  install, and do not rotate the live key (owner-only action, see §9).
- Every phase gets a security review (§8).

---

## 1. Facts (read from the code now, 2026-12-14)

### Session store: `app/sesiones.py` (314 lines) — what exists
- `AlmacenSesiones` (`sesiones.py:134`): `crear(nombre, origen)` `:205`, `buscar(token)` `:216` (no side effects),
  `usar(token)` `:221` (records use, daily cookie renewal flag), `revocar(id) -> bool` `:236`,
  `revocar_todas(excepto) -> int` `:246`, `listar()` `:256` (newest `ultimo_uso` first, expired filtered).
  Module accessor `almacen()` `:268`, test hook `usar_almacen(ruta)` `:276`.
- **Stored per session** (`_CAMPOS`, `:131`): `id` (`s_` + 16 hex), `huella` (sha256 of the cookie value, never the
  value), `nombre`, `origen`, `creada`, `ultimo_uso`, `renovada`. **No IP and no raw User-Agent are stored.** The
  `nombre` is derived from the UA at creation (`nombre_desde_agente` `:96`: «Firefox · Linux», «Chrome · Android»,
  else «Navegador»), or the client-supplied `nombre_dispositivo` cleaned and capped at 40 (`NOMBRE_MAX` `:46`,
  `limpiar_nombre` `:106`). `origen` is one of `configuracion`, `clave` (today) and `vinculo` (P5).
- `ultimo_uso` is written at most every 10 min (`ESCRITURA_USO_S` `:43`; `usar` `:231`): «last seen» has
  10-minute granularity. 90-day idle expiry (`INACTIVIDAD_S` `:42`), max 32 sessions (`:45`, oldest-used evicted in
  `_guardar` `:172-174`).
- Persistence: `ruta_por_defecto()` `:121` (`FORJA_SESIONES_FILE`, else `<dir of FORJA_SECRET_FILE>/sesiones.json`
  if that dir exists, else `FORJA_DATA_DIR/.sesiones.json`); atomic write 0600 (`_guardar` `:169-190`); reload on
  inode/mtime/size change (`:143-167`). Deleting the file closes every session without restart.
- **Missing in the store for P4: nothing.** List/revoke/revoke-all all exist and are tested in
  `tests/test_sesiones.py` (60 tests). No rename, no per-device metadata beyond the above (not needed).

### `/acceso/*` routes today: `app/acceso.py` (266 lines)
| Route | Credential / guards (file:line) |
|---|---|
| `GET /acceso/estado` `:108` | none; returns `{estado, clave_fija (fuente=="entorno"), sesion, dispositivo}`, no-store |
| `POST /acceso/sesion` `:124` | key in body; `solo_desde_forja`; acceso limiter |
| `POST /acceso/configurar` `:155` | setup code; `solo_desde_forja` |
| `DELETE /acceso/sesion` `:210` | cookie optional; `solo_desde_forja`; always 204 + clearing cookie |
| `GET /acceso/dispositivos` `:221` | `auth.requiere_token` (cookie strict OR `X-Forja-Token`); body fields `id,nombre,origen,creada,ultimo_uso,actual` (ISO-8601 UTC), never hashes |
| `DELETE /acceso/dispositivos/{id}` `:233` | `host_permitido` + `requiere_token`; 404 «Ese navegador ya no tiene sesión.»; clears the cookie if it is the caller's own session |
| `POST /acceso/dispositivos/cerrar-todas` `:248` | `host_permitido` + `requiere_sesion` (cookie only; key alone gives 401); body `{"incluida_esta": bool}`; 200 `{"cerradas": n}` |
| `POST /acceso/clave/rotar` | **does not exist** (P4) |
- Helpers to reuse: `_fijo(codigo, detalle, **cab)` `:57` (JSON error, always `no-store`), `_leer_json` `:69` (2 KB
  cap, declared and streamed), `_es_json` `:65`, `_huella_ip` `:61`, `_SIN_CACHE` `:48`, texts `TEXTO_400/415/
  SIN_CONFIGURAR/SIN_SESION` `:39-43`. Router registered `app/main.py:101`; `/acceso/*` produces no history steps
  (`_OrigenDelCambio` only records snapshot-bearing requests).
- Audit log lines go through `claves.registro` (`acceso.py:36`, `clave.py:117`): a handler to `sys.stderr`, so they
  DO reach `docker logs` (unlike plain `forja.*` `log.info`).

### Where the key lives and how P3 writes it: `app/auth.py`, `app/clave.py`
- Resolution order, read **on every call**, never cached: `auth.obtener_token()` `auth.py:69-79` = `SECRET_FILE`
  (`/run/secrets/forja_token`, module attr `:59`), then env `FORJA_TOKEN`, then legacy `TOKEN_FILE` `:58`, else
  `None`. `auth.fuente_clave()` `:82` = `"secreto"|"entorno"|"legado"|None` (never generates).
- P3 write path: `clave.publicar(valor)` `clave.py:324-341` writes a 0400 temp (`mkstemp` in the same dir, `fchmod`,
  `fsync`) and `os.link(temp, SECRET_FILE)`, which fails with `FileExistsError` if a key exists (never overwrites).
  Docstring line 329 already says «La rotacion (P4) lo reutiliza». `clave.configurar` `:344` holds `clave._lock`
  (`threading.RLock`, `:132`) around check+publish+session. **Rotation needs the opposite semantics (replace), so
  extract the temp-file step and finish with `os.replace`.**
- Not yet there: a `rotar()` function, a rotation limiter, `comando_quitar`. Existing and reusable:
  `claves.comando_registro(valor)` `:205`, `claves.url_mcp()` `:201` (from `FORJA_PUBLIC_URL`, default
  `http://localhost:8710`), `claves.validar_propia` `:319`, `claves._lock`, `claves._reloj` (monotonic, tests patch it).
- Secret dir is `/run/secrets` named volume `secretos` (0700 uid 1000, `docker-compose.yml:25-29`; entrypoint
  `app/entrypoint.sh:84-109` chowns/chmods and refuses symlinks). The uvicorn process (uid 1000) owns the dir, so
  `os.replace` over a 0400 file inside it works (directory permission decides, not file mode).
- **`FORJA_TOKEN` fixed → rotation impossible:** `fuente == "entorno"`. The secret file wins over the env var
  (`auth.py:73-78`), so `clave_fija` is true only when no secret file exists.

### Rate limiter and its buckets
- `app/limitador.py`: `Limitador` (per-IP bucket `POR_IP=10`, global `GLOBAL=60`, per 60 s; counts only DISTINCT
  wrong values; `espera(ip)`, `fallo(ip, valor) -> bool`). Instances in `auth.py:123-124`: `limitador_agente` (REST
  `X-Forja-Token` + `/mcp`) and `limitador_acceso` (key typed to open a session; setup code). A correct key is never
  throttled (`verificar_clave` compares first, `auth.py:136-157`).
- **No rotation bucket exists.** Plan: 5 per hour per session (+ a small global cap). Client IP is
  `request.client.host` (`auth.ip_de` `:160`): behind Caddy (8711) every client shares one IP, so per-IP buckets
  collapse. **The rotation limiter keys on session id, not IP, so it is unaffected.**

### Same-origin guard coverage: `app/origen.py`
- `origen.host_permitido` `:131` (Host allowlist only), `solo_desde_forja` `:136` (Host + `Sec-Fetch-Site`/`Origin`,
  open routes), `mismo_origen_estricto` `:141` (cookie path: no `Sec-Fetch-Site` → GET/HEAD pass, others need
  `Origin == Host`).
- The cookie path (`auth.sesion_de` `auth.py:173-201`) applies the strict check itself, so a route using
  `requiere_sesion` is already same-origin-strict for POST/DELETE (a same-site other-port page cannot ride the
  SameSite=Strict cookie: result is 401, not 403). Existing sibling: `cerrar-todas` uses `host_permitido` +
  `requiere_sesion`. **`POST /acceso/clave/rotar` follows the same pattern.**
- `solo_desde_forja` is pinned to an exact route set in `tests/test_mismo_origen.py:279-303`; the contract table
  `tests/test_rutas_contrato.py:23-153` pins every route line, including the `sesion` mark computed by
  `_requiere_sesion` (`:169-175`, matches the function name `requiere_sesion` only). **Both tests must be updated
  for any new route.**
- **W3 (open follow-up):** the guard's 403s are plain `HTTPException`s (`origen.py:128, 133, 138, 147`) with no
  `Cache-Control: no-store`; only `_fijo` errors carry it.

### MCP HTTP auth: does rotation take effect without restart? YES
- `mcp_server/http_app.py:84-105`: per request `auth.verificar_clave(header, ip, limitador_agente)`, which calls
  `obtener_token()` (re-reads the file). Headers only; the cookie is never a credential on `/mcp`. 401
  `{"detail":"token requerido"}` + `WWW-Authenticate: Bearer`; 429 for new wrong values.
- The MCP server's own loopback REST calls read the key per call (`mcp_server/client.py:68-75`
  `_headers_con_token()` → `auth.obtener_token()`; 26 call sites), so a tool call in flight during a rotation
  keeps working: each loopback request reads whichever key is current at that instant. MCP is stateless
  (`stateless_http=True`), so a connected client has no session to drop; its NEXT request carries the old header and
  gets 401. A stale agent repeating the same old key counts once in the limiter (dedup of identical values), so it
  cannot lock out the person sharing its IP (the Docker gateway).

### Error-log redaction: `app/errores_cliente.py`
- `_limpio` `:155-170` calls `auth.obtener_token()` **on every report** and replaces the exact current key first
  (`:162-164`), then generic patterns (`_REDACCIONES` `:127-133`, incl. `[A-Za-z0-9_-]{32,}`). So **a rotated key
  enters the redaction set automatically at the next report, no code change.** The old key leaves the exact set:
  a 43-char generated old key is still caught by the generic pattern; a custom 20-31 char old key is not. The old
  key is invalid after rotation, so this is accepted (minor, see §7).
- Known minor (follow-up from P3, stays): double-encoded or case-changed key leaks a suffix; client-side truncation
  may log a 20-31 char key prefix.

### Viewer entry points (context for Part B)
- Top bar: `app/web/index.html:35` `#fj-btn-perfil` (last button in `.fj-topbar__actions`, lines 23-36); wiring
  pattern `app/web/static/js/app.js:183-187` (`iniciarPanelPerfil({boton, dialogo, …})`); P3 already imports
  `iniciarConfiguracion` at `app.js:12`.
- `app/web/static/js/acceso.js` (319 lines) = P3's first-run dialog, with the reusable **show-once key block**
  (`pasoClave`, lines 232-275: masked `OCULTA`, «Mostrar/Ocultar», «Copiar clave», «Copiar comando», clipboard
  fallback text, command copied with a leading space, `terminar()` wipes variables and DOM) and exports
  `TEXTOS`, `conexionSinCifrar`, `enviarConfiguracion`. `app/web/static/js/auth.js` (viewer session state:
  `fetchAccessState`, `markSessionOpen`, `forgetSessionToken`, key dialog `askKey`). Dialog CSS: `.fj-dialogo*` in
  `app/web/static/css/forja-base.css:555+`.
- No UI uses `GET /acceso/dispositivos`, `DELETE /acceso/dispositivos/{id}` or `cerrar-todas` yet.
- e2e: `tests/e2e/acceso.e2e.mjs` (P3, 18 tests total in the e2e suite) runs against the DISPOSABLE UNCONFIGURED
  backend (`scripts/e2e-ui.sh:76-90`, `FORJA_SECRET_FILE=/work/secretos/forja_token`, served as `localhost` while the
  main one is `127.0.0.1` so cookies do not collide) and the main e2e backend is **configured through `FORJA_TOKEN`
  (`clave_fija` true → rotation 409)**. `tests/e2e/cdp.mjs` exposes only `abrirPagina` (one page; no second browser
  context).

---

## 2. Reuse check (feature)

| Need | Already provided | P4 only needs |
|---|---|---|
| Session list / revoke one / revoke all | store API + 3 routes (P2), tested | **Expose in UI.** No backend change except possibly `no-store` on guard 403s (W3) |
| «Current device» marker, own-session revoke clears cookie | `actual` in the list; `acceso.py:243-244` | UI wording |
| Key publish (0400, atomic, same dir) | `clave.publicar` | Add a replace variant sharing the temp-file step |
| Mutual exclusion | `clave._lock` | Reuse |
| Registration command + MCP URL | `claves.comando_registro`, `url_mcp` | Add `comando_quitar` constant |
| JSON body, 2 KB cap, fixed no-store errors | `_leer_json`, `_fijo` | Reuse |
| Cookie-only guard with strict origin | `auth.requiere_sesion` | One thin variant that answers 403 for key-only (RF-27) |
| Redaction of the new key | `errores_cliente._limpio` reads key per call | None |
| `/mcp` and loopback pick up the new key without restart | per-request file read | None (prove with tests) |
| Show-once key block, copy, wipe | `acceso.js` `pasoClave` | Extract/reuse for the rotate result |
| Origin guard, host allowlist | ADR 0040 | New route only needs `host_permitido` + session |
Libraries: no new dependency (stdlib `os.replace`, `secrets`, `collections.deque`).

---

## 3. Requirements (EARS, Spanish, continue the key plan numbering)

RF-24…RF-29 are kept verbatim from the approved plan (they are the acceptance oracle). RF-31…RF-38 are new,
refining them. **RF-30 is reserved by the plan for P5 (QR pairing); do not use it.**

- **RF-24** Cuando la persona rota la clave desde el visor con una sesión abierta y confirma, el sistema deberá
  crear una clave nueva, mostrarla una vez con el comando de registro y rechazar la anterior desde ese momento.
- **RF-25** Cuando se rota la clave, el sistema deberá mantener abiertas las sesiones de los navegadores.
- **RF-26** Cuando la persona cierra la sesión de un navegador o de todos, el sistema deberá rechazar esas sesiones
  desde ese momento sin cambiar la clave del agente.
- **RF-27** Si la rotación llega solo con `X-Forja-Token`, entonces el sistema deberá rechazarla con 403.
- **RF-28** Donde `FORJA_TOKEN` fija la clave, el sistema deberá negarse a rotarla con 409 y explicar dónde se
  cambia.
- **RF-29** (transversal) El sistema no deberá escribir la clave ni el valor de una sesión en registros, URL, pasos
  del historial, informes de error del navegador, respuestas `GET` o MCP, ni archivos fuera del volumen de secretos.
- **RF-31** Cuando la rotación se acepta, el sistema deberá sustituir el archivo de la clave de forma atómica, de
  modo que ninguna petición vea una clave vacía o a medias, y la clave anterior deje de valer antes de que se envíe
  la respuesta.
- **RF-32** Si se piden más de 5 rotaciones por hora desde la misma sesión (o más de 10 en total), entonces el
  sistema deberá responder 429 con `Retry-After` sin cambiar la clave.
- **RF-33** Si dos rotaciones llegan a la vez, entonces el sistema deberá ejecutarlas una detrás de otra; la última
  clave creada es la vigente y cada respuesta contiene la clave que ella creó.
- **RF-34** Si la rotación no confirma (`confirmar` distinto de `true`), entonces el sistema deberá responder 400
  «Confirma la rotación.» sin cambiar nada.
- **RF-35** Si falla la escritura de la clave nueva, entonces el sistema deberá responder 500 con un texto fijo y
  conservar la clave anterior.
- **RF-36** El sistema deberá responder con `Cache-Control: no-store` y `Pragma: no-cache` a todas las rutas
  `/acceso/*`, incluidos los rechazos por origen o equipo (cierra W3).
- **RF-37** Cuando la persona consulta los navegadores con sesión, el sistema deberá devolver de cada uno solo
  `id`, nombre, origen, fecha de apertura, último uso y si es el actual, nunca la IP, el agente de usuario ni la
  huella.
- **RF-38** Cuando se rota o se cierra una sesión, el sistema deberá escribir una línea de registro con el id del
  dispositivo y sin la clave (`[acceso] clave rotada (dispositivo s_…)`).

### Edge cases (decided; the first four are the approved plan, the rest are proposals)
1. **Rotation keeps browser sessions open** (RF-25, approved plan, "no grace period" assumption). The sessions are
   separate credentials from the key. If the owner rotates because a browser may be compromised, they also use
   «Cerrar las demás sesiones». The UI offers that link right after the rotation result.
2. **Revoking your own session** → 204 + clearing cookie (exists); the page next shows the login state. UI confirms
   first and says what happens.
3. **Revoking the last session** is allowed (no backend block). The UI warns: if the key is not saved, the only way
   back is `sh scripts/clave.sh restablecer` (terminal). Same warning for «Cerrar todas, incluida esta».
4. **Revoke an already-gone id** → 404 «Ese navegador ya no tiene sesión.» (exists). The UI refreshes the list.
5. **Concurrent rotation** (two tabs, or two browsers): serialised by `clave._lock`; last wins; the first tab's key
   is already dead. Accepted: both are the owner; the per-session/global limits bound it. The result screen tells
   «Si ves esto en dos pestañas, vale la última».
6. **Rotation while an MCP client is connected**: its next call gets 401 and the person runs the shown remove + add
   commands; in-flight loopback calls are unaffected (§1). Stale-agent repeats do not exhaust the limiter.
7. **Session metadata privacy:** exposed fields are those of RF-37. «Último uso» has 10-minute granularity and is
   shown as relative time («hace 5 min», «hoy», date) not a precise clock. The cookie value and hash never leave
   the server.
8. **Rotation with a legacy-only key (`fuente == "legado"`)**: publish the new key in `SECRET_FILE` (which has
   priority) and best-effort delete `TOKEN_FILE`. If neither can be written → 500 and nothing changes.
9. **Not configured** (`fuente is None`) → 409 `TEXTO_SIN_CONFIGURAR` (cannot happen with a valid session unless
   the key was deleted by hand; handle it, do not crash).
10. **Session store unreadable** (`sesiones.json` corrupt: fails closed) → no session → 401; recovery is the
    terminal reset.

### Non-goals
- P5 QR pairing (`/acceso/vincular*`, `origen: "vinculo"` appears only after P5; the list already tolerates it).
- P6 CSP.
- Renaming devices, per-device permissions, IP/geo display, email/notification on rotation, key history.
- Optional "revoke other sessions on rotate" flag (rejected, §6 OQ-3).
- Changing the cookie name (F-cookie), client-IP behind Caddy (§7).

---

## 4. HTTP contract between Part A and Part B

All bodies JSON; every `detail` text is Spanish and fixed (never echoes input). **Every response under
`/acceso/*`, success or error, carries `Cache-Control: no-store` and `Pragma: no-cache`.** Same-origin rules: the
cookie path accepts only strict same-origin POST/DELETE (`Sec-Fetch-Site: same-origin`, or `Origin` equal to `Host`
when that header is absent); any other cookie request gets 401 (cookie not accepted), a bad `Host` gets 403.

### 4.1 New: `POST /acceso/clave/rotar`
- **Credential:** browser session cookie ONLY. Guards: `origen.host_permitido`, a cookie-only dependency (§5 step 4),
  JSON, ≤2 KB, rotation limiter.
- **Request:** `Content-Type: application/json`, body `{"confirmar": true}` (any other key ignored; value must be the
  JSON boolean `true`).
- **200:**
  ```json
  {"clave": "<43-char url-safe>",
   "comando_registro": "claude mcp add --transport http forja-http <url_mcp> --header \"X-Forja-Token: <clave>\"",
   "comando_quitar": "claude mcp remove forja-http",
   "url_mcp": "<FORJA_PUBLIC_URL>/mcp"}
  ```
  No `Set-Cookie` change (the browser session stays). Key is generated with `secrets.token_urlsafe(32)`. The viewer
  prepends the leading space to the commands when copying (as P3 does).
- **Errors** (status → `detail`):

  | Status | `detail` | When |
  |---|---|---|
  | 400 | «Solicitud no válida.» | JSON broken, >2 KB, not an object |
  | 400 | «Confirma la rotación.» | `confirmar` missing or not exactly `true` |
  | 401 | «token requerido» | no valid session and no `X-Forja-Token` header (+ clearing `Set-Cookie` when the cookie is unknown) |
  | 403 | «La clave solo se rota desde el visor, con una sesión abierta.» | no valid session but an `X-Forja-Token` header is present (value not evaluated, limiter not charged) |
  | 403 | host text from ADR 0040 | bad `Host` |
  | 409 | «La clave la fija FORJA_TOKEN en la configuración del contenedor; cámbiala allí.» | `fuente_clave() == "entorno"` |
  | 409 | «Forja aún no está configurada.» | `fuente_clave() is None` |
  | 415 | «Envía los datos como JSON.» | not `application/json` |
  | 429 | «Demasiados intentos. Espera {n} segundos.» + `Retry-After` | rotation limiter |
  | 500 | «No se pudo guardar la clave nueva. La clave anterior sigue valiendo.» | write failure, nothing changed |

  Check order: dependencies (Host, session/403/401) → 415 → body 400 → confirm 400 → 409 (sin configurar, clave
  fija) → 429 → rotate. Only an EXECUTED rotation charges the limiter.

### 4.2 Existing routes P4 consumes (no change in behaviour)
| Call | Success | Notes for the UI |
|---|---|---|
| `GET /acceso/estado` | 200 `{estado, clave_fija, sesion, dispositivo}` | `clave_fija:true` → disable «Rotar» and explain; `sesion:false` → no Acceso management, offer sign-in |
| `GET /acceso/dispositivos` | 200 `{"dispositivos":[{id,nombre,origen:"configuracion"\|"clave"\|"vinculo",creada,ultimo_uso,actual}]}` ISO-8601 UTC | 401 «token requerido» when not signed in |
| `DELETE /acceso/dispositivos/{id}` | 204 (+clearing cookie if it is the caller's own session) | 404 «Ese navegador ya no tiene sesión.»; id not matching `s_[0-9a-f]{16}` → same 404 |
| `POST /acceso/dispositivos/cerrar-todas` body `{"incluida_esta": bool}` | 200 `{"cerradas": n}` (+clearing cookie when `incluida_esta`) | 400/415/401 as P2 |
| `DELETE /acceso/sesion` | 204 always + clearing cookie | «Cerrar sesión aquí» alternative |

### 4.3 Viewer-side rules (for Part B)
- After any 401 on these calls: `forgetSessionToken()` + refresh `GET /acceso/estado` once (as P3 does).
- The rotate response is read once into a closure variable and wiped on dismissal (same discipline as `acceso.js`).

---

## 5. PART A: Backend (implement-agent, sonnet, size M)

**Scope:** `app/clave.py`, `app/acceso.py`, `app/auth.py`, `app/origen.py` + backend tests + ADR + CHANGELOG. UI
files out of scope.

### Files (verified with `ls` 2026-12-14)
- `app/clave.py` ✓exists — `rotar()`, rotation limiter, `comando_quitar()`, shared temp writer.
- `app/acceso.py` ✓exists — `POST /acceso/clave/rotar`; docstring route list; `log` line.
- `app/auth.py` ✓exists — cookie-only dependency that answers 403 on key-only (see step 4).
- `app/origen.py` ✓exists — `no-store` on the guard's 403 (RF-36, W3).
- `tests/test_acceso_ajustes.py` ⊕create — all P4 backend tests.
- `tests/test_rutas_contrato.py` ✓exists — add the route row; extend `_requiere_sesion` if a new dependency name is used.
- `tests/test_mismo_origen.py` ✓exists — `esperadas` set unchanged (the new route does not use `solo_desde_forja`); add a no-store assertion if cheap.
- `docs/decisions/0042-rotacion-clave-y-dispositivos.md` ⊕create (check the number again).
- `docs/wiki/decisiones.md` ✓exists — link to the ADR (`tests/web/wiki.test.mjs:406-409` requires it).
- `CHANGELOG.md` ✓exists — `### Added` entry under `[Unreleased]`.

### Steps
1. **Branch + baseline.** `git switch -c phase-4-acceso`. Run `scripts/test.sh rapida` once for a green baseline
   before editing. Write the failing tests of steps 2-6 first (see Acceptance), run them, see them fail.
2. **`clave.py` shared writer.** Extract from `publicar` (`:324`) a helper `_escribir_temporal(valor) -> Path`
   (mkstemp in `auth.SECRET_FILE.parent`, `fchmod 0o400`, write ASCII, `flush`, `fsync`; caller owns cleanup).
   `publicar` keeps `os.link` semantics unchanged (P3 tests must stay green).
3. **`clave.rotar(solicitante_id) -> str` and errors.** Under `clave._lock`:
   `fuente = auth.fuente_clave()`; `"entorno"` → raise `ClaveFija`; `None` → raise `SinConfigurar`; limiter check
   (step 3b) → raise `DemasiadasRotaciones(espera)`; `valor = secrets.token_urlsafe(32)`; temp file; `os.replace(temp,
   auth.SECRET_FILE)` (clean the temp on any error and raise `ErrorDeEscritura` with the old key untouched); if
   `fuente == "legado"` best-effort `auth.TOKEN_FILE.unlink(missing_ok=True)` (never raise); charge the limiter only
   now; return `valor`. Never log, print or put the key in an exception message.
   - **3b. Limiter:** an in-memory sliding window class in `clave.py` (stdlib `collections.deque` of
     `_reloj()` timestamps): 5 per 3600 s per session id (`dict` capped at 64 ids, as many as `MAX_SESIONES`×2) and 10
     per 3600 s global. `espera` in whole seconds ≥ 1. Test hook `reiniciar()` must also clear it (extend
     `clave.reiniciar` `:135`).
4. **Cookie-only dependency answering 403 for key-only (RF-27).** In `auth.py` add `requiere_sesion_visor(request)`
   : call `sesion_de(request)`; if a session → return it; if none and the request has a non-empty `X-Forja-Token`
   header → `HTTPException(403, "La clave solo se rota desde el visor, con una sesión abierta.")` (value not
   evaluated, limiter not touched); else same 401 + clearing cookie as `requiere_sesion`. Do **not** change
   `requiere_sesion` (its «key alone gives 401» behaviour is documented and tested for `cerrar-todas`).
5. **Route** in `acceso.py` (after `cerrar_todas`):
   `@router.post("/acceso/clave/rotar", dependencies=[Depends(origen.host_permitido)])`
   `async def rotar_clave(request, sesion: dict = Depends(auth.requiere_sesion_visor)) -> Response`, following §4.1's
   check order. Run `claves.rotar` via `run_in_threadpool`; map `ClaveFija` → 409 text, `SinConfigurar` → 409,
   `DemasiadasRotaciones` → 429 with `Retry-After`, `ErrorDeEscritura` → 500 (fixed text, `log.error` with only the
   exception class name). Success → `log.info("[acceso] clave rotada (dispositivo %s)", sesion["id"])` and the §4.1
   body via `_fijo`-style `JSONResponse(..., headers=_SIN_CACHE)`. Add `claves.comando_quitar()` returning
   `"claude mcp remove forja-http"`.
6. **no-store on guard 403s (RF-36).** In `origen.py` the four `HTTPException(403, …)` get
   `headers={"Cache-Control": "no-store", "Pragma": "no-cache"}`. Check `tests/test_mismo_origen.py` for header
   equality assertions and update only if they exist. (Applies to every route using the guards; harmless.)
7. **Contract tests.** Add `"POST /acceso/clave/rotar sesion origen:host_permitido"` to `TABLA` in
   `tests/test_rutas_contrato.py`; extend `_requiere_sesion` to also match `requiere_sesion_visor`. Confirm
   `test_tabla_con_el_guarda` set in `test_mismo_origen.py` does not change.
8. **ADR 0042** (Spanish, same front-matter as 0041): decisions = D-B detail (session + `confirmar`, no key needed),
   replace semantics, 403 vs 401, limits 5/h and 10/h, rotation keeps sessions, `clave_fija` 409, last-wins on
   concurrency, 10-min `ultimo_uso` granularity, no-store on guard 403s, residual risks of §8. Link in
   `docs/wiki/decisiones.md`.
9. **CHANGELOG** + commit(s) `feat(acceso): rotar la clave desde el visor (ADR 0042)`; the Conductor adds the UI
   commit later on the same branch.

### Acceptance criteria and proving commands
All run through `scripts/test.sh` (hermetic). Tests live in `tests/test_acceso_ajustes.py` unless noted. They use
tmp dirs: `monkeypatch.delenv("FORJA_TOKEN")`, `monkeypatch.setattr(auth, "SECRET_FILE", tmp_path/"secretos"/
"forja_token")`, `auth.TOKEN_FILE` to a tmp path, `sesiones.usar_almacen(tmp_path/"sesiones.json")`,
`auth.limitador_*.reiniciar()`, `claves.reiniciar()`, key pre-written with a throwaway value. **Never write the
conftest `SECRET_FILE`** (it would shadow `FORJA_TOKEN` for every later test in the worker).

| # | Criterion (RF) | Proof |
|---|---|---|
| A1 | RF-24/31: session + `{"confirmar":true}` → 200, body has the 4 fields, `clave` matches `[A-Za-z0-9_-]{43}`, `comando_registro` contains `forja-http`, `url_mcp` and the new key, file mode 0400, new key ≠ old | `scripts/test.sh test_acceso_ajustes.py -k rotar_ok` |
| A2 | RF-24: right after the 200, `X-Forja-Token: <old>` on a key route (e.g. `GET /acceso/dispositivos`) and on `POST /mcp` → 401; `<new>` → not 401 (`/mcp` needs `with TestClient(app)` for the lifespan; reuse `tests/test_sesiones.py:456` pattern) | `scripts/test.sh test_acceso_ajustes.py -k rotada_al_instante` |
| A3 | RF-25: sessions opened before the rotation (cookie A and cookie B) both still list/authorise afterwards | `-k rotar_mantiene_sesiones` |
| A4 | RF-26: `DELETE /acceso/dispositivos/{id}` and `cerrar-todas` leave the key file byte-identical (compare mtime/inode/size, never read content into output) and the revoked cookie gets 401 on the next call | `-k revocar_no_toca_la_clave` |
| A5 | RF-27: no cookie + valid `X-Forja-Token` → 403 + exact text, key unchanged; no credential at all → 401 «token requerido»; wrong `X-Forja-Token` → 403 and the agent limiter is NOT charged | `-k rotar_solo_con_clave_403` |
| A6 | Strict origin: cookie + `Sec-Fetch-Site: same-site`/`cross-site` or foreign `Origin` → 401 (cookie rejected), key unchanged; bad `Host` → 403 | `-k rotar_origen` |
| A7 | RF-28: with `FORJA_TOKEN` set and no secret file → 409 exact text, `fuente` unchanged, `/acceso/estado` has `clave_fija:true` | `-k rotar_clave_fija` |
| A8 | Not configured (no source) → 409 `Forja aún no está configurada.`; legacy-only key → rotated into `SECRET_FILE` and `TOKEN_FILE` removed | `-k rotar_sin_configurar -k rotar_legado` (two runs or one `-k "a or b"`) |
| A9 | RF-34: body `{}`, `{"confirmar":"true"}`, `{"confirmar":1}`, `false` → 400 «Confirma la rotación.»; non-JSON → 415; >2 KB → 400; none changes the key | `-k rotar_confirmacion` |
| A10 | RF-32: 5 rotations from one session pass, the 6th → 429 + `Retry-After`; a second session gets its own 5; the 11th global → 429; with `claves._reloj` advanced 3600 s it works again; a 400/409 never charges | `-k rotar_limite` |
| A11 | RF-33: N threads rotate simultaneously → all 200 (within limits, raise the cap through the hook) or ordered 429, exactly one key remains in the file and it equals the key of one response; no empty/partial read observed by a reader thread looping `auth.obtener_token()` | `-k rotar_concurrente` |
| A12 | RF-35: monkeypatch `os.replace` to raise → 500 exact text, old key still valid, no temp file left in the dir | `-k rotar_falla_de_escritura` |
| A13 | RF-29/38: capture `caplog`/`capsys` across a rotation: the new and old keys and the cookie values appear nowhere; the `[acceso] clave rotada (dispositivo s_…)` line is present and goes to stderr; the response is `no-store`; an `errores_cliente` report containing the NEW key is redacted and one containing the old 43-char key is still redacted by the generic pattern; no history step created | `-k rotar_sin_fugas` |
| A14 | RF-36: every status of §4.1 and of the guard 403s has `Cache-Control: no-store` and `Pragma: no-cache` | `-k no_store` |
| A15 | RF-37: `GET /acceso/dispositivos` items have exactly the keys `id,nombre,origen,creada,ultimo_uso,actual`; no `huella`/`ip`/`agente` substring in the raw body | `-k lista_sin_datos_personales` |
| A16 | Route tables: contract and guard tests green with the new route | `scripts/test.sh test_rutas_contrato.py test_mismo_origen.py` |
| A17 | No regressions in P2/P3 | `scripts/test.sh test_sesiones.py test_configuracion.py test_clave_cli.py test_auth.py` |

### Verifiers
- **Inner loop (≈1-2 min incl. the compose build the script performs):**
  `scripts/test.sh test_acceso_ajustes.py test_rutas_contrato.py test_mismo_origen.py test_sesiones.py`
  Expected: all pass, 0 failures.
- **Phase exit (backend):** `scripts/test.sh` (full hermetic suite, ≈10 min, last known 1785+57 passed, 1 skipped;
  expect that plus the new tests) and `scripts/test.sh rapida` (≈76 s, selects only, never converts failures).
- Phase exit also needs the Part B checks (§6) before the phase review.

---

## 6. PART B: UI (Conductor's UI lane, size M; starts after Part A is approved)

### Files
- `app/web/index.html` ✓exists — `#fj-btn-acceso` after `#fj-btn-perfil` (line 35) and a `<dialog>` host if the
  module does not build it.
- `app/web/static/js/acceso-ajustes.js` ⊕create — the «Acceso» panel (list, revoke, rotate). New module, so
  `acceso.js` (first-run) stays under its size and risk; share the show-once block by exporting it from `acceso.js`
  (✓exists) and importing it. All modules use the single `?v=20261208` URL (`tests/web/modulo-una-url.test.mjs`).
- `app/web/static/js/app.js` ✓exists — wire the button next to `iniciarPanelPerfil` (`:183`).
- `app/web/static/js/auth.js` ✓exists — only if a helper is needed (e.g. `forgetSessionToken` on 401).
- `app/web/static/css/forja-base.css` ✓exists — panel styles (reuse `.fj-dialogo*`, `.fj-configurar__*` blocks).
- `tests/web/acceso-ajustes.test.mjs` ⊕create; `tests/web/acceso.test.mjs` ✓exists (keep green).
- `tests/e2e/acceso.e2e.mjs` ✓exists — extend IN THE SAME FILE (node runs test files in parallel; the P4 steps
  depend on the P3 state of the unconfigured backend, so they must run sequentially after P3-3).
- `scripts/e2e-ui.sh` ✓exists — only if a second session needs plumbing; prefer none (see demo).
- `tests/e2e/cdp.mjs` ✓exists — only if a second browser context is chosen (not recommended).

### Screens and states
**Entry:** top-bar button «Acceso» (`aria-haspopup="dialog"`), visible always. Opens a modal dialog «Acceso a
Forja» with two sections. It first calls `GET /acceso/estado`.

States of the dialog:
1. **Cargando** — «Cargando…».
2. **Sin sesión** (`sesion:false`, `estado:configurada`): text «Este navegador no tiene sesión abierta. Escribe la
   clave para gestionar el acceso.» + button «Entrar con la clave» (opens the existing key dialog; on success
   reloads the panel).
3. **Sin configurar** (`estado:sin_configurar`): «Forja aún no está configurada. Abre el enlace de configuración que
   da scripts/configurar.sh.» + «Cerrar».
4. **Gestión** (session open), sections:
   - **Clave del asistente** — «La clave conecta a tu asistente (Claude Code) con Forja. Los navegadores entran con
     su propia sesión: rotar la clave no los cierra.» + button «Rotar la clave…». With `clave_fija:true`: button
     disabled and note «La clave la fija FORJA_TOKEN en la configuración del contenedor; cámbiala allí y reinicia
     Forja.»
   - **Navegadores con sesión** — list newest first: name, «Este navegador» badge when `actual`, origin label
     («Primer arranque» / «Clave» / «Vínculo»), «Abierta el {fecha}», «Último uso {relativo}», button «Cerrar sesión»
     (own row: «Cerrar esta sesión»). Footer buttons «Cerrar las demás sesiones» (disabled when only one) and
     «Cerrar todas, incluida esta». Empty/error: «No se pudo cargar la lista. Reintentar».
   - Aviso when `conexionSinCifrar(location)`: reuse `TEXTOS.sinCifrar` wording (D-C) with link to the 8711 origin.
5. **Confirmar cierre** (inline or small dialog): «¿Cerrar la sesión de «{nombre}»? Ese navegador tendrá que volver
   a escribir la clave.» [«Cancelar» / «Cerrar sesión»]. For own/last/all-including-this add: «Es tu sesión actual.
   Si no tienes la clave guardada, solo podrás recuperar el acceso con «sh scripts/clave.sh restablecer» en el
   equipo de Forja.» After closing own session: close panel, show the login state.
6. **Confirmar rotación:** title «¿Rotar la clave?»; text «Se crea una clave nueva y la actual deja de valer al
   instante. Tu asistente dejará de conectar hasta que lo registres de nuevo con el comando que verás. Los
   navegadores con sesión seguirán abiertos.» [«Cancelar» / «Rotar la clave»]. Button text during request
   «Rotando…». The request sends `{"confirmar": true}` only after this explicit click.
7. **Resultado (una sola vez)** — reuse the P3 show-once block: title «Guarda tu clave nueva», intro «Forja no la
   vuelve a mostrar. La anterior ya no vale.» Masked by default, «Mostrar/Ocultar», «Copiar clave», then **two
   commands**: «1. Quita el registro anterior» (`comando_quitar`) and «2. Registra la clave nueva»
   (`comando_registro`), each with «Copiar comando» (leading space prepended), the help line (shell history,
   `url_mcp`), plus «Si has abierto esta pantalla en dos pestañas, vale la última clave.» Footer: «Ya la guardé»
   (wipes the variable and the DOM, returns to the list) and a secondary link «Cerrar las demás sesiones» (the
   rotation leaves them open). Esc must NOT dismiss without confirming while the key is on screen (as P3: cancel
   prevented).
8. **Errores** (in-panel, `role="alert"`, server `detail` text as received, never the key): 429 «Demasiados
   intentos. Espera {n} segundos.»; 409 clave fija text; 403 «La clave solo se rota desde el visor, con una sesión
   abierta.»; 401 → sign-in state; network «No se pudo conectar con Forja. Comprueba que esté en marcha y vuelve a
   intentarlo.»; 500 detail text.

Accessibility: dialog labelled by its title, focus to the first actionable element, destructive buttons not the
default focus, `aria-live="polite"` for list refreshes, keyboard operable. Render every server string with
`textContent` (device names are user-controlled).

### Web tests (`scripts/test.sh web tests/web/acceso-ajustes.test.mjs`, ≈10-20 s)
Fake `fetch`/DOM (pattern of `tests/web/acceso.test.mjs`): renders every state above with the exact Spanish
strings; rotate sends exactly one POST with `{"confirmar":true}` and only after the confirm click; the key and the
two commands are masked until «Mostrar», copy adds a leading space, «Ya la guardé» leaves no key in the DOM, in any
module variable reachable from exports, in `sessionStorage`/`localStorage`; Esc does not close the result screen;
`clave_fija` disables the button; 401/403/409/429/500/network mapping; revoke own session clears viewer state;
list uses `textContent` (a name like `<img onerror>` renders as text); no `X-Forja-Token` is ever sent
(`grep -rn "X-Forja-Token" app/web/static/js` still returns only the redaction comment and the command text
templates). Full UI run: `scripts/test.sh web` (366 tests today; expect 366 + new).

### e2e demo (`sh scripts/e2e-ui.sh`, ≈3-4 min; add steps to `tests/e2e/acceso.e2e.mjs` after P3-3, same backend)
The unconfigured disposable backend becomes configured by P3's steps (key generated, session `configuracion`,
`clave` still in the P3 test closure). Add:
1. **P4-1 panel:** click «Acceso» → panel shows 1 browser with «Este navegador» and the rotate button enabled.
2. **P4-2 second browser without a second Chrome context:** from Node `fetch` (no `Sec-Fetch-Site`/`Origin` →
   the open route allows it) `POST /acceso/sesion {clave}` → capture its `Set-Cookie` value in a variable (never
   printed). Reopen/refresh the panel → the list shows 2 rows.
3. **P4-3 revoke the other:** click «Cerrar sesión» on the other row → confirm → list shows 1 row; Node `fetch`
   `GET /acceso/dispositivos` with the captured cookie → 401; the Chrome tab is still signed in.
4. **P4-4 rotate:** «Rotar la clave…» → confirm → result screen; read the new key through «Mostrar» into a test
   variable; assert 43 url-safe chars and ≠ the old one; `POST /mcp` initialize with the OLD key → 401, with the
   NEW key → 200 (constants `ACCEPT`/`INIT` exist in the file); the page still has a session (`GET /acceso/estado`
   `sesion:true`) and the other browser (if re-created) still works (RF-25).
5. **P4-5 dismissal:** «Ya la guardé» → DOM and storage contain neither key; panel still works.
6. **P4-6 main backend (`clave_fija`):** on `E2E_BASE` (configured via `FORJA_TOKEN`) open «Acceso» → rotate button
   disabled with the FORJA_TOKEN text, and `POST /acceso/clave/rotar` through the page returns 409.
7. Optional captures with `E2E_CAPTURAS=<dir>` of: panel with list, confirm rotation, result screen.
Assertion messages must never interpolate keys, cookies or codes (graph warning in the key plan).

### Blind spots (what only a screenshot or the owner can observe)
- Visual layout/contrast/mobile width of the panel, long device names, relative-time wording: screenshot via
  `E2E_CAPTURAS` or Flatpak Chrome, owner sign-off.
- A real second device (phone) listed and revoked over the LAN: only the owner can do it; the e2e uses Node-created
  sessions.
- A real Claude Code client being re-registered with the shown commands, including the `claude mcp remove` +
  `add` behaviour when `forja-http` already exists (still NOT_VERIFIED from the key plan): owner-run.
- Clipboard behaviour (Chrome headless denies it; Firefox/Safari differences): unit-tested with a stub only.
- Shell-history rule for the leading space (`HISTCONTROL`): user shell dependent.
- Rotating the LIVE key is an owner action (§9); no agent does it.

---

## 7. Open questions (OQ-n)

| # | Question | Recommended default | Owner? |
|---|---|---|---|
| OQ-1 | Does rotation also close the other browser sessions? | **No** (approved plan RF-25: sessions are independent of the key). The result screen offers «Cerrar las demás sesiones» as one click. | no (already approved in the key plan; confirm only if the owner now wants the opposite) |
| OQ-2 | Revoking your own / the last session: block it? | **Allow, warn in the UI** (§6 state 5). Blocking would trap the owner with a stale session. | no |
| OQ-3 | Add an optional `cerrar_otras: true` to the rotate request (one atomic "rotate and sign everyone else out")? | **No**, keep the approved contract; the second click covers it. | no |
| OQ-4 | Rotation limit values | **5/h per session, 10/h global**, in memory (reset by restart). | no |
| OQ-5 | `comando_quitar` text | `claude mcp remove forja-http` (the name P3 registers). Exact Claude Code behaviour when the name exists is NOT_VERIFIED. | no |
| OQ-6 | W3: add `no-store` to the origin guard's 403s now | **In P4** (step 6, RF-36): same file family, 4 lines, makes the whole `/acceso/*` family uniform. | no |
| OQ-7 | Rename a device / show where it logged in from | **Out of scope** (privacy: nothing but name/origin/dates is stored). | no |
| OQ-8 | Key written to disk of the secret volume replaced in place: is atomic replace over a 0400 file acceptable? | **Yes** (same directory, same owner, new inode; readers never see partial content). Needs the security review to agree. | no |
| OQ-9 | Allow rotating when the key source is the legacy file | **Yes**: write `SECRET_FILE`, best-effort delete `TOKEN_FILE` in `documentos_data` (the owner's bind mount). If this feels intrusive it can instead 409 with «migra la clave primero». | **ask owner only if** legacy installs still exist on his machine; live install already migrated (`/acceso/estado` is `configurada`, secret volume) so low cost either way |
| OQ-10 | Live action: restart `forja` to load the new code after merge (bind-mounted app, W1) | Same procedure as P3 (`docker compose restart forja`), Approve-tier, asked at the gate with push. | yes (Approve-tier gate, as before) |

Only OQ-10 (and OQ-9 if a legacy file exists) need the owner; none is costly or irreversible to guess.

### Follow-ups from the case file: in P4 or not
| Follow-up | Decision | Reason |
|---|---|---|
| **W3** origin-guard 403 without `no-store` | **In P4** | Same code path (`origen.py`); needed for RF-36 |
| **F-cookie** per-install cookie name (two installs on one host, different ports, clear each other's cookie) | **Stays follow-up** | Changes the cookie contract of P2 and logs everyone out; not required by rotation/revocation; e2e already works around it with `localhost` vs `127.0.0.1` |
| **Client IP behind Caddy collapses buckets** | **Stays follow-up** | Per-IP limiter is P2 code; the rotation limiter is keyed by session id so P4 is unaffected. Note it in ADR 0042 residual risks |
| W5 viewer migration pending | Already done (`b58d139`); nothing left | n/a |
| P3 UI minors: unit tests for 429/clipboard/script order; Chrome history keeps `/#configurar=` URL; ui-smoke 5 flaky under CPU load (+1 `/acceso/estado` per load) | **Stays follow-up**, except: the new panel must not add another `/acceso/estado` call on page load (it fetches only when opened) | Different screen; avoid worsening the flake |
| Double-encoded/case-changed key leaks suffix in `errores_cliente`; client truncation may log a 20-31 char prefix | **Stays follow-up** | Redaction of reports, orthogonal; the new key IS covered by the exact-match step |
| Stale cookie while unconfigured (ADR 0041:66) | **Stays follow-up** | Setup flow, not Acceso |
| W9/W10/W11 | **Stay accepted risks** | Already ruled |

---

## 8. Security triggers and review points (phase gets a security review)

Triggers P4 touches: **auth** (cookie-only credential, 403/401 split), **secrets** (new key generated, written to
`/run/secrets`, shown once in the browser), **crypto/randomness** (`secrets.token_urlsafe(32)`), **file paths/IO**
(atomic replace in the secret dir, legacy-file delete), **user input** (JSON body, device names rendered in the
DOM), **rate limiting / DoS** (rotation lockout of the agent by a hijacked session), **cache** (`no-store` on key
responses), **logging** (audit line without the key), **same-origin/CSRF** (modifying route). No external API, no DB.

Reviewer must try to break:
1. Rotate cross-site, same-site other port, with a forged `Origin`, with `X-Forja-Token` only, with an expired or
   revoked cookie, with no `Sec-Fetch-Site` and no `Origin` (cookie path must reject: 401).
2. A window where the secret file is missing/empty/partial during replace (reader thread test).
3. The new key in any log, URL, history step, `errores_cliente` report, `GET` body, MCP response, exception text,
   traceback (`log.exception` must not capture it), temp-file leftovers, or after a failed rotation.
4. Limiter bypass and lockout: a hijacked session rotating 5×/h keeps the owner's agent locked out; accepted
   (bounded) but documented; global cap 10/h.
5. `os.replace` over a symlink in the secret dir (entrypoint refuses symlinks at start; a symlink planted later by a
   Docker-group user is out of the threat model, residual risk below).
6. Legacy delete cannot remove anything but `auth.TOKEN_FILE`.
7. UI: the key is held only in a closure variable and wiped; no `innerHTML` for server strings; the clipboard is not
   written without a click; the result survives neither reload nor back navigation.

Residual risks to write down in ADR 0042 (honest): the displayed key is visible to anyone in the room or to an agent
driving the person's real browser at that moment (accepted in the key plan); Docker-group access can read the file
anyway; a hijacked browser session can rotate and lock the agent out (bounded 5/h, recoverable by rotating again from
another session or by the terminal reset); concurrent rotations leave one tab with a dead key (last wins); client IP
behind Caddy shares buckets (does not affect rotation).

New failure modes: (a) an agent registered with the old key silently stops working (401) until re-registered: the UI
tells the person; (b) rotation from a session while the secret volume is read-only → 500 with the old key kept;
(c) after revoking the only session with no key saved, only the terminal reset recovers; (d) `FORJA_TOKEN` installs see
a disabled button, not an error; (e) the 10-minute `ultimo_uso` granularity can make an active browser look idle for
up to 10 min (wording «Último uso» relative, not «activo ahora»).

---

## 9. Rollback and Approve-tier actions

- **Before merge:** `git switch main && git branch -D phase-4-acceso`. The route and the screen are additive; no data
  migration, no schema.
- **After merge, before live restart:** the live container runs the old code until restart (bind mount, W1), so a
  `git revert` of the merge is enough.
- **After live restart, if the screen misbehaves:** `git revert` the merge + `docker compose restart forja`. A key
  rotated meanwhile stays valid (it is just the secret file); a person who lost it uses `sh scripts/clave.sh
  restablecer` in a terminal. No state to undo (sessions untouched).
- **Approve-tier (ask the owner):** merge to `main`, push, live restart. Rotating the LIVE key is the owner's own
  action from the screen once it is live; **no agent rotates or reads the live key**, and e2e/tests use throwaway keys
  only. The Conductor asks at the gate before any restart.

## 10. Docs affected (docs-agent, `update` mode, after the phase)
- `docs/wiki/referencia/api-http.md` (new route row + error table + `no-store` note, section «Acceso: sesiones del
  navegador», lines ~108-117 and the guard table ~135).
- `docs/wiki/guia/conectar-agente.md` («Si rotas la clave», remove + add commands; correct line 20 which says there
  is no screen to show the key; line 68 about the key dialog).
- `docs/wiki/referencia/configuracion.md` (`FORJA_TOKEN` fixes the key → rotation disabled; `FORJA_PUBLIC_URL` →
  `url_mcp`).
- `docs/wiki/guia/primeros-pasos.md` (mention «Acceso» after first-run).
- `docs/wiki/guia/acceso.md` ⊕create only if the protocol (`docs/wiki/protocolo.md`) wants a user guide for the
  screen (the plan names it `acceso.md`; it does not exist today) and its link in `docs/wiki/guia/README.md`.
- `docs/wiki/decisiones.md` (ADR 0042 link; `tests/web/wiki.test.mjs` is the oracle).
- Bitácora: any agent mistake during the phase.

## 11. Size and order of work
1. Part A, branch `phase-4-acceso`, implement-agent sonnet, M (≈9 steps, ~250 lines code + ~400 lines tests + ADR).
2. Review (normal + security, opus) of Part A; revision rounds as needed (limit 2).
3. Part B by the Conductor, M (one new module ~350 lines, CSS, tests, e2e); screenshots.
4. Review (normal + security) of Part B; full `scripts/test.sh`, `scripts/test.sh web`, `sh scripts/e2e-ui.sh`.
5. docs-agent `update`; gate for merge + push + live restart (Approve-tier).

## 12. NOT_VERIFIED
- That `os.replace` over a 0400 file in the live `secretos` volume (named volume, uid 1000, 0700 dir) succeeds in the
  deployed container: reasoned from POSIX semantics and `entrypoint.sh`, not executed (no agent touches the live
  volume). The hermetic tests prove it on a tmp dir; the owner's first rotation is the live proof. If it fails the
  route returns 500 and keeps the old key (RF-35).
- Whether `Sec-Fetch-Site`/`Origin` are absent from Node's `fetch` (the e2e second-session trick). The key plan lists
  the same unknown; P1's e2e passed with `fetch`, so likely, but P4-2 will show it. Fallback: send
  `Sec-Fetch-Site: same-origin` explicitly from the test.
- `claude mcp remove forja-http` followed by `claude mcp add …` behaviour in the owner's Claude Code version.
- Whether `tests/test_mismo_origen.py` asserts exact 403 header sets (read only the route table part); step 6 says
  to check.
- Exact current line numbers for `requiere_sesion` mark logic after adding `requiere_sesion_visor`
  (`tests/test_rutas_contrato.py:169-175` matches on `__name__ == "requiere_sesion"`; the implementer must extend it).
- Visual design and mobile layout of the panel (needs screenshots).
- `/mcp` with the new key returns 200 in the e2e (the `INIT` payload exists in the P3 file; not re-run now).
