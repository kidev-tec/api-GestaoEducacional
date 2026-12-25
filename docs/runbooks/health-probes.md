# Runbook: Health Probes

## Rotas

| Endpoint | Propósito | Autenticação |
|----------|-----------|--------------|
| `GET /health` | Resposta estática 200 `{status:ok}` | Pública |
| `GET /health/live` | 200 `{status:ok}` sem chamar DB | Pública |
| `GET /health/ready` | SELECT 1 → 200 `{status:ready}` / 503 | Pública |
| `GET /ready` | Compat: mesmo `/health/ready` | Pública |

## Uso

### Kubernetes / Docker

```yaml
# livenessProbe
httpGet:
  path: /health/live
  port: 3000
initialDelaySeconds: 5
periodSeconds: 10

# readinessProbe
httpGet:
  path: /health/ready
  port: 3000
initialDelaySeconds: 5
periodSeconds: 5
failureThreshold: 3
```

## Regras

- `/health/live` nunca falha (sem DB)
- `/health/ready` falha 503 se DB indisponível (sem leak de stacktrace)
- Todas as rotas /health são públicas (não requerem auth)

## Monitoramento

Alerta crítico quando `/health/ready` retorna 503 > 30s consecutivos.
