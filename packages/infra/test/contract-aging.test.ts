/**
 * F3-5 — aging/inadimplência por contrato (unit, fake PG).
 * Prova: buckets 0-15/16-30/31-60/60+ por tuition vencida não paga,
 * totalOverdueCents, oldestDueDate, contrato inexistente → NotFoundError,
 * tuition futura/SETTLED não conta, data como Date (pg) e string.
 *
 * Decisão: estado de quitação é autoritativo em tuitions.status (ledger
 * CHARGE/PAYMENT do 001 vinculado via ledger_entry_id/payment_allocations);
 * pagamento parcial NÃO é suportado pelo settleTuition (exigência de valor
 * exato) → registrado como GAP na entrega.
 */
import { describe, expect, it, vi } from "vitest";
import { getContractAging, overdueBucket } from "../src/contract-aging.js";
import { NotFoundError } from "../src/people-repositories.js";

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

const AS_OF = "2026-12-10";
const iso = (daysAgo: number) => {
  const d = new Date(`${AS_OF}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return d.toISOString().slice(0, 10);
};

const CONTRACT_ROW = { id: "k1", tenant_id: "A" };

function tuitionsRows(rows: { daysAgo: number; cents: number; status?: string }[]) {
  return rows.map((r) => ({
    amount_cents: String(r.cents),
    due_date: r.daysAgo >= 0 ? new Date(`${iso(r.daysAgo)}T00:00:00`) : iso(r.daysAgo),
    status: r.status ?? "OPEN",
  }));
}

describe("overdueBucket", () => {
  it("0 e não-vencidas → null; 1..15 → 0-15; 16..30; 31..60; >60 → 60+", () => {
    expect(overdueBucket(0)).toBeNull();
    expect(overdueBucket(-5)).toBeNull();
    expect(overdueBucket(1)).toBe("0-15");
    expect(overdueBucket(15)).toBe("0-15");
    expect(overdueBucket(16)).toBe("16-30");
    expect(overdueBucket(30)).toBe("16-30");
    expect(overdueBucket(31)).toBe("31-60");
    expect(overdueBucket(60)).toBe("31-60");
    expect(overdueBucket(61)).toBe("60+");
    expect(overdueBucket(400)).toBe("60+");
  });
});

describe("getContractAging", () => {
  it("contrato inexistente → NotFoundError(contract)", async () => {
    const { client } = fakeClient((q) => (q.text.includes("FROM contracts") ? [] : [CONTRACT_ROW]));
    await expect(getContractAging(client, "A", "k1", AS_OF)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("vencidas em múltiplos buckets: soma, contagem e oldestDueDate", async () => {
    const { client, queries } = fakeClient((q) =>
      q.text.includes("FROM contracts")
        ? [CONTRACT_ROW]
        : tuitionsRows([
            { daysAgo: 70, cents: 15000 },
            { daysAgo: 40, cents: 15000 },
            { daysAgo: 20, cents: 15000 },
            { daysAgo: 5, cents: 15000 },
          ]),
    );
    const aging = await getContractAging(client, "A", "k1", AS_OF);
    expect(queries.some((q) => q.text.includes("FROM tuitions"))).toBe(true);
    expect(aging.buckets).toEqual({
      "0-15": { count: 1, amountCents: 15000 },
      "16-30": { count: 1, amountCents: 15000 },
      "31-60": { count: 1, amountCents: 15000 },
      "60+": { count: 1, amountCents: 15000 },
    });
    expect(aging.totalOverdueCents).toBe(60000);
    expect(aging.oldestDueDate).toBe(iso(70));
  });

  it("SETTLED e futuras não contam; query filtra por tenant+contrato", async () => {
    const { client, queries } = fakeClient((q) =>
      q.text.includes("FROM contracts")
        ? [CONTRACT_ROW]
        : tuitionsRows([
            { daysAgo: 70, cents: 15000, status: "SETTLED" },
            { daysAgo: 70, cents: 15000, status: "CANCELED" },
            { daysAgo: -3, cents: 15000 },
          ]),
    );
    const aging = await getContractAging(client, "A", "k1", AS_OF);
    expect(aging.buckets).toEqual({
      "0-15": { count: 0, amountCents: 0 },
      "16-30": { count: 0, amountCents: 0 },
      "31-60": { count: 0, amountCents: 0 },
      "60+": { count: 0, amountCents: 0 },
    });
    expect(aging.totalOverdueCents).toBe(0);
    expect(aging.oldestDueDate).toBeNull();
    const t = queries.find((q) => q.text.includes("FROM tuitions"));
    expect(t?.text).toContain("tenant_id = $1");
    expect(t?.text).toContain("contract_id = $2");
    expect(t?.values).toEqual(["A", "k1"]);
  });

  it("asOf default: chamada sem asOf usa hoje (não lança)", async () => {
    const { client } = fakeClient((q) => (q.text.includes("FROM contracts") ? [CONTRACT_ROW] : []));
    const aging = await getContractAging(client, "A", "k1");
    expect(aging.totalOverdueCents).toBe(0);
  });

  it("due_date como STRING também é formatada (driver textual)", async () => {
    const rows = [{ amount_cents: "7000", due_date: iso(25), status: "OPEN" }];
    const { client } = fakeClient((q) =>
      q.text.includes("FROM contracts") ? [CONTRACT_ROW] : rows,
    );
    const aging = await getContractAging(client, "A", "k1", AS_OF);
    expect(aging.buckets["16-30"]).toEqual({ count: 1, amountCents: 7000 });
    expect(aging.oldestDueDate).toBe(iso(25));
  });
});
