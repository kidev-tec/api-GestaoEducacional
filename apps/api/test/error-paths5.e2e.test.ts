/**
 * E2E adversarial ronda 5 — braços NULLISH de opcionais:
 * requests SEM body / SEM campo opcional (braço ?? default), e o braço
 * "equal" do guard de tenant (GET legítimo).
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
  const email = `adv5-${role}-${crypto.randomUUID().slice(0, 8)}@test.com`;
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

describe("E2E adversarial ronda 5", () => {
  beforeAll(async () => {
    db = await startTestDb();
    app = await buildApp({ pool: db.pool, logger: false });
    token = await login("admin");
  });
  afterAll(async () => {
    await app.close();
    await db.teardown();
  });

  it("price-item SEM supersedeId → braço nullish (createPriceItem)", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/v1/price-items",
      headers: H(),
      payload: { courseName: "R5 Curso", durationMonths: 3, priceCents: 300 },
    });
    expect(r.statusCode).toBe(201);
  });

  it("proposals/simulate SEM descontos → braços ?? 0 / ?? null", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/v1/proposals/simulate",
      headers: H(),
      payload: { priceCents: 1000 },
    });
    expect(r.statusCode).toBe(200);
  });

  it("leads/:id/attribution SEM body → braço body ?? {}", async () => {
    const r = await app.inject({
      method: "POST",
      url: `/v1/leads/${crypto.randomUUID()}/attribution`,
      headers: H(),
    } as never);
    expect(r.statusCode).toBeLessThan(500);
  });

  it("funnel/snapshot SEM body → braço body ?? {}", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/v1/funnel/snapshot",
      headers: H(),
    } as never);
    expect(r.statusCode).toBeLessThan(500);
  });

  it("comm-event SEM payload → braço payload ?? {}", async () => {
    const r = await app.inject({
      method: "POST",
      url: "/v1/comm-events",
      headers: H(),
      payload: { eventKey: "r5-event", channel: "inapp" },
    });
    expect(r.statusCode).toBeLessThan(500);
  });

  it("GET /v1/tenants/A/subscription (legítimo) → braço equal do guard", async () => {
    const r = await app.inject({ method: "GET", url: "/v1/tenants/A/subscription", headers: H() });
    expect(r.statusCode).toBe(200);
  });

  it("logout válido e inválido → 204/401 (braços do reply.sent)", async () => {
    const ok = await app.inject({ method: "POST", url: "/v1/auth/logout", headers: H() });
    expect([200, 204]).toContain(ok.statusCode);
    const bad = await app.inject({
      method: "POST",
      url: "/v1/auth/logout",
      headers: { authorization: "Bearer invalido" },
    });
    expect(bad.statusCode).toBe(401);
  });
});
