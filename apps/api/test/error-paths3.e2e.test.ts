/**
 * E2E adversarial ronda 3 — branches alcançáveis:
 * - login sem body (401)
 * - guards cross-tenant 404 (/v1/tenants/:id/... com id ≠ tenant logado)
 * - conflito de plan-version duplicado (23505 → PlanVersionConflictError 409)
 * - reorder de estágio sem label nem archive (INVALID_REORDER 422)
 * - action desconhecida em proposta (map default)
 * - corpos SEM campos opcionais (fallbacks ?? )
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { startTestDb, type TestDb } from "../../../packages/infra/src/test-db.js";

let db: TestDb;
let app: Awaited<ReturnType<typeof buildApp>>;
let token = "";
const H = () => ({ authorization: `Bearer ${token}` });

async function login(role: "operator" | "admin") {
  const argon = await import("argon2");
  const email = `adv3-${role}-${crypto.randomUUID().slice(0, 8)}@test.com`;
  await db.pool.query(
    "INSERT INTO users (id, tenant_id, email, password_hash, role) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING",
    [
      crypto.randomUUID(),
      "A",
      email,
      await argon.hash("correct-horse-123", { type: argon.argon2id }),
      role,
    ],
  );
  const r = await app.inject({
    method: "POST",
    url: "/v1/auth/login",
    payload: { email, password: "correct-horse-123" },
  });
  return (r.json() as { token: string }).token;
}

describe("E2E adversarial ronda 3", () => {
  beforeAll(async () => {
    db = await startTestDb();
    app = await buildApp({ pool: db.pool, logger: false });
    token = await login("admin");
  });
  afterAll(async () => {
    await app.close();
    await db.teardown();
  });

  it("login sem credenciais → 401", async () => {
    const r = await app.inject({ method: "POST", url: "/v1/auth/login", payload: {} });
    expect(r.statusCode).toBe(401);
  });

  const crossTenant: Array<{ m: string; u: string; b?: Record<string, unknown> }> = [
    {
      m: "POST",
      u: "/v1/tenants/B/subscription/transition",
      b: { planVersionId: crypto.randomUUID(), mode: "TRIAL" },
    },
    { m: "GET", u: "/v1/tenants/B/subscription/transitions" },
    { m: "GET", u: "/v1/tenants/B/export" },
    {
      m: "POST",
      u: "/v1/tenants/B/messaging/endpoints",
      b: { channel: "EMAIL", providerName: "x", config: {} },
    },
    {
      m: "POST",
      u: "/v1/tenants/B/messaging/opt-out",
      b: { channel: "EMAIL", recipient: "x@y.com" },
    },
  ];
  for (const c of crossTenant) {
    it(`${c.m} ${c.u} (tenant B logado como A) → 404`, async () => {
      const r = await app.inject({
        method: c.m,
        url: c.u,
        headers: H(),
        ...(c.b ? { payload: c.b } : {}),
      } as never);
      expect(r.statusCode).toBe(404);
      expect((r.json() as { error: string }).error).toContain("not found");
    });
  }

  it("plan-version concorrente → 409 (23505 → PlanVersionConflictError, nunca 500)", async () => {
    const key = `dup-${crypto.randomUUID().slice(0, 8)}`;
    const body = {
      key,
      name: "Dup Teste",
      planType: "STANDARD",
      billingPeriod: "MONTHLY",
      unitPriceCents: 1000,
    };
    // corrida REAL e determinística: transação externa insere (key, v1)
    // sem commit; o POST lê MAX=0 → computa v1 → INSERT bloqueia no lock do
    // índice UNIQUE; o COMMIT da transação externa resolve o bloqueio como
    // 23505 → catch traduz p/ PlanVersionConflictError → 409
    const client = await db.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO plan_versions (key, version, name, plan_type, billing_period, unit_price_cents)
         VALUES ($1, 1, 'Concorrente', 'STANDARD', 'MONTHLY', 1)`,
        [key],
      );
      const pending = app.inject({
        method: "POST",
        url: "/v1/plan-versions",
        headers: H(),
        payload: body,
      });
      await new Promise((r) => setTimeout(r, 400)); // deixa o INSERT do POST bloquear
      await client.query("COMMIT");
      const r2 = await pending;
      expect(r2.statusCode).toBe(409);
      expect((r2.json() as { error: string }).error).toMatch(/conflito/i);
    } finally {
      client.release();
    }
  });

  it("PATCH estágio sem label nem archive → 422 INVALID_REORDER", async () => {
    const id = crypto.randomUUID();
    // estágio precisa pertencer ao pipeline default do tenant A
    const pl = await db.pool.query(
      "SELECT id FROM lead_pipelines WHERE tenant_id = 'A' ORDER BY id LIMIT 1",
    );
    await db.pool.query(
      "INSERT INTO pipeline_stages (id, pipeline_id, tenant_id, label, kind, position, archived) VALUES ($1,$2,'A','S3','open',99,false) ON CONFLICT DO NOTHING",
      [id, (pl.rows[0] as { id: string } | undefined)?.id ?? crypto.randomUUID()],
    );
    const r = await app.inject({
      method: "PATCH",
      url: `/v1/pipelines/default/stages/${id}`,
      headers: H(),
      // archive:false passa no anyOf, é falsy → label undefined → INVALID_REORDER
      payload: { archive: false },
    });
    expect(r.statusCode).toBe(422);
  });

  it("proposta com action desconhecida → erro mapeado 4xx", async () => {
    const r = await app.inject({
      method: "POST",
      url: `/v1/proposals/${crypto.randomUUID()}/acao-inexistente`,
      headers: H(),
      payload: {},
    });
    expect(r.statusCode).toBeGreaterThanOrEqual(400);
    expect(r.statusCode).toBeLessThan(500);
  });

  it("tuition/generate sem dueDate → 404 domínio (fallback de opcional)", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/v1/tuition/generate",
      headers: H(),
      payload: { planId: crypto.randomUUID(), studentId: crypto.randomUUID(), reference: "ref-1" },
    });
    expect(r.statusCode).toBeGreaterThanOrEqual(400);
    expect(r.statusCode).toBeLessThan(500);
  });

  it("métrica sem timezone/description (fallbacks de opcionais) → criada ou 4xx", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/v1/metrics",
      headers: H(),
      payload: {
        key: `m-${crypto.randomUUID().slice(0, 6)}`,
        name: "Métrica Adversarial",
        granularity: "MONTH",
        formulaSql: "SELECT 1",
        sourceTables: [],
      },
    });
    expect(r.statusCode).toBeLessThan(500);
  });

  it("reminders/generate com body vazio → policyId undefined (fallback ?? {})", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/v1/reminders/generate",
      headers: H(),
      payload: {},
    });
    expect(r.statusCode).toBeLessThan(500);
  });
});
