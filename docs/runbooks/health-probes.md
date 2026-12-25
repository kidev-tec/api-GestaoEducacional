# Runbook: probes de saúde da API (F4-01, F4-02, F4-03)

Escopo: liveness e readiness. **F4-04 (round-trip de backup) NÃO está coberto nem validado aqui** — exige PostgreSQL nativo; Docker é vetado pela SPEC-F4.

## Endpoints (todos públicos, sem auth, sem tenant)

| Endpoint | Toca o DB? | DB saudável | DB indisponível |
|---|---|---|---|
| `GET /health` (histórico) | não | 200 `{"status":"ok"}` | 200 `{"status":"ok"}` |
| `GET /health/live` | não | 200 `{"status":"ok"}` | 200 `{"status":"ok"}` |
| `GET /health/ready` | `SELECT 1` | 200 `{"status":"ready"}` | 503 `{"status":"unavailable","error":"database unavailable"}` |
| `GET /ready` (histórico) | `SELECT 1` | 200 `{"status":"ready"}` | 503 (idem) |

`/health/live` e `/health/ready` reusam os mesmos handlers de `/health` e `/ready` (`apps/api/src/app.ts`). O erro interno do DB nunca é devolvido no corpo.

## Como interpretar

- `live` 200 e `ready` 503: processo vivo, banco inacessível. Não reiniciar a API por isso; investigar Postgres, pool e `DATABASE_URL`.
- `live` sem resposta/5xx: processo com problema; reiniciar o processo e ler os logs da API.
- Erro de DB não aparece na resposta (por design); ver logs do servidor.

## Verificação executada (fora de produção)

Pool falso injetado em `buildApp` (sem Docker, sem banco real), servidor em `127.0.0.1` porta efêmera, `fetch` em cada rota. Saída real obtida em 25/12/2026:

```
db=up GET /health -> 200 {"status":"ok"}
db=up GET /health/live -> 200 {"status":"ok"}
db=up GET /health/ready -> 200 {"status":"ready"}
db=up GET /ready -> 200 {"status":"ready"}
db=down GET /health -> 200 {"status":"ok"}
db=down GET /health/live -> 200 {"status":"ok"}
db=down GET /health/ready -> 503 {"status":"unavailable","error":"database unavailable"}
db=down GET /ready -> 503 {"status":"unavailable","error":"database unavailable"}
```

Testes automatizados (sem Docker), executados:

```bash
cd apps/api && npx vitest run test/probes.test.ts   # 7 passed, exit 0
npm run typecheck                                   # tsc -p apps/api --noEmit, exit 0
```

## Sondar uma instância real (staging/prod)

Comandos abaixo **não foram executados contra ambiente real** neste card; são apenas o uso esperado dos endpoints:

```bash
curl -fsS "$API_URL/health/live"
curl -sS -o /dev/null -w '%{http_code}\n' "$API_URL/health/ready"
```

## Pendências

- F4-04: round-trip de backup/restore (PostgreSQL nativo). Pendente.
- Coverage 100×4 completo: provado pelo CI da PR no SHA exato (a suíte antiga usa testcontainers).
- Alertas/limiares: não definidos nesta fatia.
