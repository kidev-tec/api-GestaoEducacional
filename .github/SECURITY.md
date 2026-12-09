# Política de Segurança

## Reportar vulnerabilidade

**Não use issues públicas para reportar vulnerabilidades.**

Canal oficial: **GitHub Private Vulnerability Reporting** (aba "Security" do repositório). Se o recurso não estiver habilitado neste repo, essa é uma pendência registrada para o mantenedor (@kidev-tec) — nesse caso, entre em contato exclusivamente via issue mencionando @kidev-tec indicando que se trata de um assunto de segurança, **sem detalhes exploráveis**.

Não inclua passos de exploração, payloads ou dados sensíveis em qualquer canal público.

## Versões suportadas

| Versão | Suporte |
|--------|---------|
| tags v0.x | em suporte durante a fase Foundation Readiness |

## Política de divulgação

Divulgação responsável; sem promessa de prazo de resposta ou correção (SLA não é inventado).

## Baseline técnica

Segurança do código segue [`docs/SECURITY/SECURITY_BASELINE.md`](../docs/SECURITY/SECURITY_BASELINE.md) (referência OWASP ASVS 5.0.0). Verificações automatizadas (secret-scan, SAST CodeQL, dependências, SBOM) rodam no CI do PR.
