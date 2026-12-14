/**
 * F3-4 — eventos de domínio (SPEC-F3 §4) no outbox E03-A existente.
 * REUSA enqueueOutbox; a chamada DEVE ocorrer na mesma transação do write de
 * domínio (caller passa o client da transação) — consistência write+event,
 * sem 双写 fora da transação. Payload versionado ("1.0.0"), aggregate_id
 * explícito, type snake_case.
 */
import { enqueueOutbox, type OutboxRow } from "./outbox-repositories.js";
import { deterministicUuid, payableCents } from "./contract-installments.js";
import type { Contract, ContractTerms, Enrollment } from "./enrollment-repositories.js";

const EVENT_VERSION = "1.0.0";
type C = PoolClient | { query: import("pg").Pool["query"] };
type PoolClient = import("pg").PoolClient;

export async function emitEnrollmentCreated(c: C, e: Enrollment): Promise<OutboxRow> {
  return enqueueOutbox(c, {
    tenantId: e.tenantId,
    type: "course_enrollment.created",
    version: EVENT_VERSION,
    payload: {
      aggregate_id: e.id,
      course_id: e.courseId,
      person_id: e.personId,
      status: e.status,
    },
  });
}

export async function emitEnrollmentStatusChanged(
  c: C,
  tenantId: string,
  p: { id: string; from: string; to: string },
): Promise<OutboxRow> {
  return enqueueOutbox(c, {
    tenantId,
    type: "course_enrollment.status_changed",
    version: EVENT_VERSION,
    payload: { aggregate_id: p.id, from: p.from, to: p.to },
  });
}

export async function emitContractCreated(c: C, k: Contract): Promise<OutboxRow> {
  return enqueueOutbox(c, {
    tenantId: k.tenantId,
    type: "contract.created",
    version: EVENT_VERSION,
    payload: { aggregate_id: k.id, enrollment_id: k.enrollmentId, version: k.version },
  });
}

export async function emitContractSigned(
  c: C,
  k: Contract,
  signedBy: string,
  signedVia: string,
): Promise<OutboxRow> {
  return enqueueOutbox(c, {
    tenantId: k.tenantId,
    type: "contract.signed",
    version: EVENT_VERSION,
    payload: {
      aggregate_id: k.id,
      enrollment_id: k.enrollmentId,
      version: k.version,
      signed_by: signedBy,
      signed_via: signedVia,
    },
  });
}

export async function emitContractSuperseded(
  c: C,
  next: Contract,
  previous: { id: string; version: number },
): Promise<OutboxRow> {
  return enqueueOutbox(c, {
    tenantId: next.tenantId,
    type: "contract.superseded",
    version: EVENT_VERSION,
    payload: {
      aggregate_id: next.id,
      enrollment_id: next.enrollmentId,
      version: next.version,
      previous_version: previous.version,
      previous_contract_id: previous.id,
    },
  });
}

/**
 * Installments: eventId DETERMINÍSTICO por (tenant, contrato) — replay do POST
 * /installments reenfileira o MESMO id e o ON CONFLICT DO NOTHING do outbox
 * deduplica (idempotência por event_id na fonte, antes do worker).
 * F3-A05: payload reflete BRUTO, DESCONTO e LÍQUIDO consistentes com as parcelas
 * geradas (o líquido é a mesma fonte única usada na geração — payableCents).
 */
export async function emitContractInstallmentsGenerated(
  c: C,
  tenantId: string,
  contractId: string,
  terms: ContractTerms,
  count: number,
): Promise<OutboxRow> {
  return enqueueOutbox(c, {
    tenantId,
    type: "contract.installments_generated",
    version: EVENT_VERSION,
    payload: {
      aggregate_id: contractId,
      count,
      total_cents: terms.totalCents,
      discount_percent: terms.discountPercent ?? 0,
      payable_cents: payableCents(terms),
    },
    eventId: deterministicUuid(`outbox:contract.installments_generated:${tenantId}:${contractId}`),
  });
}
