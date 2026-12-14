/**
 * F3-2 — geração de parcelas por contrato (fake PG, 100×4 perFile).
 * Invariantes: Σ parcelas = total (com desconto); diff entre parcelas ≤ 1 centavo;
 * idempotente por prefixo de reference; 23505 → Conflict.
 */
import { describe, expect, it, vi } from "vitest";
import { ConflictError, NotFoundError } from "../src/people-repositories.js";
import { ContractRuleError } from "../src/enrollment-repositories.js";
import {
  generateContractInstallments,
  hasContractInstallments,
  listContractTuitions,
  mapInstallmentError,
  splitEvenlyHalfEven,
  type ContractInstallment,
} from "../src/contract-installments.js";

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

const TERMS = { totalCents: 120000, installmentCount: 12, dueDay: 5 };
const CONTRACT_JOIN = {
  id: "k1",
  terms: TERMS,
  created_at: "2026-12-10T10:00:00Z",
  person_id: "p1",
  status: "ACTIVE",
};

describe("splitEvenlyHalfEven (propriedades)", () => {
  // Gerador determinístico (LCG seed fixa) — 500 combinações, sem fast-check.
  const seededPairs = (() => {
    let seed = 0x2f6e2b1;
    const next = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed;
    };
    return Array.from({ length: 500 }, () => {
      const n = 1 + (next() % 24); // 1..24 parcelas
      const total = n + (next() % 5_000_000); // ≥ n (cada parcela ≥ 1 centavo)
      return [total, n] as const;
    });
  })();
  it("∀ (total, n): Σ parcelas = total e max diff ≤ 1 centavo", () => {
    for (const [total, n] of seededPairs) {
      const a = splitEvenlyHalfEven(total, n);
      expect(a).toHaveLength(n);
      expect(a.reduce((s, x) => s + x, 0)).toBe(total);
      expect(Math.max(...a) - Math.min(...a)).toBeLessThanOrEqual(1);
      for (const x of a) expect(Number.isInteger(x) && x > 0).toBe(true);
    }
  });
  it("resto acumulado nas últimas parcelas (100/3 → 33,33,34)", () => {
    expect(splitEvenlyHalfEven(100, 3)).toEqual([33, 33, 34]);
  });
  it("half-even: 15/2 → 8,7 (7,5 arredonda para o par 8)", () => {
    expect(splitEvenlyHalfEven(15, 2)).toEqual([8, 7]);
  });
  it("divisão exata permanece intacta", () => {
    expect(splitEvenlyHalfEven(120, 4)).toEqual([30, 30, 30, 30]);
  });
});

describe("generateContractInstallments", () => {
  it("contract inexistente → 404", async () => {
    const { client } = fakeClient(() => []);
    await expect(generateContractInstallments(client, "A", "x")).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  // F3-A03 — ciclo financeiro: só contrato ACTIVE gera parcelas.
  describe("F3-A03: gate de status ACTIVE (rejeita DRAFT/CANCELED/SUPERSEDED)", () => {
    for (const status of ["DRAFT", "CANCELED", "SUPERSEDED"] as const) {
      it(`status ${status} → ContractRuleError (422), mesmo com tuitions pré-existentes`, async () => {
        const { client, queries } = fakeClient((q) =>
          q.text.includes("FROM contracts k")
            ? [{ ...CONTRACT_JOIN, status }]
            : [{ id: "t1", reference: "ctr-k1/1" }],
        );
        await expect(generateContractInstallments(client, "A", "k1")).rejects.toBeInstanceOf(
          ContractRuleError,
        );
        // gate ANTES do replay: nenhuma leitura de tuitions pode vazar o lote
        expect(queries.some((q) => q.text.includes("FROM tuitions"))).toBe(false);
      });
    }
    it("status ACTIVE segue para o replay idempotente", async () => {
      const { client } = fakeClient((q) =>
        q.text.includes("FROM contracts k")
          ? [CONTRACT_JOIN]
          : [{ id: "t1", reference: "ctr-k1/1" }],
      );
      await expect(generateContractInstallments(client, "A", "k1")).resolves.toBeTruthy();
    });
  });
  it("terms inválidos → 422", async () => {
    const { client } = fakeClient((q) =>
      q.text.includes("FROM contracts k")
        ? [{ ...CONTRACT_JOIN, terms: { ...TERMS, installmentCount: 0 } }]
        : [],
    );
    await expect(generateContractInstallments(client, "A", "k1")).rejects.toBeInstanceOf(
      ContractRuleError,
    );
    const { client: c2 } = fakeClient((q) =>
      q.text.includes("FROM contracts k")
        ? [{ ...CONTRACT_JOIN, terms: { ...TERMS, totalCents: 120.5 } }]
        : [],
    );
    await expect(generateContractInstallments(c2, "A", "k1")).rejects.toBeInstanceOf(
      ContractRuleError,
    );
  });
  it("payable < installmentCount → 422 (parcela < 1 centavo)", async () => {
    const { client } = fakeClient((q) =>
      q.text.includes("FROM contracts k")
        ? [{ ...CONTRACT_JOIN, terms: { totalCents: 2, installmentCount: 3, dueDay: 5 } }]
        : [],
    );
    await expect(generateContractInstallments(client, "A", "k1")).rejects.toBeInstanceOf(
      ContractRuleError,
    );
  });
  it("replay idempotente: tuitions existentes retornam sem INSERT", async () => {
    const { client, queries } = fakeClient((q) => {
      if (q.text.includes("FROM contracts k")) return [CONTRACT_JOIN];
      if (q.text.includes("FROM tuitions WHERE tenant_id")) {
        return [
          {
            id: "t1",
            tenant_id: "A",
            contract_id: "k1",
            student_id: "p1",
            reference: "ctr-k1/1",
            amount_cents: 10000,
            due_date: "2027-01-05",
            status: "OPEN",
          },
        ];
      }
      return [];
    });
    const rows = await generateContractInstallments(client, "A", "k1");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      id: "t1",
      tenantId: "A",
      contractId: "k1",
      studentId: "p1",
      seq: 1,
      reference: "ctr-k1/1",
      amountCents: 10000,
      dueDate: "2027-01-05",
      status: "OPEN",
    });
    expect(queries.some((q) => q.text.includes("INSERT"))).toBe(false);
  });
  it("desconto aplicado sobre o total (half-even) e Σ = payable", async () => {
    const terms = { ...TERMS, totalCents: 100000, installmentCount: 4, discountPercent: 10 };
    const inserted: Array<Record<string, unknown>> = [];
    const { client, queries } = fakeClient((q) => {
      if (q.text.includes("FROM contracts k")) return [{ ...CONTRACT_JOIN, terms }];
      if (q.text.startsWith("INSERT INTO tuition_plans")) return [{ id: "pl1" }];
      if (q.text.startsWith("INSERT INTO tuitions")) {
        const values = q.values as unknown[];
        for (let i = 0; i < values.length; i += 8) {
          inserted.push({
            id: values[i],
            tenant_id: values[i + 1],
            contract_id: values[i + 2],
            student_id: values[i + 3],
            reference: values[i + 4],
            amount_cents: values[i + 5],
            due_date: values[i + 6],
            status: "OPEN",
          });
        }
        return inserted;
      }
      return [];
    });
    const rows = await generateContractInstallments(client, "A", "k1");
    expect(rows).toHaveLength(4);
    expect(rows.reduce((s, r) => s + r.amountCents, 0)).toBe(90000); // 100000 - 10%
    expect(
      Math.max(...rows.map((r) => r.amountCents)) - Math.min(...rows.map((r) => r.amountCents)),
    ).toBeLessThanOrEqual(1);
    // plan adaptador: id determinístico, due_day do terms, amount = base
    const plan = queries.find((q) => q.text.startsWith("INSERT INTO tuition_plans"));
    expect(plan?.values[2]).toBe("ctr-k1");
    expect(plan?.values[4]).toBe(5);
    // referências determinísticas e sequenciais
    expect(rows.map((r) => r.reference)).toEqual(["ctr-k1/1", "ctr-k1/2", "ctr-k1/3", "ctr-k1/4"]);
    // vencimentos mensais a partir do mês seguinte ao contrato
    expect(rows[0]?.dueDate).toBe("2027-01-05");
    expect(rows[1]?.dueDate).toBe("2027-02-05");
  });
  it("23505 (unique violation no INSERT) → ConflictError", async () => {
    const { client } = fakeClient((q) => {
      if (q.text.startsWith("INSERT INTO tuitions")) {
        throw Object.assign(new Error("dup"), { code: "23505" });
      }
      if (q.text.includes("FROM contracts k")) return [CONTRACT_JOIN];
      if (q.text.startsWith("INSERT INTO tuition_plans")) return [{ id: "pl1" }];
      return [];
    });
    await expect(generateContractInstallments(client, "A", "k1")).rejects.toBeInstanceOf(
      ConflictError,
    );
  });
  it("erro não-mapeado no INSERT → rethrow (500)", async () => {
    const { client } = fakeClient((q) => {
      if (q.text.startsWith("INSERT INTO tuitions")) throw new Error("conn reset");
      if (q.text.includes("FROM contracts k")) return [CONTRACT_JOIN];
      if (q.text.startsWith("INSERT INTO tuition_plans")) return [{ id: "pl1" }];
      return [];
    });
    await expect(generateContractInstallments(client, "A", "k1")).rejects.toThrow("conn reset");
  });
  it("plan adaptador já existente (ON CONFLICT) reusa id determinístico", async () => {
    const { client, queries } = fakeClient((q) => {
      if (q.text.includes("FROM contracts k")) return [CONTRACT_JOIN];
      if (q.text.startsWith("INSERT INTO tuition_plans")) return []; // conflito → sem RETURNING
      if (q.text.startsWith("INSERT INTO tuitions")) {
        const values = q.values as unknown[];
        return Array.from({ length: values.length / 8 }, (_, i) => ({
          id: values[i * 8],
          tenant_id: "A",
          contract_id: "k1",
          student_id: "p1",
          reference: `ctr-k1/${i + 1}`,
          amount_cents: values[i * 8 + 5],
          due_date: values[i * 8 + 6],
          status: "OPEN",
        }));
      }
      return [];
    });
    const rows = await generateContractInstallments(client, "A", "k1");
    expect(rows).toHaveLength(12);
    expect(rows.reduce((s: number, r: ContractInstallment) => s + r.amountCents, 0)).toBe(120000);
    const plan = queries.find((q) => q.text.startsWith("INSERT INTO tuition_plans"));
    const ins = queries.find((q) => q.text.startsWith("INSERT INTO tuitions"));
    expect(ins?.values[2]).toBe(plan?.values[0]); // plan_id = id determinístico reusado
  });
  it("dueDay/discountPercent inválidos → 422", async () => {
    const mk = (terms: Record<string, unknown>) =>
      fakeClient((q) => (q.text.includes("FROM contracts k") ? [{ ...CONTRACT_JOIN, terms }] : []));
    const { client } = mk({ ...TERMS, dueDay: 31 });
    await expect(generateContractInstallments(client, "A", "k1")).rejects.toBeInstanceOf(
      ContractRuleError,
    );
    const { client: c2 } = mk({ ...TERMS, discountPercent: 150 });
    await expect(generateContractInstallments(c2, "A", "k1")).rejects.toBeInstanceOf(
      ContractRuleError,
    );
  });
  it("INSERT concorrente perdeu linhas → ConflictError", async () => {
    let insertedOnce = false;
    const { client } = fakeClient((q) => {
      if (q.text.includes("FROM contracts k")) return [CONTRACT_JOIN];
      if (q.text.startsWith("INSERT INTO tuition_plans")) return [{ id: "pl1" }];
      if (q.text.startsWith("INSERT INTO tuitions")) {
        if (insertedOnce) return []; // concorrente inseriu antes
        insertedOnce = true;
        return [{}];
      }
      return [];
    });
    await expect(generateContractInstallments(client, "A", "k1")).rejects.toBeInstanceOf(
      ConflictError,
    );
  });
});

describe("mapInstallmentError", () => {
  it("mapeia 404/422/409/500", () => {
    expect(mapInstallmentError(new NotFoundError("x"))).toEqual({ status: 404 });
    expect(mapInstallmentError(new ContractRuleError())).toEqual({ status: 422 });
    expect(mapInstallmentError(new ConflictError("x"))).toEqual({ status: 409 });
    expect(mapInstallmentError(new Error("x"))).toEqual({ status: 500 });
  });
});

describe("hasContractInstallments / listContractTuitions (F3-3)", () => {
  it("has: sem parcelas → false; com parcelas → true (escopo tenant)", async () => {
    const empty = fakeClient(() => []);
    await expect(hasContractInstallments(empty.client, "A", "k1")).resolves.toBe(false);
    const { client, queries } = fakeClient((q) =>
      q.text.includes("FROM tuitions WHERE tenant_id") ? [{ id: "t1" }] : [],
    );
    await expect(hasContractInstallments(client, "A", "k1")).resolves.toBe(true);
    const seen = queries.at(-1) as Q;
    expect(seen.values).toEqual(["A", "k1"]);
  });
  it("list: devolve parcelas mapeadas em camelCase ordenadas por reference", async () => {
    const { client } = fakeClient((q) =>
      q.text.includes("ORDER BY reference")
        ? [
            {
              id: "t1",
              tenant_id: "A",
              contract_id: "k1",
              student_id: "p1",
              reference: "ctr-k1/1",
              amount_cents: 10000,
              due_date: "2027-01-05",
              status: "OPEN",
            },
          ]
        : [],
    );
    const rows = await listContractTuitions(client, "A", "k1");
    expect(rows).toEqual([
      {
        id: "t1",
        tenantId: "A",
        contractId: "k1",
        studentId: "p1",
        seq: 1,
        reference: "ctr-k1/1",
        amountCents: 10000,
        dueDate: "2027-01-05",
        status: "OPEN",
      },
    ]);
  });
});
