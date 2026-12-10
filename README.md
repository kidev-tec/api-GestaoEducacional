# ERP Platform — Agentic Development Kit | Enterprise

**Status: aplicação em evolução, com kit de documentação e automação governada. Prontidão comercial não certificada.**

Escopo deste repositório: API Fastify/TypeScript, PostgreSQL e pacotes de domínio/infra em npm workspaces.

## Quickstart (Node.js 22)

Comandos identificados nos manifests: `npm ci`; `npm run typecheck`; `npm test`; `npm test -w @erp/api -- --coverage`; `npm run dev -w @erp/api` (PostgreSQL configurado); `node scripts/audit-dod.mjs --full`.

Use dados sintéticos e ambiente autorizado. Consulte a configuração real, o workflow `.github/workflows/gates.yml` e os resultados do CI do commit antes de declarar PASS. Não existe comprovação de onboarding limpo neste documento.

Referência visual DRAFT: [Figma — Developer handoff](https://www.figma.com/design/0cdOykyAtBsSdtayWGt9cF?node-id=11-299). Proposta de governança [Three Contracts Standard — PR #1](https://github.com/kidev-tec/api-GestaoEducacional/pull/1), não aprovada automaticamente.

Plataforma SaaS modular, primeiro vertical Educação, expansível a outros setores mediante viabilidade e ADR. Conceito visual: *a receita do sucesso* (metáfora sofisticada para jornadas e combinações de capacidades, nunca design culinário). Inspiração de UX em fluxos familiares, produto original.

## Faça nesta ordem

1. Abra [`MOC.md`](MOC.md) para navegar, [`ARCHITECTURE.md`](ARCHITECTURE.md) para o contrato arquitetural, [`DESIGN.md`](DESIGN.md) para o contrato de UX/UI, e [`PLAN.md`](PLAN.md) para marcos.
2. Leia [`AGENTS.md`](AGENTS.md) + [`SPEC-DRIVEN-DEVELOPMENT.md`](SPEC-DRIVEN-DEVELOPMENT.md).
3. Leia [`docs/GOVERNANCE/QUALITY_GATES_100.md`](docs/GOVERNANCE/QUALITY_GATES_100.md) e [`docs/ARCHITECTURE/PLATFORM_STRATEGY.md`](docs/ARCHITECTURE/PLATFORM_STRATEGY.md).
4. Verifique `state/OPEN_QUESTIONS.md`, especifique card de discovery e refine `specs/cards/<ID>.md`.
5. Rode `python3 scripts/validate_kit.py` — testa DOCUMENTOS, não código da aplicação.
6. Aprovação humana das specs/ADRs antes de TDD/produção, e autorização REA antes de qualquer interação com Hermes/F10.

## Entregáveis

- **123 cards** de execução e **123 specs DRAFT** vinculados ao backlog original.
- `ARCHITECTURE.md` e `DESIGN.md` na raiz como pontos de entrada canônicos, preservando ADRs, tokens e documentos especializados. O template `templates/FEATURE_DESIGN_TEMPLATE.md` descreve soluções técnicas por card.
- Docs canônicos de produto, brand, plataforma, specs, TDD, QA, QG-100, segurança, CI e operações.
- Exemplos de Vitest, Orval, Playwright, OpenAPI e workflow de CI. Os templates não substituem os workflows e testes efetivamente implementados.
- Modelos de ADR, PR e evidência de teste, roles de agentes, prompts operacionais. Integrações com arquivo real no repo: `AGENTS.md` (canônico), `CLAUDE.md`, `GEMINI.md`, `.github/copilot-instructions.md`.
- Script para validar consistência de documentação + índice completo.

**A implementação já existe.** Cobertura, E2E e demais gates devem ser comprovados por execução e evidências vinculadas ao commit. Não confundir política com cumprimento real.

## Controle de risco

Nenhum agente pode executar deploy em produção, usar dados reais de estudantes/financeiros, contornar controles de terceiros ou autorizar sua própria revisão. Merge de mudanças críticas, pagamentos reais, migrações destrutivas e intervenções em produção exigem dono humano.
