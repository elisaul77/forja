# ingesta-export-robusta — case file

STATUS: PLAN_READY (awaiting user approval)
CODEX: off
HTML_VIEW: on
Branch (to create from main f6f99eb): fix/ingesta-export-robusta

- objective: harden export/ingest — open-STL upload, corrupt STEP on exportar/malla, deterministic 3MF.
- classification: Tier M · fix · single · urgency normal · uncertainty med · risk med — 3 bounded defects, public contract change (200 -> 4xx).
- owner: Conductor
- plan file: plans/ingesta-export-robusta-plan.md (RF-1..RF-7)
- re-triage: none; scope SHRANK — defect 1 already fixed on main (commit 3bc1f5c removed networkx need; open STLs upload 200 `valido:false` on the live container). Only a regression test remains.
- hypotheses: H1 defect 1 already fixed [OBSERVED]; H2 emptiness guard missing at 4 import_from_step sites [DERIVED]; H3 writestr(str) stamps wall-clock time [DERIVED].
- falsifiers: H2 corrupt STEP + GET /exportar?formato=stl returns 4xx before fix; H3 bytes_3mf twice with patched clock gives equal bytes.
- security-trigger baseline: none (error-handling only, fixed message).
- diagnosis rounds without new evidence: 0 · re-routes: 0
- accepted risks: none
- next action: user approves plan -> specs/ + phase 1 (implement-agent, red tests first) -> review-agent.

## Criteria ledger
| # | RF | Criterion | Proof | Evidence | Phase |
|---|----|-----------|-------|----------|-------|
| 1 | RF-1 | open STL uploads 200, valido:false | test_api -k stl | pending | 1 |
| 2 | RF-2 | corrupt STEP /malla -> 400, nothing cached | new test | pending | 1 |
| 3 | RF-3 | corrupt STEP exportar stl/3mf -> 400, nothing in exportados/ | new test | pending | 1 |
| 4 | RF-4 | missing file stays 404 | new test | pending | 1 |
| 5 | RF-5 | bytes_3mf byte-identical regardless of clock | new test | pending | 1 |
| 6 | RF-6 | zip members stamped 1980-01-01, names/order/content unchanged | new test | pending | 1 |
| 7 | RF-7 | valid geometry (incl. single-face) unchanged | existing suites | pending | 1 |
