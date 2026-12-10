/**
 * F3-5 — aging/inadimplência por contrato (SPEC-F3 §5).
 *
 * Buckets 0-15/16-30/31-60/60+ dias sobre tuitions VENCIDAS e não pagas
 * (status OPEN) do contrato. O estado de quitação é autoritativo em
 * tuitions.status: o CHARGE/PAYMENT do ledger (001) é vinculado por
 * tuitions.ledger_entry_id / payment_allocations.ledger_entry_id — não há
 * coluna `reference` no ledger; o join equivalente é por esses vínculos.
 * GAP registrado: pagamento PARCIAL não é suportado (settleTuition exige
 * valor exato) — tuition parcialmente paga continua contando integral.
 */
import type { Pool, PoolClient } from "pg";
import { NotFoundError } from "./people-repositories.js";

type Pg = Pool | PoolClient;

export const AGING_BUCKET_KEYS = ["0-15", "16-30", "31-60", "60+"] as const;
export type AgingBucketKey = (typeof AGING_BUCKET_KEYS)[number];

export type AgingBucket = { count: number; amountCents: number };

export type ContractAging = {
  contractId: string;
  buckets: Record<AgingBucketKey, AgingBucket>;
  totalOverdueCents: number;
  oldestDueDate: string | null;
};

const EMPTY: AgingBucket = { count: 0, amountCents: 0 };

/** Bucket de atraso por dias vencidos; ≤ 0 (não vencida) → null. */
export function overdueBucket(daysOverdue: number): AgingBucketKey | null {
  if (daysOverdue <= 0) return null;
  if (daysOverdue <= 15) return "0-15";
  if (daysOverdue <= 30) return "16-30";
  if (daysOverdue <= 60) return "31-60";
  return "60+";
}

function toIsoDate(due: unknown): string {
  if (typeof due === "string") return due.slice(0, 10);
  const d = due as Date;
  // pg retorna DATE como Date (meia-noite LOCAL): partes locais, nunca toISOString
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function daysBetween(fromIso: string, asOfIso: string): number {
  const ms = Date.parse(`${asOfIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`);
  return Math.round(ms / 86_400_000);
}

function localTodayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export async function getContractAging(
  c: Pg,
  tenantId: string,
  contractId: string,
  asOf: string = localTodayIso(),
): Promise<ContractAging> {
  const contract = await c.query("SELECT id FROM contracts WHERE tenant_id = $1 AND id = $2", [
    tenantId,
    contractId,
  ]);
  if (!contract.rowCount) throw new NotFoundError("contract");

  const res = await c.query(
    `SELECT amount_cents, due_date, status FROM tuitions WHERE tenant_id = $1 AND contract_id = $2`,
    [tenantId, contractId],
  );

  const buckets: Record<AgingBucketKey, AgingBucket> = {
    "0-15": { ...EMPTY },
    "16-30": { ...EMPTY },
    "31-60": { ...EMPTY },
    "60+": { ...EMPTY },
  };
  let totalOverdueCents = 0;
  let oldestDueDate: string | null = null;

  for (const row of res.rows as { amount_cents: unknown; due_date: unknown; status: string }[]) {
    if (row.status !== "OPEN") continue;
    const dueIso = toIsoDate(row.due_date);
    const bucket = overdueBucket(daysBetween(dueIso, asOf));
    if (!bucket) continue;
    const cents = Number(row.amount_cents);
    const b = buckets[bucket];
    b.count += 1;
    b.amountCents += cents;
    totalOverdueCents += cents;
    if (oldestDueDate === null || dueIso < oldestDueDate) oldestDueDate = dueIso;
  }

  return { contractId, buckets, totalOverdueCents, oldestDueDate };
}
