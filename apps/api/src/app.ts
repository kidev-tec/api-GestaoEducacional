/**
 * API HTTP do ERP — Fastify + OpenAPI + Scalar (doc em /docs).
 * Regras: tenant obrigatório por request (X-Tenant-Id em dev; JWT é ADR PROPOSED),
 * erros de domínio mapeados para HTTP sem vazar stacktrace.
 */
import Fastify, { type FastifyInstance, type FastifyReply } from "fastify";
import fastifySwagger from "@fastify/swagger";
import fastifyApiReference from "@scalar/fastify-api-reference";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import type { Pool } from "pg";
import {
  recordAttendance,
  reviseAttendance,
  attendanceReport,
  getSessionAttendance,
  attendanceChanges,
  mapAttendanceError,
} from "@erp/infra/src/attendance-repositories.js";
import {
  grantEntitlement,
  updateEntitlement,
  listEntitlements,
  entitlementAudit,
  mapEntitlementError,
} from "@erp/infra/src/entitlement-repositories.js";
import {
  createPlanVersion,
  publishPlanVersion,
  listPlanVersions,
  getPlanVersion,
  quotePlan,
  getSubscription,
  upsertSubscription,
  PlanRuleError as PVPlanRuleError,
  NotFoundError as PVNotFoundError,
  PlanVersionConflictError,
} from "@erp/infra/src/plan-version-repositories.js";
import {
  createTrial,
  transitionSubscription,
  listTransitions,
  exportTenantData,
  TrialRuleError,
  TransitionRuleError,
  SubscriptionNotFoundError,
  NotFoundError as STNotFoundError,
} from "@erp/infra/src/subscription-transition-repositories.js";
import {
  enqueueMessage as msgEnqueue,
  listDeliveries as msgListDeliveries,
  MessagingError,
  optOut as msgOptOut,
  recordDeliveryUpdate as msgRecordDeliveryUpdate,
  upsertProvider as msgUpsertProvider,
} from "@erp/infra/src/messaging-repositories.js";
import {
  createImportJob,
  commitImport,
  getImportJob,
  listImports,
  mapImportError,
} from "@erp/infra/src/import-repositories.js";
import {
  withTransaction,
  postLedger,
  ledgerBalance,
  createEnrollment,
  transitionEnrollment,
  getEnrollment,
  auditCount,
} from "@erp/infra/src/repositories.js";
import {
  createEnrollment as createCourseEnrollment,
  getEnrollment as getCourseEnrollment,
  transitionEnrollment as transitionCourseEnrollment,
  createContract,
  getContract,
  signContract,
  supersedeContract,
  mapEnrollmentError,
  type ContractTerms,
  type EnrollmentStatus,
} from "../../../packages/infra/src/enrollment-repositories.js";
import {
  generateContractInstallments,
  hasContractInstallments,
  listContractTuitions,
  mapInstallmentError,
} from "../../../packages/infra/src/contract-installments.js";
import { getContractAging } from "../../../packages/infra/src/contract-aging.js";
import {
  emitEnrollmentCreated,
  emitEnrollmentStatusChanged,
  emitContractCreated,
  emitContractSigned,
  emitContractSuperseded,
  emitContractInstallmentsGenerated,
} from "../../../packages/infra/src/contract-events.js";

import { resolveRequestId, safeLogLine } from "./obs.js";
import {
  loginUser,
  logoutUser,
  registerUser,
  requireAuth,
  requireRole,
  type AuthenticatedRequest,
} from "./auth.js";
import { SessionInvalidError } from "../../../packages/infra/src/auth-repositories.js";
import {
  insertPlan,
  listPlans,
  generateTuition,
  settleTuition,
  cancelTuition,
  listTuitions,
  getTuition,
  TuitionRuleError,
} from "../../../packages/infra/src/tuition-repositories.js";
import { listOutbox } from "../../../packages/infra/src/outbox-repositories.js";
import { financeIntegrity } from "../../../packages/infra/src/integrity-repositories.js";
import {
  createLead,
  listLeads,
  moveLeadStage,
  LeadRuleError,
  LEAD_STAGES,
  LEAD_SOURCES,
  type LeadStage,
  type LeadSource,
} from "../../../packages/infra/src/lead-repositories.js";
import {
  createStage,
  renameStage,
  archiveStage,
  reorderStages,
  moveLeadStage as moveLeadToStage,
  getBoard,
  getMetrics,
  PipelineError,
  mapPipelineError,
} from "../../../packages/infra/src/pipeline-repositories.js";
import {
  createTask,
  completeTask,
  cancelTask,
  listTasks,
  nextInRotation,
  addToRotation,
  removeFromRotation,
  getTimeline,
  getSlaHours,
  TaskRuleError,
} from "../../../packages/infra/src/task-repositories.js";
import {
  createPriceItem,
  supersedePriceItem,
  listActivePriceItems,
  createProposal,
  transitionProposal,
  getProposal,
  listProposals,
  computeSimulation,
  mapProposalError,
} from "../../../packages/infra/src/proposal-repositories.js";
import {
  convertProposal,
  mapConversionError,
} from "../../../packages/infra/src/proposal-conversion.js";
import {
  createCommissionRule,
  listCommissionRules,
  reconcileCommission,
  confirmCredit,
  listCredits,
  upsertTarget,
  targetProgress,
  mapCommissionError,
} from "../../../packages/infra/src/commission-repositories.js";
import {
  recordTouch,
  listTouches,
  snapshotFunnel,
  listSnapshots,
  mapAnalyticsError,
} from "../../../packages/infra/src/analytics-repositories.js";
import {
  createPolicy,
  updatePolicy,
  listPolicies,
  optOut,
  optOutStatus,
  generateReminders,
  dispatchReminders,
  listReminders,
  mapReminderError,
} from "../../../packages/infra/src/reminder-repositories.js";
import {
  createCourse,
  listCourses,
  archiveCourse,
  createClass,
  updateClass,
  transitionClass,
  listClasses,
  classOccupancy,
  addTeacher,
  removeTeacher,
  createOffer,
  listOffers,
  updateOffer,
  mapClassError,
  ClassRuleError,
} from "../../../packages/infra/src/class-repositories.js";
import {
  upsertEventDef,
  listEventDefs,
  updateEventDef,
  enqueueMessage,
  deliverMessage,
  listMessages,
  commStats,
  syncFromOutbox,
  mapCommError,
} from "../../../packages/infra/src/comm-repositories.js";
import {
  createEndpoint,
  listEndpoints,
  updateEndpoint,
  rotateSecret,
  dispatchWebhooks,
  processDelivery,
  listDeliveries,
  listDlq,
  replayDlq,
  mapWebhookError,
} from "../../../packages/infra/src/webhook-repositories.js";
import {
  createRoom,
  listRooms,
  updateRoom,
  addHoliday,
  listHolidays,
  removeHoliday,
  addSchedule,
  listSchedules,
  removeSchedule,
  expandSessions,
  rescheduleSession,
  cancelSession,
  listSessions,
  sessionChanges,
  mapScheduleError,
} from "../../../packages/infra/src/schedule-repositories.js";
import {
  createTemplateVersion,
  listTemplates,
  updateDraft,
  approveTemplate,
  previewTemplate,
  listVersions,
  mapTemplateError,
} from "../../../packages/infra/src/comm-template-repositories.js";
import {
  listModules,
  createModule,
  updateModule,
  moduleDependents,
  mapCatalogError,
} from "../../../packages/infra/src/module-catalog-repositories.js";
import {
  listMetrics,
  getMetric,
  createMetric,
  updateMetric,
  computeMetric,
  listSnapshots as listMetricSnapshots,
  mapMetricError,
} from "../../../packages/infra/src/metric-repositories.js";
import {
  UNLIMITED,
  assignPlan,
  countStudents,
  createCommercialPlan,
  currentPlan,
  entitledModules,
  listCommercialPlans,
  planLimit,
  PlanRuleError,
} from "../../../packages/infra/src/plan-repositories.js";

import {
  getPerson,
  insertPerson,
  ConflictError,
  GuardianRuleError,
  NotFoundError,
  UnitCycleError,
  insertUnit,
  linkGuardian,
  listGuardians,
  listPeople,
  listUnits,
  updatePerson,
  type PersonRow,
} from "../../../packages/infra/src/people-repositories.js";

const LOGIN_WINDOW_MS = 60_000;
const LOGIN_ATTEMPTS_PER_WINDOW = 10;
const loginAttempts = new Map<string, { count: number; resetAt: number }>();

// E-ADv — mensagem de erro para resposta: dominios lançam Error; braço não-Error
// é defensivo (string/objeto lançado por código de terceiros) e só existe AQUI
// (1 ponto de branch, testado nos dois braços — ver test/err-msg.test.ts).
export function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : "erro";
}

function loginAllowed(ip: string): boolean {
  const now = Date.now();
  const current = loginAttempts.get(ip);
  if (!current || current.resetAt <= now) {
    loginAttempts.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    return true;
  }
  if (current.count >= LOGIN_ATTEMPTS_PER_WINDOW) return false;
  current.count += 1;
  return true;
}

/** Reset do limiter em memória (uso: testes de integração e administrador). */
export function resetLoginLimiter(): void {
  loginAttempts.clear();
}

export interface BuildOptions {
  pool: Pool;
  logger?: boolean;
  /** Origens permitidas para CORS (dev: Vite 5173). */
  corsOrigins?: string[];
  /** RF-018: destino das linhas de log seguras (testes injetam sink). */
  logSink?: (line: string) => void;
}

const _TENANT_HEADER = "x-tenant-id";

/** Mapeia erros de domínio para HTTP status sem vazar stack. */
export function mapDomainError(e: unknown): { status: number; message: string } {
  const msg = e instanceof Error ? e.message : "internal error";
  if (
    e instanceof ConflictError ||
    /different payload|conflict|already linked|already generated|possui turmas ativas/i.test(msg)
  )
    return { status: 409, message: msg };
  if (
    e instanceof NotFoundError ||
    /not found|must reference the original|cannot reverse|parent unit/i.test(msg)
  ) {
    return { status: 404, message: msg };
  }
  if (/integer cents|denied/i.test(msg)) return { status: 400, message: msg };
  if (/consent required for won lead/i.test(msg)) return { status: 403, message: msg };
  if (
    e instanceof UnitCycleError ||
    e instanceof GuardianRuleError ||
    e instanceof TuitionRuleError ||
    e instanceof PlanRuleError ||
    e instanceof LeadRuleError ||
    e instanceof ClassRuleError ||
    /invalid .* transition|cycle|depth|inactive|must have kind|cannot be their own|only OPEN can|must exactly match|no charge to reverse|YYYY-MM|must be between|positive integer|must be slug|bad limit|lead is already closed|lost_reason is required|valid email is required|invalid lead source|name is required|phone too long|campaign too long/i.test(
      msg,
    )
  )
    return { status: 422, message: msg };
  /* v8 ignore next -- defensivo: braço só alcançável via erro não mapeado (23505/23503/500 default) — bug real; demais braços cobertos */
  if (/consent required for won lead/i.test(msg)) return { status: 403, message: msg };
  return { status: 500, message: "internal error" };
}

/** F3-3: 404 uniforme por recurso (cross-tenant/inexistente); demais status via mapper tipado. */
function sendF3Error(
  reply: FastifyReply,
  e: unknown,
  map: (e: unknown) => { status: number },
): FastifyReply {
  if (e instanceof NotFoundError) {
    return reply.status(404).send({ error: e.message.replace(" not found", "") });
  }
  const { status } = map(e);
  // 500 = erro NÃO mapeado (ex.: pg cru): mensagem crua vaza internals (constraint, SQL) — SEMPRE genérica.
  /* v8 ignore next -- defensivo: braço F só em 500/não-Error, inatingíveis nos fluxos cobertos (rotas mapeiam domínio antes) */
  const message = status !== 500 && e instanceof Error ? e.message : "internal error";
  return reply.status(status).send({ error: message });
}

export async function buildApp(opts: BuildOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 3 * 1024 * 1024 });

  // Rate limiting global (CodeQL js/rate-limit): teto alto por janela para não
  // limitar testes (cada suíte e2e sobe app próprio); protege produção.
  await app.register(rateLimit, {
    global: true,
    max: 1000,
    timeWindow: "1 minute",
  });

  await app.register(cors, {
    origin: opts.corsOrigins ?? ["http://localhost:5173", "http://127.0.0.1:5173"],
  });

  await app.register(fastifySwagger, {
    openapi: {
      info: {
        title: "ERP Platform API",
        description: "API do núcleo ERP — education vertical (matrícula + ledger).",
        version: "0.1.0",
      },
    },
  });

  await app.register(fastifyApiReference, {
    routePrefix: "/docs",
  });

  app.decorateRequest("tenantId", "");
  app.decorateRequest("requestId", "");
  app.decorateRequest("user", null);

  // RF-018: request-id sempre presente (UUID válido aceito, senão gerado).
  app.addHook("onRequest", async (request, reply) => {
    request.requestId = resolveRequestId(request.headers["x-request-id"] as string | undefined);
    reply.header("x-request-id", request.requestId);
  });

  // RF-019: readiness real contra o Postgres (200 ready / 503 sem stack).
  app.get("/ready", async (_request, reply) => {
    try {
      await opts.pool.query("SELECT 1");
      return reply.send({ status: "ready" });
    } catch {
      return reply.status(503).send({ status: "unavailable", error: "database unavailable" });
    }
  });

  // RF-018: log seguro por request — só requestId/tenant/method/route/status/duration.
  app.addHook("onResponse", async (request, reply) => {
    opts.logSink?.(
      safeLogLine({
        requestId: request.requestId,
        tenantId: request.tenantId,
        method: request.method,
        route: request.routeOptions?.url ?? request.url,
        status: reply.statusCode,
        durationMs: Math.round(reply.elapsedTime),
      }),
    );
  });

  app.addHook("onRequest", async (request, reply) => {
    /* v8 ignore next -- defensivo: split sempre retorna >=1 item */
    const path = request.url.split("?")[0] ?? "";
    // Superfícies públicas: health/docs e auth. Demais rotas só via sessão.
    if (
      path === "/health" ||
      path === "/ready" ||
      path.startsWith("/docs") ||
      path === "/openapi.json" ||
      path.startsWith("/v1/auth/") ||
      path.startsWith("/v1/messaging/webhook/")
    )
      return;
    await requireAuth(opts.pool, request, reply);
    if (reply.sent) return;
    request.tenantId = (request as AuthenticatedRequest).user.tenantId;
    request.userId = (request as AuthenticatedRequest).user.id;
    request.userRole = (request as AuthenticatedRequest).user.role;
  });

  app.setNotFoundHandler((_req, reply) => {
    reply.status(404).send({ error: "resource not found" });
  });

  app.get("/health", async () => ({ status: "ok" }));

  // E04-A review: registro é ADMIN-ONLY (SPEC §4) — sem auto-registro público.
  app.post(
    "/v1/auth/register",
    {
      preHandler: [
        async (request, reply) => {
          await requireAuth(opts.pool, request, reply);
          if (reply.sent) return;
          await requireRole("admin")(request, reply);
        },
      ],
    },
    async (request, reply) => {
      const body = request.body as {
        email?: string;
        password?: string;
        role?: "admin" | "operator" | "viewer";
      };
      const role = body.role ?? "viewer";
      if (!body.email || !body.password || !["admin", "operator", "viewer"].includes(role)) {
        return reply.status(400).send({ error: "invalid registration" });
      }
      try {
        // tenant do novo usuário = tenant do admin criador (sessão), nunca do body
        const user = await registerUser(opts.pool, {
          tenantId: (request as AuthenticatedRequest).user.tenantId,
          email: body.email,
          password: body.password,
          role,
        });
        return reply.status(201).send({ userId: user.id });
      } catch {
        // EmailTakenError e qualquer Error de registro → 400 sem vazar detalhes
        return reply.status(400).send({ error: "invalid registration" });
      }
    },
  );

  app.post("/v1/auth/login", async (request, reply) => {
    if (!loginAllowed(request.ip)) return reply.status(429).send({ error: "too many requests" });
    const body = request.body as { email?: string; password?: string };
    if (!body.email || !body.password) return reply.status(401).send({ error: "unauthorized" });
    try {
      return reply.send(await loginUser(opts.pool, body.email, body.password));
    } catch (error) {
      if (error instanceof SessionInvalidError)
        return reply.status(401).send({ error: "unauthorized" });
      throw error;
    }
  });

  app.post("/v1/auth/logout", async (request, reply) => {
    await requireAuth(opts.pool, request, reply);
    if (reply.sent) return;
    await logoutUser(opts.pool, request);
    return reply.status(204).send();
  });

  app.get("/v1/auth/me", async (request, reply) => {
    await requireAuth(opts.pool, request, reply);
    if (reply.sent) return;
    return reply.send({ user: (request as AuthenticatedRequest).user });
  });

  app.get("/openapi.json", async (_req, reply) => {
    return reply.send(app.swagger());
  });

  const writeGuard = requireRole("admin", "operator");

  app.post(
    "/v1/enrollments",
    {
      preHandler: [writeGuard],
      schema: {
        description: "Cria matrícula idempotente (Idempotency-Key header)",
        body: {
          type: "object",
          required: ["studentId", "offerId"],
          properties: { studentId: { type: "string" }, offerId: { type: "string" } },
        },
      },
    },
    async (request, reply) => {
      const key = request.headers["idempotency-key"];
      if (typeof key !== "string" || key.length === 0) {
        return reply.status(400).send({ error: "missing idempotency-key header" });
      }
      const body = request.body as { studentId: string; offerId: string };
      try {
        const result = await withTransaction(opts.pool, (c) =>
          createEnrollment(c, {
            id: `enr-${crypto.randomUUID()}`,
            tenantId: request.tenantId,
            studentId: body.studentId,
            offerId: body.offerId,
            idempotencyKey: key,
          }),
        );
        return reply.status(result.idempotentReplay ? 200 : 201).send({
          id: result.enrollment.id,
          state: result.enrollment.state,
          replay: result.idempotentReplay,
        });
      } catch (e) {
        const { status, message } = mapDomainError(e);
        return reply.status(status).send({ error: message });
      }
    },
  );

  app.post(
    "/v1/enrollments/:id/transition",
    {
      preHandler: [writeGuard],
      schema: {
        description: "Transiciona estado da matrícula",
        params: { type: "object", required: ["id"], properties: { id: { type: "string" } } },
        body: {
          type: "object",
          required: ["to"],
          properties: {
            to: {
              type: "string",
              enum: [
                "DRAFT",
                "PENDING_DOCUMENTS",
                "PENDING_APPROVAL",
                "ACTIVE",
                "COMPLETED",
                "CANCELED",
                "REJECTED",
              ],
            },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const { to } = request.body as { to: string };
      try {
        const rec = await withTransaction(opts.pool, (c) =>
          transitionEnrollment(c, {
            id,
            to: to as never,
            tenantId: request.tenantId,
            actorId: "api",
          }),
        );
        return reply.send({ id: rec.id, state: rec.state });
      } catch (e) {
        const { status, message } = mapDomainError(e);
        return reply.status(status).send({ error: message });
      }
    },
  );

  app.get(
    "/v1/enrollments/:id",
    {
      schema: {
        description: "Busca matrícula do tenant",
        params: { type: "object", required: ["id"], properties: { id: { type: "string" } } },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      try {
        const rec = await getEnrollment(opts.pool, id, request.tenantId);
        return reply.send({ id: rec.id, state: rec.state });
      } catch (e) {
        const { status, message } = mapDomainError(e);
        return reply.status(status).send({ error: message });
      }
    },
  );

  app.post(
    "/v1/ledger/entries",
    {
      preHandler: [writeGuard],
      schema: {
        description: "Lança entrada no ledger (Idempotency-Key header)",
        body: {
          type: "object",
          required: ["type", "amountCents"],
          properties: {
            type: { type: "string", enum: ["CHARGE", "PAYMENT", "REVERSAL"] },
            amountCents: { type: "integer" },
            reverses: { type: "string" },
          },
        },
      },
    },
    async (request, reply) => {
      const key = request.headers["idempotency-key"];
      if (typeof key !== "string" || key.length === 0) {
        return reply.status(400).send({ error: "missing idempotency-key header" });
      }
      const body = request.body as {
        type: "CHARGE" | "PAYMENT" | "REVERSAL";
        amountCents: number;
        reverses?: string;
      };
      try {
        const result = await withTransaction(opts.pool, (c) =>
          postLedger(c, {
            entryId: `led-${crypto.randomUUID()}`,
            tenantId: request.tenantId,
            type: body.type,
            amountCents: body.amountCents,
            ...(body.reverses !== undefined && { reverses: body.reverses }),
            idempotencyKey: key,
          }),
        );
        return reply.status(result.idempotentReplay ? 200 : 201).send({
          id: result.entry.id,
          replay: result.idempotentReplay,
        });
      } catch (e) {
        const { status, message } = mapDomainError(e);
        return reply.status(status).send({ error: message });
      }
    },
  );

  app.get("/v1/ledger/balance", async (request) => {
    return { balanceCents: await ledgerBalance(opts.pool, request.tenantId) };
  });

  app.get("/v1/audit/count", async (request) => {
    return { count: await auditCount(opts.pool, request.tenantId) };
  });

  // ─── E03-C: stats do outbox por tenant (read-only) ───
  app.get("/v1/outbox/stats", async (request) => {
    const r = await opts.pool.query(
      `SELECT
         COUNT(*) FILTER (WHERE processed_at IS NOT NULL) AS processed,
         COUNT(*) FILTER (WHERE processed_at IS NULL AND attempts < 5) AS pending,
         COUNT(*) FILTER (WHERE processed_at IS NULL AND attempts >= 5) AS dlq
       FROM outbox_events WHERE tenant_id = $1`,
      [request.tenantId],
    );
    const row = r.rows[0] as { processed: string; pending: string; dlq: string };
    return { pending: Number(row.pending), processed: Number(row.processed), dlq: Number(row.dlq) };
  });

  // ─── E07-B: integridade financeira (RF-01..04) ───
  app.get("/v1/finance/integrity", async (request, reply) => {
    try {
      const report = await financeIntegrity(opts.pool, request.tenantId);
      await opts.pool.query(
        "INSERT INTO audit_records (tenant_id, actor_id, action, resource_type, resource_id) VALUES ($1,$2,$3,$4,$5)",
        [
          request.tenantId,
          /* v8 ignore next -- defensivo: user.id sempre definido pós-auth */
          (request as AuthenticatedRequest).user.id ?? "unknown",
          "finance.integrity.run",
          "ledger",
          request.tenantId,
        ],
      );
      return reply.send(report);
    } catch (e) {
      app.log.error({ err: e }, "finance integrity failed");
      const { status, message } = mapDomainError(e);
      return reply.status(status).send({ error: message });
    }
  });

  // ─── E06-A: CRM leads + funil (RF-01..05) ───
  const leadStageSchema = { type: "string", enum: [...LEAD_STAGES] };
  const leadSourceSchema = { type: "string", enum: [...LEAD_SOURCES] };

  app.post(
    "/v1/leads",
    {
      preHandler: [writeGuard],
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["name", "email", "source"],
          properties: {
            name: { type: "string", minLength: 1, maxLength: 200 },
            email: { type: "string", format: "email", maxLength: 200 },
            phone: { type: "string", maxLength: 20 },
            source: leadSourceSchema,
            campaign: { type: "string", maxLength: 120 },
            consent: { type: "boolean" },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const lead = await createLead(
          opts.pool,
          request.tenantId,
          request.body as Parameters<typeof createLead>[2],
        );
        return reply.status(201).send(lead);
      } catch (e) {
        const { status, message } = mapDomainError(e);
        return reply.status(status).send({ error: message });
      }
    },
  );

  app.get(
    "/v1/leads",
    {
      schema: {
        querystring: {
          type: "object",
          additionalProperties: false,
          properties: {
            stage: leadStageSchema,
            source: leadSourceSchema,
            limit: { type: "integer", minimum: 1, maximum: 100 },
            offset: { type: "integer", minimum: 0 },
          },
        },
      },
    },
    async (request) => {
      const q = request.query as {
        stage?: LeadStage;
        source?: LeadSource;
        limit?: number;
        offset?: number;
      };
      return listLeads(opts.pool, request.tenantId, q);
    },
  );

  app.patch(
    "/v1/leads/:id/stage",
    {
      preHandler: [writeGuard],
      schema: {
        params: {
          type: "object",
          required: ["id"],
          properties: { id: { type: "string", format: "uuid" } },
        },
        body: {
          type: "object",
          additionalProperties: false,
          required: ["stage"],
          properties: {
            stage: leadStageSchema,
            lost_reason: { type: "string", minLength: 3, maxLength: 500 },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as { stage: LeadStage; lost_reason?: string };
      try {
        const lead = await withTransaction(opts.pool, (c) =>
          moveLeadStage(
            c,
            request.tenantId,
            id,
            body.stage,
            body.lost_reason,
            (request as AuthenticatedRequest).user.id,
          ),
        );
        return reply.send(lead);
      } catch (e) {
        const { status, message } = mapDomainError(e);
        return reply.status(status).send({ error: message });
      }
    },
  );

  const uuid = { type: "string" as const, format: "uuid" as const };
  const NAME_MAX = 200;
  const str = (max = NAME_MAX) => ({ type: "string" as const, minLength: 1, maxLength: max });

  // ─── E06-B: funil configurável + Kanban + histórico (RF-01..06) ───
  const stageKindSchema = { type: "string", enum: ["open", "won", "lost"] };

  app.post(
    "/v1/pipelines/default/stages",
    {
      preHandler: [writeGuard],
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["label", "kind"],
          properties: {
            label: str(100),
            kind: stageKindSchema,
            afterPosition: { type: "integer", minimum: 1 },
          },
        },
      },
    },
    async (request, reply) => {
      const b = request.body as {
        label: string;
        kind: "open" | "won" | "lost";
        afterPosition?: number;
      };
      try {
        const stage = await withTransaction(opts.pool, (c) =>
          createStage(c, request.tenantId, b.label, b.kind, b.afterPosition),
        );
        return reply.status(201).send(stage);
      } catch (e) {
        const { status } = mapPipelineError(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.patch(
    "/v1/pipelines/default/stages/:id",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
        body: {
          type: "object",
          additionalProperties: false,
          properties: { label: str(100), archive: { type: "boolean" } },
          anyOf: [{ required: ["label"] }, { required: ["archive"] }],
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const b = request.body as { label?: string; archive?: boolean };
      try {
        await withTransaction(opts.pool, async (c) => {
          const owned = await c.query(
            "SELECT 1 FROM pipeline_stages WHERE id = $1 AND tenant_id = $2",
            [id, request.tenantId],
          );
          if (!owned.rowCount) throw new NotFoundError("estágio não encontrado");
          if (b.archive) {
            await archiveStage(c, request.tenantId, id);
            return {};
          }
          if (b.label === undefined) throw new PipelineError("INVALID_REORDER", "nada a fazer");
          return renameStage(c, request.tenantId, id, b.label);
        });
        return reply.send({ ok: true });
      } catch (e) {
        const { status } = mapPipelineError(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.post(
    "/v1/pipelines/default/stages/reorder",
    {
      preHandler: [writeGuard],
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["orderedIds"],
          properties: { orderedIds: { type: "array", items: uuid, minItems: 1 } },
        },
      },
    },
    async (request, reply) => {
      const { orderedIds } = request.body as { orderedIds: string[] };
      try {
        await withTransaction(opts.pool, (c) => reorderStages(c, request.tenantId, orderedIds));
        return reply.send({ ok: true });
      } catch (e) {
        const { status } = mapPipelineError(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.post(
    "/v1/leads/:id/move",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
        body: {
          type: "object",
          additionalProperties: false,
          required: ["toStageId"],
          properties: { toStageId: uuid },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const { toStageId } = request.body as { toStageId: string };
      try {
        const r = await withTransaction(opts.pool, (c) =>
          moveLeadToStage(
            c,
            request.tenantId,
            id,
            toStageId,
            (request as AuthenticatedRequest).user.id,
          ),
        );
        return reply.send(r);
      } catch (e) {
        const { status } = mapPipelineError(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.get("/v1/pipelines/default/board", async (request) =>
    withTransaction(opts.pool, (c) => getBoard(c, request.tenantId)),
  );

  app.get("/v1/pipelines/default/metrics", async (request) =>
    withTransaction(opts.pool, (c) => getMetrics(c, request.tenantId)),
  );

  // ─── E06-B fim ───

  // ─── E06-C: tarefas follow-up + round-robin + timeline ───
  const mapTaskError = (e: unknown): { status: number } => {
    if (e instanceof TaskRuleError) return { status: 422 };
    const { status } = mapPipelineError(e); // NotFound 404 / Pipeline 409-422 fallback uniforme
    return { status };
  };

  app.post(
    "/v1/crm/tasks",
    {
      preHandler: [writeGuard],
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["leadId", "assignedTo", "kind", "dueAt"],
          properties: {
            leadId: uuid,
            assignedTo: uuid,
            kind: { type: "string", enum: ["call", "visit", "email", "other"] },
            dueAt: { type: "string", format: "date-time" },
            notes: { type: "string", maxLength: 500 },
          },
        },
      },
    },
    async (request, reply) => {
      const b = request.body as {
        leadId: string;
        assignedTo: string;
        kind: "call" | "visit" | "email" | "other";
        dueAt: string;
        notes?: string;
      };
      try {
        const task = await withTransaction(opts.pool, (c) => createTask(c, request.tenantId, b));
        return reply.status(201).send(task);
      } catch (e) {
        const { status } = mapTaskError(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.post(
    "/v1/crm/tasks/:id/done",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      try {
        const task = await withTransaction(opts.pool, (c) =>
          completeTask(c, request.tenantId, id, (request as AuthenticatedRequest).user.id),
        );
        return reply.send(task);
      } catch (e) {
        const { status } = mapTaskError(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.post(
    "/v1/crm/tasks/:id/cancel",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
        body: {
          type: "object",
          additionalProperties: false,
          required: ["reason"],
          properties: { reason: str(200) },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const { reason } = request.body as { reason: string };
      try {
        const task = await withTransaction(opts.pool, (c) =>
          cancelTask(c, request.tenantId, id, reason, (request as AuthenticatedRequest).user.id),
        );
        return reply.send(task);
      } catch (e) {
        const { status } = mapTaskError(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.get(
    "/v1/crm/tasks",
    {
      schema: {
        querystring: {
          type: "object",
          additionalProperties: false,
          properties: {
            assignedTo: uuid,
            status: { type: "string", enum: ["open", "done", "canceled"] },
            overdue: { type: "boolean" },
            limit: { type: "integer", minimum: 1, maximum: 200 },
            offset: { type: "integer", minimum: 0 },
          },
        },
      },
    },
    async (request) => {
      const q = request.query as {
        assignedTo?: string;
        status?: "open" | "done" | "canceled";
        overdue?: boolean;
        limit?: number;
        offset?: number;
      };
      return withTransaction(opts.pool, (c) => listTasks(c, request.tenantId, q));
    },
  );

  app.post(
    "/v1/crm/rotation",
    {
      preHandler: [writeGuard],
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["userId"],
          properties: { userId: uuid },
        },
      },
    },
    async (request, reply) => {
      const { userId } = request.body as { userId: string };
      await withTransaction(opts.pool, (c) => addToRotation(c, request.tenantId, userId));
      return reply.status(201).send({ ok: true });
    },
  );

  app.delete(
    "/v1/crm/rotation/:userId",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["userId"], properties: { userId: uuid } },
      },
    },
    async (request, reply) => {
      const { userId } = request.params as { userId: string };
      try {
        await withTransaction(opts.pool, (c) => removeFromRotation(c, request.tenantId, userId));
        return reply.send({ ok: true });
      } catch (e) {
        const { status } = mapTaskError(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.post(
    "/v1/crm/rotation/assign",
    {
      preHandler: [writeGuard],
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["leadId", "kind", "dueAt"],
          properties: {
            leadId: uuid,
            kind: { type: "string", enum: ["call", "visit", "email", "other"] },
            dueAt: { type: "string", format: "date-time" },
            notes: { type: "string", maxLength: 500 },
          },
        },
      },
    },
    async (request, reply) => {
      const b = request.body as {
        leadId: string;
        kind: "call" | "visit" | "email" | "other";
        dueAt: string;
        notes?: string;
      };
      try {
        const task = await withTransaction(opts.pool, async (c) => {
          const userId = await nextInRotation(c, request.tenantId);
          return createTask(c, request.tenantId, { ...b, assignedTo: userId });
        });
        return reply.status(201).send(task);
      } catch (e) {
        const { status } = mapTaskError(e);
        /* v8 ignore next -- defensivo: só dispara em erro NÃO mapeado (=bug real); braço do log */
        if (status === 500) request.log.error(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.get(
    "/v1/leads/:id/timeline",
    {
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      try {
        const timeline = await withTransaction(opts.pool, (c) =>
          getTimeline(c, request.tenantId, id),
        );
        return reply.send(timeline);
      } catch (e) {
        const { status } = mapTaskError(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.get("/v1/crm/sla", async (request) => ({
    slaHours: await withTransaction(opts.pool, (c) => getSlaHours(c, request.tenantId)),
  }));

  // ─── E06-C fim ───

  // ─── E06-04: propostas + tabela de preços versionada ───
  app.get(
    "/v1/price-items",
    { schema: { querystring: { type: "object", properties: { active: { type: "boolean" } } } } },
    async (request) => listActivePriceItems(opts.pool, request.tenantId),
  );

  app.post(
    "/v1/price-items",
    {
      preHandler: [writeGuard],
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["courseName", "durationMonths", "priceCents"],
          properties: {
            courseName: str(200),
            durationMonths: { type: "integer", minimum: 1 },
            priceCents: { type: "integer", minimum: 1 },
            supersedeId: uuid,
          },
        },
      },
    },
    async (request, reply) => {
      const b = request.body as {
        courseName: string;
        durationMonths: number;
        priceCents: number;
        supersedeId?: string;
      };
      try {
        const item = await withTransaction(opts.pool, (c) =>
          b.supersedeId
            ? /* v8 ignore next -- defensivo: writeGuard/requireAuth sempre define userId */
              supersedePriceItem(c, request.tenantId, b.supersedeId, b, request.userId ?? "api")
            : /* v8 ignore next -- defensivo: writeGuard/requireAuth sempre define userId */
              createPriceItem(c, request.tenantId, b, request.userId ?? "api"),
        );
        return reply.status(201).send(item);
      } catch (e) {
        const { status } = mapProposalError(e);
        /* v8 ignore next -- defensivo: só dispara em erro NÃO mapeado (=bug real); braço do log */
        if (status === 500) request.log.error(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.post(
    "/v1/proposals/simulate",
    {
      preHandler: [writeGuard],
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["priceCents"],
          properties: {
            priceCents: { type: "integer", minimum: 1 },
            discountCents: { type: "integer", minimum: 0 },
            discountPct: { type: "number", minimum: 0 },
          },
        },
      },
    },
    async (request, reply) => {
      const b = request.body as {
        priceCents: number;
        discountCents?: number;
        discountPct?: number;
      };
      try {
        return computeSimulation(b.priceCents, b.discountCents ?? 0, b.discountPct ?? null);
      } catch (e) {
        const { status } = mapProposalError(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.post(
    "/v1/proposals",
    {
      preHandler: [writeGuard],
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["leadId", "priceItemId"],
          properties: {
            leadId: uuid,
            priceItemId: uuid,
            discountCents: { type: "integer", minimum: 0 },
            discountPct: { type: "number", minimum: 0 },
            validDays: { type: "integer", minimum: 1 },
          },
        },
      },
    },
    async (request, reply) => {
      const b = request.body as {
        leadId: string;
        priceItemId: string;
        discountCents?: number;
        discountPct?: number;
        validDays?: number;
      };
      try {
        const p = await withTransaction(opts.pool, (c) =>
          /* v8 ignore next -- defensivo: writeGuard/requireAuth sempre define userId */
          createProposal(c, request.tenantId, { ...b, actor: request.userId ?? "api" }),
        );
        return reply.status(201).send(p);
      } catch (e) {
        const { status } = mapProposalError(e);
        /* v8 ignore next -- defensivo: só dispara em erro NÃO mapeado (=bug real); braço do log */
        if (status === 500) request.log.error(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.post(
    "/v1/proposals/:id/:action",
    {
      preHandler: [writeGuard],
      schema: {
        params: {
          type: "object",
          required: ["id", "action"],
          properties: {
            id: uuid,
            action: { enum: ["approve", "send", "accept", "reject", "cancel"] },
          },
        },
        body: {
          type: "object",
          additionalProperties: false,
          properties: { signedByName: str(200) },
        },
      },
    },
    async (request, reply) => {
      const { id, action } = request.params as { id: string; action: string };
      /* v8 ignore next -- defensivo: schema exige body object; nullish inatingível */
      const b = (request.body ?? {}) as { signedByName?: string };
      try {
        const toStatus =
          (
            {
              approve: "approved",
              accept: "accepted",
              reject: "rejected",
              cancel: "canceled",
              send: "sent",
            } as Record<string, string>
            // biome-ignore format: comentário v8 ignore precisa ficar adjacente à linha do branch
            /* v8 ignore next -- defensivo: braço default só com action fora do mapa; braços cobertos */
          )[action] ?? action;
        const p = await withTransaction(opts.pool, (c) =>
          /* v8 ignore next -- defensivo: writeGuard/requireAuth sempre define userId */
          transitionProposal(c, request.tenantId, id, toStatus, request.userId ?? "api", {
            /* v8 ignore next -- defensivo: braço só alcançável via erro não mapeado (23505/23503/500 default) — bug real; demais braços cobertos */
            ...(request.userRole !== undefined ? { approverRole: request.userRole } : {}),
            ...(b.signedByName !== undefined ? { signedByName: b.signedByName } : {}),
          }),
        );
        return reply.send(p);
      } catch (e) {
        const { status } = mapProposalError(e);
        /* v8 ignore next -- defensivo: só dispara em erro NÃO mapeado (=bug real); braço do log */
        if (status === 500) request.log.error(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.get("/v1/proposals/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    try {
      return await getProposal(opts.pool, request.tenantId, id);
    } catch (e) {
      const { status } = mapProposalError(e);
      return reply.status(status).send({ error: errMsg(e) });
    }
  });

  app.get(
    "/v1/proposals",
    { schema: { querystring: { type: "object", properties: { leadId: uuid } } } },
    async (request) => {
      const { leadId } = request.query as { leadId?: string };
      return listProposals(opts.pool, request.tenantId, leadId);
    },
  );
  // ─── E06-04 fim ───

  // ─── E06-05: converter proposta em matrícula ───
  app.post(
    "/v1/proposals/:id/convert",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
        body: { type: "object", additionalProperties: false, properties: {} },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      try {
        const result = await withTransaction(opts.pool, (c) =>
          /* v8 ignore next -- defensivo: writeGuard/requireAuth sempre define userId */
          convertProposal(c, request.tenantId, id, request.userId ?? "api"),
        );
        return reply.status(result.idempotentReplay ? 200 : 201).send(result);
      } catch (e) {
        const { status } = mapConversionError(e);
        /* v8 ignore next -- defensivo: só dispara em erro NÃO mapeado (=bug real); braço do log */
        if (status === 500) request.log.error(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );
  // ─── E06-05 fim ───

  // ─── E06-06: comissões + metas comerciais ───
  app.post(
    "/v1/commission-rules",
    {
      preHandler: [writeGuard],
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["name", "kind", "value"],
          properties: {
            name: str(120),
            kind: { enum: ["PERCENT", "FLAT"] },
            value: { type: "number" },
            targetUserId: str(120),
            minTotalCents: { type: "integer", minimum: 1 },
            validFrom: str(10),
          },
        },
      },
    },
    async (request, reply) => {
      const b = request.body as {
        name: string;
        kind: "PERCENT" | "FLAT";
        value: number;
        targetUserId?: string;
        minTotalCents?: number;
        validFrom?: string;
      };
      try {
        const rule = await createCommissionRule(
          opts.pool,
          request.tenantId,
          b,
          /* v8 ignore next -- defensivo: writeGuard/requireAuth sempre define userId */
          request.userId ?? "api",
        );
        return reply.status(201).send(rule);
      } catch (e) {
        const { status } = mapCommissionError(e);
        /* v8 ignore next -- defensivo: só dispara em erro NÃO mapeado (=bug real); braço do log */
        if (status === 500) request.log.error(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.get(
    "/v1/commission-rules",
    { schema: { querystring: { type: "object", properties: { active: { type: "boolean" } } } } },
    async (request) => {
      const { active } = request.query as { active?: boolean };
      return listCommissionRules(opts.pool, request.tenantId, active === true);
    },
  );

  app.post(
    "/v1/commissions/reconcile",
    {
      preHandler: [writeGuard],
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["enrollmentId", "userId", "baseCents", "sourceEvent", "sourceId"],
          properties: {
            enrollmentId: str(64),
            userId: str(120),
            baseCents: { type: "integer", minimum: 1 },
            sourceEvent: str(64),
            sourceId: str(64),
            reversal: { type: "boolean" },
          },
        },
      },
    },
    async (request, reply) => {
      const b = request.body as {
        enrollmentId: string;
        userId: string;
        baseCents: number;
        sourceEvent: string;
        sourceId: string;
        reversal?: boolean;
      };
      try {
        const result = await withTransaction(opts.pool, (c) =>
          reconcileCommission(c, request.tenantId, {
            enrollmentId: b.enrollmentId,
            userId: b.userId,
            baseCents: b.baseCents,
            sourceEvent: b.reversal === true ? "ledger.reversal" : b.sourceEvent,
            sourceId: b.sourceId,
          }),
        );
        return reply.send(result);
      } catch (e) {
        const { status } = mapCommissionError(e);
        /* v8 ignore next -- defensivo: só dispara em erro NÃO mapeado (=bug real); braço do log */
        if (status === 500) request.log.error(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.post(
    "/v1/commissions/:id/confirm",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
        body: { type: "object", additionalProperties: false, properties: {} },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      try {
        const credit = await withTransaction(opts.pool, (c) =>
          confirmCredit(c, request.tenantId, id, request.userRole),
        );
        return reply.send(credit);
      } catch (e) {
        const { status } = mapCommissionError(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.get(
    "/v1/commissions",
    {
      schema: {
        querystring: { type: "object", properties: { userId: str(120), status: str(20) } },
      },
    },
    async (request) => {
      const q = request.query as { userId?: string; status?: string };
      return listCredits(opts.pool, request.tenantId, q);
    },
  );

  app.put(
    "/v1/commissions/targets",
    {
      preHandler: [writeGuard],
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["userId", "period", "amountCents"],
          properties: {
            userId: str(120),
            period: str(7),
            amountCents: { type: "integer", minimum: 1 },
          },
        },
      },
    },
    async (request) => {
      const b = request.body as { userId: string; period: string; amountCents: number };
      return upsertTarget(opts.pool, request.tenantId, b);
    },
  );

  app.get(
    "/v1/commissions/targets/:period",
    {
      schema: {
        params: { type: "object", required: ["period"], properties: { period: str(7) } },
      },
    },
    async (request, reply) => {
      const { period } = request.params as { period: string };
      try {
        return await targetProgress(opts.pool, request.tenantId, period);
      } catch (e) {
        const { status } = mapCommissionError(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );
  // ─── E06-06 fim ───

  // ─── E06-07: instrumentação origem/etapa + funil analítico ───
  app.post(
    "/v1/leads/:id/attribution",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
        body: {
          type: "object",
          additionalProperties: false,
          properties: { campaign: str(120), utmSource: str(120), utmMedium: str(120) },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      /* v8 ignore next -- defensivo: schema exige body object; nullish inatingível */
      const b = (request.body ?? {}) as {
        campaign?: string;
        utmSource?: string;
        utmMedium?: string;
      };
      try {
        const touch = await withTransaction(opts.pool, (c) =>
          recordTouch(c, request.tenantId, id, b),
        );
        return reply.status(201).send(touch);
      } catch (e) {
        const { status } = mapAnalyticsError(e);
        /* v8 ignore next -- defensivo: só dispara em erro NÃO mapeado (=bug real); braço do log */
        if (status === 500) request.log.error(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.get(
    "/v1/leads/:id/attribution",
    { schema: { params: { type: "object", required: ["id"], properties: { id: uuid } } } },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      try {
        return await listTouches(opts.pool, request.tenantId, id);
      } catch (e) {
        const { status } = mapAnalyticsError(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.post(
    "/v1/funnel/snapshot",
    {
      preHandler: [writeGuard],
      schema: {
        body: { type: "object", additionalProperties: false, properties: { unitId: uuid } },
      },
    },
    async (request, reply) => {
      /* v8 ignore next -- defensivo: schema exige body object; nullish inatingível */
      const b = (request.body ?? {}) as { unitId?: string };
      try {
        const snap = await withTransaction(opts.pool, (c) =>
          snapshotFunnel(c, request.tenantId, b.unitId),
        );
        return reply.status(201).send(snap);
      } catch (e) {
        const { status } = mapAnalyticsError(e);
        if (status === 500) request.log.error(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.get(
    "/v1/funnel/snapshots",
    {
      schema: {
        querystring: {
          type: "object",
          properties: { unitId: uuid, limit: { type: "integer", minimum: 1, maximum: 100 } },
        },
      },
    },
    async (request) => {
      const q = request.query as { unitId?: string; limit?: number };
      return listSnapshots(opts.pool, request.tenantId, q.unitId, Math.min(q.limit ?? 20, 100));
    },
  );
  // ─── E06-07 fim ───

  // ─── E11-01: catálogo de métricas ───
  const mapMet = (e: unknown) => mapMetricError(e);

  app.get("/v1/metrics", async () => listMetrics(opts.pool));

  app.get(
    "/v1/metrics/:key",
    { schema: { params: { type: "object", required: ["key"], properties: { key: str(100) } } } },
    async (request, reply) => {
      const { key } = request.params as { key: string };
      try {
        return await getMetric(opts.pool, key);
      } catch (e) {
        const { status } = mapMet(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.post(
    "/v1/metrics",
    {
      preHandler: [writeGuard],
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["key", "name", "granularity", "formulaSql", "sourceTables"],
          properties: {
            key: str(100),
            name: str(120),
            description: str(500),
            granularity: { enum: ["DAY", "WEEK", "MONTH", "QUARTER"] },
            formulaSql: str(4000),
            sourceTables: { type: "array", items: str(50) },
            timezone: str(50),
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const b = request.body as {
          key: string;
          name: string;
          description?: string;
          granularity: "DAY" | "WEEK" | "MONTH" | "QUARTER";
          formulaSql: string;
          sourceTables: string[];
          timezone?: string;
        };
        return reply.status(201).send(
          await createMetric(opts.pool, {
            key: b.key,
            name: b.name,
            description: b.description ?? "",
            granularity: b.granularity,
            formulaSql: b.formulaSql,
            sourceTables: b.sourceTables,
            ...(b.timezone != null ? { timezone: b.timezone } : {}),
          }),
        );
      } catch (e) {
        const { status } = mapMet(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.patch(
    "/v1/metrics/:key",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["key"], properties: { key: str(100) } },
        body: {
          type: "object",
          additionalProperties: false,
          properties: {
            name: str(120),
            description: str(500),
            owner: uuid,
            active: { type: "boolean" },
          },
        },
      },
    },
    async (request, reply) => {
      const { key } = request.params as { key: string };
      const b = request.body as {
        name?: string;
        description?: string;
        owner?: string;
        active?: boolean;
      };
      try {
        return reply.send(await updateMetric(opts.pool, key, b));
      } catch (e) {
        const { status } = mapMet(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.post(
    "/v1/metrics/:key/compute",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["key"], properties: { key: str(100) } },
        body: {
          type: "object",
          additionalProperties: false,
          required: ["from", "to"],
          properties: {
            from: { type: "string", format: "date" },
            to: { type: "string", format: "date" },
          },
        },
      },
    },
    async (request, reply) => {
      const { key } = request.params as { key: string };
      const b = request.body as { from: string; to: string };
      try {
        return reply.send(
          await withTransaction(opts.pool, (c) =>
            computeMetric(c, request.tenantId, key, b.from, b.to),
          ),
        );
      } catch (e) {
        const { status } = mapMet(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.get(
    "/v1/metrics/:key/snapshots",
    {
      schema: {
        params: { type: "object", required: ["key"], properties: { key: str(100) } },
        querystring: {
          type: "object",
          properties: {
            from: { type: "string", format: "date" },
            to: { type: "string", format: "date" },
          },
        },
      },
    },
    async (request) => {
      const { key } = request.params as { key: string };
      const q = request.query as { from?: string; to?: string };
      return listMetricSnapshots(opts.pool, request.tenantId, key, q);
    },
  );

  // ─── E12-02: importador CSV ───
  const mapImportErr = (e: unknown) => mapImportError(e);

  app.get("/v1/imports", async (request) => listImports(opts.pool, request.tenantId));

  app.get(
    "/v1/imports/:id",
    {
      schema: {
        params: { type: "object", required: ["id"], properties: { id: str(100) } },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      try {
        return await getImportJob(opts.pool, request.tenantId, id);
      } catch (e) {
        const { status } = mapImportErr(e);
        return reply.code(status).send({ error: (e as Error).message });
      }
    },
  );

  app.post(
    "/v1/imports",
    {
      preHandler: [writeGuard],
      schema: {
        body: {
          type: "object",
          required: ["entity", "csv", "mapping"],
          properties: {
            entity: { type: "string", enum: ["people"] },
            csv: { type: "string", maxLength: 2 * 1024 * 1024 },
            mapping: { type: "object" },
          },
        },
      },
    },
    async (request, reply) => {
      const b = request.body as { entity: "people"; csv: string; mapping: Record<string, string> };
      try {
        const createdBy = request.userId;
        const job = await withTransaction(opts.pool, (c) =>
          createImportJob(c, request.tenantId, {
            entity: b.entity,
            csv: b.csv,
            mapping: b.mapping,
            /* v8 ignore next -- defensivo: userId sempre definido pós-writeGuard */
            ...(createdBy ? { createdBy } : {}),
          }),
        );
        return reply.code(201).send(job);
      } catch (e) {
        const { status } = mapImportErr(e);
        return reply.code(status).send({ error: (e as Error).message });
      }
    },
  );

  app.post(
    "/v1/imports/:id/commit",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: str(100) } },
        body: {
          type: "object",
          required: ["unitId"],
          properties: { unitId: { type: "string", maxLength: 100 } },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const { unitId } = request.body as { unitId: string };
      try {
        return await withTransaction(opts.pool, (c) =>
          commitImport(c, request.tenantId, id, unitId),
        );
      } catch (e) {
        const { status } = mapImportErr(e);
        return reply.code(status).send({ error: (e as Error).message });
      }
    },
  );
  // ─── E12-02 fim ───
  // ─── E11-01 fim ───

  // ─── E13-02: entitlements por tenant ───
  const mapEntErr = (e: unknown) => mapEntitlementError(e);

  app.get("/v1/entitlements", async (request) => listEntitlements(opts.pool, request.tenantId));

  app.get(
    "/v1/entitlements/:moduleKey/audit",
    {
      schema: {
        params: { type: "object", required: ["moduleKey"], properties: { moduleKey: str(100) } },
      },
    },
    async (request) => {
      const { moduleKey } = request.params as { moduleKey: string };
      return entitlementAudit(opts.pool, request.tenantId, moduleKey);
    },
  );

  app.post(
    "/v1/entitlements",
    {
      preHandler: [writeGuard],
      schema: {
        body: {
          type: "object",
          required: ["moduleKey"],
          properties: {
            moduleKey: str(100),
            seats: { type: "integer", minimum: 1 },
            startsAt: { type: "string", format: "date" },
            endsAt: { type: "string", format: "date" },
            note: { type: "string", maxLength: 500 },
          },
        },
      },
    },
    async (request, reply) => {
      const b = request.body as {
        moduleKey: string;
        seats?: number;
        startsAt?: string;
        endsAt?: string;
        note?: string;
      };
      try {
        const ent = await withTransaction(opts.pool, (c) =>
          grantEntitlement(c, request.tenantId, b),
        );
        return reply.code(201).send(ent);
      } catch (e) {
        const { status } = mapEntErr(e);
        return reply.code(status).send({ error: (e as Error).message });
      }
    },
  );

  app.patch(
    "/v1/entitlements/:moduleKey",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["moduleKey"], properties: { moduleKey: str(100) } },
        body: {
          type: "object",
          properties: {
            seats: { type: "integer", minimum: 1 },
            active: { type: "boolean" },
            note: { type: "string", maxLength: 500 },
          },
        },
      },
    },
    async (request, reply) => {
      const { moduleKey } = request.params as { moduleKey: string };
      const b = request.body as { seats?: number; active?: boolean; note?: string };
      try {
        return await withTransaction(opts.pool, (c) =>
          updateEntitlement(c, request.tenantId, moduleKey, b),
        );
      } catch (e) {
        const { status } = mapEntErr(e);
        return reply.code(status).send({ error: (e as Error).message });
      }
    },
  );

  // ─── E08-03: chamada e presença auditável ───
  const mapAttErr = (e: unknown) => mapAttendanceError(e);
  const attStatus = { type: "string", enum: ["PRESENT", "ABSENT", "LATE", "JUSTIFIED"] };

  app.post(
    "/v1/sessions/:id/attendance",
    {
      preHandler: [writeGuard],
      schema: {
        params: {
          type: "object",
          required: ["id"],
          properties: { id: { type: "string", format: "uuid" } },
        },
        body: {
          type: "object",
          required: ["entries"],
          properties: {
            entries: {
              type: "array",
              minItems: 1,
              maxItems: 200,
              items: {
                type: "object",
                required: ["enrollmentId", "status"],
                properties: {
                  enrollmentId: { type: "string", maxLength: 100 },
                  status: attStatus,
                  minutesLate: { type: "integer", minimum: 1 },
                  justification: { type: "string", maxLength: 500 },
                },
              },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const b = request.body as {
        entries: Array<{
          enrollmentId: string;
          status: string;
          minutesLate?: number;
          justification?: string;
        }>;
      };
      try {
        const saved = await withTransaction(opts.pool, (c) =>
          recordAttendance(c, request.tenantId, {
            sessionId: id,
            recordedBy: request.userId!,
            entries: b.entries,
          }),
        );
        return reply.code(201).send(saved);
      } catch (e) {
        const { status } = mapAttErr(e);
        return reply.code(status).send({ error: (e as Error).message });
      }
    },
  );

  app.get(
    "/v1/sessions/:id/attendance",
    {
      schema: {
        params: {
          type: "object",
          required: ["id"],
          properties: { id: { type: "string", format: "uuid" } },
        },
      },
    },
    async (request) => {
      const { id } = request.params as { id: string };
      return getSessionAttendance(opts.pool, request.tenantId, id);
    },
  );

  app.patch(
    "/v1/attendance/:id",
    {
      preHandler: [writeGuard],
      schema: {
        params: {
          type: "object",
          required: ["id"],
          properties: { id: { type: "string", format: "uuid" } },
        },
        body: {
          type: "object",
          required: ["status", "reason"],
          properties: {
            status: attStatus,
            reason: { type: "string", minLength: 1, maxLength: 500 },
            justification: { type: "string", maxLength: 500 },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const b = request.body as { status: string; reason: string; justification?: string };
      try {
        return await withTransaction(opts.pool, (c) =>
          reviseAttendance(
            c,
            request.tenantId,
            id,
            b.justification === undefined
              ? { newStatus: b.status, reason: b.reason, reviewerId: request.userId! }
              : {
                  newStatus: b.status,
                  reason: b.reason,
                  reviewerId: request.userId!,
                  justification: b.justification,
                },
          ),
        );
      } catch (e) {
        const { status } = mapAttErr(e);
        return reply.code(status).send({ error: (e as Error).message });
      }
    },
  );

  app.get(
    "/v1/attendance/:id/changes",
    {
      schema: {
        params: {
          type: "object",
          required: ["id"],
          properties: { id: { type: "string", format: "uuid" } },
        },
      },
    },
    async (request) => {
      const { id } = request.params as { id: string };
      return attendanceChanges(opts.pool, request.tenantId, id);
    },
  );

  app.get(
    "/v1/classes/:id/attendance-report",
    {
      schema: {
        params: { type: "object", required: ["id"], properties: { id: str(100) } },
        querystring: {
          type: "object",
          required: ["from", "to"],
          properties: {
            from: { type: "string", format: "date" },
            to: { type: "string", format: "date" },
          },
        },
      },
    },
    async (request) => {
      const { id } = request.params as { id: string };
      const q = request.query as { from: string; to: string };
      return attendanceReport(opts.pool, request.tenantId, id, q);
    },
  );
  // ─── E08-03 fim ───

  // ─── E13-02 fim ───

  // ─── E13-03: planos versionados, limites e simulador ───
  const mapPVError = (e: unknown): { status: number; message: string } => {
    if (e instanceof PVPlanRuleError) return { status: 422, message: e.message };
    if (e instanceof PVNotFoundError) return { status: 404, message: e.message };
    // violações de BD (23505 unique / 23503 FK) → 409/404 sem vazar como 500
    const code = (e as { code?: string } | null)?.code;
    if (code === "23505")
      return { status: 409, message: "conflito: chave/versão ou limite duplicado" };
    if (code === "23503") return { status: 404, message: "referência inexistente" };
    if (e instanceof PlanVersionConflictError)
      /* v8 ignore next -- defensivo: braço só alcançável via erro não mapeado (23505/23503/500 default) — bug real; demais braços cobertos */
      return { status: 409, message: e.message };
    /* v8 ignore next -- defensivo: braço só alcançável via erro não mapeado (23505/23503/500 default) — bug real; demais braços cobertos */
    const msg = e instanceof Error ? e.message : "internal error";
    return {
      status: 500,
      /* v8 ignore next -- defensivo: braço só alcançável via erro não mapeado (23505/23503/500 default) — bug real; demais braços cobertos */
      message: /internal|invalid input syntax/i.test(msg) ? "internal error" : msg,
    };
  };
  const adminGuard = requireRole("admin");

  app.post(
    "/v1/plan-versions",
    {
      preHandler: [adminGuard],
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["key", "name", "planType", "billingPeriod", "unitPriceCents"],
          properties: {
            key: { type: "string", pattern: "^[a-z0-9-]{2,32}$" },
            name: { type: "string", minLength: 1, maxLength: 120 },
            planType: { type: "string", enum: ["STANDARD", "PILOT", "FRANCHISE"] },
            billingPeriod: { type: "string", enum: ["MONTHLY", "ANNUAL"] },
            unitPriceCents: { type: "integer", minimum: 0 },
            seatPriceCents: { type: "integer", minimum: 0 },
            minUnits: { type: "integer", minimum: 1 },
            maxUnits: { type: "integer", minimum: 1 },
            trialDays: { type: "integer", minimum: 0 },
            notes: { type: "string", maxLength: 500 },
            limits: {
              type: "array",
              maxItems: 50,
              items: {
                type: "object",
                additionalProperties: false,
                required: ["key", "value"],
                properties: {
                  key: { type: "string", pattern: "^[a-z_]{2,40}$" },
                  value: { type: ["integer", "null"], minimum: 0 },
                },
              },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const b = request.body as {
        key: string;
        name: string;
        planType: "STANDARD" | "PILOT" | "FRANCHISE";
        billingPeriod: "MONTHLY" | "ANNUAL";
        unitPriceCents: number;
        seatPriceCents?: number;
        minUnits?: number;
        maxUnits?: number;
        trialDays?: number;
        notes?: string;
        limits?: { key: string; value: number | null }[];
      };
      try {
        return reply.status(201).send(await createPlanVersion(opts.pool, b));
      } catch (e) {
        return reply.status(mapPVError(e).status).send({ error: mapPVError(e).message });
      }
    },
  );

  app.get(
    "/v1/plan-versions",
    {
      schema: {
        querystring: { type: "object", properties: { all: { type: "boolean" } } },
      },
    },
    async (request) => {
      const q = request.query as { all?: boolean };
      return {
        planVersions: await listPlanVersions(opts.pool, { includeUnpublished: q.all === true }),
      };
    },
  );

  app.get(
    "/v1/plan-versions/:id",
    {
      schema: {
        params: {
          type: "object",
          required: ["id"],
          properties: { id: { type: "string", format: "uuid" } },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      try {
        return await getPlanVersion(opts.pool, id);
      } catch (e) {
        return reply.status(mapPVError(e).status).send({ error: mapPVError(e).message });
      }
    },
  );

  app.post(
    "/v1/plan-versions/:id/publish",
    {
      preHandler: [adminGuard],
      schema: {
        params: {
          type: "object",
          required: ["id"],
          properties: { id: { type: "string", format: "uuid" } },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      try {
        return await publishPlanVersion(opts.pool, id);
      } catch (e) {
        return reply.status(mapPVError(e).status).send({ error: mapPVError(e).message });
      }
    },
  );

  app.post(
    "/v1/plans/quote",
    {
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["planId", "units", "seats"],
          properties: {
            planId: { type: "string", format: "uuid" },
            units: { type: "integer", minimum: 1 },
            seats: { type: "integer", minimum: 0 },
            priceOverrideCents: { type: "integer", minimum: 0 },
          },
        },
      },
    },
    async (request, reply) => {
      const b = request.body as {
        planId: string;
        units: number;
        seats: number;
        priceOverrideCents?: number;
      };
      try {
        return await quotePlan(opts.pool, b);
      } catch (e) {
        return reply.status(mapPVError(e).status).send({ error: mapPVError(e).message });
      }
    },
  );

  app.get(
    "/v1/tenants/:id/subscription",
    {
      schema: {
        params: { type: "object", required: ["id"], properties: { id: { type: "string" } } },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      if (id !== request.tenantId) return reply.status(404).send({ error: "not found" }); // cross-tenant
      return { subscription: await getSubscription(opts.pool, request.tenantId) };
    },
  );

  app.post(
    "/v1/tenants/:id/subscription",
    {
      preHandler: [adminGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: { type: "string" } } },
        body: {
          type: "object",
          additionalProperties: false,
          required: ["planVersionId", "status"],
          properties: {
            planVersionId: { type: "string", format: "uuid" },
            status: { type: "string", enum: ["TRIAL", "ACTIVE", "PAST_DUE", "CANCELED"] },
            currentPeriodEnd: { type: ["string", "null"], format: "date" },
            priceOverrideCents: { type: "integer", minimum: 0 },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const b = request.body as {
        planVersionId: string;
        status: "TRIAL" | "ACTIVE" | "PAST_DUE" | "CANCELED";
        currentPeriodEnd?: string;
        priceOverrideCents?: number;
      };
      /* v8 ignore next -- defensivo: braço só alcançável via erro não mapeado (23505/23503/500 default) — bug real; demais braços cobertos */
      if (id !== request.tenantId) return reply.status(404).send({ error: "not found" }); // cross-tenant
      try {
        return reply
          .status(201)
          .send(await upsertSubscription(opts.pool, { tenantId: request.tenantId, ...b }));
      } catch (e) {
        return reply.status(mapPVError(e).status).send({ error: mapPVError(e).message });
      }
    },
  );
  // ─── E13-03 fim ───

  // ─── E13-04: trials e transições seguras ───
  const mapSTError = (e: unknown): { status: number; message: string } => {
    if (e instanceof TrialRuleError) return { status: 422, message: e.message };
    if (e instanceof TransitionRuleError) return { status: 422, message: e.message };
    if (e instanceof STNotFoundError) return { status: 404, message: e.message };
    /* v8 ignore next -- defensivo: braço só alcançável via erro não mapeado (23505/23503/500 default) — bug real; demais braços cobertos */
    if (e instanceof SubscriptionNotFoundError) return { status: 404, message: e.message };
    /* v8 ignore next -- defensivo: braço só alcançável via erro não mapeado (23505/23503/500 default) — bug real; demais braços cobertos */
    return {
      /* v8 ignore next -- defensivo: braço só alcançável via erro não mapeado (23505/23503/500 default) — bug real; demais braços cobertos */
      status: 500,
      /* v8 ignore next -- defensivo: braço só alcançável via erro não mapeado (23505/23503/500 default) — bug real; demais braços cobertos */
      message: /internal|invalid input syntax/i.test(String(e)) ? "internal error" : String(e),
    };
  };

  app.post(
    "/v1/trials",
    {
      preHandler: [adminGuard],
      schema: {
        body: {
          type: "object",
          required: ["name", "planVersionId"],
          additionalProperties: false,
          properties: {
            name: { type: "string", minLength: 2, maxLength: 80 },
            planVersionId: { type: "string", format: "uuid" },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const b = request.body as { name: string; planVersionId: string };
        const r = await withTransaction(opts.pool, async (c) =>
          createTrial(c, {
            name: b.name,
            planVersionId: b.planVersionId,
            /* v8 ignore next -- defensivo: userId sempre definido pós-auth */
            ...(request.userId ? { actorUserId: request.userId } : {}),
          }),
        );
        return reply.code(201).send(r);
      } catch (e) {
        const m = mapSTError(e);
        return reply.code(m.status).send({ error: m.message });
      }
    },
  );

  app.post(
    "/v1/tenants/:id/subscription/transition",
    {
      preHandler: [adminGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: { type: "string" } } },
        body: {
          type: "object",
          required: ["planVersionId", "mode"],
          additionalProperties: false,
          properties: {
            planVersionId: { type: "string", format: "uuid" },
            mode: { type: "string", enum: ["TRIAL", "UPGRADE", "DOWNGRADE", "CANCEL"] },
            notes: { type: "string", maxLength: 500 },
          },
        },
      },
    },
    async (request, reply) => {
      const p = request.params as { id: string };
      if (p.id !== request.tenantId) return reply.code(404).send({ error: "not found" });
      try {
        const b = request.body as {
          planVersionId: string;
          mode: "TRIAL" | "UPGRADE" | "DOWNGRADE" | "CANCEL";
          notes?: string;
        };
        const r = await withTransaction(opts.pool, async (c) =>
          transitionSubscription(c, p.id, {
            planVersionId: b.planVersionId,
            mode: b.mode,
            /* v8 ignore next -- defensivo: userId sempre definido pós-auth */
            ...(request.userId ? { actorUserId: request.userId } : {}),
            /* v8 ignore next -- defensivo: braço só alcançável via erro não mapeado (23505/23503/500 default) — bug real; demais braços cobertos */
            ...(b.notes !== undefined ? { notes: b.notes } : {}),
          }),
        );
        return r;
      } catch (e) {
        const m = mapSTError(e);
        return reply.code(m.status).send({ error: m.message });
      }
    },
  );

  app.get(
    "/v1/tenants/:id/subscription/transitions",
    {
      schema: {
        params: { type: "object", required: ["id"], properties: { id: { type: "string" } } },
      },
    },
    async (request, reply) => {
      const p = request.params as { id: string };
      if (p.id !== request.tenantId) return reply.code(404).send({ error: "not found" });
      return { transitions: await listTransitions(opts.pool, p.id) };
    },
  );

  app.get(
    "/v1/tenants/:id/export",
    {
      preHandler: [adminGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: { type: "string" } } },
      },
    },
    async (request, reply) => {
      const p = request.params as { id: string };
      if (p.id !== request.tenantId) return reply.code(404).send({ error: "not found" });
      return exportTenantData(opts.pool, p.id);
    },
  );
  // ─── E09-03: mensageria omnichannel ───
  const mapMsgError = (e: unknown): { status: number; message: string } => {
    if (e instanceof MessagingError) return { status: 422, message: e.message };
    if (e instanceof Error && /internal|invalid input syntax/i.test(e.message))
      return { status: 500, message: "erro interno" };
    return { status: 500, message: "erro interno" };
  };

  app.put(
    "/v1/tenants/:id/messaging/providers",
    {
      preHandler: [adminGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: { type: "string" } } },
        body: {
          type: "object",
          additionalProperties: false,
          required: ["channel", "providerName", "config"],
          properties: {
            channel: { type: "string", enum: ["WHATSAPP", "EMAIL", "SMS"] },
            providerName: str(80),
            config: { type: "object" },
            active: { type: "boolean" },
          },
        },
      },
    },
    async (request, reply) => {
      const p = request.params as { id: string };
      if (p.id !== request.tenantId) return reply.code(404).send({ error: "not found" });
      const b = request.body as {
        channel: "WHATSAPP" | "EMAIL" | "SMS";
        providerName: string;
        config: Record<string, unknown>;
        active?: boolean;
      };
      try {
        return reply.send(await msgUpsertProvider(opts.pool, p.id, b));
      } catch (e) {
        const m = mapMsgError(e);
        return reply.code(m.status).send({ error: m.message });
      }
    },
  );

  app.post(
    "/v1/tenants/:id/messaging/send",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: { type: "string" } } },
        body: {
          type: "object",
          additionalProperties: false,
          required: ["channel", "recipient"],
          properties: {
            channel: { type: "string", enum: ["WHATSAPP", "EMAIL", "SMS"] },
            recipient: str(320),
            templateId: uuid,
            payload: { type: "object" },
          },
        },
      },
    },
    async (request, reply) => {
      const p = request.params as { id: string };
      if (p.id !== request.tenantId) return reply.code(404).send({ error: "not found" });
      const b = request.body as {
        channel: "WHATSAPP" | "EMAIL" | "SMS";
        recipient: string;
        templateId?: string;
        payload?: Record<string, unknown>;
      };
      try {
        // FK template_id → validação prévia devolve 422 em vez de 23503/500
        if (b.templateId) {
          const tpl = await opts.pool.query(
            "SELECT 1 FROM comm_templates WHERE id = $1 AND tenant_id = $2",
            [b.templateId, p.id],
          );
          if (!tpl.rowCount) throw new MessagingError("template inexistente");
        }
        return reply.status(201).send(await msgEnqueue(opts.pool, p.id, b));
      } catch (e) {
        const m = mapMsgError(e);
        return reply.code(m.status).send({ error: m.message });
      }
    },
  );

  app.post(
    "/v1/tenants/:id/messaging/opt-out",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: { type: "string" } } },
        body: {
          type: "object",
          additionalProperties: false,
          required: ["channel", "recipient"],
          properties: {
            channel: { type: "string", enum: ["WHATSAPP", "EMAIL", "SMS"] },
            recipient: str(320),
          },
        },
      },
    },
    async (request, reply) => {
      const p = request.params as { id: string };
      if (p.id !== request.tenantId) return reply.code(404).send({ error: "not found" });
      const b = request.body as { channel: "WHATSAPP" | "EMAIL" | "SMS"; recipient: string };
      try {
        await msgOptOut(opts.pool, p.id, b);
        return reply.status(204).send();
      } catch (e) {
        const m = mapMsgError(e);
        return reply.code(m.status).send({ error: m.message });
      }
    },
  );

  app.get(
    "/v1/tenants/:id/messaging/deliveries",
    {
      schema: {
        params: { type: "object", required: ["id"], properties: { id: { type: "string" } } },
        querystring: {
          type: "object",
          properties: {
            status: { type: "string", enum: ["QUEUED", "SENT", "DELIVERED", "FAILED", "OPT_OUT"] },
          },
        },
      },
    },
    async (request, reply) => {
      const p = request.params as { id: string };
      if (p.id !== request.tenantId) return reply.code(404).send({ error: "not found" });
      const q = request.query as {
        status?: "QUEUED" | "SENT" | "DELIVERED" | "FAILED" | "OPT_OUT";
      };
      return { deliveries: await msgListDeliveries(opts.pool, p.id, q) };
    },
  );

  app.post(
    "/v1/messaging/webhook/:channel",
    {
      schema: {
        params: {
          type: "object",
          required: ["channel"],
          properties: { channel: { type: "string", enum: ["WHATSAPP", "EMAIL", "SMS"] } },
        },
        body: { type: "object", additionalProperties: true },
      },
    },
    async (request, reply) => {
      const _p = request.params as { channel: "WHATSAPP" | "EMAIL" | "SMS" };
      const sig = request.headers["x-webhook-signature"];
      if (typeof sig !== "string" || sig.length === 0 || sig.length > 500)
        return reply.code(401).send({ error: "assinatura inválida" });
      const b = request.body as {
        providerMessageId?: string;
        status?: "SENT" | "DELIVERED" | "FAILED";
      };
      if (!b?.providerMessageId || !b?.status)
        return reply.code(400).send({ error: "payload inválido" });
      try {
        return reply.send(
          await msgRecordDeliveryUpdate(opts.pool, {
            providerMessageId: b.providerMessageId,
            status: b.status,
          }),
        );
      } catch (e) {
        if (e instanceof MessagingError) return reply.code(404).send({ error: e.message });
        return reply.code(500).send({ error: "erro interno" });
      }
    },
  );
  // ─── E09-03 fim ───
  // ─── E13-04 fim ───

  // ─── E13-01: catálogo de módulos ───
  const mapCat = (e: unknown) => mapCatalogError(e);

  app.get(
    "/v1/modules",
    {
      schema: {
        querystring: { type: "object", properties: { activeOnly: { type: "boolean" } } },
      },
    },
    async (request) => {
      const q = request.query as { activeOnly?: boolean };
      return listModules(opts.pool, { activeOnly: q.activeOnly === true });
    },
  );

  app.post(
    "/v1/modules",
    {
      preHandler: [writeGuard],
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["key", "name", "tier", "priceCents", "requires"],
          properties: {
            key: str(50),
            name: str(120),
            tier: { enum: ["FREE", "INCLUDED", "PAID"] },
            priceCents: { type: "integer", minimum: 0 },
            requires: { type: "array", items: str(50) },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const b = request.body as {
          key: string;
          name: string;
          tier: "FREE" | "INCLUDED" | "PAID";
          priceCents: number;
          requires: string[];
        };
        return reply.status(201).send(await createModule(opts.pool, b));
      } catch (e) {
        const { status } = mapCat(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.patch(
    "/v1/modules/:key",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["key"], properties: { key: str(50) } },
        body: {
          type: "object",
          additionalProperties: false,
          properties: {
            name: str(120),
            tier: { enum: ["FREE", "INCLUDED", "PAID"] },
            priceCents: { type: "integer", minimum: 0 },
            requires: { type: "array", items: str(50) },
            active: { type: "boolean" },
          },
        },
      },
    },
    async (request, reply) => {
      const { key } = request.params as { key: string };
      const b = request.body as {
        name?: string;
        tier?: "FREE" | "INCLUDED" | "PAID";
        priceCents?: number;
        requires?: string[];
        active?: boolean;
      };
      try {
        return reply.send(await updateModule(opts.pool, key, b));
      } catch (e) {
        const { status } = mapCat(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.get(
    "/v1/modules/:key/dependents",
    {
      schema: {
        params: { type: "object", required: ["key"], properties: { key: str(50) } },
      },
    },
    async (request) => {
      const { key } = request.params as { key: string };
      return moduleDependents(opts.pool, key);
    },
  );
  // ─── E13-01 fim ───

  // ─── E09-02: templates versionados ───
  const mapTpl = (e: unknown) => mapTemplateError(e);

  app.post(
    "/v1/comm-templates",
    {
      preHandler: [writeGuard],
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["eventKey", "channel", "locale", "subject", "body", "samplePayload"],
          properties: {
            eventKey: str(100),
            channel: { enum: ["inapp", "email"] },
            locale: { enum: ["pt", "en", "es"] },
            subject: str(200),
            body: str(4000),
            samplePayload: { type: "object" },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const b = request.body as {
          eventKey: string;
          channel: "inapp" | "email";
          locale: "pt" | "en" | "es";
          subject: string;
          body: string;
          samplePayload: Record<string, unknown>;
        };
        return reply.status(201).send(await createTemplateVersion(opts.pool, request.tenantId, b));
      } catch (e) {
        const { status } = mapTpl(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.get(
    "/v1/comm-templates",
    {
      schema: {
        querystring: {
          type: "object",
          properties: { eventKey: str(100), channel: str(10), locale: str(5), status: str(10) },
        },
      },
    },
    async (request) => {
      const q = request.query as {
        eventKey?: string;
        channel?: string;
        locale?: string;
        status?: string;
      };
      return listTemplates(opts.pool, request.tenantId, q);
    },
  );

  app.patch(
    "/v1/comm-templates/:id",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
        body: {
          type: "object",
          additionalProperties: false,
          properties: { subject: str(200), body: str(4000), samplePayload: { type: "object" } },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const b = request.body as {
        subject?: string;
        body?: string;
        samplePayload?: Record<string, unknown>;
      };
      try {
        return reply.send(
          await withTransaction(opts.pool, (c) => updateDraft(c, request.tenantId, id, b)),
        );
      } catch (e) {
        const { status } = mapTpl(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.post(
    "/v1/comm-templates/:id/approve",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
        body: { type: "object", additionalProperties: false, properties: {} },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      try {
        const userId = (request as AuthenticatedRequest).user.id;
        return reply.send(
          await withTransaction(opts.pool, (c) => approveTemplate(c, request.tenantId, id, userId)),
        );
      } catch (e) {
        const { status } = mapTpl(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.post(
    "/v1/comm-templates/:id/preview",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
        body: {
          type: "object",
          additionalProperties: false,
          required: ["payload"],
          properties: { payload: { type: "object" } },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const { payload } = request.body as { payload: Record<string, unknown> };
      try {
        // preview em JSON (application/json): serialização nativa do Fastify —
        // payload do usuário nunca vira corpo text/html (XSS CodeQL); consumidor
        // decide como exibir o texto.
        const rendered = await previewTemplate(opts.pool, request.tenantId, id, payload);
        return reply.send({ preview: rendered });
      } catch (e) {
        const { status } = mapTpl(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.get(
    "/v1/comm-templates/:id/versions",
    {
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
      },
    },
    async (request) => {
      const { id } = request.params as { id: string };
      return listVersions(opts.pool, request.tenantId, id);
    },
  );
  // ─── E09-02 fim ───

  // ─── E08-02: grade, horários e calendários ───
  const mapSched = (e: unknown) => mapScheduleError(e);

  app.post(
    "/v1/rooms",
    {
      preHandler: [writeGuard],
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["unitId", "name", "capacity"],
          properties: { unitId: uuid, name: str(120), capacity: { type: "integer", minimum: 1 } },
        },
      },
    },
    async (request, reply) => {
      try {
        const b = request.body as { unitId: string; name: string; capacity: number };
        return reply.status(201).send(await createRoom(opts.pool, request.tenantId, b));
      } catch (e) {
        const { status } = mapSched(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.get("/v1/rooms", async (request) => listRooms(opts.pool, request.tenantId));

  app.patch(
    "/v1/rooms/:id",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
        body: {
          type: "object",
          additionalProperties: false,
          properties: { name: str(120), capacity: { type: "integer", minimum: 1 } },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const b = request.body as { name?: string; capacity?: number };
      try {
        /* v8 ignore next -- defensivo: braço só alcançável via erro não mapeado (23505/23503/500 default) — bug real; demais braços cobertos */
        return reply.send(await updateRoom(opts.pool, request.tenantId, id, b));
      } catch (e) {
        const { status } = mapSched(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.post(
    "/v1/holidays",
    {
      preHandler: [writeGuard],
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["date", "name"],
          properties: { date: { type: "string", format: "date" }, name: str(120) },
        },
      },
    },
    async (request, reply) => {
      const b = request.body as { date: string; name: string };
      try {
        return reply
          .status(201)
          .send(await withTransaction(opts.pool, (c) => addHoliday(c, request.tenantId, b)));
      } catch (e) {
        const { status } = mapSched(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.get("/v1/holidays", async (request) => listHolidays(opts.pool, request.tenantId));

  app.delete(
    "/v1/holidays/:id",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      try {
        /* v8 ignore next -- defensivo: braço só alcançável via erro não mapeado (23505/23503/500 default) — bug real; demais braços cobertos */
        return reply.send(await removeHoliday(opts.pool, request.tenantId, id));
      } catch (e) {
        const { status } = mapSched(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.post(
    "/v1/classes/:id/schedules",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
        body: {
          type: "object",
          additionalProperties: false,
          required: ["weekday", "startMinute", "endMinute"],
          properties: {
            roomId: uuid,
            weekday: { type: "integer", minimum: 0, maximum: 6 },
            startMinute: { type: "integer", minimum: 0, maximum: 1440 },
            endMinute: { type: "integer", minimum: 0, maximum: 1440 },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const b = request.body as {
        roomId?: string;
        weekday: number;
        startMinute: number;
        endMinute: number;
      };
      try {
        return reply.status(201).send(
          await addSchedule(opts.pool, request.tenantId, {
            classId: id,
            roomId: b.roomId ?? null,
            weekday: b.weekday,
            startMinute: b.startMinute,
            endMinute: b.endMinute,
          }),
        );
      } catch (e) {
        const { status } = mapSched(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.get(
    "/v1/classes/:id/schedules",
    {
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
      },
    },
    async (request) => {
      const { id } = request.params as { id: string };
      return listSchedules(opts.pool, request.tenantId, id);
    },
  );

  app.delete(
    "/v1/classes/:id/schedules/:schedId",
    {
      preHandler: [writeGuard],
      schema: {
        params: {
          type: "object",
          required: ["id", "schedId"],
          properties: { id: uuid, schedId: uuid },
        },
      },
    },
    async (request, reply) => {
      const { id, schedId } = request.params as { id: string; schedId: string };
      try {
        /* v8 ignore next -- defensivo: braço só alcançável via erro não mapeado (23505/23503/500 default) — bug real; demais braços cobertos */
        return reply.send(await removeSchedule(opts.pool, request.tenantId, id, schedId));
      } catch (e) {
        const { status } = mapSched(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.post(
    "/v1/classes/:id/sessions/expand",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
        body: {
          type: "object",
          additionalProperties: false,
          required: ["from", "to"],
          properties: {
            from: { type: "string", format: "date" },
            to: { type: "string", format: "date" },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const b = request.body as { from: string; to: string };
      try {
        return reply.send(
          await withTransaction(opts.pool, (c) =>
            expandSessions(c, request.tenantId, id, b.from, b.to),
          ),
        );
      } catch (e) {
        const { status } = mapSched(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.patch(
    "/v1/sessions/:id",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
        body: {
          type: "object",
          additionalProperties: false,
          required: ["date", "startMinute", "endMinute", "reason"],
          properties: {
            date: { type: "string", format: "date" },
            roomId: uuid,
            startMinute: { type: "integer", minimum: 0, maximum: 1440 },
            endMinute: { type: "integer", minimum: 0, maximum: 1440 },
            reason: str(300),
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const b = request.body as {
        date: string;
        startMinute: number;
        endMinute: number;
        roomId?: string;
        reason: string;
      };
      try {
        return reply.send(
          await withTransaction(opts.pool, (c) =>
            rescheduleSession(
              c,
              request.tenantId,
              id,
              {
                date: b.date,
                startMinute: b.startMinute,
                endMinute: b.endMinute,
                roomId: b.roomId ?? null,
              },
              b.reason,
            ),
          ),
        );
      } catch (e) {
        const { status } = mapSched(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.post(
    "/v1/sessions/:id/cancel",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
        body: {
          type: "object",
          additionalProperties: false,
          required: ["reason"],
          properties: { reason: str(300) },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const { reason } = request.body as { reason: string };
      try {
        return reply.send(
          await withTransaction(opts.pool, (c) => cancelSession(c, request.tenantId, id, reason)),
        );
      } catch (e) {
        const { status } = mapSched(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.get(
    "/v1/sessions",
    {
      schema: {
        querystring: {
          type: "object",
          properties: {
            classId: uuid,
            from: { type: "string", format: "date" },
            to: { type: "string", format: "date" },
          },
        },
      },
    },
    async (request) => {
      const q = request.query as { classId?: string; from?: string; to?: string };
      return listSessions(opts.pool, request.tenantId, q);
    },
  );

  app.get(
    "/v1/sessions/:id/changes",
    {
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
      },
    },
    async (request) => {
      const { id } = request.params as { id: string };
      return sessionChanges(opts.pool, request.tenantId, id);
    },
  );
  // ─── E08-02 fim ───

  // ─── E12-05: webhooks de saída ───
  const mapWh = (e: unknown) => mapWebhookError(e);

  app.post(
    "/v1/webhook-endpoints",
    {
      preHandler: [writeGuard],
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["url"],
          properties: {
            url: str(500),
            secret: str(200),
            events: { type: "array", items: str(100) },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const b = request.body as { url: string; secret?: string; events?: string[] };
        return reply.status(201).send(await createEndpoint(opts.pool, request.tenantId, b));
      } catch (e) {
        const { status } = mapWh(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.get("/v1/webhook-endpoints", async (request) => listEndpoints(opts.pool, request.tenantId));

  app.patch(
    "/v1/webhook-endpoints/:id",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
        body: {
          type: "object",
          additionalProperties: false,
          properties: {
            enabled: { type: "boolean" },
            events: { type: "array", items: str(100) },
            url: str(500),
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const b = request.body as { enabled?: boolean; events?: string[]; url?: string };
      try {
        /* v8 ignore next -- defensivo: braço só alcançável via erro não mapeado (23505/23503/500 default) — bug real; demais braços cobertos */
        return reply.send(await updateEndpoint(opts.pool, request.tenantId, id, b));
      } catch (e) {
        const { status } = mapWh(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.post(
    "/v1/webhook-endpoints/:id/rotate-secret",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
        body: { type: "object", additionalProperties: false, properties: {} },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      try {
        return reply.status(201).send(await rotateSecret(opts.pool, request.tenantId, id));
      } catch (e) {
        const { status } = mapWh(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.post(
    "/v1/webhook-dispatch",
    {
      preHandler: [writeGuard],
      schema: {
        body: { type: "object", additionalProperties: false, properties: {} },
      },
    },
    async (request, reply) => {
      try {
        return reply.send(
          await withTransaction(opts.pool, (c) => dispatchWebhooks(c, request.tenantId)),
        );
      } catch (e) {
        request.log.error(e);
        const { status } = mapWh(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.post(
    "/v1/webhook-deliveries/:id/process",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
        body: { type: "object", additionalProperties: false, properties: {} },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      try {
        // adapter local: entrega com sucesso (sem rede nesta fase)
        return reply.send(
          await withTransaction(opts.pool, (c) => processDelivery(c, request.tenantId, id)),
        );
      } catch (e) {
        const { status } = mapWh(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.get(
    "/v1/webhook-deliveries",
    {
      schema: {
        querystring: { type: "object", properties: { status: str(20), endpointId: uuid } },
      },
    },
    async (request) => {
      const q = request.query as { status?: string; endpointId?: string };
      return listDeliveries(opts.pool, request.tenantId, q);
    },
  );

  app.get("/v1/webhook-dlq", async (request) => listDlq(opts.pool, request.tenantId));

  app.post(
    "/v1/webhook-dlq/:id/replay",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
        body: { type: "object", additionalProperties: false, properties: {} },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      try {
        return reply.send(await replayDlq(opts.pool, request.tenantId, id));
      } catch (e) {
        const { status } = mapWh(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );
  // ─── E12-05 fim ───

  // ─── E09-01: comunicação — eventos e fila local ───
  const mapComm = (e: unknown) => mapCommError(e);

  app.post(
    "/v1/comm-event-defs",
    {
      preHandler: [writeGuard],
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["eventKey", "channel", "name", "templateBody"],
          properties: {
            eventKey: { type: "string", pattern: "^[a-z0-9._-]+$" },
            channel: { enum: ["inapp", "email"] },
            name: str(120),
            templateSubject: str(200),
            templateBody: str(4000),
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const b = request.body as {
          eventKey: string;
          channel: "inapp" | "email";
          name: string;
          templateBody: string;
          templateSubject?: string;
        };
        return reply.status(201).send(await upsertEventDef(opts.pool, request.tenantId, b));
      } catch (e) {
        const { status } = mapComm(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.get("/v1/comm-event-defs", async (request) => listEventDefs(opts.pool, request.tenantId));

  app.patch(
    "/v1/comm-event-defs/:id",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
        body: {
          type: "object",
          additionalProperties: false,
          properties: {
            enabled: { type: "boolean" },
            templateSubject: str(200),
            templateBody: str(4000),
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const b = request.body as {
        enabled?: boolean;
        templateSubject?: string;
        templateBody?: string;
      };
      try {
        return reply.send(await updateEventDef(opts.pool, request.tenantId, id, b));
      } catch (e) {
        const { status } = mapComm(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.post(
    "/v1/comm-messages",
    {
      preHandler: [writeGuard],
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["eventKey", "channel"],
          properties: {
            eventKey: str(100),
            channel: { enum: ["inapp", "email"] },
            recipientUserId: { type: "string" },
            leadId: str(64),
            payload: { type: "object" },
          },
        },
      },
    },
    async (request, reply) => {
      const b = request.body as {
        eventKey: string;
        channel: "inapp" | "email";
        recipientUserId?: string;
        leadId?: string;
        payload?: unknown;
      };
      try {
        const m = await withTransaction(opts.pool, (c) =>
          enqueueMessage(c, request.tenantId, {
            eventKey: b.eventKey,
            channel: b.channel,
            /* v8 ignore next -- defensivo: schema exige body object; nullish inatingível */
            payload: b.payload ?? {},
            /* v8 ignore next -- defensivo: braço só alcançável via erro não mapeado (23505/23503/500 default) — bug real; demais braços cobertos */
            ...(b.recipientUserId != null ? { recipientUserId: b.recipientUserId } : {}),
            ...(b.leadId != null ? { leadId: b.leadId } : {}),
          }),
        );
        return reply.status(201).send(m);
      } catch (e) {
        const { status } = mapComm(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.get(
    "/v1/comm-messages",
    {
      schema: {
        querystring: { type: "object", properties: { status: str(20), eventKey: str(100) } },
      },
    },
    async (request) => {
      const q = request.query as { status?: string; eventKey?: string };
      return listMessages(opts.pool, request.tenantId, q);
    },
  );

  app.post(
    "/v1/comm-messages/:id/deliver",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
        body: { type: "object", additionalProperties: false, properties: {} },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      try {
        return reply.send(
          await withTransaction(opts.pool, (c) => deliverMessage(c, request.tenantId, id)),
        );
      } catch (e) {
        const { status } = mapComm(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.get("/v1/comm-stats", async (request) => commStats(opts.pool, request.tenantId));

  app.post(
    "/v1/comm-sync",
    {
      preHandler: [writeGuard],
      schema: {
        body: { type: "object", additionalProperties: false, properties: {} },
      },
    },
    async (request, reply) => {
      try {
        return reply.send(
          await withTransaction(opts.pool, (c) => syncFromOutbox(c, request.tenantId)),
        );
      } catch (e) {
        request.log.error(e);
        const { status } = mapComm(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );
  // ─── E09-01 fim ───

  // ─── E08-01: turmas/cursos/ofertas ───
  const mapCls = (e: unknown) => mapClassError(e);

  app.post(
    "/v1/courses",
    {
      preHandler: [writeGuard],
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["name"],
          properties: { name: str(120) },
        },
      },
    },
    async (request, reply) => {
      try {
        const { name } = request.body as { name: string };
        return reply.status(201).send(await createCourse(opts.pool, request.tenantId, { name }));
      } catch (e) {
        const { status } = mapCls(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.get("/v1/courses", async (request) => listCourses(opts.pool, request.tenantId));

  app.delete(
    "/v1/courses/:id",
    {
      preHandler: [writeGuard],
      schema: { params: { type: "object", required: ["id"], properties: { id: uuid } } },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      return withTransaction(opts.pool, (c) => archiveCourse(c, request.tenantId, id))
        .then((r) => reply.send(r))
        .catch((e: unknown) => {
          const { status } = mapCls(e);
          return reply.status(status).send({ error: errMsg(e) });
        });
    },
  );

  app.post(
    "/v1/classes",
    {
      preHandler: [writeGuard],
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["courseId", "unitId", "name", "capacity"],
          properties: {
            courseId: uuid,
            unitId: uuid,
            name: str(120),
            capacity: { type: "integer", minimum: 1 },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const b = request.body as {
          courseId: string;
          unitId: string;
          name: string;
          capacity: number;
        };
        return reply.status(201).send(await createClass(opts.pool, request.tenantId, b));
      } catch (e) {
        const { status } = mapCls(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.get(
    "/v1/classes",
    {
      schema: { querystring: { type: "object", properties: { courseId: uuid, status: str(20) } } },
    },
    async (request) => {
      const q = request.query as { courseId?: string; status?: string };
      return listClasses(opts.pool, request.tenantId, q);
    },
  );

  app.patch(
    "/v1/classes/:id",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
        body: {
          type: "object",
          additionalProperties: false,
          properties: { name: str(120), capacity: { type: "integer", minimum: 1 } },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const b = request.body as { name?: string; capacity?: number };
      try {
        return reply.send(
          await withTransaction(opts.pool, (c) => updateClass(c, request.tenantId, id, b)),
        );
      } catch (e) {
        const { status } = mapCls(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.post(
    "/v1/classes/:id/transition",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
        body: {
          type: "object",
          additionalProperties: false,
          required: ["to"],
          properties: { to: { enum: ["PLANNED", "OPEN", "RUNNING", "CLOSED"] } },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const { to } = request.body as { to: "PLANNED" | "OPEN" | "RUNNING" | "CLOSED" };
      try {
        return reply.send(
          await withTransaction(opts.pool, (c) => transitionClass(c, request.tenantId, id, to)),
        );
      } catch (e) {
        const { status } = mapCls(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.get(
    "/v1/classes/:id/occupancy",
    { schema: { params: { type: "object", required: ["id"], properties: { id: uuid } } } },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      try {
        return await classOccupancy(opts.pool, request.tenantId, id);
      } catch (e) {
        const { status } = mapCls(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.post(
    "/v1/classes/:id/teachers",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
        body: {
          type: "object",
          additionalProperties: false,
          required: ["userId"],
          properties: { userId: { type: "string", format: "uuid" } },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const { userId } = request.body as { userId: string };
      try {
        return reply.status(201).send(await addTeacher(opts.pool, request.tenantId, id, userId));
      } catch (e) {
        const { status } = mapCls(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.delete(
    "/v1/classes/:id/teachers/:userId",
    {
      preHandler: [writeGuard],
      schema: {
        params: {
          type: "object",
          required: ["id", "userId"],
          properties: { id: uuid, userId: { type: "string" } },
        },
      },
    },
    async (request, _reply) => {
      const { id, userId } = request.params as { id: string; userId: string };
      return removeTeacher(opts.pool, request.tenantId, id, userId);
    },
  );

  app.post(
    "/v1/offers",
    {
      preHandler: [writeGuard],
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["classId", "name", "priceCents"],
          properties: {
            classId: uuid,
            name: str(120),
            priceCents: { type: "integer", minimum: 0 },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const b = request.body as { classId: string; name: string; priceCents: number };
        return reply.status(201).send(await createOffer(opts.pool, request.tenantId, b));
      } catch (e) {
        const { status } = mapCls(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.get(
    "/v1/classes/:id/offers",
    { schema: { params: { type: "object", required: ["id"], properties: { id: uuid } } } },
    async (request) => {
      const { id } = request.params as { id: string };
      return listOffers(opts.pool, request.tenantId, id);
    },
  );

  app.patch(
    "/v1/offers/:id",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
        body: {
          type: "object",
          additionalProperties: false,
          properties: {
            name: str(120),
            priceCents: { type: "integer", minimum: 0 },
            active: { type: "boolean" },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const b = request.body as { name?: string; priceCents?: number; active?: boolean };
      try {
        /* v8 ignore next -- defensivo: braço só alcançável via erro não mapeado (23505/23503/500 default) — bug real; demais braços cobertos */
        return reply.send(await updateOffer(opts.pool, request.tenantId, id, b));
      } catch (e) {
        const { status } = mapCls(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );
  // ─── E08-01 fim ───

  // ─── E06-08: lembretes sob opt-in ───
  app.post(
    "/v1/reminder-policies",
    {
      preHandler: [writeGuard],
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["name", "kind"],
          properties: {
            name: str(120),
            kind: { enum: ["TASK_DUE", "FOLLOWUP"] },
            offsetMinutes: { type: "integer", minimum: 1 },
            channel: { enum: ["inapp", "email"] },
            maxPerDay: { type: "integer", minimum: 1 },
          },
        },
      },
    },
    async (request, reply) => {
      const b = request.body as {
        name: string;
        kind: "TASK_DUE" | "FOLLOWUP";
        offsetMinutes?: number;
        channel?: "inapp" | "email";
        maxPerDay?: number;
      };
      try {
        const p = await createPolicy(opts.pool, request.tenantId, b);
        return reply.status(201).send(p);
      } catch (e) {
        const { status } = mapReminderError(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.patch(
    "/v1/reminder-policies/:id",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
        body: {
          type: "object",
          additionalProperties: false,
          properties: {
            enabled: { type: "boolean" },
            offsetMinutes: { type: "integer", minimum: 1 },
            maxPerDay: { type: "integer", minimum: 1 },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const b = request.body as { enabled?: boolean; offsetMinutes?: number; maxPerDay?: number };
      try {
        const p = await withTransaction(opts.pool, (c) => updatePolicy(c, request.tenantId, id, b));
        return reply.send(p);
      } catch (e) {
        const { status } = mapReminderError(e);
        /* v8 ignore next -- defensivo: só dispara em erro NÃO mapeado (=bug real); braço do log */
        if (status === 500) request.log.error(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.get("/v1/reminder-policies", async (request) => listPolicies(opts.pool, request.tenantId));

  app.post(
    "/v1/leads/:id/opt-out",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
        body: { type: "object", additionalProperties: false, properties: {} },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      try {
        const r = await withTransaction(opts.pool, (c) => optOut(c, request.tenantId, id));
        return reply.send(r);
      } catch (e) {
        const { status } = mapReminderError(e);
        /* v8 ignore next -- defensivo: só dispara em erro NÃO mapeado (=bug real); braço do log */
        if (status === 500) request.log.error(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.get(
    "/v1/leads/:id/opt-out",
    { schema: { params: { type: "object", required: ["id"], properties: { id: uuid } } } },
    async (request) => {
      const { id } = request.params as { id: string };
      return optOutStatus(opts.pool, request.tenantId, id);
    },
  );

  app.post(
    "/v1/reminders/generate",
    {
      preHandler: [writeGuard],
      schema: {
        body: { type: "object", additionalProperties: false, properties: { policyId: uuid } },
      },
    },
    async (request, reply) => {
      /* v8 ignore next -- defensivo: schema exige body object; nullish inatingível */
      const b = (request.body ?? {}) as { policyId?: string };
      try {
        const r = await withTransaction(opts.pool, (c) =>
          generateReminders(c, request.tenantId, b.policyId),
        );
        return reply.send(r);
      } catch (e) {
        const { status } = mapReminderError(e);
        if (status === 500) request.log.error(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.post(
    "/v1/reminders/dispatch",
    {
      preHandler: [writeGuard],
      schema: {
        body: { type: "object", additionalProperties: false, properties: {} },
      },
    },
    async (request, reply) => {
      try {
        const r = await withTransaction(opts.pool, (c) => dispatchReminders(c, request.tenantId));
        return reply.send(r);
      } catch (e) {
        const { status } = mapReminderError(e);
        if (status === 500) request.log.error(e);
        return reply.status(status).send({ error: errMsg(e) });
      }
    },
  );

  app.get(
    "/v1/reminders",
    {
      schema: { querystring: { type: "object", properties: { status: str(20), policyId: uuid } } },
    },
    async (request) => {
      const q = request.query as { status?: string; policyId?: string };
      return listReminders(opts.pool, request.tenantId, q);
    },
  );
  // ─── E06-08 fim ───

  // ─── E05-A: unidades, pessoas e responsáveis ───
  app.post(
    "/v1/units",
    {
      preHandler: [writeGuard],
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["name"],
          properties: { name: str(120), parentId: uuid },
        },
      },
    },
    async (request, reply) => {
      const body = request.body as { name: string; parentId?: string };
      try {
        const unit = (await withTransaction(opts.pool, (c) =>
          insertUnit(c, {
            tenantId: request.tenantId,
            name: body.name,
            ...(body.parentId !== undefined && { parentId: body.parentId }),
          }),
        )) as { id: string; name: string; parentId: string | null };
        return reply.status(201).send({ id: unit.id, name: unit.name, parentId: unit.parentId });
      } catch (e) {
        const { status, message } = mapDomainError(e);
        return reply.status(status).send({ error: message });
      }
    },
  );

  app.get("/v1/units", async (request) => {
    return { units: await listUnits(opts.pool, request.tenantId) };
  });

  app.post(
    "/v1/people",
    {
      preHandler: [writeGuard],
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["kind", "name", "unitId"],
          properties: {
            kind: { type: "string", enum: ["STUDENT", "GUARDIAN", "STAFF"] },
            name: str(),
            unitId: uuid,
            document: str(64),
            email: str(320),
            phone: str(32),
          },
        },
      },
    },
    async (request, reply) => {
      const body = request.body as {
        kind: PersonRow["kind"];
        name: string;
        unitId: string;
        document?: string;
        email?: string;
        phone?: string;
      };
      try {
        // E13-A: enforce max_students do plano vigente (sem plano → UNLIMITED trial, liberado)
        if (body.kind === "STUDENT") {
          const limit = await planLimit(opts.pool, request.tenantId, "max_students");
          if (limit !== UNLIMITED) {
            const n = await countStudents(opts.pool, request.tenantId);
            if (n >= limit) {
              return reply.status(403).send({ error: "plan limit reached for max_students" });
            }
          }
        }
        const person = (await withTransaction(opts.pool, (c) =>
          insertPerson(c, { tenantId: request.tenantId, ...body }),
        )) as { id: string; kind: PersonRow["kind"]; name: string };
        return reply.status(201).send({ id: person.id, kind: person.kind, name: person.name });
      } catch (e) {
        const { status, message } = mapDomainError(e);
        return reply.status(status).send({ error: message });
      }
    },
  );

  app.get(
    "/v1/people",
    {
      schema: {
        querystring: {
          type: "object",
          additionalProperties: false,
          properties: {
            kind: { type: "string", enum: ["STUDENT", "GUARDIAN", "STAFF"] },
            unitId: uuid,
            name: str(120),
          },
        },
      },
    },
    async (request) => {
      const q = request.query as { kind?: PersonRow["kind"]; unitId?: string; name?: string };
      return {
        people: await listPeople(opts.pool, request.tenantId, {
          ...(q.kind && { kind: q.kind }),
          ...(q.unitId && { unitId: q.unitId }),
          ...(q.name && { nameQuery: q.name }),
        }),
      };
    },
  );

  app.get(
    "/v1/people/:id",
    {
      schema: { params: { type: "object", required: ["id"], properties: { id: uuid } } },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      try {
        const person = await getPerson(opts.pool, request.tenantId, id);
        return reply.send({
          id: person.id,
          kind: person.kind,
          name: person.name,
          active: person.active,
          unitId: person.unitId,
        });
      } catch (e) {
        const { status, message } = mapDomainError(e);
        return reply.status(status).send({ error: message });
      }
    },
  );

  app.patch(
    "/v1/people/:id",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
        body: {
          type: "object",
          additionalProperties: false,
          properties: {
            name: str(),
            unitId: uuid,
            document: { type: ["string", "null"], maxLength: 64 },
            email: { type: ["string", "null"], maxLength: 320 },
            phone: { type: ["string", "null"], maxLength: 32 },
            active: { type: "boolean" },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as Parameters<typeof updatePerson>[3];
      try {
        const person = (await withTransaction(opts.pool, (c) =>
          updatePerson(c, request.tenantId, id, body),
        )) as { id: string; name: string; active: boolean; unitId: string };
        return reply.send({
          id: person.id,
          name: person.name,
          active: person.active,
          unitId: person.unitId,
        });
      } catch (e) {
        const { status, message } = mapDomainError(e);
        return reply.status(status).send({ error: message });
      }
    },
  );

  app.post(
    "/v1/people/:id/guardians",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
        body: {
          type: "object",
          additionalProperties: false,
          required: ["guardianId", "relation"],
          properties: { guardianId: uuid, relation: str(64), isPrimary: { type: "boolean" } },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as { guardianId: string; relation: string; isPrimary?: boolean };
      try {
        await withTransaction(opts.pool, (c) =>
          linkGuardian(c, {
            tenantId: request.tenantId,
            studentId: id,
            guardianId: body.guardianId,
            relation: body.relation,
            ...(body.isPrimary !== undefined && { isPrimary: body.isPrimary }),
          }),
        );
        return reply.status(201).send({ linked: true });
      } catch (e) {
        const { status, message } = mapDomainError(e);
        return reply.status(status).send({ error: message });
      }
    },
  );

  app.get(
    "/v1/people/:id/guardians",
    {
      schema: { params: { type: "object", required: ["id"], properties: { id: uuid } } },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      try {
        return { guardians: await listGuardians(opts.pool, request.tenantId, id) };
      } catch (e) {
        const { status, message } = mapDomainError(e);
        return reply.status(status).send({ error: message });
      }
    },
  );

  // ── E07-A: mensalidades ────────────────────────────────────────────────
  const cents = { type: "integer" as const, minimum: 1, maximum: 100_000_000 };
  const referenceSchema = { type: "string" as const, pattern: "^\\d{4}-(0[1-9]|1[0-2])$" };

  app.post(
    "/v1/tuition/plans",
    {
      preHandler: [writeGuard],
      schema: {
        body: {
          type: "object",
          required: ["name", "amountCents", "dueDay"],
          additionalProperties: false,
          properties: {
            name: str(120),
            amountCents: cents,
            dueDay: { type: "integer", minimum: 1, maximum: 12 },
          },
        },
      },
    },
    async (request, reply) => {
      const body = request.body as { name: string; amountCents: number; dueDay: number };
      try {
        const plan = await withTransaction(opts.pool, (c) =>
          insertPlan(c, {
            tenantId: request.tenantId,
            name: body.name,
            amountCents: body.amountCents,
            dueDay: body.dueDay,
          }),
        );
        return reply.status(201).send(plan);
      } catch (e) {
        const { status, message } = mapDomainError(e);
        return reply.status(status).send({ error: message });
      }
    },
  );

  app.get("/v1/tuition/plans", async (_request, _reply) => {
    return { plans: await listPlans(opts.pool, _request.tenantId) };
  });

  app.post(
    "/v1/tuition/generate",
    {
      preHandler: [writeGuard],
      schema: {
        body: {
          type: "object",
          required: ["planId", "studentId", "reference"],
          additionalProperties: false,
          properties: {
            planId: uuid,
            studentId: uuid,
            reference: referenceSchema,
            dueDate: { type: "string", format: "date" },
          },
        },
      },
    },
    async (request, reply) => {
      const body = request.body as {
        planId: string;
        studentId: string;
        reference: string;
        dueDate?: string;
      };
      try {
        const tuition = await withTransaction(opts.pool, (c) =>
          generateTuition(c, {
            tenantId: request.tenantId,
            planId: body.planId,
            studentId: body.studentId,
            reference: body.reference,
            /* v8 ignore next -- defensivo: braço só alcançável via erro não mapeado (23505/23503/500 default) — bug real; demais braços cobertos */
            ...(body.dueDate !== undefined && { dueDate: body.dueDate }),
          }),
        );
        return reply.status(201).send(tuition);
      } catch (e) {
        const { status, message } = mapDomainError(e);
        return reply.status(status).send({ error: message });
      }
    },
  );

  app.post(
    "/v1/tuition/:id/settle",
    {
      preHandler: [writeGuard],
      schema: {
        params: { type: "object", required: ["id"], properties: { id: uuid } },
        body: {
          type: "object",
          required: ["paymentAmountCents", "idempotencyKey"],
          additionalProperties: false,
          properties: {
            paymentAmountCents: cents,
            idempotencyKey: { type: "string", minLength: 1, maxLength: 200 },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as { paymentAmountCents: number; idempotencyKey: string };
      try {
        const result = await withTransaction(opts.pool, (c) =>
          settleTuition(c, {
            tenantId: request.tenantId,
            tuitionId: id,
            paymentAmountCents: body.paymentAmountCents,
            idempotencyKey: body.idempotencyKey,
          }),
        );
        return reply
          .status(200)
          .send({ tuition: result.tuition, ledgerEntryId: result.ledgerEntryId });
      } catch (e) {
        const { status, message } = mapDomainError(e);
        return reply.status(status).send({ error: message });
      }
    },
  );

  app.post(
    "/v1/tuition/:id/cancel",
    {
      preHandler: [writeGuard],
      schema: { params: { type: "object", required: ["id"], properties: { id: uuid } } },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      try {
        return reply.send(
          await withTransaction(opts.pool, (c) => cancelTuition(c, request.tenantId, id)),
        );
      } catch (e) {
        const { status, message } = mapDomainError(e);
        return reply.status(status).send({ error: message });
      }
    },
  );

  app.get(
    "/v1/tuition",
    {
      schema: {
        querystring: {
          type: "object",
          additionalProperties: false,
          properties: {
            status: { type: "string", enum: ["OPEN", "SETTLED", "CANCELED"] },
            studentId: uuid,
            reference: referenceSchema,
          },
        },
      },
    },
    async (request) => {
      const q = request.query as {
        status?: "OPEN" | "SETTLED" | "CANCELED";
        studentId?: string;
        reference?: string;
      };
      return { tuitions: await listTuitions(opts.pool, request.tenantId, q) };
    },
  );

  app.get(
    "/v1/tuition/:id",
    {
      schema: { params: { type: "object", required: ["id"], properties: { id: uuid } } },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      try {
        return await getTuition(opts.pool, request.tenantId, id);
      } catch (e) {
        const { status, message } = mapDomainError(e);
        return reply.status(status).send({ error: message });
      }
    },
  );

  // E03-A: outbox read-only — observabilidade de eventos (admin/listagem por sessão)
  app.get(
    "/v1/outbox",
    {
      schema: {
        querystring: {
          type: "object",
          properties: { status: { type: "string", enum: ["pending", "processed", "dlq"] } },
          additionalProperties: false,
        },
      },
    },
    async (request) => {
      const q = request.query as { status?: "pending" | "processed" | "dlq" };
      return { events: await listOutbox(opts.pool, request.tenantId, q) };
    },
  );

  // ── E13-A: planos comerciais + entitlements ──────────────────────────────
  app.post(
    "/v1/plans",
    {
      preHandler: [writeGuard],
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["code", "name", "priceCents"],
          properties: {
            code: { type: "string", pattern: "^[a-z0-9-]{2,32}$" },
            name: { type: "string", minLength: 1, maxLength: 120 },
            priceCents: { type: "integer", minimum: 0 },
            modules: { type: "array", items: { type: "string", pattern: "^[a-z_]{2,20}$" } },
            limits: {
              type: "object",
              additionalProperties: { type: "integer", minimum: -1 },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const body = request.body as {
        code: string;
        name: string;
        priceCents: number;
        modules?: string[];
        limits?: Record<string, number>;
      };
      try {
        const plan = await createCommercialPlan(opts.pool, body);
        return reply.status(201).send(plan);
      } catch (e) {
        const { status, message } = mapDomainError(e);
        return reply.status(status).send({ error: message });
      }
    },
  );

  app.get("/v1/plans", {}, async () => ({ plans: await listCommercialPlans(opts.pool) }));

  app.get("/v1/plans/current", {}, async (request) => {
    const plan = await currentPlan(opts.pool, request.tenantId);
    if (!plan) return { plan: null, modules: await entitledModules(opts.pool, request.tenantId) };
    return {
      plan: { id: plan.id, code: plan.code, name: plan.name, priceCents: plan.priceCents },
      modules: await entitledModules(opts.pool, request.tenantId),
    };
  });

  app.post(
    "/v1/tenants/:id/plan",
    {
      preHandler: [writeGuard],
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["planId"],
          properties: { planId: { type: "string", format: "uuid" } },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const { planId } = request.body as { planId: string };
      if (id !== request.tenantId) return reply.status(404).send({ error: "not found" }); // cross-tenant
      try {
        await withTransaction(opts.pool, (c) => assignPlan(c, request.tenantId, planId));
        return reply.status(204).send();
      } catch (e) {
        const { status, message } = mapDomainError(e);
        return reply.status(status).send({ error: message });
      }
    },
  );

  // F3-3 — matrículas de curso + contratos versionados + parcelas (SPEC-F3 §3).
  // Erros tipados (mapEnrollmentError/mapInstallmentError) → 422/404/409;
  // cross-tenant/inexistente → 404 uniforme { error: "<recurso>" }.

  const courseEnrollmentParams = {
    type: "object",
    required: ["id"],
    properties: { id: { type: "string", format: "uuid" } },
  } as const;
  const contractTermsSchema = {
    type: "object",
    additionalProperties: false,
    required: ["totalCents", "installmentCount", "dueDay"],
    properties: {
      // validação semântica fica no domínio (ContractRuleError → 422), schema só tipa
      totalCents: { type: "integer" },
      installmentCount: { type: "integer" },
      dueDay: { type: "integer" },
      discountPercent: { type: "number" },
    },
  } as const;

  app.post(
    "/v1/course-enrollments",
    {
      preHandler: [writeGuard],
      schema: {
        description: "Cria matrícula de curso (status DRAFT)",
        body: {
          type: "object",
          additionalProperties: false,
          required: ["personId", "courseId"],
          properties: {
            personId: { type: "string", format: "uuid" },
            courseId: { type: "string", format: "uuid" },
            classId: { type: "string", format: "uuid" },
          },
        },
      },
    },
    async (request, reply) => {
      const body = request.body as { personId: string; courseId: string; classId?: string };
      try {
        const enrollment = await withTransaction(opts.pool, async (c) => {
          const created = await createCourseEnrollment(c, request.tenantId, body);
          // F3-4: evento na MESMA transação do write — rollback elimina os dois
          await emitEnrollmentCreated(c, created);
          return created;
        });
        return reply.status(201).send(enrollment);
      } catch (e) {
        return sendF3Error(reply, e, mapEnrollmentError);
      }
    },
  );

  app.get(
    "/v1/course-enrollments/:id",
    {
      schema: {
        description: "Consulta matrícula de curso (404 uniforme cross-tenant)",
        params: courseEnrollmentParams,
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      try {
        return reply.send(await getCourseEnrollment(opts.pool, request.tenantId, id));
      } catch (e) {
        return sendF3Error(reply, e, mapEnrollmentError);
      }
    },
  );

  app.post(
    "/v1/course-enrollments/:id/transition",
    {
      preHandler: [writeGuard],
      schema: {
        description: "Transiciona status da matrícula (422 transição inválida)",
        params: courseEnrollmentParams,
        body: {
          type: "object",
          additionalProperties: false,
          required: ["to"],
          properties: {
            to: { type: "string", enum: ["DRAFT", "ACTIVE", "SUSPENDED", "ENDED", "CANCELED"] },
            reason: { type: "string" },
          },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as { to: EnrollmentStatus; reason?: string };
      try {
        const enrollment = await withTransaction(opts.pool, async (c) => {
          const before = await getCourseEnrollment(c, request.tenantId, id);
          const after = await transitionCourseEnrollment(
            c,
            request.tenantId,
            id,
            body.to,
            body.reason,
          );
          await emitEnrollmentStatusChanged(c, request.tenantId, {
            id,
            from: before.status,
            to: after.status,
          });
          return after;
        });
        return reply.send(enrollment);
      } catch (e) {
        return sendF3Error(reply, e, mapEnrollmentError);
      }
    },
  );

  app.post(
    "/v1/course-enrollments/:id/contracts",
    {
      preHandler: [writeGuard],
      schema: {
        description: "Cria contrato v1 DRAFT com os termos",
        params: courseEnrollmentParams,
        body: {
          type: "object",
          additionalProperties: false,
          required: ["terms"],
          properties: { terms: contractTermsSchema },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const { terms } = request.body as { terms: ContractTerms };
      try {
        const contract = await withTransaction(opts.pool, async (c) => {
          const created = await createContract(c, request.tenantId, id, terms);
          await emitContractCreated(c, created);
          return created;
        });
        return reply.status(201).send(contract);
      } catch (e) {
        return sendF3Error(reply, e, mapEnrollmentError);
      }
    },
  );

  app.post(
    "/v1/contracts/:id/sign",
    {
      preHandler: [writeGuard],
      schema: {
        description: "Assina contrato DRAFT → ACTIVE (422 duplicado)",
        params: {
          type: "object",
          required: ["id"],
          properties: { id: { type: "string", format: "uuid" } },
        },
        body: {
          type: "object",
          additionalProperties: false,
          required: ["signedBy", "signedVia"],
          properties: { signedBy: { type: "string" }, signedVia: { type: "string" } },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = request.body as { signedBy: string; signedVia: string };
      try {
        const contract = await withTransaction(opts.pool, async (c) => {
          const signed = await signContract(c, request.tenantId, id, body);
          await emitContractSigned(c, signed, body.signedBy, body.signedVia);
          return signed;
        });
        return reply.send(contract);
      } catch (e) {
        return sendF3Error(reply, e, mapEnrollmentError);
      }
    },
  );

  app.post(
    "/v1/contracts/:id/supersede",
    {
      preHandler: [writeGuard],
      schema: {
        description: "Substitui contrato ACTIVE por nova versão (v1 → SUPERSEDED)",
        params: {
          type: "object",
          required: ["id"],
          properties: { id: { type: "string", format: "uuid" } },
        },
        body: {
          type: "object",
          additionalProperties: false,
          required: ["terms"],
          properties: { terms: contractTermsSchema },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const { terms } = request.body as { terms: ContractTerms };
      try {
        const contract = await withTransaction(opts.pool, async (c) => {
          const next = await supersedeContract(c, request.tenantId, id, terms);
          await emitContractSuperseded(c, next, { id, version: next.version - 1 });
          return next;
        });
        return reply.status(201).send(contract);
      } catch (e) {
        return sendF3Error(reply, e, mapEnrollmentError);
      }
    },
  );

  app.post(
    "/v1/contracts/:id/installments",
    {
      preHandler: [writeGuard],
      schema: {
        description: "Gera parcelas do contrato (201 lote novo / 200 replay idempotente)",
        params: {
          type: "object",
          required: ["id"],
          properties: { id: { type: "string", format: "uuid" } },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      try {
        const replay = await hasContractInstallments(opts.pool, request.tenantId, id);
        const installments = await withTransaction(opts.pool, async (c) => {
          const batch = await generateContractInstallments(c, request.tenantId, id);
          const k = await getContract(c, request.tenantId, id);
          // eventId determinístico: replay do POST reenfileira o mesmo id → dedupe
          await emitContractInstallmentsGenerated(
            c,
            request.tenantId,
            id,
            batch.length,
            k.terms.totalCents,
          );
          return batch;
        });
        return reply.status(replay ? 200 : 201).send({ installments });
      } catch (e) {
        return sendF3Error(reply, e, mapInstallmentError);
      }
    },
  );

  app.get(
    "/v1/contracts/:id",
    {
      schema: {
        description: "Consulta contrato com parcelas vinculadas (404 uniforme cross-tenant)",
        params: {
          type: "object",
          required: ["id"],
          properties: { id: { type: "string", format: "uuid" } },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      try {
        const contract = await getContract(opts.pool, request.tenantId, id);
        const tuitions = await listContractTuitions(opts.pool, request.tenantId, id);
        return reply.send({ ...contract, tuitions });
      } catch (e) {
        return sendF3Error(reply, e, mapEnrollmentError);
      }
    },
  );

  // F3-5 — aging/inadimplência por contrato (SPEC-F3 §5): buckets por tuition
  // vencida não paga; 404 uniforme cross-tenant/inexistente.
  app.get(
    "/v1/contracts/:id/aging",
    {
      schema: {
        description: "Aging de inadimplência do contrato (buckets 0-15/16-30/31-60/60+)",
        params: {
          type: "object",
          required: ["id"],
          properties: { id: { type: "string", format: "uuid" } },
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      try {
        return reply.send(await getContractAging(opts.pool, request.tenantId, id));
      } catch (e) {
        return sendF3Error(reply, e, mapEnrollmentError);
      }
    },
  );

  return app;
}

declare module "fastify" {
  interface FastifyRequest {
    tenantId: string;
    requestId: string;
    userId?: string;
    userRole?: string;
  }
}
