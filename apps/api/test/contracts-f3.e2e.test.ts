/**
 * F3-3 — E2E HTTP: course_enrollments + contracts versionados + parcelas.
 * Cobre: happy path J3 (enrollment→contract→sign→installments), transição inválida
 * 422, sign duplicado 422, supersede 201+201, replay installments 200,
 * cross-tenant 404, terms inválidos 422, RBAC viewer 403.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp, resetLoginLimiter } from "../src/app.js";
import { startTestDb, type TestDb } from "../../../packages/infra/src/test-db.js";

let db: TestDb;
let app: Awaited<ReturnType<typeof buildApp>>;
let operatorA = "";
let viewerA = "";
let operatorB = "";

const H = (token: string) => ({ authorization: `Bearer ${token}` });

beforeAll(async () => {
  db = await startTestDb();
  app = await buildApp({ pool: db.pool });
  resetLoginLimiter();
  const argon = await import("argon2");
  const hash = await argon.hash("correct-horse-123", { type: argon.argon2id });
  const seed = async (email: string, tenant: string, role: "operator" | "viewer") => {
    await db.pool.query(
      "INSERT INTO users (id, tenant_id, email, password_hash, role) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING",
      [randomUUID(), tenant, email, hash, role],
    );
    const login = await app.inject({
      method: "POST",
      url: "/v1/auth/login",
      payload: { email, password: "correct-horse-123" },
    });
    return (login.json() as { token: string }).token;
  };
  operatorA = await seed(`f33-ops-a-${randomUUID().slice(0, 8)}@test`, "A", "operator");
  viewerA = await seed(`f33-view-a-${randomUUID().slice(0, 8)}@test`, "A", "viewer");
  operatorB = await seed(`f33-ops-b-${randomUUID().slice(0, 8)}@test`, "B", "operator");
}, 120_000);
afterAll(async () => {
  await app.close();
  await db.teardown();
}, 120_000);

let studentA = "";
let courseId = "";
let enrollmentId = "";
let contractV1 = "";
let contractV2 = "";

const TERMS = { totalCents: 120000, installmentCount: 6, dueDay: 5 };

async function seedStudentAndCourse() {
  const unit = await app.inject({
    method: "POST",
    url: "/v1/units",
    headers: H(operatorA),
    payload: { name: `Unid F33 ${randomUUID().slice(0, 8)}` },
  });
  const unitId = (unit.json() as { id: string }).id;
  const person = await app.inject({
    method: "POST",
    url: "/v1/people",
    headers: H(operatorA),
    payload: { kind: "STUDENT", name: "Aluno F33", unitId },
  });
  expect(person.statusCode, person.body).toBe(201);
  studentA = (person.json() as { id: string }).id;
  const course = await app.inject({
    method: "POST",
    url: "/v1/courses",
    headers: H(operatorA),
    payload: { name: `Curso F33 ${randomUUID().slice(0, 8)}` },
  });
  expect(course.statusCode, course.body).toBe(201);
  courseId = (course.json() as { id: string }).id;
}

describe("F3-3 contracts/enrollments", () => {
  it("viewer não cria matrícula (403); operator cria → 201 DRAFT", async () => {
    await seedStudentAndCourse();
    const forbidden = await app.inject({
      method: "POST",
      url: "/v1/course-enrollments",
      headers: H(viewerA),
      payload: { personId: studentA, courseId },
    });
    expect(forbidden.statusCode).toBe(403);

    const create = await app.inject({
      method: "POST",
      url: "/v1/course-enrollments",
      headers: H(operatorA),
      payload: { personId: studentA, courseId },
    });
    expect(create.statusCode, create.body).toBe(201);
    const e = create.json() as { id: string; status: string; personId: string };
    expect(e.status).toBe("DRAFT");
    expect(e.personId).toBe(studentA);
    enrollmentId = e.id;

    const got = await app.inject({
      method: "GET",
      url: `/v1/course-enrollments/${enrollmentId}`,
      headers: H(operatorA),
    });
    expect(got.statusCode).toBe(200);
    expect((got.json() as { id: string }).id).toBe(enrollmentId);

    const fk = await app.inject({
      method: "POST",
      url: "/v1/course-enrollments",
      headers: H(operatorA),
      payload: { personId: randomUUID(), courseId },
    });
    expect(fk.statusCode, fk.body).toBe(422);
  });

  it("cross-tenant: matrícula do tenant A não é visível no B → 404 uniforme", async () => {
    const got = await app.inject({
      method: "GET",
      url: `/v1/course-enrollments/${enrollmentId}`,
      headers: H(operatorB),
    });
    expect(got.statusCode).toBe(404);
    expect(got.json()).toEqual({ error: "enrollment" });
    const transition = await app.inject({
      method: "POST",
      url: `/v1/course-enrollments/${enrollmentId}/transition`,
      headers: H(operatorB),
      payload: { to: "CANCELED", reason: "x" },
    });
    expect(transition.statusCode).toBe(404);
  });

  it("transição inválida DRAFT→SUSPENDED → 422; UUID inexistente → 404", async () => {
    const invalid = await app.inject({
      method: "POST",
      url: `/v1/course-enrollments/${enrollmentId}/transition`,
      headers: H(operatorA),
      payload: { to: "SUSPENDED" },
    });
    expect(invalid.statusCode).toBe(422);
    const missing = await app.inject({
      method: "POST",
      url: `/v1/course-enrollments/${randomUUID()}/transition`,
      headers: H(operatorA),
      payload: { to: "ACTIVE" },
    });
    expect(missing.statusCode).toBe(404);
  });

  it("terms inválidos (totalCents 0 / dueDay 13) → 422", async () => {
    const zero = await app.inject({
      method: "POST",
      url: `/v1/course-enrollments/${enrollmentId}/contracts`,
      headers: H(operatorA),
      payload: { terms: { ...TERMS, totalCents: 0 } },
    });
    expect(zero.statusCode).toBe(422);
    const day = await app.inject({
      method: "POST",
      url: `/v1/course-enrollments/${enrollmentId}/contracts`,
      headers: H(operatorA),
      payload: { terms: { ...TERMS, dueDay: 13 } },
    });
    expect(day.statusCode).toBe(422);
  });

  it("contrato v1 DRAFT → sign 200 ACTIVE; sign duplicado → 422", async () => {
    const create = await app.inject({
      method: "POST",
      url: `/v1/course-enrollments/${enrollmentId}/contracts`,
      headers: H(operatorA),
      payload: { terms: TERMS },
    });
    expect(create.statusCode, create.body).toBe(201);
    const c = create.json() as { id: string; version: number; status: string };
    expect(c.version).toBe(1);
    expect(c.status).toBe("DRAFT");
    contractV1 = c.id;

    // Rework F1: segundo contrato v1 no MESMO enrollment (retry/duplo clique) → 409, nunca 500
    const duplicate = await app.inject({
      method: "POST",
      url: `/v1/course-enrollments/${enrollmentId}/contracts`,
      headers: H(operatorA),
      payload: { terms: TERMS },
    });
    expect(duplicate.statusCode, duplicate.body).toBe(409);
    expect(JSON.stringify(duplicate.body)).not.toContain("unique constraint");

    const sign = await app.inject({
      method: "POST",
      url: `/v1/contracts/${contractV1}/sign`,
      headers: H(operatorA),
      payload: { signedBy: "responsavel@test", signedVia: "eletrônica" },
    });
    expect(sign.statusCode, sign.body).toBe(200);
    expect((sign.json() as { status: string }).status).toBe("ACTIVE");

    const dup = await app.inject({
      method: "POST",
      url: `/v1/contracts/${contractV1}/sign`,
      headers: H(operatorA),
      payload: { signedBy: "responsavel@test", signedVia: "eletrônica" },
    });
    expect(dup.statusCode).toBe(422);
  });

  it("installments: 201 com Σ=total; replay idempotente → 200 mesmas parcelas", async () => {
    const gen = await app.inject({
      method: "POST",
      url: `/v1/contracts/${contractV1}/installments`,
      headers: H(operatorA),
    });
    expect(gen.statusCode, gen.body).toBe(201);
    const first = gen.json() as { installments: { reference: string; amountCents: number }[] };
    expect(first.installments).toHaveLength(6);
    const sum = first.installments.reduce((acc, i) => acc + i.amountCents, 0);
    expect(sum).toBe(TERMS.totalCents);

    const replay = await app.inject({
      method: "POST",
      url: `/v1/contracts/${contractV1}/installments`,
      headers: H(operatorA),
    });
    expect(replay.statusCode).toBe(200);
    const second = replay.json() as { installments: { reference: string }[] };
    expect(second.installments).toHaveLength(6);
    expect(
      second.installments.every((i, idx) => i.reference === first.installments[idx]?.reference),
    ).toBe(true);
  });

  it("transição ACTIVE exige contrato vigente — agora DRAFT→ACTIVE 200", async () => {
    const active = await app.inject({
      method: "POST",
      url: `/v1/course-enrollments/${enrollmentId}/transition`,
      headers: H(operatorA),
      payload: { to: "ACTIVE" },
    });
    expect(active.statusCode, active.body).toBe(200);
    expect((active.json() as { status: string }).status).toBe("ACTIVE");
  });

  it("supersede: v2 201 + v1 SUPERSEDED; contract v1 não pode ser substituído de novo → 422", async () => {
    const sup = await app.inject({
      method: "POST",
      url: `/v1/contracts/${contractV1}/supersede`,
      headers: H(operatorA),
      payload: { terms: { ...TERMS, totalCents: 90000 } },
    });
    expect(sup.statusCode, sup.body).toBe(201);
    const v2 = sup.json() as { id: string; version: number; status: string };
    expect(v2.version).toBe(2);
    // F3-A04: v2 nasce ACTIVE (substituição atômica — nunca zero ACTIVE)
    expect(v2.status).toBe("ACTIVE");
    contractV2 = v2.id;

    const old = await app.inject({
      method: "GET",
      url: `/v1/contracts/${contractV1}`,
      headers: H(operatorA),
    });
    expect(old.statusCode).toBe(200);
    const oldBody = old.json() as { status: string; supersededBy: string; tuitions: unknown[] };
    expect(oldBody.status).toBe("SUPERSEDED");
    expect(oldBody.supersededBy).toBe(contractV2);
    expect(oldBody.tuitions).toHaveLength(6);

    const again = await app.inject({
      method: "POST",
      url: `/v1/contracts/${contractV1}/supersede`,
      headers: H(operatorA),
      payload: { terms: TERMS },
    });
    expect(again.statusCode).toBe(422);
  });

  it("cross-tenant contrato: GET/sign do tenant B → 404 uniforme", async () => {
    const got = await app.inject({
      method: "GET",
      url: `/v1/contracts/${contractV1}`,
      headers: H(operatorB),
    });
    expect(got.statusCode).toBe(404);
    expect(got.json()).toEqual({ error: "contract" });
    const sign = await app.inject({
      method: "POST",
      url: `/v1/contracts/${contractV1}/sign`,
      headers: H(operatorB),
      payload: { signedBy: "x", signedVia: "y" },
    });
    expect(sign.statusCode).toBe(404);
    const inst = await app.inject({
      method: "POST",
      url: `/v1/contracts/${contractV1}/installments`,
      headers: H(operatorB),
    });
    expect(inst.statusCode).toBe(404);
  });

  it("contract inexistente (UUID válido) → 404 em sign/installments/GET", async () => {
    const id = randomUUID();
    for (const [url, method] of [
      [`/v1/contracts/${id}`, "GET"],
      [`/v1/contracts/${id}/sign`, "POST"],
      [`/v1/contracts/${id}/installments`, "POST"],
    ] as const) {
      const res = await app.inject({
        method,
        url,
        headers: H(operatorA),
        ...(method === "POST" && url.endsWith("/sign")
          ? { payload: { signedBy: "x", signedVia: "y" } }
          : {}),
      });
      expect(res.statusCode, `${method} ${url}`).toBe(404);
    }
  });

  // Rework F2 (SPEC-F3 §2.4/§4): corrida de versão DETERMINÍSTICA — o pre-check
  // de dup no supersedeContract não é atômico. Padrão transação externa bloqueando:
  // conexão própria (BEGIN + INSERT v2 SEM commit) segura o índice UNIQUE; o POST
  // passa nos SELECTs (MVCC não vê o não-commitado), bloqueia no INSERT e, no COMMIT
  // da externa, recebe 23505 → VersionConflictError → 409. Nunca 500.
  it("F2: supersede concorrente (transação externa bloqueando INSERT) → 409, nunca 500", async () => {
    const enroll = await app.inject({
      method: "POST",
      url: "/v1/course-enrollments",
      headers: H(operatorA),
      payload: { personId: studentA, courseId },
    });
    expect(enroll.statusCode, enroll.body).toBe(201);
    const enrollment2 = (enroll.json() as { id: string }).id;

    const create = await app.inject({
      method: "POST",
      url: `/v1/course-enrollments/${enrollment2}/contracts`,
      headers: H(operatorA),
      payload: { terms: TERMS },
    });
    expect(create.statusCode, create.body).toBe(201);
    const raceV1 = (create.json() as { id: string }).id;
    const sign = await app.inject({
      method: "POST",
      url: `/v1/contracts/${raceV1}/sign`,
      headers: H(operatorA),
      payload: { signedBy: "responsavel@test", signedVia: "eletrônica" },
    });
    expect(sign.statusCode, sign.body).toBe(200);

    // Transação externa insere a v2 concorrente (não commitada) direto no banco
    const ext = await db.pool.connect();
    try {
      await ext.query("BEGIN");
      await ext.query(
        `INSERT INTO contracts (id, tenant_id, enrollment_id, version, terms)
         VALUES ($1,$2,$3,2,$4::jsonb)`,
        [randomUUID(), "A", enrollment2, JSON.stringify(TERMS)],
      );

      // POST passa no pre-check (MVCC) e BLOQUEIA no INSERT atrás do lock do índice
      const post = app.inject({
        method: "POST",
        url: `/v1/contracts/${raceV1}/supersede`,
        headers: H(operatorA),
        payload: { terms: { ...TERMS, totalCents: 90000 } },
      });
      // COMMIT resolve o bloqueio: 23505 para o POST → conflito de domínio
      await ext.query("COMMIT");
      const res = await post;
      expect(res.statusCode, res.body).toBe(409);
      expect(JSON.stringify(res.body)).not.toContain("unique constraint");
      expect(JSON.stringify(res.body)).not.toContain("internal error");
    } finally {
      await ext.release();
    }
  });
});
