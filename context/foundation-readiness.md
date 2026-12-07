# Foundation Readiness — freeze candidate v0.1
Status: CANDIDATE / DRAFT. Structural baseline only. Not a release approval or independent audit.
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
See context/manifest.json and the three PRs: [API](https://github.com/kidev-tec/api-GestaoEducacional/pull/1), [Web](https://github.com/kidev-tec/site-GestaoEducacional/pull/1), [Desktop](https://github.com/kidev-tec/app-GestaoEducacional/pull/1).
