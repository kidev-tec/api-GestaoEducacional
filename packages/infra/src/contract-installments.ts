/**
 * F3-2 — geração idempotente de parcelas vinculadas a um contrato.
 *
 * Decisão de design (evidência schema 004/029): `tuitions.plan_id` é NOT NULL com
 * FK para `tuitions_plans` e `student_id` NOT NULL. Em vez de tabela própria, criamos
 * um PLAN ADAPTADOR por contrato: id UUID determinístico derivado de
 * sha1("tuition-plan:<tenant>:<contractId>") → INSERT ... ON CONFLICT (id) DO NOTHING
 * é idempotente mesmo sob concorrência; student = course_enrollments.person_id.
 *
 * Divisão half-even (SPEC-F3 §2.1): base = arredondamento half-even de total/n;
 * resto (|resto| ≤ n/2) distribuído ±1 centavo nas últimas parcelas → Σ = total
 * (invariante) e diff máxima entre parcelas ≤ 1 centavo.
 */
import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { ConflictError, NotFoundError } from "./people-repositories.js";
import { ContractRuleError, type ContractTerms } from "./enrollment-repositories.js";

type Pg = Pool | PoolClient;

export type ContractInstallment = {
  id: string;
  tenantId: string;
  contractId: string;
  studentId: string;
  seq: number;
  reference: string;
  amountCents: number;
  dueDate: string;
  status: string;
};

/** Arredondamento half-even (banco) de um racional positivo. */
function halfEven(x: number): number {
  const floor = Math.floor(x);
  const frac = x - floor;
  if (frac > 0.5) return floor + 1;
  if (frac < 0.5) return floor;
  return floor % 2 === 0 ? floor : floor + 1;
}

/**
 * Divide totalCents em n parcelas inteiras: Σ = totalCents, diff ≤ 1 centavo,
 * todas ≥ 1 centavo (exige totalCents ≥ n). Resto acumulado nas últimas posições.
 */
export function splitEvenlyHalfEven(totalCents: number, n: number): number[] {
  const base = halfEven(totalCents / n);
  const amounts = Array<number>(n).fill(base);
  let rest = totalCents - base * n;
  for (let i = n - 1; i >= 0 && rest !== 0; i--) {
    const adj = rest > 0 ? 1 : -1;
    amounts[i] = (amounts[i] as number) + adj;
    rest -= adj;
  }
  return amounts;
}

function validateTerms(terms: ContractTerms, payable: number) {
  if (!Number.isInteger(terms.totalCents) || terms.totalCents <= 0)
    throw new ContractRuleError("totalCents deve ser inteiro positivo (centavos)");
  if (!Number.isInteger(terms.installmentCount) || terms.installmentCount < 1)
    throw new ContractRuleError("installmentCount deve ser inteiro ≥ 1");
  if (!Number.isInteger(terms.dueDay) || terms.dueDay < 1 || terms.dueDay > 12)
    throw new ContractRuleError("dueDay deve estar entre 1 e 12");
  if (
    terms.discountPercent !== undefined &&
    (terms.discountPercent < 0 || terms.discountPercent > 100)
  )
    throw new ContractRuleError("discountPercent deve estar entre 0 e 100");
  if (payable < terms.installmentCount)
    throw new ContractRuleError(
      "valor (com desconto) insuficiente: cada parcela exige ≥ 1 centavo",
    );
}

/** UUID determinístico (formato v5-like) a partir de sha1 — id estável do plan adaptador. */
export function deterministicUuid(seed: string): string {
  const h = createHash("sha1").update(seed).digest("hex");
  const b = `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
  return b;
}

const toInstallment = (r: Record<string, unknown>): ContractInstallment => ({
  id: String(r.id),
  tenantId: String(r.tenant_id),
  contractId: String(r.contract_id),
  studentId: String(r.student_id),
  seq: Number(String(r.reference).split("/").pop()),
  reference: String(r.reference),
  amountCents: Number(r.amount_cents),
  dueDate: String(r.due_date),
  status: String(r.status),
});

/** Vencimentos mensais (dia fixo) a partir do mês seguinte ao do contrato. */
function monthlyDueDates(fromIso: string, dueDay: number, count: number): string[] {
  const d = new Date(fromIso);
  let year = d.getUTCFullYear();
  let month = d.getUTCMonth() + 2; // próximo mês
  const day = String(dueDay).padStart(2, "0");
  return Array.from({ length: count }, () => {
    if (month > 12) {
      month = 1;
      year += 1;
    }
    const due = `${year}-${String(month).padStart(2, "0")}-${day}`;
    month += 1;
    return due;
  });
}

export function mapInstallmentError(e: unknown): { status: number } {
  if (e instanceof ContractRuleError) return { status: 422 };
  if (e instanceof NotFoundError) return { status: 404 };
  if (e instanceof ConflictError) return { status: 409 };
  return { status: 500 };
}

/**
 * F3-3 — leitura de parcelas por contrato (GET /v1/contracts/:id) e flag de replay
 * (POST /installments decide 200 replay vs 201 lote novo). Aditivo ao F3-2.
 */
export async function hasContractInstallments(
  c: Pg,
  tenantId: string,
  contractId: string,
): Promise<boolean> {
  const r = await c.query(
    "SELECT 1 FROM tuitions WHERE tenant_id = $1 AND contract_id = $2 LIMIT 1",
    [tenantId, contractId],
  );
  if (r.rowCount) return true;
  return false;
}

export async function listContractTuitions(
  c: Pg,
  tenantId: string,
  contractId: string,
): Promise<ContractInstallment[]> {
  const r = await c.query(
    `SELECT id, tenant_id, contract_id, student_id, reference, amount_cents, due_date, status
       FROM tuitions WHERE tenant_id = $1 AND contract_id = $2 ORDER BY reference`,
    [tenantId, contractId],
  );
  return (r.rows as Record<string, unknown>[]).map(toInstallment);
}

/** Líquido pagável após desconto (half-even) — F3-A05: fonte única do cálculo. */
export function payableCents(terms: ContractTerms): number {
  const discount = terms.discountPercent ?? 0;
  return halfEven((terms.totalCents * (100 - discount)) / 100);
}

export async function generateContractInstallments(
  c: Pg,
  tenantId: string,
  contractId: string,
): Promise<ContractInstallment[]> {
  const contract = await c.query(
    `SELECT k.id, k.terms, k.status, k.created_at, e.person_id
         FROM contracts k
         JOIN course_enrollments e ON e.tenant_id = k.tenant_id AND e.id = k.enrollment_id
        WHERE k.tenant_id = $1 AND k.id = $2`,
    [tenantId, contractId],
  );
  if (!contract.rowCount) throw new NotFoundError("contract");
  const {
    terms,
    status,
    created_at: createdAt,
    person_id: studentId,
  } = contract.rows[0] as {
    terms: ContractTerms;
    status: string;
    created_at: string;
    person_id: string;
  };

  // F3-A03: ciclo financeiro só abre sobre contrato ACTIVE — DRAFT/CANCELED/
  // SUPERSEDED são rejeitados ANTES de qualquer leitura/exposição de parcelas.
  if (status !== "ACTIVE")
    throw new ContractRuleError(`parcelas exigem contrato ACTIVE (status: ${status})`);

  // Replay idempotente: prefixo do contrato já gerado → devolve as existentes, nunca duplica.
  const existing = await c.query(
    `SELECT id, tenant_id, contract_id, student_id, reference, amount_cents, due_date, status
       FROM tuitions WHERE tenant_id = $1 AND contract_id = $2 ORDER BY reference`,
    [tenantId, contractId],
  );
  if (existing.rowCount) return (existing.rows as Record<string, unknown>[]).map(toInstallment);

  const payable = payableCents(terms);
  validateTerms(terms, payable);

  const planName = `ctr-${contractId}`;
  const planId = deterministicUuid(`tuition-plan:${tenantId}:${contractId}`);
  const plan = await c.query(
    `INSERT INTO tuition_plans (id, tenant_id, name, amount_cents, due_day)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (id) DO NOTHING
     RETURNING id`,
    [planId, tenantId, planName, payable, terms.dueDay],
  );
  const resolvedPlanId = plan.rowCount ? String((plan.rows[0] as { id: string }).id) : planId;

  const amounts = splitEvenlyHalfEven(payable, terms.installmentCount);
  const dueDates = monthlyDueDates(createdAt, terms.dueDay, terms.installmentCount);
  const references = amounts.map((_, i) => `ctr-${contractId}/${i + 1}`);

  const values: unknown[] = [];
  const tuples = references.map((reference, i) => {
    values.push(
      randomUUID(),
      tenantId,
      resolvedPlanId,
      studentId,
      reference,
      amounts[i],
      dueDates[i],
      contractId,
    );
    return `($${i * 8 + 1},$${i * 8 + 2},$${i * 8 + 3},$${i * 8 + 4},$${i * 8 + 5},$${i * 8 + 6},$${i * 8 + 7},'OPEN',$${i * 8 + 8})`;
  });

  try {
    const res = await c.query(
      `INSERT INTO tuitions (id, tenant_id, plan_id, student_id, reference, amount_cents, due_date, status, contract_id)
       VALUES ${tuples.join(",")}
       ON CONFLICT (tenant_id, student_id, reference) DO NOTHING
       RETURNING id, tenant_id, contract_id, student_id, reference, amount_cents, due_date, status`,
      values,
    );
    if (res.rowCount !== terms.installmentCount)
      throw new ConflictError("parcelas duplicadas (concorrência)");
    return (res.rows as Record<string, unknown>[]).map(toInstallment);
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw new ConflictError("parcelas duplicadas");
    throw e;
  }
}
