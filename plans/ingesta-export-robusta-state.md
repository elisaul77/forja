# ingesta-export-robusta — case file

STATUS: COMPLETE (merge + container restart delegated 2026-11-13)
CODEX: off
HTML_VIEW: on
Branch: fix/ingesta-export-robusta (commits 0ccd753, 34bd17b, fc722f5 on main f6f99eb; not merged, not pushed)

- objective: harden export/ingest — open-STL upload, corrupt STEP on exportar/malla, deterministic 3MF.
- classification: Tier M · fix · single · urgency normal · uncertainty med · risk med — 3 bounded defects, public contract change (200/500 -> 400).
- owner: Conductor
- plan file: plans/ingesta-export-robusta-plan.md (RF-1..RF-7)
- decisions: defect 1 = regression test only (user); fix obsolete networkx backlog line (user, done on disk only: plans/ is gitignored).
- evidence: defect 1 already fixed by 3bc1f5c [OBSERVED]; corrupt STEP: /malla 200-empty, exportar stl 500 (backlog said 200), exportar 3mf 400 with a different message — all now 400 standard message [OBSERVED on main worktree vs branch]; bytes_3mf stamped wall-clock [OBSERVED].
- changes: app/documents.py (constant + _exigir_geometria + 4 guards), app/export.py (_entrada_zip, fixed date), tests/test_ingesta_export_robusta.py (12 tests), CHANGELOG.md.
- verification: implementer full suite 1132 passed; reviewer independent: 135 passed on 4 files, RED on main / green on branch for RF-2,3,5,6, 3 extra mutations killed.
- security-trigger baseline: none · diagnosis rounds without new evidence: 0 · re-routes: 0 · review loops: 0
- accepted risks:
  ACCEPTED_RISK: W1 empty exportados/ dir before guard — user "si" — 2026-11-13
  ACCEPTED_RISK: W2 only zero-face emptiness covered — user "si" — 2026-11-13
  ACCEPTED_RISK: W4 single-face STEP not run at runtime — user "si" — 2026-11-13
  ACCEPTED_RISK: W5 live container needs restart (done in this step) — user "si" — 2026-11-13
- backlog: other import_from_step endpoints (caras, analysis) may answer empty on a corrupt STEP
- next action: user accepts warnings; Gate 2 (commit already made on branch; merge into main is Approve-tier).

## Criteria ledger
| # | RF | Criterion | Proof | Evidence | Phase |
|---|----|-----------|-------|----------|-------|
| 1 | RF-1 | open STL uploads 200, valido:false | test_ingesta_export_robusta | [OBSERVED] green main+branch (characterization) | 1 |
| 2 | RF-2 | corrupt STEP /malla -> 400, nothing cached | same file | [OBSERVED] red on main (200), green on branch | 1 |
| 3 | RF-3 | corrupt STEP exportar stl/3mf -> 400, nothing written | same file | [OBSERVED] red on main (500 / wrong message), green on branch | 1 |
| 4 | RF-4 | missing file stays 404 | same file | [OBSERVED] green | 1 |
| 5 | RF-5 | bytes_3mf byte-identical regardless of clock | same file | [OBSERVED] red on main, green on branch | 1 |
| 6 | RF-6 | members stamped 1980-01-01, rest unchanged | same file | [OBSERVED] red on main, green on branch | 1 |
| 7 | RF-7 | valid geometry unchanged | existing suites + same file | [OBSERVED] 1132 passed; single-face STEP only [INFERRED] | 1 |

## Open warnings (reviewer ruled acceptable; need user acceptance)
- W1 empty `exportados/` dir created before the guard (pre-existing mkdir, no file written)
- W2 only zero-face emptiness covered (zero-area triangles out of scope by plan)
- W4 single-face STEP (sphere/cone) not run at runtime, only single-triangle STL (inferred from code)
- W5 live container not reloaded: ./app is bind-mounted, needs restart/reload to serve new code
(W3 mutation coverage: fixed by reviewer, 3 extra guard sites mutated and caught)

NOT_VERIFIED: live container after reload; byte-determinism across separate processes; other import_from_step endpoints (caras, analysis) on a corrupt STEP (backlog suggestion).
