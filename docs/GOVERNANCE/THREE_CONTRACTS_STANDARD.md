# KIDEV — Three Contracts Standard v0.1

Status: DRAFT — 2026-12-07. Scope: api/site/app-GestaoEducacional only. Agenva and site-kidev excluded. No production approval implied.

## Decision and ownership

Design (Product Design + human product owner), API (backend + consumer owners), Regulatory (privacy/security + legal/accounting as applicable). Independent QA verifies evidence. Approved specs take precedence over draft concepts. Changes require review; no self-approval. This is a proposed canonical index; other repositories should link to the reviewed version rather than copy it. Keep confidential records outside public repositories.

## C1 — Visual contract (DES)

Figma: https://www.figma.com/design/0cdOykyAtBsSdtayWGt9cF
Foundation frame: https://www.figma.com/design/0cdOykyAtBsSdtayWGt9cF?node-id=1-68
Developer handoff: https://www.figma.com/design/0cdOykyAtBsSdtayWGt9cF?node-id=11-299
Initial components: Button/Primary (1:63), Card/Metric (1:65); light (1:91) and dark (1:100).
70 native variables, including primitive aliases, semantic light/dark modes, metrics and 17 typography sizes. Static geometry audit: 240/240 audited text nodes bound; zero detected overflow or sibling intersections. See context/manifest.json for evidence and limitations. Based on site-GestaoEducacional docs/BRAND/DESIGN_TOKENS.json, tokens.css and DESIGN.md. Brand and name remain DRAFT. Roboto is a provisional Figma font for the code's system-ui stack; validate before approval. CSS token names proposed where absent must be reconciled with actual package tokens. Confirm organizational/commercial Figma workspace and access before publishing the library.

Gate DES: every P0 journey has approved editable frames, states (loading, empty, error, denied, success, stale), responsive behavior, component variants, accessible focus and WCAG 2.2 AA assessment. Record URL, node ID, version, source token and implementation/test path. Visual regression and keyboard/assistive testing required. Design drift blocks release. Figma approval is not functional approval.

Initial journey inventory: auth/tenant onboarding, CRM-to-enrollment, enrollment-to-billing, payment/reconciliation, attendance, access administration, data-subject requests. All remaining designs are NOT IMPLEMENTED or UNKNOWN until verified.

## C2 — Technical contract (API)

API-generated /openapi.json is the candidate canonical interface. Consumer baseline: https://github.com/kidev-tec/site-GestaoEducacional/blob/main/apps/web/src/api-client/openapi.snapshot.json — OpenAPI 3.0.3, API version 0.1.0, 17 paths and 21 operations, blob SHA 879755176d475d2a5e3135f082ff005fac53935b (inspected 2026-12-07). This is the committed consumer snapshot, not a current runtime route inventory. Generator scripts/generate-client.mjs currently targets an old monorepo path and uses unknown for body/response; revalidate against live staging.

Gate API:
- Export spec from the exact release candidate; validate every supported endpoint, stable operationId, security schemes, request/response/error schemas, pagination and idempotency where required.
- Generate immutable typed SDK artifact from spec; no handwritten divergence; breaking-change diff requires major version or approved migration plan.
- CI compare regenerated snapshot/SDK and run consumer contract tests for web and desktop. Require P0 E2E on matching versions.
- Server determines tenant and role; prove denied access, cross-tenant isolation, idempotency and financial integrity.
- Release manifest records API commit, spec hash, SDK version/hash, web commit/build hash and desktop commit/package hash. Do not consume mutable main for a release.
- Resolve VITE_API_URL vs VITE_API_BASE_URL and verify integrated staging deploy.
- Existing QG-100 and independent review remain mandatory; UNKNOWN/NOT RUN does not pass.

## C3 — Regulatory contract (REG)

Discovery corpus: https://github.com/ctresb/leis (README, PROGRESSO, COBERTURA, LICENSE). Fetch selected norms, do not clone full history by default. Corpus is not official legal authority; verify consolidated official text, jurisdiction, efficacy, amendments, and applicability. Do not send customer data to external research services. MIT applies to scripts per repository LICENSE; preserve notices when reusing code. Legal approval is a human gate where needed.

Initial applicability matrix (source links consulted 2026-12-07; candidate controls, not legal certification):

| ID | Official source / scope | Candidate control & acceptance test | Status |
|---|---|---|---|
| REG-01 | [LGPD arts. 6, 7, 11, 14, 18, 46, 48](https://planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709compilado.htm) | Data inventory, purpose/legal basis, access/retention per data class; test authorized subject requests and exceptions, role separation, cross-tenant denials. Determine controller/operator per purpose and children's best interest. | LEGAL REVIEW REQUIRED |
| REG-02 | [ANPD incident guidance and Res. 15/2024](https://www.gov.br/anpd/pt-br/canais_atendimento/agente-de-tratamento/comunicado-de-incidente-de-seguranca-cis) | Incident clock, evidence and controller notification workflow; exercise reportable incident scenario and applicable time limits. | PARTIAL / UNVERIFIED |
| REG-03 | [ECA Digital](https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2025/lei/l15211.htm), [Decree 12.880/2026](https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2026/decreto/d12880.htm) | Assess products directed at or likely accessed by minors; privacy/safety controls and guardian flows as applicable. Test only approved requirements. | LEGAL REVIEW REQUIRED |
| REG-04 | [LDB](https://www.planalto.gov.br/ccivil_03/leis/l9394compilado.htm) | Determine institution modality, competent education authority, records and retention rules. Test required academic policies per segment. | LEGAL REVIEW REQUIRED |
| REG-05 | [Lei 9.870/1999](https://www.planalto.gov.br/ccivil_03/leis/l9870.htm) | For covered institutions validate tuition/contract rules, including applicable adjustment intervals and exceptions. Version policy and test invalid/valid changes. Do not apply automatically to all courses. | LEGAL REVIEW REQUIRED |
| REG-06 | Consumer, civil, electronic signature, accessibility, fiscal/NFS-e, IP, local education regulations | Identify relevant official provisions by segment and jurisdiction before implementing policy. Review contracts, billing, cancellation, accessibility and records. | UNKNOWN |

Expand to one obligation per row with article, effective date, official URL, source hash/version, duty holder, tenant segment, jurisdiction, design frame, API operationId, control, test, evidence, reviewer, decision and status. No claim of legal compliance from this initial matrix.

Gate REG: identify applicability; approved requirement-to-control-to-test traceability; review legal/financial decisions by qualified humans; no known blocking violations. Regulatory changes require impact analysis, versioning, tests and approval before production. Do not hardcode uncertain legal interpretations.

## Integrated acceptance

For each P0 journey create a traceability row: journey ID | approved spec | Figma frame/version | OpenAPI operationId/spec hash | REG IDs or justified N/A | code commit | tests/results | independent reviewer | status. Example J-ENR-01: enrollment creation, Figma frame pending, POST /v1/enrollments (operationId to verify), REG-01/04/05 subject to applicability, tests and approval pending. Status BLOCKED.

Release approval = DES PASS AND API PASS AND REG PASS AND existing QG-100/security/operational gates PASS. No averaging, no fabricated evidence. Rollback and pilot validation required. Keep evidence tied to immutable release candidate.

## Next implementation backlog

P0: reconcile Figma/code tokens; approve auth/onboarding and enrollment designs; export actual API spec, regenerate typed consumer and contract test; fix deployment integration; map data and tenancy; validate regulatory applicability with responsible specialists.
P1: complete CRM/finance/academic journey designs and E2E; implement compliance controls and regression tests; establish versioned artifact manifest and regulatory change review cadence.
P2: publish approved component library, Code Connect and automated drift checks after foundations; expand legal source register per approved market.

No changes to runtime, production, or excluded repos in this draft. This standard must be reviewed before enforcement.
