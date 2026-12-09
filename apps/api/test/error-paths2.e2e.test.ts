/**
 * E2E error-paths (2ª onda) — cobre os catch/mapXError restantes de src/app.ts
 * que a 1ª onda (error-paths.e2e.test.ts) não alcançou, agora com triggers
 * SEMÂNTICOS reais (payload válido no AJV, erro de domínio no repo) e,
 * onde o handler só falha por infra, injeção de falha no pg (boundary de pool,
 * sem mock de domínio).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool } from "pg";
import { buildApp } from "../src/app.js";
import { startTestDb, type TestDb } from "../../../packages/infra/src/test-db.js";

let db: TestDb;
let app: Awaited<ReturnType<typeof buildApp>>;
let opToken = "";
let admToken = "";
const H = () => ({ authorization: `Bearer ${opToken}` });
const HA = () => ({ authorization: `Bearer ${admToken}` });
const U = () => crypto.randomUUID();
const iso = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

async function loginAs(role: "operator" | "admin"): Promise<string> {
  const argon = await import("argon2");
  const email = `cov-${role}-${crypto.randomUUID().slice(0, 8)}@test.com`;
  await db.pool.query(
    "INSERT INTO users (id, tenant_id, email, password_hash, role) VALUES ($1,$2,$3,$4,$5)",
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
    // IP único por login: loginAllowed é module-level (compartilhado entre apps do processo)
    remoteAddress: `10.0.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`,
    payload: { email, password: "correct-horse-123" },
  });
  return (r.json() as { token: string }).token;
}

/** Pool que rejeita queries cujo SQL casa com `pattern` (falha de infra no boundary do pg). */
function failOn(pool: Pool, pattern: RegExp, message: string): Pool {
  const maybeFail = (text: unknown) => {
    if (typeof text === "string" && pattern.test(text)) throw new Error(message);
  };
  return {
    query: ((text: string, values?: unknown[]) => {
      maybeFail(text);
      return pool.query(text, values as never[]);
    }) as Pool["query"],
    connect: (async () => {
      const client = await pool.connect();
      return {
        query: (text: string, values?: unknown[]) => {
          maybeFail(text);
          return client.query(text, values as never[]);
        },
        release: () => client.release(),
      };
    }) as Pool["connect"],
  } as unknown as Pool;
}

describe("error-paths 2 — triggers de domínio", () => {
  beforeAll(async () => {
    db = await startTestDb();
    app = await buildApp({ pool: db.pool, logger: false });
    opToken = await loginAs("operator");
    admToken = await loginAs("admin");
  });
  afterAll(async () => {
    await app.close();
  });

  it("POST /v1/crm/tasks/:id/done inexistente → 404", async () => {
    const r = await app.inject({ method: "POST", url: `/v1/crm/tasks/${U()}/done`, headers: H() });
    expect(r.statusCode).toBe(404);
  });

  it("DELETE /v1/crm/rotation/:userId fora da rotação → 404", async () => {
    const r = await app.inject({ method: "DELETE", url: `/v1/crm/rotation/${U()}`, headers: H() });
    expect(r.statusCode).toBe(404);
  });

  it("POST /v1/crm/rotation/assign com rotação vazia → 422", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/v1/crm/rotation/assign",
      headers: H(),
      payload: { leadId: U(), kind: "call", dueAt: iso(2) },
    });
    expect(r.statusCode).toBe(422);
  });

  it("POST /v1/price-items com supersedeId inexistente → 404", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/v1/price-items",
      headers: H(),
      payload: { courseName: "Curso", durationMonths: 1, priceCents: 100, supersedeId: U() },
    });
    expect(r.statusCode).toBe(404);
  });

  it("POST /v1/proposals/:id/cancel inexistente → 4xx (arm 'canceled' do ternário)", async () => {
    const r = await app.inject({
      method: "POST",
      url: `/v1/proposals/${U()}/cancel`,
      headers: H(),
      payload: {},
    });
    expect(r.statusCode).toBeGreaterThanOrEqual(400);
    expect(r.statusCode).toBeLessThan(500);
  });

  it("POST /v1/commission-rules PERCENT > 50 → 422", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/v1/commission-rules",
      headers: H(),
      payload: { name: "cov", kind: "PERCENT", value: 60 },
    });
    expect(r.statusCode).toBe(422);
  });

  it("GET /v1/commissions/targets/:period inválido → 422", async () => {
    const r = await app.inject({
      method: "GET",
      url: "/v1/commissions/targets/202613",
      headers: H(),
    });
    expect(r.statusCode).toBe(422);
  });

  it("GET /v1/leads/:id/attribution — sem throw de domínio (coberto via injeção abaixo)", async () => {
    const r = await app.inject({
      method: "GET",
      url: `/v1/leads/${U()}/attribution`,
      headers: H(),
    });
    expect(r.statusCode).toBe(200);
    expect(Array.isArray(r.json())).toBe(true);
  });

  it("POST /v1/comm-templates/:id/approve inexistente → 404", async () => {
    const r = await app.inject({
      method: "POST",
      url: `/v1/comm-templates/${U()}/approve`,
      headers: H(),
      payload: {},
    });
    expect(r.statusCode).toBe(404);
  });

  it("POST /v1/rooms com unitId inexistente → 404; nome duplicado na unidade → 409", async () => {
    const r1 = await app.inject({
      method: "POST",
      url: "/v1/rooms",
      headers: H(),
      payload: { unitId: U(), name: "Sala", capacity: 2 },
    });
    expect(r1.statusCode).toBe(404);
    const u = await app.inject({
      method: "POST",
      url: "/v1/units",
      headers: H(),
      payload: { name: `U-${U().slice(0, 6)}` },
    });
    expect(u.statusCode).toBe(201);
    const unitId = (u.json() as { id: string }).id;
    const room = { unitId, name: "Sala Cov", capacity: 2 };
    const r2 = await app.inject({ method: "POST", url: "/v1/rooms", headers: H(), payload: room });
    expect(r2.statusCode).toBe(201);
    const r3 = await app.inject({ method: "POST", url: "/v1/rooms", headers: H(), payload: room });
    expect(r3.statusCode).toBe(409);
  });

  it("POST /v1/courses duplicado → 409", async () => {
    const payload = { name: `Curso-${U().slice(0, 6)}` };
    const r1 = await app.inject({ method: "POST", url: "/v1/courses", headers: H(), payload });
    expect(r1.statusCode).toBe(201);
    const r2 = await app.inject({ method: "POST", url: "/v1/courses", headers: H(), payload });
    expect(r2.statusCode).toBe(409);
  });

  it("POST /v1/classes com courseId inexistente → 404 (pré-checagem de FK)", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/v1/classes",
      headers: H(),
      payload: { courseId: U(), unitId: U(), name: "Turma", capacity: 10 },
    });
    expect(r.statusCode).toBe(404);
  });

  it("POST /v1/offers com classId inexistente → 404", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/v1/offers",
      headers: H(),
      payload: { classId: U(), name: "Oferta", priceCents: 100 },
    });
    expect(r.statusCode).toBe(404);
  });

  it("POST /v1/reminder-policies duplicado → 409", async () => {
    const payload = { name: `Pol-${U().slice(0, 6)}`, kind: "TASK_DUE" };
    const r1 = await app.inject({
      method: "POST",
      url: "/v1/reminder-policies",
      headers: H(),
      payload,
    });
    expect(r1.statusCode).toBe(201);
    const r2 = await app.inject({
      method: "POST",
      url: "/v1/reminder-policies",
      headers: H(),
      payload,
    });
    expect(r2.statusCode).toBe(409);
  });

  it("POST /v1/classes/:id/sessions/expand com range invertido → 422", async () => {
    const r = await app.inject({
      method: "POST",
      url: `/v1/classes/${U()}/sessions/expand`,
      headers: H(),
      payload: { from: "2027-03-10", to: "2027-03-01" },
    });
    expect(r.statusCode).toBe(422);
  });

  it("POST /v1/sessions/:id/cancel inexistente → 404", async () => {
    const r = await app.inject({
      method: "POST",
      url: `/v1/sessions/${U()}/cancel`,
      headers: H(),
      payload: { reason: "motivo qualquer" },
    });
    expect(r.statusCode).toBe(404);
  });

  it("POST /v1/tenants/A/messaging/send com templateId inexistente → 422", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/v1/tenants/A/messaging/send",
      headers: H(),
      payload: { channel: "EMAIL", recipient: "a@b.c", templateId: U() },
    });
    expect(r.statusCode).toBe(422);
    expect((r.json() as { error: string }).error).toBe("template inexistente");
  });

  describe("plan-versions + assinatura + transições (admin)", () => {
    let planId = "";
    const key = `cov-plan-${U().slice(0, 8)}`;
    const base = {
      key,
      name: "Plano Cov",
      planType: "STANDARD",
      billingPeriod: "MONTHLY",
      unitPriceCents: 100,
      minUnits: 3,
      maxUnits: 10,
    } as const;

    it("cria plano (201) e duplicata de limite → 409 (23505 mapeado)", async () => {
      const r1 = await app.inject({
        method: "POST",
        url: "/v1/plan-versions",
        headers: HA(),
        payload: base,
      });
      expect(r1.statusCode).toBe(201);
      planId = (r1.json() as { id: string }).id;
      const r2 = await app.inject({
        method: "POST",
        url: "/v1/plan-versions",
        headers: HA(),
        payload: {
          ...base,
          limits: [
            { key: "max_x", value: 1 },
            { key: "max_x", value: 2 },
          ],
        },
      });
      expect(r2.statusCode).toBe(409);
    });

    it("POST /v1/plan-versions/:id/publish inexistente → 404", async () => {
      const r = await app.inject({
        method: "POST",
        url: `/v1/plan-versions/${U()}/publish`,
        headers: HA(),
        payload: {},
      });
      expect(r.statusCode).toBe(404);
    });

    it("POST /v1/tenants/A/subscription com planVersionId inexistente → 404 (23503 mapeado)", async () => {
      const r = await app.inject({
        method: "POST",
        url: "/v1/tenants/A/subscription",
        headers: HA(),
        payload: { planVersionId: U(), status: "ACTIVE" },
      });
      expect(r.statusCode).toBe(404);
    });

    it("transition com plano inexistente → 404 (STNotFoundError)", async () => {
      const r = await app.inject({
        method: "POST",
        url: "/v1/tenants/A/subscription/transition",
        headers: HA(),
        payload: { planVersionId: U(), mode: "UPGRADE" },
      });
      expect(r.statusCode).toBe(404);
    });

    it("transition sem assinatura → 404 (SubscriptionNotFoundError)", async () => {
      const r = await app.inject({
        method: "POST",
        url: "/v1/tenants/A/subscription/transition",
        headers: HA(),
        payload: { planVersionId: planId, mode: "UPGRADE" },
      });
      expect(r.statusCode).toBe(404);
    });

    it("upsert assinatura (201) e transition DOWNGRADE sem unidades → 422 (TransitionRuleError)", async () => {
      const r1 = await app.inject({
        method: "POST",
        url: "/v1/tenants/A/subscription",
        headers: HA(),
        payload: { planVersionId: planId, status: "ACTIVE" },
      });
      expect(r1.statusCode).toBe(201);
      const r2 = await app.inject({
        method: "POST",
        url: "/v1/tenants/A/subscription/transition",
        headers: HA(),
        payload: { planVersionId: planId, mode: "DOWNGRADE" },
      });
      expect(r2.statusCode).toBe(422);
    });
  });
});

describe("error-paths 2 — falha de infra no boundary do pg (sem mock de domínio)", () => {
  beforeAll(async () => {
    db = db ?? (await startTestDb());
  });
  afterAll(async () => {
    await db.teardown();
  });

  const cases: Array<{
    name: string;
    pattern: RegExp;
    message: string;
    method: string;
    url: string;
    payload?: unknown;
    admin?: boolean;
  }> = [
    {
      name: "GET /v1/finance/integrity — falha no audit insert → 500",
      pattern: /INSERT INTO audit_records/,
      message: "boom",
      method: "GET",
      url: "/v1/finance/integrity",
    },
    {
      name: "GET /v1/leads/:id/attribution — falha na leitura → 500",
      pattern: /FROM lead_source_attribution/,
      message: "boom",
      method: "GET",
      url: `/v1/leads/${U()}/attribution`,
    },
    {
      name: "POST /v1/funnel/snapshot — falha no funil → 500",
      pattern: /FROM pipeline_stages/,
      message: "boom",
      method: "POST",
      url: "/v1/funnel/snapshot",
      payload: {},
    },
    {
      name: "POST /v1/webhook-dispatch — falha no outbox → 500",
      pattern: /FROM outbox_events/,
      message: "boom",
      method: "POST",
      url: "/v1/webhook-dispatch",
      payload: {},
    },
    {
      name: "POST /v1/comm-sync — falha no outbox → 500",
      pattern: /FROM outbox_events/,
      message: "boom",
      method: "POST",
      url: "/v1/comm-sync",
      payload: {},
    },
    {
      name: "PUT messaging providers — falha msg /internal/ → 500 erro interno",
      pattern: /messaging_providers/,
      message: "internal failure",
      method: "PUT",
      url: "/v1/tenants/A/messaging/providers",
      payload: { channel: "EMAIL", providerName: "p", config: {} },
      admin: true,
    },
    {
      name: "POST messaging opt-out — falha genérica → 500 erro interno",
      pattern: /opt_outs/,
      message: "boom",
      method: "POST",
      url: "/v1/tenants/A/messaging/opt-out",
      payload: { channel: "EMAIL", recipient: "r" },
    },
    {
      name: "POST /v1/comm-event-defs — falha no insert → 500",
      pattern: /comm_event_defs/,
      message: "boom",
      method: "POST",
      url: "/v1/comm-event-defs",
      payload: { eventKey: "cov.evt", channel: "inapp", name: "n", templateBody: "b" },
    },
    {
      name: "POST /v1/reminders/generate — falha nas policies → 500",
      pattern: /reminder_policies/,
      message: "boom",
      method: "POST",
      url: "/v1/reminders/generate",
      payload: {},
    },
    {
      name: "POST /v1/reminders/dispatch — falha nos reminders → 500",
      pattern: /FROM reminders/,
      message: "boom",
      method: "POST",
      url: "/v1/reminders/dispatch",
      payload: {},
    },
    {
      name: "POST /v1/holidays — falha no insert → 500",
      pattern: /INSERT INTO holidays/,
      message: "boom",
      method: "POST",
      url: "/v1/holidays",
      payload: { date: "2027-05-01", name: "H" },
    },
    {
      name: "POST /v1/tuition/plans — falha no insert → 500",
      pattern: /INSERT INTO tuition_plans/,
      message: "boom",
      method: "POST",
      url: "/v1/tuition/plans",
      payload: { name: "T", amountCents: 100, dueDay: 5 },
    },
  ];

  for (const c of cases) {
    it(c.name, async () => {
      // tokens criados no describe anterior (mesmo DB); só a query alvo falha
      const injApp = await buildApp({ pool: failOn(db.pool, c.pattern, c.message), logger: false });
      try {
        const r = await injApp.inject({
          method: c.method,
          url: c.url,
          headers: { authorization: `Bearer ${c.admin ? admToken : opToken}` },
          ...(c.payload !== undefined ? { payload: c.payload } : {}),
        } as never);
        expect(r.statusCode).toBe(500);
        expect((r.json() as { error?: string }).error).toBeDefined();
      } finally {
        await injApp.close();
      }
    });
  }
});

describe("error-paths 2 — pool quebrado (propagação de erro de infra)", () => {
  const broken = {
    query: () => Promise.reject(new Error("db down")),
    connect: () => Promise.reject(new Error("db down")),
  } as unknown as Pool;
  let brokenApp: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    brokenApp = await buildApp({ pool: broken, logger: false });
  });
  afterAll(async () => {
    await brokenApp.close();
  });

  it("POST /v1/auth/login com DB caído → 500 (rethrow fora do catch)", async () => {
    const r = await brokenApp.inject({
      method: "POST",
      url: "/v1/auth/login",
      remoteAddress: "10.9.9.9",
      payload: { email: "x@y.z", password: "1234567890" },
    });
    expect(r.statusCode).toBe(500);
  });

  it("GET /v1/auth/me com DB caído → 500 (requireAuth rethrow)", async () => {
    const r = await brokenApp.inject({
      method: "GET",
      url: "/v1/auth/me",
      headers: { authorization: "Bearer anything" },
    });
    expect(r.statusCode).toBe(500);
  });

  it("POST /v1/messaging/webhook/:channel com DB caído → 500 erro interno", async () => {
    const r = await brokenApp.inject({
      method: "POST",
      url: "/v1/messaging/webhook/EMAIL",
      headers: { "x-webhook-signature": "v1=abc" },
      payload: { providerMessageId: "m1", status: "DELIVERED" },
    });
    expect(r.statusCode).toBe(500);
    expect((r.json() as { error: string }).error).toBe("erro interno");
  });
});
