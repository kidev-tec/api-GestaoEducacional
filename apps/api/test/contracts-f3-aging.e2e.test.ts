/**
 * F3-5 — E2E J4 (fechamento vertical): enrollment → contract → sign →
 * installments → 1 pagamento (settleTuition/PAYMENT do ledger 001) →
 * aging coerente. Dados sintéticos via UPDATE direto (due_date no passado).
 * Adversarial: cross-tenant 404, inexistente 404, UUID inválido 400 — sem 500.
 * GAP: pagamento parcial não suportado (settleTuition exige valor exato).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp, resetLoginLimiter } from "../src/app.js";
import { startTestDb, type TestDb } from "../../../packages/infra/src/test-db.js";

let db: TestDb;
let app: Awaited<ReturnType<typeof buildApp>>;
let operatorA = "";
let operatorB = "";

const H = (token: string) => ({ authorization: `Bearer ${token}` });

beforeAll(async () => {
  db = await startTestDb();
  app = await buildApp({ pool: db.pool });
  resetLoginLimiter();
  const argon = await import("argon2");
  const hash = await argon.hash("correct-horse-123", { type: argon.argon2id });
  const seed = async (email: string, tenant: string) => {
    await db.pool.query(
      "INSERT INTO users (id, tenant_id, email, password_hash, role) VALUES ($1,$2,$3,$4,'operator') ON CONFLICT DO NOTHING",
      [randomUUID(), tenant, email, hash],
    );
    const login = await app.inject({
      method: "POST",
      url: "/v1/auth/login",
      payload: { email, password: "correct-horse-123" },
    });
    return (login.json() as { token: string }).token;
  };
  operatorA = await seed(`f35-ops-a-${randomUUID().slice(0, 8)}@test`, "A");
  operatorB = await seed(`f35-ops-b-${randomUUID().slice(0, 8)}@test`, "B");
}, 120_000);
afterAll(async () => {
  await app.close();
  await db.teardown();
}, 120_000);

const TERMS = { totalCents: 60000, installmentCount: 4, dueDay: 5 };

const isoDaysAgo = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

describe("F3-5 J4 — vertical mensalidades + inadimplência", () => {
  it("J4: enrollment → contract → sign → installments → pagamento → aging", async () => {
    // vertical completo
    const unit = await app.inject({
      method: "POST",
      url: "/v1/units",
      headers: H(operatorA),
      payload: { name: `Unid F35 ${randomUUID().slice(0, 8)}` },
    });
    const unitId = (unit.json() as { id: string }).id;
    const person = await app.inject({
      method: "POST",
      url: "/v1/people",
      headers: H(operatorA),
      payload: { kind: "STUDENT", name: "Aluno J4", unitId },
    });
    expect(person.statusCode, person.body).toBe(201);
    const studentId = (person.json() as { id: string }).id;
    const course = await app.inject({
      method: "POST",
      url: "/v1/courses",
      headers: H(operatorA),
      payload: { name: `Curso J4 ${randomUUID().slice(0, 8)}` },
    });
    const courseId = (course.json() as { id: string }).id;

    const enrollment = await app.inject({
      method: "POST",
      url: "/v1/course-enrollments",
      headers: H(operatorA),
      payload: { personId: studentId, courseId },
    });
    expect(enrollment.statusCode, enrollment.body).toBe(201);
    const enrollmentId = (enrollment.json() as { id: string }).id;

    const contractRes = await app.inject({
      method: "POST",
      url: `/v1/course-enrollments/${enrollmentId}/contracts`,
      headers: H(operatorA),
      payload: { terms: TERMS },
    });
    expect(contractRes.statusCode, contractRes.body).toBe(201);
    const contractId = (contractRes.json() as { id: string }).id;

    const sign = await app.inject({
      method: "POST",
      url: `/v1/contracts/${contractId}/sign`,
      headers: H(operatorA),
      payload: { signedBy: "resp@test", signedVia: "eletrônica" },
    });
    expect(sign.statusCode, sign.body).toBe(200);

    const gen = await app.inject({
      method: "POST",
      url: `/v1/contracts/${contractId}/installments`,
      headers: H(operatorA),
    });
    expect(gen.statusCode, gen.body).toBe(201);
    const installments = (gen.json() as { installments: { amountCents: number }[] }).installments;
    expect(installments).toHaveLength(4);

    // dados sintéticos: vencimentos no passado (um por bucket)
    for (const [seq, days] of [
      ["1", 70],
      ["2", 40],
      ["3", 20],
      ["4", 5],
    ] as const) {
      await db.pool.query(
        `UPDATE tuitions SET due_date = $1::date WHERE tenant_id = 'A' AND contract_id = $2 AND reference = $3`,
        [isoDaysAgo(days), contractId, `ctr-${contractId}/${seq}`],
      );
    }

    const aging1 = await app.inject({
      method: "GET",
      url: `/v1/contracts/${contractId}/aging`,
      headers: H(operatorA),
    });
    expect(aging1.statusCode, aging1.body).toBe(200);
    const a1 = aging1.json() as {
      buckets: Record<string, { count: number; amountCents: number }>;
      totalOverdueCents: number;
      oldestDueDate: string;
    };
    expect(a1.buckets).toEqual({
      "0-15": { count: 1, amountCents: 15000 },
      "16-30": { count: 1, amountCents: 15000 },
      "31-60": { count: 1, amountCents: 15000 },
      "60+": { count: 1, amountCents: 15000 },
    });
    expect(a1.totalOverdueCents).toBe(60000);
    expect(a1.oldestDueDate).toBe(isoDaysAgo(70));

    // 1 pagamento via ledger (PAYMENT 001): quita a parcela mais antiga
    const oldest = await db.pool.query(
      `SELECT id FROM tuitions WHERE tenant_id = 'A' AND contract_id = $1 AND reference = $2`,
      [contractId, `ctr-${contractId}/1`],
    );
    const tuitionId = String((oldest.rows[0] as { id: string }).id);
    const settle = await app.inject({
      method: "POST",
      url: `/v1/tuition/${tuitionId}/settle`,
      headers: H(operatorA),
      payload: { paymentAmountCents: 15000, idempotencyKey: randomUUID() },
    });
    expect(settle.statusCode, settle.body).toBe(200);

    const aging2 = await app.inject({
      method: "GET",
      url: `/v1/contracts/${contractId}/aging`,
      headers: H(operatorA),
    });
    expect(aging2.statusCode).toBe(200);
    const a2 = aging2.json() as typeof a1;
    expect(a2.buckets["60+"]).toEqual({ count: 0, amountCents: 0 });
    expect(a2.buckets["31-60"]).toEqual({ count: 1, amountCents: 15000 });
    expect(a2.totalOverdueCents).toBe(45000);
    expect(a2.oldestDueDate).toBe(isoDaysAgo(40));
  });

  it("zero débito (contrato sem vencidas) → todos buckets 0, oldest null", async () => {
    // contrato novo com parcelas futuras (recém-geradas)
    const unit = await app.inject({
      method: "POST",
      url: "/v1/units",
      headers: H(operatorA),
      payload: { name: `Unid F35b ${randomUUID().slice(0, 8)}` },
    });
    const unitId = (unit.json() as { id: string }).id;
    const person = await app.inject({
      method: "POST",
      url: "/v1/people",
      headers: H(operatorA),
      payload: { kind: "STUDENT", name: "Aluno Zero", unitId },
    });
    const studentId = (person.json() as { id: string }).id;
    const course = await app.inject({
      method: "POST",
      url: "/v1/courses",
      headers: H(operatorA),
      payload: { name: `Curso Zero ${randomUUID().slice(0, 8)}` },
    });
    const enrollment = await app.inject({
      method: "POST",
      url: "/v1/course-enrollments",
      headers: H(operatorA),
      payload: { personId: studentId, courseId: (course.json() as { id: string }).id },
    });
    const enrollmentId = (enrollment.json() as { id: string }).id;
    const contractRes = await app.inject({
      method: "POST",
      url: `/v1/course-enrollments/${enrollmentId}/contracts`,
      headers: H(operatorA),
      payload: { terms: TERMS },
    });
    const contractId = (contractRes.json() as { id: string }).id;
    await app.inject({
      method: "POST",
      url: `/v1/contracts/${contractId}/sign`,
      headers: H(operatorA),
      payload: { signedBy: "r", signedVia: "portal" },
    });
    const gen = await app.inject({
      method: "POST",
      url: `/v1/contracts/${contractId}/installments`,
      headers: H(operatorA),
    });
    expect(gen.statusCode).toBe(201);

    const aging = await app.inject({
      method: "GET",
      url: `/v1/contracts/${contractId}/aging`,
      headers: H(operatorA),
    });
    expect(aging.statusCode, aging.body).toBe(200);
    const a = aging.json() as {
      buckets: Record<string, { count: number; amountCents: number }>;
      totalOverdueCents: number;
      oldestDueDate: string | null;
    };
    expect(a.buckets).toEqual({
      "0-15": { count: 0, amountCents: 0 },
      "16-30": { count: 0, amountCents: 0 },
      "31-60": { count: 0, amountCents: 0 },
      "60+": { count: 0, amountCents: 0 },
    });
    expect(a.totalOverdueCents).toBe(0);
    expect(a.oldestDueDate).toBeNull();
  });

  it("adversarial: cross-tenant 404, inexistente 404, UUID inválido 400 — sem 500", async () => {
    // pega um contrato existente do tenant A (via listagem de matrícula criada no J4)
    const rows = await db.pool.query(
      "SELECT id FROM contracts WHERE tenant_id = 'A' ORDER BY created_at LIMIT 1",
    );
    const contractId = String((rows.rows[0] as { id: string }).id);

    const cross = await app.inject({
      method: "GET",
      url: `/v1/contracts/${contractId}/aging`,
      headers: H(operatorB),
    });
    expect(cross.statusCode).toBe(404);
    expect(cross.json()).toEqual({ error: "contract" });

    const missing = await app.inject({
      method: "GET",
      url: `/v1/contracts/${randomUUID()}/aging`,
      headers: H(operatorA),
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toEqual({ error: "contract" });

    const invalid = await app.inject({
      method: "GET",
      url: "/v1/contracts/not-a-uuid/aging",
      headers: H(operatorA),
    });
    expect(invalid.statusCode).toBe(400);
  });
});
