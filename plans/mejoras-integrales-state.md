# Case file — mejoras-integrales

STATUS: IN_PROGRESS
Plan file: plans/mejoras-integrales-plan.md (approved by the user 2026-12-08: "hagámoslas todas… procede")
Classification: Tier L · feature (+fix, refactor, docs) · single per wave, council only for open important decisions · urgency normal · uncertainty med · risk med · error cost costly
Owner: Conductor (Claude). UI/visual items (U*) are done by the Conductor itself, by user decision.
HTML_VIEW: off
CODEX: off (the review model gpt-6-astra is rejected by the account; owner must fix ~/.codex/config.toml)

## User decisions (invariants)
- Model by size: P → haiku, M → sonnet, A → opus (user asked explicitly; pass `model` on dispatch).
- All items of the plan are in scope. AR already works on a real phone (not a repair item).
- Never read/print/copy the Forja token; never remove auth; ADRs immutable; do not change geometry of doc 8a3fbf43…; code in English, UI in Spanish; Forja independent of other programs as engine.
- Tests only via scripts/test.sh (never docker exec pytest on forja).
- Commit after each accepted change. Push/release is Approve-tier.
- Agent-learning wiki (D5/D6): learnings stay local; sharing is explicit, previewed and approved by the person.

## Waves
1. Ola 1 — repair + errors — DONE pending full-suite result
1b. Ola 2 planning — Current (plans/mejoras-ola2-plan.md being written)
2. Docs (D1–D6) — planning in parallel with Ola 1
3. Ola 2 — scale + functional
4. Ola 3 — ideation
5. Fondo — architecture (interleaved)

## Completed phases (all reviewed APPROVED unless noted; nothing pushed)
- U1 key/name dialogs 1c56807 · U2 view bar 33ed872 (UI by Conductor, seen in viewer)
- R3 README count 3260052 · R4 branch feat/stl-editable deleted (test doc 1f33dafd… still in gallery)
- R1 hinge explode 7cfc3a7 (ADR 0030)
- R2 formato f3e113d · E1 contract 92e5caa · cc0ae72
- E3 browser error log a85ee3b + 9454cf9 (ADR 0031; security review passed on 2nd round)
- E4 avisos 27feb4e + a2042a2 (ADR 0032)
- E2 e2e 7ac108e + 0fd86f5; product fix cb5cb8f (no /ensamble request for STL)
- A3 cache revalidation d320841 (ADR 0033)
- Closing hardening d63422c · bitácora dde91a7
- RA1 AR step 1: 31bd375 + c02932a (UI by Conductor; in-session AR only verifiable on the owner's phone)
- Docs F1 f4b7190 · F2 a7028cf · F3 29f0ccd 10fd034 83543af + 50a8f7a + 74d6ec7
- Full hermetic suite on the final tree: running (log: scratchpad suite-ola1.log)

## Owner decisions for Ola 2 (2026-12-08, "aprobado el recomendado para todo")
- KEY: configured or generated at install from Forja itself; rotation from the interface; security first without hurting UX; terminal reset only as lost-key fallback. Design in plans/mejoras-clave-plan.md (being written).
- D2 open modifying routes: same-origin check (pattern of ADR-0031).
- D3 projects data model: M3 — links resolved when the script builds + dependency record + "this part changed" warning + light project grouping.
- D4 sandbox: warm (pre-imported) sandbox keeping every ADR-0013 protection per job; needs security review.
- D5 resources: moderate — forja 4 GB/4 CPU, sandbox 2.5 GB/2 CPU, 4 test sandboxes.
- APPROVED action: rebuild the sandbox image (`docker compose up -d --build forja-sandbox`, and forja) — do it when no test run is using the sandbox.

## Key decisions (2026-12-08, owner said "si" to the recommended three) — plan: plans/mejoras-clave-plan.md
- D-A setup always requires the one-time code (delivered by scripts/configurar.sh).
- D-B rotation needs an open browser session + confirmation.
- D-C phone sign-in over plain 8710 allowed with a warning linking to 8711.
- This plan REPLACES lanes B2-L5 (KEY) and B3-L2 (OPEN ROUTES) of the ola2 plan. Phases P1 same-origin → P2 sessions → P3 first-run setup + reset → P4 Acceso screen → P5 QR pairing → P6 CSP. Every phase: security review. Screens by the Conductor. Dispatch P1 only after B1-L3 lands.
- ~/.claude/skills/forja/SKILL.md edited by the Conductor with owner approval (no more "read the token file", stdio retired, no REST fallback); backup in scratchpad SKILL.forja.bak.
- B1-L5 (ADR 0035) APPROVED.

## Still pending with the owner
- Push the local commits / release v0.3.0.
- Codex review model (config rejected by the account).
- `claude mcp remove forja` (stale stdio registration) — the owner runs it.

## Ola 2 batch B1 status (plan: plans/mejoras-ola2-plan.md) — updated 2026-12-09
- L1 T1a sandbox deadline 205a5c1 (ADR 0034) — APPROVED; live sandbox rebuilt.
- L2 limits + own test sandbox + parallel suite + fast tier: 5cbd913 02e6bc6 65f6789 6156f00 9a6cdca + revision 5faa236 af067e8 fc9181c (ADR 0036) — APPROVED. Limits live (forja 4G/4cpu, sandbox 2.5G/2cpu). Full suite ≈10 min, 1466+57 passed, 1 skipped. rapida 1051 passed ≈76 s (selects; never converts failures).
- L3 A1-1 analysis routes → app/rutas_analisis.py d38b169 — APPROVED.
- L5 T4 MCP HTTP only 29f754d 67f5f5a (ADR 0035) — APPROVED; owner ran `claude mcp remove forja`.
- KEY P1 same-origin guard f69b62a (ADR 0040) — APPROVED (security); LIVE and smoke-tested incl. HTTPS 8711.
- L4 U8-web 6647eca 029054f 8e28149 63d267c 43d3c6c df119b8 4027769 — third review NEEDS_REVISION with 3 new defects (banner on wrong tab tabs.js:138; failed import error overwritten by queue app.js:43-67; other busy-time actions dropped silently app.js:44). ESCALATED to the owner (2 revision rounds used): waiting for his answer (recommended: one bounded round on those 3 points). Follow-ups recorded by the reviewer.
- Leftover old volume `forja_staging_pruebas`: asked the owner whether to delete.

## Ola 2 batch B2 — DONE and LIVE (2026-12-09)
- Warm sandbox c2857b2 ca6dc64 + revision 9775134 (ADR 0037) — APPROVED (security, opus). LIVE: image rebuilt, old image tagged forja-forja:pre-0037; sandbox mem 3g (owner: "lo que consideres"; test sandboxes also 3g → test peak 16 GB). Live probe: job 0.07 s modo=caliente; template 443 MB. Rollback: FORJA_SANDBOX_PRECALENTADO="0" + `docker compose up -d --no-deps forja-sandbox`. Follow-ups F1–F6 from review (dead-template pid in sweep exemption, refuse without Landlock, template wait eats deadline, gc.freeze, cold-path dumpable window, CHANGELOG).
- T2 shape cache b7c2bc4 (ADR 0038) — APPROVED, LIVE. Follow-ups: adopt in export/download/plans/cupon; flaky test_mismo_origen::test_gets_intactos (hace_s rounding, line 254).
- KEY P2 sessions 986011a + limiter fix d8fe773 (ADR 0039) — APPROVED (security), LIVE; correct key never throttled (verified live via MCP after 429). Follow-up: client IP behind Caddy collapses buckets.
- Closing chores 568a507 dac3a5f 60ba4c8 a3cfe86 — 4 commit messages lack the blank line before trailers (fix before push, with a quiet tree). That agent ran `git stash` on the shared tree (incident; nothing lost per the other lanes).

## Next (not started)
- Viewer lane CLOSED: final bounded round e3e7a09 APPROVED (owner: "lo que consideres"). Follow-ups: "ignorar" while a failed queue shows is-error (append notice instead); clear avisoFallos when last tab closes; replace 4 s sleep in e2e 11.
- Old volume forja_staging_pruebas deleted (owner: "lo que consideres").
- 2026-12-09: owner said "cierra, sube, arregla": leftover background tasks stopped by id; 4 malformed commit messages fixed (filter-branch over 568a507~1..HEAD, tree identical; hashes from 568a507 on were rewritten — this file updated); pushed to origin/main (3b93f65..e3e7a09). Nothing local pending.
- KEY P3 first-run setup + reset, P4 Acceso screen (screens by the Conductor on the P2 contract).
- A1 steps 2–4, A2, T1b async jobs, F-items, AR steps 2–6, Ola 3 ideation, docs F4–F10.

## KEY P3 — DONE, MERGED, PUSHED, LIVE (2026-12-10)
- Owner "procede" → ff-merged phase-3-configuracion into main, pushed origin/main e3e7a09..15a606d, branch deleted.
- Live restart `docker compose restart forja`: /acceso/estado configurada (8710 and HTTPS 8711), 0 "sin configurar" lines, MCP forja-http estado ok (68 docs), unauthenticated /mcp → 401, viewer loads normally (screenshot). Tracebacks in log only from old process graceful-shutdown cancellation.
- NEXT: KEY P4 «Acceso» screen (rotate key, list/revoke browsers) — planner refresh then backend (sonnet, M) + UI by Conductor; then P5 QR pairing, P6 CSP. Also A1 steps 2–4, A2, T1b, F-items, AR 2–6, Ola 3, docs F4–F10.

## Current (2026-12-14, resumed)
- KEY P4 «Acceso» screen, branch phase-4-acceso (nothing merged/pushed, live Forja not restarted). Brief plans/mejoras-clave-p4-brief.md; OQ-1..9 taken with the brief's defaults (owner informed, may veto).
  - Backend 1823607 (sonnet): normal review (sonnet) APPROVED + security review (opus) APPROVED, no required changes. Implementer WARNINGS W1 (limiter dict cap 64), W2 (os.replace patch in test), W3 (/mcp new key asserted not-401) all ruled "acceptable" by both → OWNER ACCEPTANCE PENDING.
  - 6858209 (haiku): ADR 0042 recovery wording fixed per security review (hijacked session can exhaust global cap; only `clave.sh restablecer` recovers; rotate first, then close others) + no-store asserts for 429/500.
  - UI bda8c5f (Conductor): acceso-ajustes.js, bloqueSecreto shared from acceso.js, auth.markSessionClosed, button #fj-btn-acceso, CSS, tests/web/acceso-ajustes.test.mjs, e2e P4-1..6. web 385/385, e2e 24/24, captures seen (scratchpad cap/). Deviation: e2e P4-6 tests the no-session state, not clave_fija (unit-tested only). Review (opus, normal+security) dispatched.
  - UI review (opus) round 0: NEEDS_REVISION implementation — [MAJOR] non-cancelable Esc closed the result dialog with the key on screen. Revision round 1/2: 4abeb4a (reopen on non-cancelable cancel and on close, also in P3 acceso.js; 401 retry bounded to one; e2e sends Esc twice) → re-review (opus) APPROVED, no required changes, 5 mutations caught, D1–D5 ruled acceptable. Reviewer MINOR (Esc while «Rotando…» loses the new key) fixed by Conductor in 9b4ef1f — web 389/389, e2e 24/24, NOT re-reviewed (small; say so at Gate 2).
  - Follow-ups (MINOR): clave_fija disabled button has no e2e; Firefox/Safari Esc behaviour unobserved; mobile width and screen reader unobserved; ADR 0042 line 23 could mention the rotate-first order.
  - docs-agent 509340e: wiki api-http, configuracion, conectar-agente, primeros-pasos + 2 bitácora entries; oracle 26/26. Found, not fixed: conectar-agente.md step 1 predates ADR 0041 (says the token is generated silently); scripts/e2e-ui.sh:16 header recommends the E2E_ARGS name filter that hangs ui-smoke; 5 stale guide pages unrelated to P4 (docs-caducos.sh).
  - GATE 2 ASKED 2026-12-14: owner to accept W1–W3 and approve merge to main + push + live restart. Nothing merged, pushed or restarted.
  - Residual risks listed by security for the owner: hijacked session can rotate/read key and exhaust cap; sessions survive rotation; no dir fsync; stale legacy file if unlink fails; reset vs rotation not mutually locked; in-memory limits; single-worker assumption.
  - After UI review: owner accepts W1–W3 → Gate 2 (merge to main + push + live restart, Approve-tier; first live rotation is the owner's proof of os.replace on the real volume) → docs-agent update (wiki api-http, conectar-agente, configuracion, primeros-pasos, maybe guia/acceso.md).
  - e2e note: never pass a name filter via E2E_ARGS (ui-smoke hangs).
- Note: .claude/project-context.md is stale (says "never push", stdio MCP fallback, 19–30 tools; contradicted by ADR 0035 and the pushes). Do not quote it in briefs; refresh is docs F5.

## History (2026-12-09, resumed)
- KEY P3 backend: brief plans/mejoras-clave-p3-brief.md (planner refresh, opus). Dispatched to implement-agent (opus) with defaults OQ-2..OQ-7 as stated in the brief (owner can veto). OQ-1: merge locally, NO push until P3 UI + P2 viewer cookie migration land.
- P3 backend impl: branch phase-3-configuracion d910fca 70259eb (full suite 1774+57, 1 skipped). Reviews (opus normal + security): NEEDS_REVISION implementation — [MAJOR] unbounded forced regeneration (same wrong code never charges limiter dedup bucket), [MAJOR] errores_cliente exact-key redaction after generic patterns (partial key leak), [MINOR] unhyphenated code not redacted, ADR 0041 wording (compare-then-limit; stale cookie while unconfigured). Revision round 1/2 dispatched (opus).
- Revision round 1: 9787bd1 (fallo() returns bool, regeneration counts only charging failures; exact key redacted first; unhyphenated code redacted; ADR 0041 corrected). Full suite 1783+57, 1 skipped. Re-reviews normal + security: APPROVED, no REQUIRED_CHANGES. Security: with ≥3 LAN IPs a code lives ~10–20 s (6 regen/min global) → owner practically can't claim; proposed fix: regenerate only if ≥MAX_FALLOS AND ≥15 min since last regeneration (~4 lines). Asked owner. RF-18 meaning now "10 distinct wrong codes".
- Revision round 2 (owner-approved 15-min minimum between regenerations): e7683a2 — security+correctness review APPROVED (harness: 1–64 IPs, min gap 900 s; owner's correct code 0/90 failures; full suite 1785+57, 1 skipped). W10 (monotonic clock restarts with Forja) and W11 (terminal-code bookkeeping on failed compare) ruled acceptable → owner acceptance pending. P3 BACKEND DONE.
- P2 viewer cookie migration b58d139 (sonnet) — review NEEDS_REVISION: cupon.js 401 no forgetSessionToken (W14 must fix); W12/W13 acceptable. Fixed by Conductor inside 9e14e01.
- P3 UI by Conductor 9e14e01: configurar-fragmento.js, acceso.js, CSS, app.js wiring, tests/web/acceso.test.mjs, tests/e2e/acceso.e2e.mjs, e2e-ui.sh second unconfigured backend (as localhost). web 365/365, e2e 18/18 (captures seen: step1, step2). Security+normal review dispatched (opus).
- 9e14e01 security+normal review (opus): APPROVED, b58d139 cupon finding resolved; e2e 18/18 alone. Minors fixed by Conductor 15a606d (409 tells why; 403 on link code hides «recibido»). web 366/366. KEY P3 COMPLETE on branch phase-3-configuracion (7 commits e3e7a09..15a606d, 51 files +3075/−238). Gate 2 asked: merge into main + push + live restart (Approve-tier).
- Follow-ups P3 UI (MINOR): unit tests for 429/clipboard/script order; Chrome history keeps visited /#configurar= URL (single-use code); ui-smoke 5 flaky under CPU load (+1 /acceso/estado per load).
- Follow-up F-cookie (ruled acceptable as follow-up; suggested per-install cookie name): two Forja installs on one host, different ports, clear each other's session cookie (pre-existing P2).
- W12/W13 (viewer migration) ruled acceptable → owner acceptance pending.
- (done) Conductor builds P3 UI on branch phase-3-configuracion: setup screen (#configurar=<code> fragment stripped first, generar|propia, show key once + comando_registro, «Ya la guardé»), P2 viewer migration to cookie session (drop sessionStorage fj_token), tests/web/acceso.test.mjs, then second unconfigured disposable backend in scripts/e2e-ui.sh + tests/e2e/acceso.e2e.mjs (plan Phase 3 demo steps 1–7, RF-21).
- Follow-ups (MINOR): double-encoded/case-changed key leaks suffix in errores_cliente; client truncation could log a 20–31 char key prefix; origin-guard 403 no-store; stale cookie while unconfigured (ADR 0041:66).
- W7 global regen counter, W8 fingerprint eviction, W9 stale cookie: ruled acceptable → owner acceptance pending.
- Reviewer WARNINGS_RULING W1–W6 all "acceptable" → need owner acceptance (rule 5): W1 live bind-mount runs checked-out branch on restart; W2 test.sh rebuilds image; W3 origin-guard 403 lacks no-store; W4 no push before UI; W5 P2 viewer cookie migration pending; W6 caplog curiosity.
- Gap found: P2 viewer migration to the session cookie never landed (viewer still uses sessionStorage fj_token); tests/e2e/acceso.e2e.mjs missing. UI work → Conductor, after P3 backend.
- Finding: forja.* logger.info lines never reach container output under uvicorn logging (P2 [acceso] lines lost) — handled in P3 brief for the setup-code line.

## Backlog found during Ola 1
- Sandbox job deadline counts queue wait (ejecutor.py ~:445) → intermittent "Failed to write STEP file"/"trabajo inexistente" under load → Ola 2 T1.
- `aviso` rendered only by parametros.js → U8.
- Cancelled key dialog still sends the request (401) → U8.
- 5 bitácora rules are solo-bitacora (not enforced).
- Docs F4 (arquitectura/operación/iniciativas), F5 (project-context refresh), F6–F10 (Cuaderno + sharing) not started.

## Counters
Diagnosis rounds without new evidence: 0 · Re-routes: 0

## Security-trigger baseline
auth (token dialog U1, E3 client error log endpoint), user input (E3), file paths (docs none)

## Criteria ledger
| # | RF | Criterion | How it is proven | Evidence | Phase |
|---|----|-----------|------------------|----------|-------|

## Accepted risks
- ACCEPTED_RISK: P3 warnings W1–W9 as ruled acceptable by the reviewers (W1 live bind-mount runs checked-out branch on restart; W2 test.sh rebuilds image; W3 origin-guard 403 without no-store; W4 no push before UI; W5 P2 viewer cookie migration pending; W6 caplog curiosity; W7 global regeneration counter; W8 fingerprint eviction; W9 stale session cookie while unconfigured, documented follow-up) — owner: "procede" (answer to "¿Aplico el mínimo de 15 min…? ¿Aceptas los 9 avisos…?") — 2026-12-09
- ACCEPTED_RISK: viewer-migration W12 («Operación cancelada» after the sin_configurar info dialog) and W13 (expired/revoked cookie detected only by a 401) — owner: "haz lo excepcionalmente lo mejor" (answer to the three Gate-2 questions: accept W12/W13, merge+push, live restart) — 2026-12-10
- ACCEPTED_RISK: P3 W10 (regeneration interval on process monotonic clock, restarts with Forja) and W11 (terminal-code bookkeeping only on failed compare) — owner: "procede" — 2026-12-09
- Owner approved the 15-minute minimum interval between code regenerations (same answer) — revision round 2 dispatched.

## Resume instructions
Read this file and the plan; continue with the Current wave. Per-wave detailed plans: plans/mejoras-ola1-plan.md, plans/mejoras-docs-plan.md (written by planners).
