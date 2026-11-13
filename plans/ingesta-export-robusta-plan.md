# Plan: robust ingestion and export (Phase 10 backlog items 1-4)

Tier M · operation: fix · single plan · branch `fix/ingesta-export-robusta` (from `main`, to be created by the Conductor).
Rule: every defect is first reproduced as a failing test/command, then fixed. Existing tests are never weakened.

## TL;DR
Of the three defects, one is already fixed on `main` (open-STL upload / networkx, commit `3bc1f5c`, 2026-10-04): it only needs a regression test. The other two are real: corrupt STEP returns 200 + empty output on `exportar` (stl, 3mf) and `GET /malla`; the 3MF zip is not byte-deterministic. One phase is enough, because the real work touches only `app/documents.py` and `app/export.py` plus two test files.

## Scan
- Stack: Python 3.12, FastAPI, build123d 0.13, trimesh 5.1.0, Docker only. Tests: `scripts/test.sh <file>` (hermetic; never `docker exec ... pytest`).
- Instructions: `/home/elisaul77/Documentos/Docker/forja/AGENTS.md`, `.claude/project-context.md`.
- `.claude/project-context.md` is STALE: mtime 2026-10-15, last commit touching `app` is 2026-10-25 (`777ef2e`). It is gitignored. Content is not relevant to these fixes; refresh is optional.
- Graphify: none (project context says graph none). Manual investigation.
- Git: branch `main`, up to date with `origin/main`, working tree clean, HEAD `f6f99eb`. `fix/ingesta-export-robusta` does not exist, so it can be created cleanly from main. An unrelated old branch `fix/export-watertight` exists; do not reuse it.

## FACTS
- F1 `_mesh_info` (`app/kernel/mesh.py:~236`) already counts bodies with `trimesh.graph.connected_components(..., engine="scipy")`; commit `3bc1f5c` (2026-10-04) "count STL bodies with scipy instead of networkx". The backlog entry (2026-10-02) predates it. [OBSERVED: git log -S]
- F2 Live container `forja` (StartedAt 2026-11-06, `./app` bind-mounted, `engine="scipy"` present in /app/kernel/mesh.py) does not fail on open STLs. I POSTed four open meshes (box missing 2 faces, open cylinder, icosphere with hole, two boxes one open, single triangle) through a TestClient inside the live container using `FORJA_DATA_DIR=/tmp/dd` (a throwaway dir, removed afterwards; live data untouched): all 200 with `valido:false`; `/malla`, `exportar` stl and 3mf on the open box all 200. [OBSERVED]
- F3 `import networkx` fails in the live container (not installed). `pip download networkx` from inside the container succeeds, so PyPI is reachable from containers at this time (contradicts the memory note; the image build was not tried). [OBSERVED]
- F4 No remaining code path calls a networkx-dependent trimesh API; only comments mention it (`app/export.py:9,99`, `app/design_features.py:209`, `app/design_geometry.py:252`). [OBSERVED: grep]
- F5 `_geometria_vacia(forma)` is at `app/documents.py:1665`; `/descarga` (lines ~1801-1830) and `_cargar_fuente_plano_bloqueado` (~1930) raise `HTTPException(400, "el documento no tiene geometria (archivo vacio o danado)")` via it. Test `tests/test_descarga_orca.py::test_step_corrupto_o_ausente_da_4xx_nunca_500` pins that for `/descarga` only. [OBSERVED]
- F6 Unguarded `import_from_step` sites in `app/documents.py`: `_calcular_malla` (~1600, feeds `/malla` and the revision cache), `_export_document_locked` formato 3mf STEP branch (~2017), formato stl STEP branch (~2087), and `por_solido` STEP branch (~2068). [OBSERVED: read]
- F7 `bytes_3mf` (`app/export.py:168`) writes members with `zf.writestr(str, ...)`, which stamps `ZipInfo.date_time` with the current time. `app/design_operations.py:599-612` works around this with a re-zip pinned to `(1980,1,1,0,0,0)`. Equality tests (`tests/test_materiales.py:214-218`) pass today only because both calls fall in the same 2-second DOS-time slot. [OBSERVED/DERIVED]
- F8 I did not run a corrupt-STEP request; the 200-empty behaviour for exportar/malla is taken from the backlog and from the code reading in F6 (DERIVED, not OBSERVED). The first phase step reproduces it.

## HYPOTHESES / EVIDENCE
- H1 (defect 1 is already fixed on main; no code change needed): fits F1, F2, F4. Evidence: open-mesh uploads return 200 on the live container. Supports.
- H2 (defect 2: the emptiness guard was added only to /descarga and plano): fits F5/F6. Evidence: grep of guard sites vs `import_from_step` sites. Supports; runtime reproduction pending (phase step 1).
- H3 (defect 3: `writestr(str)` uses `time.localtime`): fits F7. Supports; reproduction by patching `time.localtime` or comparing across a >2 s gap.

## MISSING
- Behaviour of 3MF export on a corrupt STEP (may already raise ValueError -> 400 inside `exportar_3mf_documento`) — project (the reproduction test settles it).
- Whether the image build can reach PyPI — not needed if H1 holds; only relevant if a networkx path reappears — project.
- Whether Eli wants the open-STL regression test kept even though the bug is gone — assumed yes (cheap, pins the scipy path).

## PROPOSED_INTERVENTION
1. Defect 1: NO dependency change, no code change. Add a regression test uploading open STLs. Do NOT add networkx to requirements/Dockerfile (would grow the image and contradicts the explicit design note in `mesh.py`/`design_features.py`). Optionally fix the stale backlog line in `plans/forja-state.md` (Conductor decides).
2. Defect 2: hoist the check into one helper in `app/documents.py` next to `_geometria_vacia`, raising `HTTPException(400, "el documento no tiene geometria (archivo vacio o danado)")` with the same string constant already used (extract the string to a module constant reused by the existing `/descarga` and plano sites; message text and status unchanged). Call it right after `import_from_step` in the four sites of F6. Because the exception is raised before the cache write, an empty `/malla` is never cached.
3. Defect 3: in `bytes_3mf`, write each member with `zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))`, `compress_type=ZIP_DEFLATED`, and `external_attr = 0o600 << 16` (what `writestr(str)` sets today, so member metadata is otherwise identical). Leave the re-zip in `design_operations.py` alone (harmless; removal is optional cleanup, out of scope).
Files: see phase.

## FALSIFIER
- hypothesis: H2
- observation: with a corrupt STEP (`ruta.write_bytes(b"esto no es un STEP")`) run `GET /documentos/{id}/exportar?formato=stl` -> expected if H2 true: HTTP 200 with `tamano_bytes` of an empty/near-empty STL (before the fix); disproves H2 if: it already returns a 4xx.
- hypothesis: H3
- observation: call `export.bytes_3mf` twice with `time.localtime` patched to two different times -> expected if H3 true: bytes differ before the fix; disproves H3 if equal.
- hypothesis: H1
- observation: upload of an open STL on the running container returns 422 "No module named 'networkx'" -> disproves H1 (I observed 200).

## Phases (1 phase)

### Phase 1: Corrupt STEP gives a clean 4xx; 3MF bytes are deterministic; open-STL upload is pinned — ready
- **Objective:** a client exporting or previewing a corrupt STEP gets the same clean 400 as `/descarga`; two 3MF exports of equal data are byte-identical; open-STL upload stays 200.
- **Demonstration:** the new tests; plus on a hermetic backend `GET /documentos/{id}/exportar?formato=stl` and `GET .../malla` on a corrupt STEP -> 400 with the standard message.
- **Required quality:** no new dependency; no change to successful-path output except zip timestamps; existing tests unchanged.
- **Rationale:** the guard exists on one route only; zip timestamps leak wall-clock into bytes; the open-STL claim in the backlog is stale and needs a pin so it cannot silently regress.
- **Contracts / Invariants:**
  - Corrupt/empty STEP on `/malla` (flat and `?componentes=true`), `exportar` formato stl, 3mf and `por_solido=true` stl/3mf -> status 400, `detail == "el documento no tiene geometria (archivo vacio o danado)"`; missing file stays 404; no 500, no traceback in the log; nothing written to `exportados/` and nothing in the mesh cache.
  - A valid STEP (single-face sphere/cone excluded from emptiness: emptiness means zero faces only) still exports 200.
  - Every member of the 3MF zip has `date_time == (1980,1,1,0,0,0)`; `bytes_3mf(x) == bytes_3mf(x)` regardless of wall clock; member names, order and contents unchanged; `external_attr` unchanged.
  - Open STL upload -> 200 with `valido: false`, no `networkx` anywhere in the import path.
- **Files:**
  - `/home/elisaul77/Documentos/Docker/forja/app/documents.py` ✓exists (high-traffic router; edit narrowly)
  - `/home/elisaul77/Documentos/Docker/forja/app/export.py` ✓exists
  - `/home/elisaul77/Documentos/Docker/forja/tests/test_descarga_orca.py` ✓exists (reuse `_crear`, `_SIN_GEOMETRIA`, corrupt-file pattern at line ~308; add tests, do not edit existing ones)
  - `/home/elisaul77/Documentos/Docker/forja/tests/test_materiales.py` ✓exists (3MF equality tests ~214; add a timestamp test)
  - `/home/elisaul77/Documentos/Docker/forja/tests/test_api.py` ✓exists (STL upload tests ~51; add open-STL upload test)
  - New alternative if the Conductor prefers a dedicated file: `/home/elisaul77/Documentos/Docker/forja/tests/test_ingesta_export_robusta.py` ⊕create
  - Untouched: `requirements.txt` ✓exists, `Dockerfile` ✓exists.
- **Tests / Steps (order matters, reproduce first):**
  1. Write failing tests and show them failing on unmodified code:
     a. `test_exportar_stl_step_corrupto_da_400` and `..._3mf_...`, `..._por_solido_...`, `test_malla_step_corrupto_da_400` (flat and componentes) following the pattern of `test_step_corrupto_o_ausente_da_4xx_nunca_500` (overwrite the document's STEP with `b"esto no es un STEP"`, restore in `finally`). Also assert `exportados/` has no new file and a second `/malla` call still 400 (cache not poisoned). Expected before fix: 200.
     b. `test_bytes_3mf_independiente_del_reloj`: monkeypatch `time.localtime` (or `time.time` as zipfile uses `time.localtime(time.time())` via `ZipInfo.from_file`/`writestr`) to two different instants and assert equal bytes; and assert all `ZipFile.infolist()` `date_time == (1980,1,1,0,0,0)`. Expected before fix: fails.
     c. `test_subida_stl_abierto_200`: box missing faces, cylinder open, icosphere with a hole, two-body open; assert 200, `valido is False`, and that `/malla`, `exportar` stl/3mf return 200. Expected: PASSES already (characterization; report it as such, do not invent a failure).
  2. Run the red tests (commands below), record failures.
  3. Implement the helper + call sites (defect 2), then the `ZipInfo` change (defect 3).
  4. Run targeted tests green, then the whole related files, then the full suite once.
- **Graph dependencies / risk:** `app/documents.py` is the largest router (god-node-like; project has no graph). Low risk for the edits (add a guard after an existing call). The 3MF byte change affects any golden/hash test of 3MF bytes: grep `tests/` for hashes before editing (`design_operations` manifest hashes are computed from its own re-zipped bytes, which are already pinned, so they should not change).
- **Verify with (targeted, per defect; each run hermetic via `scripts/test.sh`):**
  - Defect 1: `scripts/test.sh test_api.py -k "stl"`
  - Defect 2: `scripts/test.sh test_descarga_orca.py` and `scripts/test.sh test_invalid_step_preview.py test_large_step_import.py test_mallas_store.py` (malla cache and invalid-STEP preview must not regress)
  - Defect 3: `scripts/test.sh test_materiales.py test_parametros_fdm_3mf.py test_export_estanco.py test_descarga_orca.py` and `scripts/test.sh test_design_operations*.py -k 3mf` (confirm the exact file name with `ls tests | grep design` first)
  - Final: `scripts/test.sh` (full suite, ~400 s; run once at the end, in the background).
- **Feedback loop:** each targeted command should take well under 2 min.
- **Risk flags:** edits `app/documents.py` (large shared router). No Approve-tier action: no data deletion, migration, secrets or push. Tests must run only through `scripts/test.sh` (never against the live container's data).
- **Security trigger:** no. (Touches file-reading error handling only; no auth, no new input surface. The 400 message is a fixed string that does not echo paths.)
- **Blind spots:** the live container (bind mount `./app`) auto-serves new code only after uvicorn reload/restart; verification against live is not part of the acceptance, the hermetic suite is. No UI is touched.
- **Operation first move:** red tests written and shown failing (defects 2 and 3) before any fix; defect 1 characterization shown passing, which is the evidence it is already fixed.

## Acceptance criteria (EARS)
- RF-1 When a client uploads an open (non-watertight) STL, the system shall accept it, respond 200 and report `valido: false`, without requiring the `networkx` package.
- RF-2 If the STEP file of a document imports as a shape with no faces, then `GET /documentos/{id}/malla` (with or without `componentes`) shall respond 400 with detail "el documento no tiene geometria (archivo vacio o danado)" and shall not cache a response.
- RF-3 If the STEP file of a document imports as a shape with no faces, then `GET /documentos/{id}/exportar` for formato `stl` or `3mf`, with or without `por_solido`, shall respond 400 with the same detail and shall write no file under `exportados/`.
- RF-4 If the document's file is missing, the system shall keep responding 404 on those routes.
- RF-5 When `bytes_3mf` is called twice with equal inputs, the system shall return byte-identical packages irrespective of wall-clock time.
- RF-6 The system shall stamp every member of a generated 3MF package with the fixed date 1980-01-01 00:00:00 and keep member names, order and content unchanged.
- RF-7 While a document has valid geometry (including single-face solids), the system shall keep exporting and previewing it with status 200 as before.

## Alternatives considered
- Add `networkx` to `requirements.txt` — rejected: bug already gone; design deliberately avoids the dependency (`mesh.py`, `design_features.py`); extra image weight.
- Return 4xx for open STLs — rejected: ADR-0016 says an open mesh is reported, never refused.
- Separate phase per defect — rejected: defects 2 and 3 are in disjoint code but the same two source files plus shared tests; three branches/reviews add more cost than they save for ~30 changed lines.
- Pin timestamps by post-processing the zip (as `design_operations` does) — rejected: fixing at the writer is simpler and covers every caller.

## Assumptions
- 400 (not 422) is the "clean 4xx", matching `/descarga`.
- "Empty" means zero faces, per the existing `_geometria_vacia`; the zero-area-triangle STL gap (backlog item 3, last clause) stays out of scope.
- Pinned date is the ZIP epoch (1980,1,1,0,0,0), same as `design_operations.py`.

## Open Questions
1. None blocking. Proposed default: leave `plans/forja-state.md` backlog line (item 3, networkx) to be corrected by the Conductor in its state update.

## Risks
- Hidden test that hashes 3MF bytes -> grep before editing.
- Corrupt-STEP detection relies on face count 0; a STEP that imports with faces but is damaged is unaffected (out of scope).
- Defect 3 changes bytes of previously exported 3MFs (timestamps only); no consumer should depend on those.
