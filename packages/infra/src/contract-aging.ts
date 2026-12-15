/**
 * F3-5 — aging/inadimplência por contrato (SPEC-F3 §5).
 *
 * Buckets 0-15/16-30/31-60/60+ dias sobre tuitions VENCIDAS e não pagas do
 * contrato. F3-A06: o valor contabilizado é o SALDO devedor (amount − pagos),
 * com pagamentos agregados de payment_allocations/ledger_entries (reversões
 * de pagamento são liquidadas: entrada revertida sai da soma) — quitação
 * parcial reduz o aging em vez de contar o título integral.
 * F3-A08: a data de referência default é HOJE NO TIMEZONE DO TENANT
 * (DEFAULT_TENANT_TIMEZONE), não o horário local do servidor.
 * O estado de quitação total também é autoritativo em tuitions.status
 * (SETTLED/CANCELED não contam).
 */
import type { Pool, PoolClient } from "pg";
import { NotFoundError } from "./people-repositories.js";

type Pg = Pool | PoolClient;

export const AGING_BUCKET_KEYS = ["0-15", "16-30", "31-60", "60+"] as const;
export type AgingBucketKey = (typeof AGING_BUCKET_KEYS)[number];

/**
 * F3-A07 — semântica dos buckets: "60+" = atraso > 60 dias (61+); 60 pertence
 * a "31-60". Intervalos justapostos, sem sobreposição nem lacuna.
 * F3-A08 — timezone de referência default do aging (data do tenant).
 */
export const DEFAULT_TENANT_TIMEZONE = "America/Sao_Paulo";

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

/**
 * F3-A08 — data corrente (YYYY-MM-DD) no timezone dado. Fuso inválido lança
 * RangeError (nunca devolve data silenciosamente errada).
 */
export function todayInTimezone(now: Date, timezone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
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
  // F3-A08: data corrente no TIMEZONE DO TENANT (default), nunca o fuso do
  // servidor onde o processo roda.
  return todayInTimezone(new Date(), DEFAULT_TENANT_TIMEZONE);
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

  // F3-A06: saldo devedor por tuition = amount − Σ pagamentos alocados
  // (entrada de pagamento REVERTIDA sai da soma via r.reverses IS NULL).
  const res = await c.query(
    `SELECT t.amount_cents, t.due_date, t.status, COALESCE(s.paid_cents, 0) AS paid_cents
       FROM tuitions t
       LEFT JOIN (
         SELECT a.tuition_id, SUM(l.amount_cents) AS paid_cents
           FROM payment_allocations a
           JOIN ledger_entries l ON l.id = a.ledger_entry_id
           LEFT JOIN ledger_entries rv ON rv.reverses = l.id
          WHERE a.tenant_id = $1 AND rv.id IS NULL
          GROUP BY a.tuition_id
       ) s ON s.tuition_id = t.id
      WHERE t.tenant_id = $1 AND t.contract_id = $2`,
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

  for (const row of res.rows as {
    amount_cents: unknown;
    due_date: unknown;
    status: string;
    paid_cents: unknown;
  }[]) {
    if (row.status !== "OPEN") continue;
    const dueIso = toIsoDate(row.due_date);
    const bucket = overdueBucket(daysBetween(dueIso, asOf));
    if (!bucket) continue;
    const outstanding = Number(row.amount_cents) - Number(row.paid_cents ?? 0);
    if (outstanding <= 0) continue;
    const b = buckets[bucket];
    b.count += 1;
    b.amountCents += outstanding;
    totalOverdueCents += outstanding;
    if (oldestDueDate === null || dueIso < oldestDueDate) oldestDueDate = dueIso;
  }

  return { contractId, buckets, totalOverdueCents, oldestDueDate };
}
