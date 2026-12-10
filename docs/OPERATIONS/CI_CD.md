# CI/CD e supply chain

> **Foundation Readiness — fase CI/CD Foundation Hardening (SPEC v1.0.0 FROZEN).**
> Consolidado em 2026-12-09 (release t_2925d173). Foundation pronta ≠ produto 10/10:
> os gates abaixo provam a **estrutura**; funcionalidades de produto inexistentes seguem
> NOT_IMPLEMENTED com critérios de ativação (SPEC D-17) — nunca apresentadas como aprovadas.

## Estado real (comprovado por execução — SPEC D-18)

| Item                                           | Estado     | Evidência                                                                                                                                                                                                                                 |
| ---------------------------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lane PR `ci-pr.yml` (12 jobs + agregador)      | READY      | runs [48437873571](https://github.com/kidev-tec/api-GestaoEducacional/actions/runs/48437873571) (push) + [48437882118](https://github.com/kidev-tec/api-GestaoEducacional/actions/runs/48437882118) (pull_request, attempt 5) no head `34f0788` — 12/12 jobs SUCCESS; re-review independente APPROVED (cards t_16783d3d e t_8795f97a) |
| `gates.yml` legado                             | PRESENTE   | não removido nesta fase: `permissions: {}` aplicadas (D-3/F2, commit `f033aad`); paridade lane nova vs legado provada nos reruns QA (gates 48421476679 PASS, lane nova 12/12 no head `34f0788`); remoção (PLAN T9) = pendência registrada abaixo |
| `dod-audit` DoD 2/8 (flake F1)                 | FECHADO    | commit `f033aad`: branch de fail expõe o output real do vitest (linhas `does not meet threshold`/ERROR com arquivo exato, ou tail ~30 linhas); 5/5 attempts dod-audit SUCCESS no head `34f0788`; flake não reproduzido — instrumentação pronta para a próxima ocorrência |
| Cobertura 100×4 (4 workspaces)                 | READY      | QA t_2424bcce: 4 `coverage-summary.json` reais 100×4 nos artifacts dos reruns; thresholds perFile intactos vs base `f284003` (diff só formatação) |
| Evidência por SHA (Req 23/F3)                  | READY      | `report-result.mjs` + `PR_HEAD_SHA` gravam o head do PR (não o merge-ref); quality-gate grava `sha` do head — validado no CI (card t_d3ff72d5) |
| Lanes nightly (`mutation-score`, `full-audit`) e release | NOT_VERIFIED | definidas em `config/ci-jobs.json`; 0 runs (schedule 03:00 UTC ainda não disparou) |

**Jobs da lane PR (IDs estáveis — renomear job = quebrar required check):**
`setup-doctor` (npm ci + doctor) · `lint-format` (Biome `ci --error-on-warnings`) ·
`typecheck` · `unit-coverage` (thresholds vitest 100×4 + `verify-coverage-reports.mjs`) ·
`manifest-validate` (`context:validate` + `python3 scripts/validate_kit.py`) ·
`dod-audit` (`node scripts/audit-dod.mjs --full`) · `gpg-verify` · `secret-scan` (gitleaks) ·
`sast-codeql` · `dependency-audit` · `sbom-licenses` (CycloneDX + allowlist) ·
`quality-gate` (agregador fail-closed, fonte `config/ci-jobs.json`).

Regras vigentes (SPEC): `npm ci` sem fallback em todo job; actions externas por SHA imutável
(`.github/ACTIONS.lock.json` + `scripts/verify-action-pins.mjs`); `permissions: {}`
top-level + permissões mínimas por job; resultado JSON por job (`report-result.mjs`) vinculado ao
SHA do head do PR; `concurrency` + `timeout-minutes` por job; zero segredos de produção.
Thresholds 100×4 e mutation break 95 são **intocáveis** — nunca rebaixar.

## Required checks + branch protection (proposta — HUMANO aplica)

Required checks para `staging`/`main` = os 12 jobs da lane PR acima (lista canônica:
`config/ci-jobs.json`). Proposta completa (payload ruleset, PR obrigatório com 1 approval
independente, dismiss stale, linear history, bloqueio de force-push/delete):
`docs/GOVERNANCE/BRANCH_PROTECTION.md`.
Estado atual: **UNPROTECTED** — aplicação é responsabilidade humana (Rafael), somente após o
merge do PR #1 com checks verdes. Agentes não alteram proteções de branch.

## Pendências NOT_IMPLEMENTED / NOT_VERIFIED (reservadas à evolução do produto — SPEC D-17)

- **OpenAPI/SDK/breaking changes (Req 18)** — NOT_IMPLEMENTED. Ativação: corrigir path do
  `generate-client.mjs` (monorepo antigo) e tipar body/response; exportar `/openapi.json` do
  release candidate real (staging integrado — hoje UNVERIFIED); diff breaking (oasdiff) no lane
  release; contrato de consumidor testado (web+desktop).
- **E2E integrado (Req 20)** — NOT_IMPLEMENTED (api já tem E2E real com testcontainers no lane
  unit — mantido). Ativação da lane dedicada: infra Playwright (browsers alvo); matriz de
  cenários P0; runs estáveis em CI sem flaky não mitigado.
- **mutation-score** — NOT_VERIFIED: lane nightly `break 95` definida (Stryker configurado em
  `packages/core` + `packages/education`), 0 runs; score local não medido nesta fase.
- **nightly/release lanes** — NOT_VERIFIED (0 runs agendadas).
- **`gates.yml` legado** — PRESENTE com `permissions: {}` (F2): remoção pós-paridade
  (PLAN T9) reservada ao próximo passe; paridade já provada nos reruns QA + lane nova 12/12.
- **flake F1 root-cause** — não reproduzido (5 execuções CI + local exit 0); instrumentação no
  lugar — a próxima ocorrência reporta arquivo/linha exato (card t_d3ff72d5).
- **GOV (lane irmã)** — AGENTS.md §Comandos usa `python` onde deveria `python3` (SPEC GOV
  D-G12, finding MEDIUM do review t_e1c033ae); fix reservado ao próximo passe (heads congelados
  pós-review aprovada).

## Princípios permanentes

CI não deve receber segredos de produção em PR não confiável. Publicações externas e deploy
requerem configuração e aprovação humana. Relatório obrigatório ausente = FALHA (Req 14).
Nenhum gate entra como READY sem run real verde no head (D-18).
