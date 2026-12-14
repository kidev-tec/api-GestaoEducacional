/**
 * F3-4 — eventos de domínio enrollment/contract/installments no outbox E03-A.
 * Fake PG: prova que cada emit chama enqueueOutbox com type snake_case,
 * version "1.0.0" e payload com aggregate_id; installments usa eventId
 * determinístico (replay idempotente por event_id).
 */
import { describe, expect, it, vi } from "vitest";
import {
  emitEnrollmentCreated,
  emitEnrollmentStatusChanged,
  emitContractCreated,
  emitContractSigned,
  emitContractSuperseded,
  emitContractInstallmentsGenerated,
} from "../src/contract-events.js";
import { OutboxConflictError } from "../src/outbox-repositories.js";

type Q = { text: string; values: unknown[] };
function fakeClient(responder: (q: Q) => Array<Record<string, unknown>>) {
  const queries: Q[] = [];
  const client = {
    queries,
    query: vi.fn(async (...args: unknown[]) => {
      const q: Q =
        typeof args[0] === "string"
          ? { text: args[0] as string, values: (args[1] as unknown[]) ?? [] }
          : {
              text: (args[0] as { text: string }).text,
              values: (args[0] as { values?: unknown[] }).values ?? [],
            };
      queries.push(q);
      const rows = responder(q);
      return { rows, rowCount: rows.length };
    }),
  };
  return { client, queries } as unknown as {
    client: import("pg").PoolClient & { queries: Q[] };
    queries: Q[];
  };
}

const OUTBOX_ROW = {
  id: "00000000-0000-5000-a000-000000000001",
  tenant_id: "A",
  type: "x",
  version: "1.0.0",
  payload: { aggregate_id: "a1" },
  created_at: "2026-12-10T00:00:00.000Z",
  processed_at: null,
  attempts: 0,
  next_attempt_at: null,
};

const ENROLLMENT = { id: "e1", tenantId: "A", courseId: "c1", personId: "p1", status: "DRAFT" };
const CONTRACT = {
  id: "k1",
  tenantId: "A",
  enrollmentId: "e1",
  version: 2,
  status: "ACTIVE",
  terms: { totalCents: 120000, installmentCount: 6, dueDay: 5 },
  supersededBy: null,
};

function lastOutboxInsert(queries: Q[]): Q {
  const q = queries.at(-1);
  expect(q, "deve ter chamado INSERT INTO outbox_events").toBeTruthy();
  expect(q?.text).toContain("INSERT INTO outbox_events");
  return q as Q;
}

function payloadOf(q: Q): Record<string, unknown> {
  return JSON.parse(String(q.values[4])) as Record<string, unknown>;
}

describe("emitEnrollmentCreated", () => {
  it("enfileira course_enrollment.created com aggregate_id", async () => {
    const { client, queries } = fakeClient(() => [OUTBOX_ROW]);
    await emitEnrollmentCreated(client, ENROLLMENT);
    const q = lastOutboxInsert(queries);
    expect(q.values[2]).toBe("course_enrollment.created");
    expect(q.values[3]).toBe("1.0.0");
    expect(q.values[1]).toBe("A");
    expect(payloadOf(q)).toEqual({
      aggregate_id: "e1",
      course_id: "c1",
      person_id: "p1",
      status: "DRAFT",
    });
  });
});

describe("emitEnrollmentStatusChanged", () => {
  it("enfileira course_enrollment.status_changed com from/to", async () => {
    const { client, queries } = fakeClient(() => [OUTBOX_ROW]);
    await emitEnrollmentStatusChanged(client, "A", { id: "e1", from: "DRAFT", to: "ACTIVE" });
    const q = lastOutboxInsert(queries);
    expect(q.values[2]).toBe("course_enrollment.status_changed");
    expect(payloadOf(q)).toEqual({ aggregate_id: "e1", from: "DRAFT", to: "ACTIVE" });
  });
});

describe("emitContractCreated", () => {
  it("enfileira contract.created com version inicial", async () => {
    const { client, queries } = fakeClient(() => [OUTBOX_ROW]);
    await emitContractCreated(client, { ...CONTRACT, version: 1, status: "DRAFT" });
    const q = lastOutboxInsert(queries);
    expect(q.values[2]).toBe("contract.created");
    expect(payloadOf(q)).toEqual({ aggregate_id: "k1", enrollment_id: "e1", version: 1 });
  });
});

describe("emitContractSigned", () => {
  it("enfileira contract.signed com assinatura", async () => {
    const { client, queries } = fakeClient(() => [OUTBOX_ROW]);
    await emitContractSigned(client, CONTRACT, "resp", "PORTAL");
    const q = lastOutboxInsert(queries);
    expect(q.values[2]).toBe("contract.signed");
    expect(payloadOf(q)).toEqual({
      aggregate_id: "k1",
      enrollment_id: "e1",
      version: 2,
      signed_by: "resp",
      signed_via: "PORTAL",
    });
  });
});

describe("emitContractSuperseded", () => {
  it("enfileira contract.superseded com nova version e previous_version", async () => {
    const { client, queries } = fakeClient(() => [OUTBOX_ROW]);
    await emitContractSuperseded(client, CONTRACT, { id: "k0", version: 1 });
    const q = lastOutboxInsert(queries);
    expect(q.values[2]).toBe("contract.superseded");
    expect(payloadOf(q)).toEqual({
      aggregate_id: "k1",
      enrollment_id: "e1",
      version: 2,
      previous_version: 1,
      previous_contract_id: "k0",
    });
  });
});

describe("emitContractInstallmentsGenerated", () => {
  it("enfileira contract.installments_generated com count/bruto/desconto/líquido e eventId determinístico", async () => {
    const { client, queries } = fakeClient(() => [OUTBOX_ROW]);
    await emitContractInstallmentsGenerated(
      client,
      "A",
      "k1",
      {
        totalCents: 120000,
        installmentCount: 6,
        dueDay: 5,
        discountPercent: 10,
      },
      6,
    );
    const q = lastOutboxInsert(queries);
    expect(q.values[2]).toBe("contract.installments_generated");
    // eventId determinístico por contrato: replay não duplica (ON CONFLICT id)
    expect(String(q.values[0])).toMatch(/^[0-9a-f-]{36}$/);
    // F3-A05: payload reflete bruto, desconto e LÍQUIDO consistente com as parcelas
    expect(payloadOf(q)).toEqual({
      aggregate_id: "k1",
      count: 6,
      total_cents: 120000,
      discount_percent: 10,
      payable_cents: 108000,
    });
  });
  it("F3-A05: sem desconto → discount_percent 0 e payable = bruto", async () => {
    const { client, queries } = fakeClient(() => [OUTBOX_ROW]);
    await emitContractInstallmentsGenerated(
      client,
      "A",
      "k1",
      {
        totalCents: 100000,
        installmentCount: 10,
        dueDay: 5,
      },
      10,
    );
    const q = lastOutboxInsert(queries);
    expect(payloadOf(q)).toEqual({
      aggregate_id: "k1",
      count: 10,
      total_cents: 100000,
      discount_percent: 0,
      payable_cents: 100000,
    });
  });
  it("mesma chamada gera o MESMO event_id (idempotência)", async () => {
    const ids = new Set<string>();
    for (let i = 0; i < 2; i++) {
      const { client, queries } = fakeClient(() => [OUTBOX_ROW]);
      await emitContractInstallmentsGenerated(
        client,
        "A",
        "k1",
        {
          totalCents: 120000,
          installmentCount: 6,
          dueDay: 5,
        },
        6,
      );
      ids.add(String(lastOutboxInsert(queries).values[0]));
    }
    expect(ids.size).toBe(1);
  });
  it("replay com INSERT vazio devolve evento existente (dedupe do outbox)", async () => {
    const { client, queries } = fakeClient((q) =>
      q.text.includes("INSERT INTO outbox_events") ? [] : [OUTBOX_ROW],
    );
    const row = await emitContractInstallmentsGenerated(
      client,
      "A",
      "k1",
      {
        totalCents: 120000,
        installmentCount: 6,
        dueDay: 5,
      },
      6,
    );
    expect(row.id).toBe(OUTBOX_ROW.id);
    expect(queries.some((q) => q.text.includes("FROM outbox_events WHERE id ="))).toBe(true);
  });
  it("replay cujo id pertence a outro tenant → OutboxConflictError", async () => {
    const { client } = fakeClient(() => []);
    await expect(
      emitContractInstallmentsGenerated(
        client,
        "A",
        "k1",
        {
          totalCents: 120000,
          installmentCount: 6,
          dueDay: 5,
        },
        6,
      ),
    ).rejects.toBeInstanceOf(OutboxConflictError);
  });
});
