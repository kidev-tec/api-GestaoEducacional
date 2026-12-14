/**
 * F3-A — Rework findings financeiros (PR #2, composer-pastes 04-33-00).
 * A01 FK composta de class_id + 422 cross-tenant; A02 guardian RESTRICT;
 * A03 installments exige ACTIVE; A04 supersede nasce ACTIVE (invariante);
 * A06 aging por saldo (parcial); A09 corrida determinística → 409.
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
  operatorA = await seed(`f3a-ops-a-${randomUUID().slice(0, 8)}@test`, "A");
  operatorB = await seed(`f3a-ops-b-${randomUUID().slice(0, 8)}@test`, "B");
}, 120_000);
afterAll(async () => {
  await app.close();
  await db.teardown();
}, 120_000);

const TERMS = { totalCents: 60000, installmentCount: 4, dueDay: 5 };

/** Cria vertical mínima no tenant dado; devolve ids. */
async function seedVertical(tenant: "A" | "B") {
  const token = tenant === "A" ? operatorA : operatorB;
  const unit = await app.inject({
    method: "POST",
    url: "/v1/units",
    headers: H(token),
    payload: { name: `Unid F3A ${randomUUID().slice(0, 8)}` },
  });
  const unitId = (unit.json() as { id: string }).id;
  const person = await app.inject({
    method: "POST",
    url: "/v1/people",
    headers: H(token),
    payload: { kind: "STUDENT", name: "Aluno F3A", unitId },
  });
  const course = await app.inject({
    method: "POST",
    url: "/v1/courses",
    headers: H(token),
    payload: { name: `Curso F3A ${randomUUID().slice(0, 8)}` },
  });
  const klass = await app.inject({
    method: "POST",
    url: "/v1/classes",
    headers: H(token),
    payload: {
      courseId: (course.json() as { id: string }).id,
      unitId,
      name: `Turma F3A ${randomUUID().slice(0, 8)}`,
      capacity: 30,
    },
  });
  return {
    unitId,
    personId: (person.json() as { id: string }).id,
    courseId: (course.json() as { id: string }).id,
    classId: (klass.json() as { id: string }).id,
  };
}

/** Enrollment DRAFT + contrato assinado ACTIVE (sem parcelas). */
async function seedActiveContract(tenant: "A" | "B") {
  const v = await seedVertical(tenant);
  const token = tenant === "A" ? operatorA : operatorB;
  const enrollment = await app.inject({
    method: "POST",
    url: "/v1/course-enrollments",
    headers: H(token),
    payload: { personId: v.personId, courseId: v.courseId, classId: v.classId },
  });
  expect(enrollment.statusCode, enrollment.body).toBe(201);
  const enrollmentId = (enrollment.json() as { id: string }).id;
  const contract = await app.inject({
    method: "POST",
    url: `/v1/course-enrollments/${enrollmentId}/contracts`,
    headers: H(token),
    payload: { terms: TERMS },
  });
  const contractId = (contract.json() as { id: string }).id;
  await app.inject({
    method: "POST",
    url: `/v1/contracts/${contractId}/sign`,
    headers: H(token),
    payload: { signedBy: "resp@test", signedVia: "eletrônica" },
  });
  return { ...v, enrollmentId, contractId };
}

const isoDaysAgo = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

describe("F3-A01 — isolamento de turmas (FK composta tenant+class)", () => {
  it("classId de OUTRO tenant na criação → 422 (FK composta barra cross-tenant)", async () => {
    const own = await seedVertical("A");
    const other = await seedVertical("B");
    const res = await app.inject({
      method: "POST",
      url: "/v1/course-enrollments",
      headers: H(operatorA),
      payload: { personId: own.personId, courseId: own.courseId, classId: other.classId },
    });
    expect(res.statusCode, res.body).toBe(422);
    // nada foi criado
    const count = await db.pool.query(
      "SELECT count(*)::int AS n FROM course_enrollments WHERE tenant_id = 'A' AND class_id = $1",
      [other.classId],
    );
    expect((count.rows[0] as { n: number }).n).toBe(0);
  });
  it("classId do PRÓPRIO tenant → 201 (regressão: FK não trava o caminho válido)", async () => {
    const v = await seedVertical("A");
    const res = await app.inject({
      method: "POST",
      url: "/v1/course-enrollments",
      headers: H(operatorA),
      payload: { personId: v.personId, courseId: v.courseId, classId: v.classId },
    });
    expect(res.statusCode, res.body).toBe(201);
  });
  it("GET cross-tenant de enrollment → 404 uniforme", async () => {
    const v = await seedVertical("A");
    const created = await app.inject({
      method: "POST",
      url: "/v1/course-enrollments",
      headers: H(operatorA),
      payload: { personId: v.personId, courseId: v.courseId },
    });
    const id = (created.json() as { id: string }).id;
    const got = await app.inject({
      method: "GET",
      url: `/v1/course-enrollments/${id}`,
      headers: H(operatorB),
    });
    expect(got.statusCode).toBe(404);
  });
});

describe("F3-A02 — FK do responsável ON DELETE RESTRICT (não SET NULL)", () => {
  it("DELETE do guardian referenciado → 23503 (RESTRICT no banco)", async () => {
    const v = await seedVertical("A");
    const guardian = await app.inject({
      method: "POST",
      url: "/v1/people",
      headers: H(operatorA),
      payload: { kind: "GUARDIAN", name: "Resp F3A", unitId: v.unitId },
    });
    const guardianId = (guardian.json() as { id: string }).id;
    const created = await app.inject({
      method: "POST",
      url: "/v1/course-enrollments",
      headers: H(operatorA),
      payload: { personId: v.personId, courseId: v.courseId },
    });
    const enrollmentId = (created.json() as { id: string }).id;
    await db.pool.query(
      "UPDATE course_enrollments SET guardian_person_id = $1 WHERE tenant_id = 'A' AND id = $2",
      [guardianId, enrollmentId],
    );
    await expect(
      db.pool.query("DELETE FROM people WHERE tenant_id = 'A' AND id = $1", [guardianId]),
    ).rejects.toMatchObject({ code: "23503" });
  });
  it("guardian NÃO referenciado pode ser apagado (regressão do caminho válido)", async () => {
    const v = await seedVertical("A");
    const guardian = await app.inject({
      method: "POST",
      url: "/v1/people",
      headers: H(operatorA),
      payload: { kind: "GUARDIAN", name: "Resp Livre", unitId: v.unitId },
    });
    const res = await db.pool.query("DELETE FROM people WHERE tenant_id = 'A' AND id = $1", [
      (guardian.json() as { id: string }).id,
    ]);
    expect(res.rowCount).toBe(1);
  });
});

describe("F3-A03 — geração de parcelas exige contrato ACTIVE", () => {
  it("contrato DRAFT → 422, nunca gera", async () => {
    const v = await seedVertical("A");
    const enrollment = await app.inject({
      method: "POST",
      url: "/v1/course-enrollments",
      headers: H(operatorA),
      payload: { personId: v.personId, courseId: v.courseId },
    });
    const enrollmentId = (enrollment.json() as { id: string }).id;
    const contract = await app.inject({
      method: "POST",
      url: `/v1/course-enrollments/${enrollmentId}/contracts`,
      headers: H(operatorA),
      payload: { terms: TERMS },
    });
    const draftId = (contract.json() as { id: string }).id;
    const res = await app.inject({
      method: "POST",
      url: `/v1/contracts/${draftId}/installments`,
      headers: H(operatorA),
    });
    expect(res.statusCode, res.body).toBe(422);
    const count = await db.pool.query(
      "SELECT count(*)::int AS n FROM tuitions WHERE tenant_id = 'A' AND contract_id = $1",
      [draftId],
    );
    expect((count.rows[0] as { n: number }).n).toBe(0);
  });
  it("contrato SUPERSEDED → 422", async () => {
    const seeded = await seedActiveContract("A");
    const sup = await app.inject({
      method: "POST",
      url: `/v1/contracts/${seeded.contractId}/supersede`,
      headers: H(operatorA),
      payload: { terms: { ...TERMS, totalCents: 70000 } },
    });
    expect(sup.statusCode, sup.body).toBe(201);
    const res = await app.inject({
      method: "POST",
      url: `/v1/contracts/${seeded.contractId}/installments`,
      headers: H(operatorA),
    });
    expect(res.statusCode, res.body).toBe(422);
  });
  it("contrato ACTIVE → 201 (regressão do caminho válido)", async () => {
    const seeded = await seedActiveContract("A");
    const res = await app.inject({
      method: "POST",
      url: `/v1/contracts/${seeded.contractId}/installments`,
      headers: H(operatorA),
    });
    expect(res.statusCode, res.body).toBe(201);
  });
});

describe("F3-A04 — supersede atômico: nunca zero contratos ACTIVE", () => {
  it("v2 nasce ACTIVE; invariante exatamente 1 ACTIVE por matrícula", async () => {
    const seeded = await seedActiveContract("A");
    const sup = await app.inject({
      method: "POST",
      url: `/v1/contracts/${seeded.contractId}/supersede`,
      headers: H(operatorA),
      payload: { terms: { ...TERMS, totalCents: 90000 } },
    });
    expect(sup.statusCode, sup.body).toBe(201);
    const v2 = sup.json() as { id: string; version: number; status: string };
    expect(v2.version).toBe(2);
    expect(v2.status).toBe("ACTIVE");
    const invariant = await db.pool.query(
      "SELECT count(*)::int AS n FROM contracts WHERE tenant_id = 'A' AND enrollment_id = $1 AND status = 'ACTIVE'",
      [seeded.enrollmentId],
    );
    expect((invariant.rows[0] as { n: number }).n).toBe(1);
    const v1 = await app.inject({
      method: "GET",
      url: `/v1/contracts/${seeded.contractId}`,
      headers: H(operatorA),
    });
    expect((v1.json() as { status: string; supersededBy: string }).status).toBe("SUPERSEDED");
  });
  it("matrícula segue elegível a ACTIVE após supersede (contrato vigente existe)", async () => {
    const seeded = await seedActiveContract("A");
    await app.inject({
      method: "POST",
      url: `/v1/contracts/${seeded.contractId}/supersede`,
      headers: H(operatorA),
      payload: { terms: TERMS },
    });
    const transition = await app.inject({
      method: "POST",
      url: `/v1/course-enrollments/${seeded.enrollmentId}/transition`,
      headers: H(operatorA),
      payload: { to: "ACTIVE" },
    });
    expect(transition.statusCode, transition.body).toBe(200);
  });
});

describe("F3-A06 — aging por saldo com pagamento parcial", () => {
  it("parcela 15000 com 5000 pagos conta 10000 no bucket", async () => {
    const seeded = await seedActiveContract("A");
    const gen = await app.inject({
      method: "POST",
      url: `/v1/contracts/${seeded.contractId}/installments`,
      headers: H(operatorA),
    });
    expect(gen.statusCode, gen.body).toBe(201);
    // vencimento no passado (bucket 31-60)
    await db.pool.query(
      "UPDATE tuitions SET due_date = $1::date WHERE tenant_id = 'A' AND contract_id = $2 AND reference = $3",
      [isoDaysAgo(40), seeded.contractId, `ctr-${seeded.contractId}/1`],
    );
    const t = await db.pool.query(
      "SELECT id FROM tuitions WHERE tenant_id = 'A' AND contract_id = $1 AND reference = $2",
      [seeded.contractId, `ctr-${seeded.contractId}/1`],
    );
    const tuitionId = String((t.rows[0] as { id: string }).id);
    // pagamento PARCIAL direto no ledger (não há rota de parcial — dado sintético)
    const entryId = randomUUID();
    await db.pool.query(
      "INSERT INTO ledger_entries (id, tenant_id, type, amount_cents) VALUES ($1,'A','PAYMENT',5000)",
      [entryId],
    );
    await db.pool.query(
      "INSERT INTO payment_allocations (id, tenant_id, tuition_id, ledger_entry_id) VALUES ($1,'A',$2,$3)",
      [randomUUID(), tuitionId, entryId],
    );
    const aging = await app.inject({
      method: "GET",
      url: `/v1/contracts/${seeded.contractId}/aging`,
      headers: H(operatorA),
    });
    expect(aging.statusCode, aging.body).toBe(200);
    const a = aging.json() as {
      buckets: Record<string, { count: number; amountCents: number }>;
      totalOverdueCents: number;
    };
    expect(a.buckets["31-60"]).toEqual({ count: 1, amountCents: 10000 });
    expect(a.totalOverdueCents).toBe(10000);
  });
});

describe("F3-A09 — transição de matrícula: corrida determinística → 409", () => {
  it("status muda entre leitura e UPDATE → 409 VersionConflict (não 200 cego)", async () => {
    const seeded = await seedActiveContract("A");
    // transação externa muda o status SEM commit; o POST bloqueia no row lock;
    // o COMMIT resolve como UPDATE condicional sem match → 409.
    const external = await db.pool.connect();
    let elapsed = 0;
    try {
      await external.query("BEGIN");
      await external.query(
        "UPDATE course_enrollments SET status = 'CANCELED' WHERE tenant_id = 'A' AND id = $1",
        [seeded.enrollmentId],
      );
      const started = Date.now();
      const pending = app.inject({
        method: "POST",
        url: `/v1/course-enrollments/${seeded.enrollmentId}/transition`,
        headers: H(operatorA),
        payload: { to: "ACTIVE" },
      });
      await new Promise((r) => setTimeout(r, 600));
      await external.query("COMMIT");
      const res = await pending;
      elapsed = Date.now() - started;
      expect(res.statusCode, res.body).toBe(409);
      // bloqueio real: o POST esperou o lock externo (fast-fail seria corrida falsa)
      expect(elapsed).toBeGreaterThanOrEqual(550);
      const final = await db.pool.query(
        "SELECT status FROM course_enrollments WHERE tenant_id = 'A' AND id = $1",
        [seeded.enrollmentId],
      );
      expect((final.rows[0] as { status: string }).status).toBe("CANCELED");
    } finally {
      await external.query("ROLLBACK").catch(() => {});
      external.release();
    }
  });
});
