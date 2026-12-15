# Contribuindo com o api-GestaoEducacional

Obrigado pelo interesse. Este repo faz parte da fase **Foundation Readiness** do ERP Educacional (Kidev) — leia [`AGENTS.md`](../AGENTS.md) (entrada canônica para humanos e agentes) antes de qualquer mudança.

## Setup (Node.js 22)

```bash
npm ci
npm run setup
npm run doctor
npm run verify
python3 scripts/validate_kit.py
npm run context:validate   # valida context/manifest.json (entrada estruturada)
```

Use dados sintéticos e ambiente autorizado. `npm run dev -w @erp/api` exige PostgreSQL configurado.

## Fluxo de trabalho

1. Branch a partir de `staging` com prefixo `feat/*`, `fix/*` ou `docs/*`.
2. Commits **sempre assinados (`git commit -S`)**, no formato Conventional Commits, descrição em PT-BR.
3. Abra um **PR pequeno** para `staging` (a template do PR carrega automaticamente). Issues usam os issue forms em `.github/ISSUE_TEMPLATE/`.
4. Revisão independente (reviewer ≠ autor). Merge para `main` somente com os required checks verdes — os gates vivem no CI e **nunca são substituídos por hooks locais**.
5. Referências de governança: [`docs/GOVERNANCE/DEFINITION_OF_DONE.md`](../docs/GOVERNANCE/DEFINITION_OF_DONE.md), [`docs/GOVERNANCE/QUALITY_GATES_100.md`](../docs/GOVERNANCE/QUALITY_GATES_100.md) e [`docs/GOVERNANCE/WORKFLOW.md`](../docs/GOVERNANCE/WORKFLOW.md) quando existirem no repo.

## Regras duras

- Sem dados reais de estudantes/financeiros em dev — dados sintéticos sempre.
- Segredos nunca em commits, logs ou prompts.
- TDD RED → GREEN → REFACTOR nos domínios críticos; nunca declarar PASS sem execução (`NOT RUN` declarado explicitamente).
- Mudanças de contrato/arquitetura/dados exigem ADR/RFC revisado antes da implementação.
- Licenciamento: ainda não definido (decisão comercial da Kidev) — não adicionar LICENSE.

## Labels

Taxonomia: `type:*` (bug/enhancement/documentation/type:debt, type:design, type:security, type:compliance, type:architecture) · `priority:P0..P3` · `domain:*` · `risk:*` · `agent:*` · `gate:*`. Status de trabalho é gerenciado no GitHub Projects (não em labels `status:*`).
