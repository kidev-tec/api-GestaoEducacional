# Branch Protection — Política proposta (aplicação humana)

> **Estado: PROPOSTA.** Nenhum agente aplica rulesets/settings. Aplicador: **Rafael (humano)**, após o merge do PR #1 com os checks verdes. `staging-local` permanece sandbox desprotegido.

## Alvo

Branches `main` e `staging` do `kidev-tec/api-GestaoEducacional`.

## Políticas

- **Commits assinados**: todos os commits com GPG/SSH signature (`verified=true`). `web_commit_signoff_required: true` (settings do repo).
- **Required status checks** (nomes exatos = jobs da lane CI/CD, fonte `config/ci-jobs.json`):
  `setup-doctor` · `lint-format` · `typecheck` · `unit-coverage` · `manifest-validate` · `dod-audit` · `gpg-verify` · `secret-scan` · `sast-codeql` · `dependency-audit` · `sbom-licenses` · `quality-gate`
- **PR obrigatório** com **1 approval independente** (sem self-approval), dismiss stale approvals, exigir resolução de conversas, branch up-to-date, incluir administrators.
- **Bloqueio de force-push e delete**; linear history.
- **Bypass**: apenas @kidev-tec (humano), modo `always`, documentado — nenhum agente/bot.
- **CODEOWNERS review exigido**: NÃO ativa nesta fase (CODEOWNERS global `*` cobre tudo; `require_code_owner_review: false` — revisão independente já coberta por 1 approval).

## Rascunho de payload (DRAFT — validar nomes de parâmetros contra a doc da API no momento da aplicação)

```bash
gh api -X POST /repos/kidev-tec/api-GestaoEducacional/rulesets -f name="main-protection" \
  -f target="branch" -f enforcement="active" \
  -F 'bypass_actors[][actor_id]=<id-do-kidev-tec>' -F 'bypass_actors[][actor_type]=user' -F 'bypass_actors[][bypass_mode]=always' \
  -F 'conditions[ref_name][include][]=refs/heads/main' \
  -F 'rules[][type]=required_status_checks' \
  -F 'rules[][type]=pull_request' -F 'rules[][parameters][required_approving_review_count]=1' \
  -F 'rules[][parameters][dismiss_stale_reviews_on_push]=true' -F 'rules[][parameters][require_last_push_approval]=false' \
  -F 'rules[][parameters][require_issue_resolution]=true' \
  -F 'rules[][type]=non_fast_forward' -F 'rules[][type]=deletion'
```

Estado atual (2026-12-09, via gh api autenticado): **0 rulesets** no repo — nenhuma branch protegida.
