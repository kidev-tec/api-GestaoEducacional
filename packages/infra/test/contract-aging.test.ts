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
import {
  DEFAULT_TENANT_TIMEZONE,
  getContractAging,
  overdueBucket,
  todayInTimezone,
} from "../src/contract-aging.js";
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

  // A08 (review PR #2): o teste acima aceita qualquer "hoje". Relógio fixo em
  // 2026-12-15T02:30Z = 15/12 UTC, 14/12 America/Sao_Paulo. Vencimento 2026-11-14:
  // 30 dias (SP) → "16-30"; 31 dias (UTC) → "31-60". Mutante de fuso falha aqui.
  it("asOf default usa data de São Paulo (America/Sao_Paulo), não UTC", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    try {
      vi.setSystemTime(new Date("2026-12-15T02:30:00Z"));
      const due = "2026-11-14";
      const { client } = fakeClient((q) =>
        q.text.includes("FROM contracts")
          ? [CONTRACT_ROW]
          : [{ amount_cents: "9000", due_date: due, status: "OPEN" }],
      );
      const aging = await getContractAging(client, "A", "k1");
      expect(aging.buckets["16-30"]).toEqual({ count: 1, amountCents: 9000 });
      expect(aging.buckets["31-60"]).toEqual({ count: 0, amountCents: 0 });
    } finally {
      vi.useRealTimers();
    }
  });

  // F3-A08 — data de referência do aging no TIMEZONE DO TENANT, não do servidor.
  describe("F3-A08: todayInTimezone", () => {
    it("mesmo instante em fusos distintos gera datas distintas (02:00Z = 12-10 UTC / 12-09 SP / 12-10 Tokyo)", () => {
      const now = new Date("2026-12-10T02:00:00Z");
      expect(todayInTimezone(now, "UTC")).toBe("2026-12-10");
      expect(todayInTimezone(now, "America/Sao_Paulo")).toBe("2026-12-09");
      expect(todayInTimezone(now, "Asia/Tokyo")).toBe("2026-12-10");
    });
    it("meia-noite local do tenant: instante anterior à meia-noite UTC ainda é ontem em SP", () => {
      const now = new Date("2026-06-15T23:30:00Z"); // 15/06 23:30Z = 15/06 20:30 SP
      expect(todayInTimezone(now, "America/Sao_Paulo")).toBe("2026-06-15");
      expect(todayInTimezone(now, "UTC")).toBe("2026-06-15");
      const edge = new Date("2026-06-15T02:30:00Z"); // 15/06 02:30Z = 14/06 23:30 SP
      expect(todayInTimezone(edge, "America/Sao_Paulo")).toBe("2026-06-14");
    });
    it("timezone inválido → RangeError (nunca data silenciosamente errada)", () => {
      expect(() => todayInTimezone(new Date(), "Marte/Olympus")).toThrow(RangeError);
    });
    it("DEFAULT_TENANT_TIMEZONE exportado e válido", () => {
      expect(DEFAULT_TENANT_TIMEZONE).toBe("America/Sao_Paulo");
    });
  });

  // F3-A06 — aging por SALDO devedor (parciais), não pelo valor cheio do título.
  describe("F3-A06: quitação parcial conta pelo saldo", () => {
    it("OPEN 15000 com 5000 pagos → bucket pelo saldo 10000", async () => {
      const { client, queries } = fakeClient((q) =>
        q.text.includes("FROM contracts")
          ? [CONTRACT_ROW]
          : [{ ...tuitionsRows([{ daysAgo: 40, cents: 15000 }])[0], paid_cents: 5000 }],
      );
      const aging = await getContractAging(client, "A", "k1", AS_OF);
      expect(aging.buckets["31-60"]).toEqual({ count: 1, amountCents: 10000 });
      expect(aging.totalOverdueCents).toBe(10000);
      // a query agrega alocações de pagamento (join payment_allocations/ledger)
      expect(queries.some((q) => q.text.includes("payment_allocations"))).toBe(true);
    });
    it("saldo quitado por completo (paid = amount) → não conta", async () => {
      const { client } = fakeClient((q) =>
        q.text.includes("FROM contracts")
          ? [CONTRACT_ROW]
          : [{ ...tuitionsRows([{ daysAgo: 40, cents: 15000 }])[0], paid_cents: 15000 }],
      );
      const aging = await getContractAging(client, "A", "k1", AS_OF);
      expect(aging.totalOverdueCents).toBe(0);
      expect(aging.buckets["31-60"]).toEqual({ count: 0, amountCents: 0 });
    });
    it("pago acima do valor (reversão/estorno líquido) → não conta", async () => {
      const { client } = fakeClient((q) =>
        q.text.includes("FROM contracts")
          ? [CONTRACT_ROW]
          : [{ ...tuitionsRows([{ daysAgo: 40, cents: 15000 }])[0], paid_cents: 16000 }],
      );
      const aging = await getContractAging(client, "A", "k1", AS_OF);
      expect(aging.totalOverdueCents).toBe(0);
    });
  });

  // F3-A07 — semântica do bucket "60+" formalizada: atraso > 60 (61+);
  // 60 pertence a 31-60 (intervalos justapostos sem sobreposição).
  it("F3-A07: fronteiras 60 → 31-60 e 61 → 60+ (semântica 61+)", () => {
    expect(overdueBucket(60)).toBe("31-60");
    expect(overdueBucket(61)).toBe("60+");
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

  // Rework F4 (SPEC-F3 §4): property "aging monotônico" — asOf crescente ⇒
  // overdue NÃO diminui: totalOverdueCents não-decrescente e o bucket de cada
  // tuition OPEN só avança (nunca regride). 500 combos LCG seed fixa.
  it("property aging monotônico: 500 combos LCG — total e bucket-rank nunca diminuem com asOf crescendo", async () => {
    const RANK = { "0-15": 1, "16-30": 2, "31-60": 3, "60+": 4 } as const;
    let lcg = 987654321;
    const rnd = (n: number) => {
      lcg = (lcg * 1103515245 + 12345) % 2147483648;
      return lcg % n;
    };
    for (let combo = 0; combo < 500; combo++) {
      const rows = Array.from({ length: 1 + rnd(5) }, () => ({
        daysAgo: rnd(111) - 10, // -10 (futura) .. 100 dias
        cents: 1000 + rnd(99000),
        status: rnd(10) < 8 ? "OPEN" : "SETTLED",
      }));
      const { client } = fakeClient((q) =>
        q.text.includes("FROM contracts") ? [CONTRACT_ROW] : tuitionsRows(rows),
      );
      let prevTotal = -1;
      let prevRankSum = -1;
      for (let ahead = 0; ahead <= 110; ahead += 7) {
        // asOf = AS_OF + ahead dias (crescente); daysOverdue só cresce
        const asOf = iso(-ahead);
        const aging = await getContractAging(client, "A", "k1", asOf);
        const rankSum = rows.reduce((acc, r) => {
          const b =
            r.status === "OPEN"
              ? overdueBucket(
                  Math.round(
                    (Date.parse(`${asOf}T00:00:00Z`) - Date.parse(`${iso(r.daysAgo)}T00:00:00Z`)) /
                      86_400_000,
                  ),
                )
              : null;
          return acc + (b ? RANK[b] : 0);
        }, 0);
        expect(
          aging.totalOverdueCents,
          `combo ${combo} asOf +${ahead}d total`,
        ).toBeGreaterThanOrEqual(prevTotal);
        expect(rankSum, `combo ${combo} asOf +${ahead}d rank`).toBeGreaterThanOrEqual(prevRankSum);
        prevTotal = aging.totalOverdueCents;
        prevRankSum = rankSum;
      }
    }
  });
});
