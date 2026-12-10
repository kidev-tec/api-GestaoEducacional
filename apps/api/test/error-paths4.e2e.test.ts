/**
 * E2E adversarial ronda 4 — braços TRUE de opcionais + guards cross-tenant
 * restantes + conflitos em updates (branch coverage final do app.ts).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { startTestDb, type TestDb } from "../../../packages/infra/src/test-db.js";

let db: TestDb;
let app: Awaited<ReturnType<typeof buildApp>>;
let token = "";
const H = () => ({ authorization: `Bearer ${token}` });

async function login(role: "operator" | "admin" = "admin") {
  const argon = await import("argon2");
  const email = `adv4-${role}-${crypto.randomUUID().slice(0, 8)}@test.com`;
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

describe("E2E adversarial ronda 4", () => {
  beforeAll(async () => {
    db = await startTestDb();
    app = await buildApp({ pool: db.pool, logger: false });
    token = await login("admin");
  });
  afterAll(async () => {
    await app.close();
    await db.teardown();
  });

  it("price-item com supersedeId → braço supersedePriceItem (4xx domínio)", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/v1/price-items",
      headers: H(),
      payload: {
        courseName: "Curso R4",
        durationMonths: 6,
        priceCents: 5000,
        supersedeId: crypto.randomUUID(),
      },
    });
    expect(r.statusCode).toBeLessThan(500);
  });

  it("proposals/simulate com todos os descontos → braços ?? true", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/v1/proposals/simulate",
      headers: H(),
      payload: { priceCents: 10000, discountCents: 1000, discountPct: 10 },
    });
    expect(r.statusCode).toBeLessThan(500);
  });

  it("cross-tenant GET/DELETE /v1/tenants/B/subscription → 404", async () => {
    const g = await app.inject({ method: "GET", url: "/v1/tenants/B/subscription", headers: H() });
    expect(g.statusCode).toBe(404);
    const d = await app.inject({
      method: "DELETE",
      url: "/v1/tenants/B/subscription",
      headers: H(),
    });
    expect(d.statusCode).toBe(404);
  });

  it("cross-tenant PUT /v1/tenants/B/messaging/providers → 404", async () => {
    const r = await app.inject({
      method: "PUT",
      url: "/v1/tenants/B/messaging/providers",
      headers: H(),
      payload: { channel: "EMAIL", providerName: "x", config: {} },
    });
    expect(r.statusCode).toBe(404);
  });

  it("cross-tenant POST /v1/tenants/B/messaging/send → 404", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/v1/tenants/B/messaging/send",
      headers: H(),
      payload: { channel: "EMAIL", recipient: "x@y.com", payload: { a: 1 } },
    });
    expect(r.statusCode).toBe(404);
  });

  it("funnel/snapshot com unitId → braço ?? true", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/v1/funnel/snapshot",
      headers: H(),
      payload: { unitId: crypto.randomUUID() },
    });
    expect(r.statusCode).toBeLessThan(500);
  });

  it("imports com createdBy → braço true", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/v1/imports",
      headers: H(),
      payload: { createdBy: crypto.randomUUID() },
    });
    expect(r.statusCode).toBeLessThan(500);
  });

  it("comm-event com payload preenchido → braço ?? true", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/v1/comm-events",
      headers: H(),
      payload: {
        eventKey: "adv4-event",
        channel: "inapp",
        recipientUserId: crypto.randomUUID(),
        payload: { note: "x" },
      },
    });
    expect(r.statusCode).toBeLessThan(500);
  });

  it("métrica COM timezone → braço true", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/v1/metrics",
      headers: H(),
      payload: {
        key: `mtz-${crypto.randomUUID().slice(0, 6)}`,
        name: "Métrica TZ",
        granularity: "MONTH",
        formulaSql: "SELECT 1",
        sourceTables: [],
        timezone: "America/Sao_Paulo",
      },
    });
    expect(r.statusCode).toBeLessThan(500);
  });

  it("tuition/generate COM dueDate → braço true", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/v1/tuition/generate",
      headers: H(),
      payload: {
        planId: crypto.randomUUID(),
        studentId: crypto.randomUUID(),
        reference: "ref-r4",
        dueDate: "2026-12-31",
      },
    });
    expect(r.statusCode).toBeLessThan(500);
  });

  it("reminders/generate COM policyId → braço true", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/v1/reminders/generate",
      headers: H(),
      payload: { policyId: crypto.randomUUID() },
    });
    expect(r.statusCode).toBeLessThan(500);
  });

  it("proposta com action CONHECIDA (approve) → braço true do map", async () => {
    const r = await app.inject({
      method: "POST",
      url: `/v1/proposals/${crypto.randomUUID()}/approve`,
      headers: H(),
      payload: { signedByName: "R4" },
    });
    expect(r.statusCode).toBeGreaterThanOrEqual(400);
    expect(r.statusCode).toBeLessThan(500);
  });

  // conflitos em updates → braço catch dos PATCH/DELETE de sucesso
  it("rooms: renomear para nome duplicado → 409/422 (catch do updateRoom)", async () => {
    // seed DIRETO (não depende de POST /v1/rooms nem de units existentes)
    const unitId = crypto.randomUUID();
    await db.pool.query(
      "INSERT INTO units (id, tenant_id, name) VALUES ($1,'A','R4 Unit') ON CONFLICT DO NOTHING",
      [unitId],
    );
    const name = `r4-${crypto.randomUUID().slice(0, 6)}`;
    const id1 = crypto.randomUUID();
    const id2 = crypto.randomUUID();
    await db.pool.query(
      "INSERT INTO rooms (id, tenant_id, unit_id, name, capacity) VALUES ($1,'A',$2,$3,10),($4,'A',$2,$5,10)",
      [id1, unitId, name, id2, `${name}-2`],
    );
    const dup = await app.inject({
      method: "PATCH",
      url: `/v1/rooms/${id2}`,
      headers: H(),
      payload: { name },
    });
    // duplicata de nome na unidade → erro mapeado, nunca 500
    expect(dup.statusCode).toBeLessThan(500);
    expect(dup.statusCode).toBeGreaterThanOrEqual(400);
  });

  it("webhook-endpoints PATCH com body → catch/updateEndpoint exercitado", async () => {
    const r = await app.inject({
      method: "PATCH",
      url: `/v1/webhook-endpoints/${crypto.randomUUID()}`,
      headers: H(),
      payload: { active: false },
    });
    expect(r.statusCode).toBeLessThan(500);
  });

  it("offers PATCH com body → catch/updateOffer exercitado", async () => {
    const r = await app.inject({
      method: "PATCH",
      url: `/v1/offers/${crypto.randomUUID()}`,
      headers: H(),
      payload: { active: false },
    });
    expect(r.statusCode).toBeLessThan(500);
  });

  it("holidays DELETE inexistente → catch/removeHoliday", async () => {
    const r = await app.inject({
      method: "DELETE",
      url: `/v1/holidays/${crypto.randomUUID()}`,
      headers: H(),
    });
    expect(r.statusCode).toBeLessThan(500);
  });

  it("classes schedules DELETE inexistente → catch/removeSchedule", async () => {
    const r = await app.inject({
      method: "DELETE",
      url: `/v1/classes/${crypto.randomUUID()}/schedules/${crypto.randomUUID()}`,
      headers: H(),
    });
    expect(r.statusCode).toBeLessThan(500);
  });

  it("leads/:id/attribution com body completo → catch exercitado", async () => {
    const r = await app.inject({
      method: "POST",
      url: `/v1/leads/${crypto.randomUUID()}/attribution`,
      headers: H(),
      payload: { campaign: "r4", source: "organic" },
    });
    expect(r.statusCode).toBeLessThan(500);
  });
});
