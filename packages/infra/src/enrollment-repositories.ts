/**
 * F3-1 — enrollments (matrículas) e contracts (contratos versionados).
 * Invariantes: 1 contrato ACTIVE por enrollment; SUPERSEDE nunca edita histórico;
 * transições de status por enum; erros tipados com map para 422/404/409.
 */
import { randomUUID } from "node:crypto";
import { NotFoundError } from "./people-repositories.js";

export class EnrollmentRuleError extends Error {}
export class ContractRuleError extends Error {}
export class VersionConflictError extends Error {
  override name = "VersionConflictError";
}
type Pg = import("pg").Pool | import("pg").PoolClient;

/** 23505 (unique_violation) do pg cru — usado nos catches de INSERT concorrente. */
function isPgUniqueViolation(e: unknown): boolean {
  return (e as { code?: string }).code === "23505";
}

export function mapEnrollmentError(e: unknown): { status: number } {
  if (e instanceof EnrollmentRuleError) return { status: 422 };
  if (e instanceof ContractRuleError) return { status: 422 };
  if (e instanceof NotFoundError) return { status: 404 };
  if (e instanceof VersionConflictError) return { status: 409 };
  return { status: 500 };
}

export type EnrollmentStatus = "DRAFT" | "ACTIVE" | "SUSPENDED" | "ENDED" | "CANCELED";
const ENROLLMENT_TRANSITIONS: Record<EnrollmentStatus, EnrollmentStatus[]> = {
  DRAFT: ["ACTIVE", "CANCELED"],
  ACTIVE: ["SUSPENDED", "ENDED", "CANCELED"],
  SUSPENDED: ["ACTIVE", "CANCELED"],
  ENDED: [],
  CANCELED: [],
};

type EnrollmentRow = Record<string, unknown> & {
  id: string;
  tenant_id: string;
  course_id: string;
  person_id: string;
  status: EnrollmentStatus;
};
export type Enrollment = {
  id: string;
  tenantId: string;
  courseId: string;
  personId: string;
  status: EnrollmentStatus;
};
const toEnrollment = (r: EnrollmentRow): Enrollment => ({
  id: r.id,
  tenantId: r.tenant_id,
  courseId: r.course_id,
  personId: r.person_id,
  status: r.status,
});

export async function createEnrollment(
  c: Pg,
  tenantId: string,
  input: { personId: string; courseId: string; classId?: string },
): Promise<Enrollment> {
  if (!input.personId) throw new EnrollmentRuleError("personId required");
  if (!input.courseId) throw new EnrollmentRuleError("courseId required");
  try {
    const r = await c.query(
      `INSERT INTO course_enrollments (id, tenant_id, person_id, guardian_person_id, course_id, class_id)
       VALUES ($1,$2,$3,NULL,$4,$5)
       RETURNING id, tenant_id, course_id, person_id, status`,
      [randomUUID(), tenantId, input.personId, input.courseId, input.classId ?? null],
    );
    return toEnrollment(r.rows[0] as EnrollmentRow);
  } catch (e) {
    // FK 23503 (person/course/class inexistente) → erro tipado 422, nunca 500
    if ((e as { code?: string }).code === "23503")
      throw new EnrollmentRuleError(
        "personId/courseId/classId devem referenciar registros existentes",
      );
    throw e;
  }
}

export async function getEnrollment(c: Pg, tenantId: string, id: string): Promise<Enrollment> {
  const r = await c.query(
    "SELECT id, tenant_id, course_id, person_id, status FROM course_enrollments WHERE tenant_id = $1 AND id = $2",
    [tenantId, id],
  );
  if (!r.rowCount) throw new NotFoundError("enrollment");
  return toEnrollment(r.rows[0] as EnrollmentRow);
}

export async function transitionEnrollment(
  c: Pg,
  tenantId: string,
  id: string,
  to: EnrollmentStatus,
  reason?: string,
): Promise<Enrollment> {
  const current = await getEnrollment(c, tenantId, id);
  if (!ENROLLMENT_TRANSITIONS[current.status].includes(to))
    throw new EnrollmentRuleError(`transição ${current.status}→${to} inválida`);
  if (to === "CANCELED" && !reason?.trim())
    throw new EnrollmentRuleError("cancelamento exige motivo");
  if (to === "ACTIVE") {
    const ct = await c.query(
      "SELECT 1 FROM contracts WHERE tenant_id = $1 AND enrollment_id = $2 AND status = 'ACTIVE'",
      [tenantId, id],
    );
    if (!ct.rowCount) throw new EnrollmentRuleError("ACTIVE exige contrato vigente");
  }
  const r = await c.query(
    `UPDATE course_enrollments SET status = $3, cancel_reason = $4, updated_at = now()
     WHERE tenant_id = $1 AND id = $2 AND status = $5
     RETURNING id, tenant_id, course_id, person_id, status`,
    [tenantId, id, to, to === "CANCELED" ? reason : null, current.status],
  );
  // F3-A09: UPDATE condicional — o status mudou entre a leitura e o write
  // (concorrência) → conflito de versão 409, nunca um write cego.
  if (!r.rowCount)
    throw new VersionConflictError(
      `status da matrícula mudou durante a transição (era ${current.status})`,
    );
  return toEnrollment(r.rows[0] as EnrollmentRow);
}

export type ContractTerms = {
  totalCents: number;
  installmentCount: number;
  dueDay: number;
  discountPercent?: number;
};
type ContractRow = Record<string, unknown> & {
  id: string;
  tenant_id: string;
  enrollment_id: string;
  version: number;
  status: string;
  terms: ContractTerms;
  superseded_by: string | null;
};
export type Contract = {
  id: string;
  tenantId: string;
  enrollmentId: string;
  version: number;
  status: string;
  terms: ContractTerms;
  supersededBy: string | null;
};
const toContract = (r: ContractRow): Contract => ({
  id: r.id,
  tenantId: r.tenant_id,
  enrollmentId: r.enrollment_id,
  version: Number(r.version),
  status: String(r.status),
  terms: r.terms,
  supersededBy: r.superseded_by ?? null,
});

function validateTerms(terms: ContractTerms) {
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
}

export async function createContract(
  c: Pg,
  tenantId: string,
  enrollmentId: string,
  terms: ContractTerms,
): Promise<Contract> {
  validateTerms(terms);
  await getEnrollment(c, tenantId, enrollmentId);
  try {
    const r = await c.query(
      `INSERT INTO contracts (id, tenant_id, enrollment_id, version, terms)
       VALUES ($1,$2,$3,1,$4::jsonb)
       RETURNING id, tenant_id, enrollment_id, version, status, terms, superseded_by`,
      [randomUUID(), tenantId, enrollmentId, JSON.stringify(terms)],
    );
    return toContract(r.rows[0] as ContractRow);
  } catch (e) {
    // 23505 do UNIQUE(enrollment_id, version): v1 já existe p/ este enrollment
    // (retry/duplo clique/concorrência) → conflito de domínio, nunca 500.
    if (isPgUniqueViolation(e))
      throw new VersionConflictError("contrato v1 já existe para a matrícula");
    throw e;
  }
}

export async function getContract(c: Pg, tenantId: string, id: string): Promise<Contract> {
  const r = await c.query(
    "SELECT id, tenant_id, enrollment_id, version, status, terms, superseded_by FROM contracts WHERE tenant_id = $1 AND id = $2",
    [tenantId, id],
  );
  if (!r.rowCount) throw new NotFoundError("contract");
  return toContract(r.rows[0] as ContractRow);
}

export async function listContracts(
  c: Pg,
  tenantId: string,
  enrollmentId: string,
): Promise<Contract[]> {
  const r = await c.query(
    `SELECT id, tenant_id, enrollment_id, version, status, terms, superseded_by
     FROM contracts WHERE tenant_id = $1 AND enrollment_id = $2 ORDER BY version`,
    [tenantId, enrollmentId],
  );
  return (r.rows as ContractRow[]).map(toContract);
}

export async function signContract(
  c: Pg,
  tenantId: string,
  id: string,
  input: { signedBy: string; signedVia: string },
): Promise<Contract> {
  if (!input.signedBy?.trim()) throw new ContractRuleError("signedBy required");
  if (!input.signedVia?.trim()) throw new ContractRuleError("signedVia required");
  // 404 (inexistente/cross-tenant) antes do UPDATE — nunca 422 genérico
  await getContract(c, tenantId, id);
  const r = await c.query(
    `UPDATE contracts SET status = 'ACTIVE', signed_by = $3, signed_via = $4, signed_at = now()
     WHERE tenant_id = $1 AND id = $2 AND status = 'DRAFT'
     RETURNING id, tenant_id, enrollment_id, version, status, terms, superseded_by`,
    [tenantId, id, input.signedBy, input.signedVia],
  );
  if (!r.rowCount) throw new ContractRuleError("contrato não está em DRAFT");
  return toContract(r.rows[0] as ContractRow);
}

export async function supersedeContract(
  c: Pg,
  tenantId: string,
  id: string,
  terms: ContractTerms,
): Promise<Contract> {
  validateTerms(terms);
  const current = await getContract(c, tenantId, id);
  if (current.status !== "ACTIVE")
    throw new ContractRuleError("somente contrato ACTIVE pode ser substituído");
  // F3-A04: nova versão nasce ACTIVE (herda assinatura) na MESMA transação —
  // invariante "nunca zero contratos ACTIVE por matrícula com contrato vigente"
  // nunca é observável, e a matrícula segue elegível a ACTIVE o tempo todo.
  const signed = await c.query(
    "SELECT signed_by, signed_via FROM contracts WHERE tenant_id = $1 AND id = $2",
    [tenantId, id],
  );
  const { signed_by: signedBy, signed_via: signedVia } = signed.rows[0] as {
    signed_by: string | null;
    signed_via: string | null;
  };
  // 23505 no UNIQUE(enrollment_id, version) → conflito concorrente
  const dup = await c.query("SELECT 1 FROM contracts WHERE enrollment_id = $1 AND version = $2", [
    current.enrollmentId,
    current.version + 1,
  ]);
  if (dup.rowCount) throw new VersionConflictError("nova versão já existe (concorrência)");
  // F3-A04: a transição é ATÔMICA e SEMPRE deixa exatamente 1 ACTIVE — primeiro
  // v1 sai de ACTIVE (senão o índice parcial uq_contracts_one_active barraria o
  // INSERT de v2 ACTIVE), depois v2 nasce ACTIVE herdando a assinatura. Se o
  // INSERT falhar, o rollback da transação devolve v1 a ACTIVE — o estado
  // "zero ACTIVE" nunca é observável fora da tx.
  const nextId = randomUUID();
  const old = await c.query(
    `UPDATE contracts SET status = 'SUPERSEDED', superseded_by = $3
     WHERE tenant_id = $1 AND id = $2 AND status = 'ACTIVE'
     RETURNING 1`,
    [tenantId, id, nextId],
  );
  if (!old.rowCount) throw new VersionConflictError("contrato não está mais ACTIVE (concorrência)");
  const next = await (async () => {
    try {
      return await c.query(
        `INSERT INTO contracts (id, tenant_id, enrollment_id, version, terms, status, signed_by, signed_via, signed_at)
         VALUES ($1,$2,$3,$4,$5::jsonb,'ACTIVE',$6,$7,now())
         RETURNING id, tenant_id, enrollment_id, version, status, terms, superseded_by`,
        [
          nextId,
          tenantId,
          current.enrollmentId,
          current.version + 1,
          JSON.stringify(terms),
          signedBy,
          signedVia,
        ],
      );
    } catch (e) {
      // 23505 no UNIQUE(enrollment_id, version): pre-check acima não é atômico —
      // 2 supersedes simultâneos colidem aqui → conflito de versão, nunca 500.
      if (isPgUniqueViolation(e))
        throw new VersionConflictError("nova versão já existe (concorrência)");
      throw e;
    }
  })();
  return toContract(next.rows[0] as ContractRow);
}
