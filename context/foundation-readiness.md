# Foundation Readiness — baseline candidate v0.1 (F0 reconciliation, 2026-12-10)
Status: BASELINE_CANDIDATE. Structural baseline only, recorded in FOUNDATION-FREEZE.md/json.
Three distinct states — do not conflate:
1. **Baseline candidata**: estrutura + evidências + CI verde nos heads ATUAIS dos PRs #1 (pós-reassinatura: api `1115a85`, site `3c31a3c`, app `5fc38cb`). Registrada, não aprovada.
2. **Aprovação humana**: PENDENTE — Ezequias deve revisar/aprovar os PRs #1; Rafael decide merges. Sem isso, nada fica FROZEN.
3. **Integração**: BLOQUEADA — merge/deploy/branch-protection são ação humana. Nenhum merge da baseline até aprovação + proteção de branch configurada.
## Structural acceptance
- DES: editable Figma, stable node references, local component inventory, variable bindings, static geometric audit and documented gaps. Token source decision and representative component-to-code mapping require review; do not publish the library on an unverified commercial workspace.
- DX/AX: README and AGENTS reconciled, adaptors refer to AGENTS, context manifest discoverable, commands setup/doctor/verify, explicit environment requirements. Clean local onboarding remains NOT_RUN until measured; CI only verifies executed commands.
- API: existing OpenAPI snapshot recorded with hash; runtime export and typed SDK are evolution backlog, not claimed complete. Contract owners and evidence policy documented.
- REG: official-source discovery and initial applicability register established; detailed legal applicability, controls and legal/accounting review belong to product evolution before commercial release.
- QG: existing CI plus manifest validator; no weakening of 100x4. Full API coverage, mutation, E2E expansion and release gates remain separate.
- Governance: branches and draft PRs, no self-approval, no production changes. Independent reviewer must verify structural baseline and record approvals.
## Reconciliation decisions
DES-DEC-01 (proposed): DESIGN_TOKENS.json is documented draft target; packages/tokens/src/tokens.css is actual runtime. Preserve both, map semantic names and values, use approved target only after review. Do not silently overwrite runtime or Figma. Code Connect only for components with an actual React implementation; unmapped concepts stay explicitly pending.
API-DEC-01: runtime OpenAPI from immutable candidate is proposed authority; snapshot is observed baseline only.
REG-DEC-01: ctresb/leis is discovery corpus, official text and qualified review govern legal applicability.
## Freeze rules
Do not require full commercial implementation to freeze the structural baseline. Verify latest PR commits, review token decision and structural commands, independent review; record commit SHAs and Figma baseline. Product release stays BLOCKED. A candidate is not FROZEN.
## Evidence
Current heads (post-reassinatura), all ci-pr green:
- API: run [48446475031](https://github.com/kidev-tec/api-GestaoEducacional/actions/runs/48446475031) @ `1115a85`; legacy gates lane also green @ same head (run [48446474895](https://github.com/kidev-tec/api-GestaoEducacional/actions/runs/48446474895)) — parity basis for the gates.yml removal in F0.
- Web: run [48438456924](https://github.com/kidev-tec/site-GestaoEducacional/actions/runs/48438456924) @ `3c31a3c`.
- Desktop: run [48438519850](https://github.com/kidev-tec/app-GestaoEducacional/actions/runs/48438519850) @ `5fc38cb`.
See context/manifest.json and the three PRs: [API](https://github.com/kidev-tec/api-GestaoEducacional/pull/1), [Web](https://github.com/kidev-tec/site-GestaoEducacional/pull/1), [Desktop](https://github.com/kidev-tec/app-GestaoEducacional/pull/1).
## F0 reconciliation residue (this branch)
- AGENTS.md `python` → `python3`: APPLIED 2026-12-10 (card t_72f1f976 item 1, explicit human instruction) in all 3 repos (D-G12 MEDIUM).
- gates.yml legacy lane REMOVED after parity with ci-pr proven (typecheck, unit+coverage 100×4, audit-dod --full, coverage artifacts; run 48446474895 green on same head).
- DES-DEC-01: NOT decided by agents — see FOUNDATION-FREEZE.md (pending human decision with options).
