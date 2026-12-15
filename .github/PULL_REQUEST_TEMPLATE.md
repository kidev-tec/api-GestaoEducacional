## Contexto

- Issue/Card: #N / <card-id> (obrigatório)
- Objetivo: 1–3 linhas
- Escopo dentro/fora: lista curta

## Critérios de aceite

- [ ] AC do card/spec (link ou transcrição curta)

## Mudança

- Arquiteturais: "nenhuma" ou descrição
- ADR/RFC: link quando aplicável; "n/a" caso não

## Contratos

- DES/API/REG: afetados? evidência de diff quando aplicável
- Compatibilidade: breaking? consumidores impactados

## Verificações objetivas — provadas pelo CI no SHA deste PR (não redeclarar)

Jobs da lane CI/CD (PR #1): gpg-verify · unit-coverage 100×4 + verify-coverage-reports ·
secret-scan · sast-codeql · dependency-audit · sbom-licenses · quality-gate ·
setup-doctor · lint-format · typecheck · manifest-validate · dod-audit

- Run: <URL da run no SHA do head>
- Exceções/falhas conhecidas: listar (vazio = nenhuma)

## Declarações que o CI NÃO prova (autor preenche)

- Testes executados manualmente: comandos + resultado (`NOT RUN` declarado)
- Acessibilidade: gate a11y é NOT_IMPLEMENTED na lane CI/CD → declarar NOT_RUN ou evidência manual
- Migrações: "n/a" ou passo a passo
- Rollback: como reverter

## Revisão

- Reviewer independente: @handle (≠ autor)
- Aprovação humana: não necessária / necessária — por quê

## Declaração final

- [ ] Nenhum `NOT RUN` foi declarado como `PASS`.
