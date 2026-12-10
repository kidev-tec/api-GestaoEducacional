# FOUNDATION FREEZE — api-GestaoEducacional (baseline candidate)

> **Este arquivo registra uma BASELINE CANDIDATA, não um freeze aprovado.**
> Freeze real exige: aprovação humana dos PRs #1 (Ezequias) + branch protection configurada (ação humana) + decisão DES-DEC-01. Até lá, `status` permanece `BASELINE_CANDIDATE`.

## 1. Baseline registrada

| Campo | Valor |
| --- | --- |
| Repo | kidev-tec/api-GestaoEducacional |
| Branch de origem (PR #1) | `docs/three-contracts-v0.1` @ `1115a8585bdb20e1400d3e324867a1ffe671b8ab` (head atual pós-reassinatura) |
| Branch desta reconciliação | `feat/f0-reconciliation` (derivada de `1115a85`, sem tocar o PR) |
| CI no head de origem | ci-pr verde: run [48446475031](https://github.com/kidev-tec/api-GestaoEducacional/actions/runs/48446475031) (pull_request) + run [48446466483](https://github.com/kidev-tec/api-GestaoEducacional/actions/runs/48446466483) (push) |
| Thresholds | 100×4 intactos — nenhum gate enfraquecido nesta branch |

## 2. Reconciliação F0 executada nesta branch

1. **gates.yml (LEGADO) REMOVIDO** — somente após paridade comprovada com `ci-pr` (PLAN T9):
   - gates.yml executava: `npm ci`, `npm run typecheck`, `npm test` (unit+coverage 100×4), `node scripts/audit-dod.mjs --full`, upload de coverage-summary.
   - `ci-pr` cobre tudo e adiciona: setup-doctor, lint-format, manifest-validate, gpg-verify, secret-scan, sast-codeql, dependency-audit, sbom-licenses, quality-gate (agregador), result-*.json por job.
   - Evidência de paridade: lane gates verde no MESMO head `1115a85` (run [48446474895](https://github.com/kidev-tec/api-GestaoEducacional/actions/runs/48446474895)) junto com ci-pr verde (48446475031).
   - Nenhuma proteção de branch existe hoje (API `branches/staging/protection` → 404, rulesets vazios) — não há required check apontando para o job `gates`; remoção não quebra merge gate.
2. **context/manifest.json + context/foundation-readiness.md atualizados**: heads de evidência pós-reassinatura (runs atuais nos 3 repos), modelo de 3 estados (baseline candidata vs aprovação humana vs integração).
3. **AGENTS.md `python` → `python3` (D-G12 MEDIUM)**: APLICADO — linha 50, `` `python scripts/validate_kit.py` `` → `` `python3 scripts/validate_kit.py` `` (idem nos repos site/app, nesta mesma rodada F0). Consentimento explícito registrado no card Kanban t_72f1f976 (item 1 mandatório).

## 3. DES-DEC-01 — pendência humana (NÃO decidida por agentes)

Tokens documentados (`DESIGN_TOKENS.json`, draft target) vs tokens CSS de runtime (`packages/tokens/src/tokens.css`). Opções:

- **A** — `DESIGN_TOKENS.json` vira fonte-canônica: mapear semantic names/valores e migrar `tokens.css` para gerar a partir dele (runtime segue a documentação).
- **B** — `tokens.css` de runtime vira autoridade: regenerar `DESIGN_TOKENS.json` a partir do CSS real (documentação segue o runtime).
- **C** — export das Figma variables como fonte única: gerar AMBOS (json + css) a partir das variáveis do Figma; exige workspace comercial verificado antes.

Recomendação registrada (não decisão): B no curto prazo (runtime é o que roda e o que os testes validam), com A como alvo de evolução quando o design system estabilizar. **Decisão é do Rafael.** Até decidir: preservar ambos, sem overwrite silencioso de runtime ou Figma.

## 4. Revisões consideradas

| Task Kanban | Papel |
| --- | --- |
| t_0605fb4b | Review foundation (registro de revisão da baseline) |
| t_16783d3d | Review (governança/estrutural) |
| t_8795f97a | Review CI/CD foundation |
| t_e1c033ae | Reviewer GOV — originou D-G12 (AGENTS.md python) |
| t_5068c812 | Review (contratos/context) |

## 5. Bloqueadores declarados (humanos)

- **Aprovação dos PRs #1 por Ezequias** — pendente nos 3 repos; sem isso a baseline não fica FROZEN.
- **Branch protection** — configurar required checks (incl. quality-gate) em `main`/`staging` é ação humana; hoje não existe (verificado 2026-12-10).
- **DES-DEC-01** — decisão de fonte de tokens (seção 3).

## 6. Regras desta baseline

- Nenhum merge/deploy/proteção por agentes; merge é humano (Rafael decide).
- Thresholds 100×4 intactos; nenhum arquivo excluído da cobertura.
- Agenva e site-kidev fora de escopo.
