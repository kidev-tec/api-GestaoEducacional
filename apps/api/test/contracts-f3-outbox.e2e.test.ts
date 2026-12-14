/**
 * F3-4 — E2E outbox transacional (SPEC-F3 §4): write+event na MESMA transação.
 * Prova: (1) rota POST cria registro + evento juntos (J3 completo, payloads);
 * (2) falha no write ⇒ rollback ⇒ sem evento órfão; (3) worker de teste lê o
 * outbox e marca processed (round-trip) com idempotência por event_id;
 * (4) replay de installments não duplica evento (eventId determinístico).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp, resetLoginLimiter } from "../src/app.js";
import { OutboxWorker } from "../src/outbox-worker.js";
import { startTestDb, type TestDb } from "../../../packages/infra/src/test-db.js";

let db: TestDb;
let app: Awaited<ReturnType<typeof buildApp>>;
let token = "";

const H = () => ({ authorization: `Bearer ${token}` });

const TYPES = [
  "course_enrollment.created",
  "course_enrollment.status_changed",
  "contract.created",
  "contract.signed",
  "contract.superseded",
  "contract.installments_generated",
];

type Ev = { id: string; type: string; payload: Record<string, unknown> };
async function eventsOf(type: string): Promise<Ev[]> {
  const r = await db.pool.query(
    "SELECT id, type, payload FROM outbox_events WHERE tenant_id = 'A' AND type = $1 ORDER BY created_at",
    [type],
  );
  return (r.rows as { id: string; type: string; payload: Record<string, unknown> }[]).map(
    (row) => ({
      ...row,
      payload: (typeof row.payload === "string"
        ? (JSON.parse(row.payload) as Record<string, unknown>)
        : row.payload) as Record<string, unknown>,
    }),
  );
}

async function pendingCount(): Promise<number> {
  const r = await db.pool.query(
    "SELECT count(*)::int AS n FROM outbox_events WHERE tenant_id = 'A' AND processed_at IS NULL",
  );
  return (r.rows[0] as { n: number }).n;
}

beforeAll(async () => {
  db = await startTestDb();
  app = await buildApp({ pool: db.pool });
  resetLoginLimiter();
  const argon = await import("argon2");
  const email = `f34-${randomUUID().slice(0, 8)}@test`;
  await db.pool.query(
    "INSERT INTO users (id, tenant_id, email, password_hash, role) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING",
    [
      randomUUID(),
      "A",
      email,
      await argon.hash("correct-horse-123", { type: argon.argon2id }),
      "operator",
    ],
  );
  const login = await app.inject({
    method: "POST",
    url: "/v1/auth/login",
    payload: { email, password: "correct-horse-123" },
  });
  token = (login.json() as { token: string }).token;
}, 120_000);

afterAll(async () => {
  await app.close();
  await db.teardown();
}, 120_000);

const TERMS = { totalCents: 120000, installmentCount: 6, dueDay: 5 };

async function seedStudentAndCourse() {
  const unit = await app.inject({
    method: "POST",
    url: "/v1/units",
    headers: H(),
    payload: { name: `Unid F34 ${randomUUID().slice(0, 8)}` },
  });
  const unitId = (unit.json() as { id: string }).id;
  const person = await app.inject({
    method: "POST",
    url: "/v1/people",
    headers: H(),
    payload: { kind: "STUDENT", name: "Aluno F34", unitId },
  });
  const studentId = (person.json() as { id: string }).id;
  const course = await app.inject({
    method: "POST",
    url: "/v1/courses",
    headers: H(),
    payload: { name: `Curso F34 ${randomUUID().slice(0, 8)}` },
  });
  return { studentId, courseId: (course.json() as { id: string }).id };
}

async function createEnrollment(studentId: string, courseId: string) {
  const r = await app.inject({
    method: "POST",
    url: "/v1/course-enrollments",
    headers: H(),
    payload: { personId: studentId, courseId },
  });
  expect(r.statusCode, r.body).toBe(201);
  return r.json() as { id: string; status: string };
}

describe("F3-4 eventos outbox transacionais", () => {
  it("J3 completo: cada write de domínio emite evento na mesma transação", async () => {
    const { studentId, courseId } = await seedStudentAndCourse();
    const enrollment = await createEnrollment(studentId, courseId);

    // enrollment.created
    const created = await eventsOf("course_enrollment.created");
    const ev = created.find((e) => e.payload.aggregate_id === enrollment.id);
    expect(ev, "evento course_enrollment.created").toBeTruthy();
    expect(ev?.payload).toMatchObject({
      course_id: courseId,
      person_id: studentId,
      status: "DRAFT",
    });

    // contract.created + signed + installments_generated + superseded
    const k1 = await app.inject({
      method: "POST",
      url: `/v1/course-enrollments/${enrollment.id}/contracts`,
      headers: H(),
      payload: { terms: TERMS },
    });
    expect(k1.statusCode, k1.body).toBe(201);
    const k1Id = (k1.json() as { id: string }).id;

    const signed = await app.inject({
      method: "POST",
      url: `/v1/contracts/${k1Id}/sign`,
      headers: H(),
      payload: { signedBy: "Responsável", signedVia: "PORTAL" },
    });
    expect(signed.statusCode, signed.body).toBe(200);

    const inst = await app.inject({
      method: "POST",
      url: `/v1/contracts/${k1Id}/installments`,
      headers: H(),
    });
    expect(inst.statusCode, inst.body).toBe(201);
    expect((inst.json() as { installments: unknown[] }).installments).toHaveLength(6);

    const k2 = await app.inject({
      method: "POST",
      url: `/v1/contracts/${k1Id}/supersede`,
      headers: H(),
      payload: { terms: { ...TERMS, totalCents: 180000 } },
    });
    expect(k2.statusCode, k2.body).toBe(201);
    const k2Id = (k2.json() as { id: string }).id;
    // F3-A04: v2 nasce ACTIVE (herda assinatura) — sign em v2 agora é 422
    // (não está mais em DRAFT), e a matrícula segue com contrato vigente.
    const signed2 = await app.inject({
      method: "POST",
      url: `/v1/contracts/${k2Id}/sign`,
      headers: H(),
      payload: { signedBy: "Responsável", signedVia: "PORTAL" },
    });
    expect(signed2.statusCode, signed2.body).toBe(422);

    // transition DRAFT→ACTIVE (contrato vigente existe) → status_changed
    const tr = await app.inject({
      method: "POST",
      url: `/v1/course-enrollments/${enrollment.id}/transition`,
      headers: H(),
      payload: { to: "ACTIVE" },
    });
    expect(tr.statusCode, tr.body).toBe(200);

    expect(
      (await eventsOf("contract.created")).find((e) => e.payload.aggregate_id === k1Id)?.payload,
    ).toMatchObject({ enrollment_id: enrollment.id, version: 1 });
    expect(
      (await eventsOf("contract.signed")).find((e) => e.payload.aggregate_id === k1Id)?.payload,
    ).toMatchObject({ version: 1, signed_by: "Responsável", signed_via: "PORTAL" });
    expect(
      (await eventsOf("contract.installments_generated")).find(
        (e) => e.payload.aggregate_id === k1Id,
      )?.payload,
    ).toMatchObject({ count: 6, total_cents: 120000 });
    const sup = (await eventsOf("contract.superseded")).find(
      (e) => e.payload.aggregate_id === k2Id,
    )?.payload;
    expect(sup).toMatchObject({
      version: 2,
      previous_version: 1,
      previous_contract_id: k1Id,
    });
    expect(
      (await eventsOf("course_enrollment.status_changed")).find(
        (e) => e.payload.aggregate_id === enrollment.id,
      )?.payload,
    ).toEqual({ aggregate_id: enrollment.id, from: "DRAFT", to: "ACTIVE" });
  });

  it("replay de installments não duplica evento (eventId determinístico)", async () => {
    const { studentId, courseId } = await seedStudentAndCourse();
    const enrollment = await createEnrollment(studentId, courseId);
    const k = await app.inject({
      method: "POST",
      url: `/v1/course-enrollments/${enrollment.id}/contracts`,
      headers: H(),
      payload: { terms: TERMS },
    });
    const kId = (k.json() as { id: string }).id;
    await app.inject({
      method: "POST",
      url: `/v1/contracts/${kId}/sign`,
      headers: H(),
      payload: { signedBy: "R", signedVia: "PORTAL" },
    });
    const first = await app.inject({
      method: "POST",
      url: `/v1/contracts/${kId}/installments`,
      headers: H(),
    });
    expect(first.statusCode).toBe(201);
    const replay = await app.inject({
      method: "POST",
      url: `/v1/contracts/${kId}/installments`,
      headers: H(),
    });
    expect(replay.statusCode).toBe(200);
    const evs = (await eventsOf("contract.installments_generated")).filter(
      (e) => e.payload.aggregate_id === kId,
    );
    expect(evs).toHaveLength(1);
  });

  it("falha no write ⇒ rollback ⇒ sem evento órfão", async () => {
    const { courseId } = await seedStudentAndCourse();
    const before = (await eventsOf("course_enrollment.created")).length;

    // FK inexistente → 422 → INSERT e evento rolam back juntos
    const bad = await app.inject({
      method: "POST",
      url: "/v1/course-enrollments",
      headers: H(),
      payload: { personId: randomUUID(), courseId },
    });
    expect(bad.statusCode).toBe(422);
    expect(await eventsOf("course_enrollment.created")).toHaveLength(before);

    // transição inválida → 422 → sem status_changed
    const { studentId } = await seedStudentAndCourse();
    const enrollment = await createEnrollment(studentId, courseId);
    const pendingBefore = await pendingCount();
    const inv = await app.inject({
      method: "POST",
      url: `/v1/course-enrollments/${enrollment.id}/transition`,
      headers: H(),
      payload: { to: "ENDED" },
    });
    expect(inv.statusCode).toBe(422);
    expect(
      (await eventsOf("course_enrollment.status_changed")).filter(
        (e) => e.payload.aggregate_id === enrollment.id,
      ),
    ).toHaveLength(0);
    expect(await pendingCount()).toBe(pendingBefore);
  });

  it("worker de teste: round-trip claim→process com idempotência por event_id", async () => {
    const { studentId, courseId } = await seedStudentAndCourse();
    const enrollment = await createEnrollment(studentId, courseId);
    const k = await app.inject({
      method: "POST",
      url: `/v1/course-enrollments/${enrollment.id}/contracts`,
      headers: H(),
      payload: { terms: TERMS },
    });
    const kId = (k.json() as { id: string }).id;
    await app.inject({
      method: "POST",
      url: `/v1/contracts/${kId}/sign`,
      headers: H(),
      payload: { signedBy: "R", signedVia: "PORTAL" },
    });
    await app.inject({ method: "POST", url: `/v1/contracts/${kId}/installments`, headers: H() });

    const total = await pendingCount();
    expect(total).toBeGreaterThan(0);

    // consumidor de teste: dedupe por event_id (idempotente na reentrega)
    const seen = new Set<string>();
    let deliveries = 0;
    const worker = new OutboxWorker({ pool: db.pool, backoffMs: 5, batchSize: 100 });
    for (const t of TYPES) {
      worker.on(t, (ev) => {
        deliveries++;
        seen.add(ev.id); // idempotência do consumidor por event_id
      });
    }

    const t1 = await worker.tick();
    expect(t1.processed).toBe(total);
    expect(t1.claimed).toBe(total);

    // todos marcados processed no banco (round-trip completo)
    const processed = await db.pool.query(
      "SELECT count(*)::int AS n FROM outbox_events WHERE tenant_id = 'A' AND processed_at IS NOT NULL AND id IN (SELECT id FROM outbox_events WHERE type = ANY($1))",
      [[...TYPES]],
    );
    expect((processed.rows[0] as { n: number }).n).toBeGreaterThanOrEqual(total);

    // reentrega simulada: zera processed_at/next_attempt e re-roda o tick
    // (at-least-once) — o consumidor deduplica por event_id: `seen` não cresce
    const unique = seen.size;
    await db.pool.query(
      "UPDATE outbox_events SET processed_at = NULL, next_attempt_at = NULL WHERE tenant_id = 'A' AND type = ANY($1)",
      [[...TYPES]],
    );
    const t2 = await worker.tick();
    expect(t2.claimed).toBeGreaterThan(0);
    expect(seen.size).toBe(unique); // nenhum evento novo — idempotente por event_id
    expect(deliveries).toBe(unique * 2); // cada evento reentregado exatamente 1×
  });
});
