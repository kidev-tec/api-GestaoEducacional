/**
 * E2E adversarial — cobre os paths de ERRO (catch/mapError) de todas as rotas:
 * cada request usa ids inexistentes/payloads que violam regra de domínio.
 * Gerado a partir do mapeamento coverage-final.json (linhas descobertas = catch).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { startTestDb, type TestDb } from "../../../packages/infra/src/test-db.js";

let db: TestDb;
let app: Awaited<ReturnType<typeof buildApp>>;
let token = "";
const H = () => ({ authorization: `Bearer ${token}` });

async function login() {
  const argon = await import("argon2");
  const email = "adv-83bad275@test.com";
  await db.pool.query(
    "INSERT INTO users (id, tenant_id, email, password_hash, role) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING",
    [
      crypto.randomUUID(),
      "A",
      email,
      await argon.hash("correct-horse-123", { type: argon.argon2id }),
      "operator",
    ],
  );
  const r = await app.inject({
    method: "POST",
    url: "/v1/auth/login",
    payload: { email, password: "correct-horse-123" },
  });
  return (r.json() as { token: string }).token;
}

const CASES: Array<{ m: string; u: string; b: Record<string, unknown> | null }> = [
  {
    m: "POST",
    u: "/v1/leads",
    b: {
      name: "x",
      email: "x",
      phone: "x",
      campaign: "x",
      consent: true,
    },
  },
  {
    m: "GET",
    u: "/v1/leads",
    b: null,
  },
  {
    m: "PATCH",
    u: "/v1/leads/97ab5e9d-6528-4e74-bacf-ac605ce02e72/stage",
    b: {
      lost_reason: "x",
    },
  },
  {
    m: "POST",
    u: "/v1/leads/3f198fcb-7c47-4c62-81c7-05c3f85d8001/move",
    b: {
      properties: "x",
    },
  },
  {
    m: "GET",
    u: "/v1/leads/85ebb0a2-ff70-4e1e-87c4-809d1aaa8af9/timeline",
    b: null,
  },
  {
    m: "GET",
    u: "/v1/price-items",
    b: null,
  },
  {
    m: "POST",
    u: "/v1/price-items",
    b: {
      durationMonths: 1,
      priceCents: 1,
    },
  },
  {
    m: "POST",
    u: "/v1/proposals/simulate",
    b: {
      priceCents: 1,
      discountCents: 1,
      discountPct: 1,
    },
  },
  {
    m: "POST",
    u: "/v1/proposals",
    b: {
      discountCents: 1,
      discountPct: 1,
      validDays: 1,
    },
  },
  {
    m: "POST",
    u: "/v1/proposals/1e1062a4-2d31-4263-873a-bda0470cf3d5/6f5d64cf-3232-4a2d-9752-4659ea3ece97",
    b: {
      properties: "x",
    },
  },
  {
    m: "GET",
    u: "/v1/proposals/d200f1e5-f6a0-46f3-adfa-cb12fa97ceea",
    b: null,
  },
  {
    m: "GET",
    u: "/v1/proposals",
    b: null,
  },
  {
    m: "POST",
    u: "/v1/proposals/3af77d45-4e11-476a-87d5-d4f6cca27e28/convert",
    b: {
      properties: "x",
    },
  },
  {
    m: "POST",
    u: "/v1/commission-rules",
    b: {
      kind: "PERCENT",
      value: 1,
      minTotalCents: 1,
    },
  },
  {
    m: "GET",
    u: "/v1/commission-rules",
    b: null,
  },
  {
    m: "POST",
    u: "/v1/commissions/reconcile",
    b: {
      baseCents: 1,
      reversal: true,
    },
  },
  {
    m: "POST",
    u: "/v1/commissions/6b539f69-ca22-43c2-b36c-b799a0aafd98/confirm",
    b: {
      properties: "x",
    },
  },
  {
    m: "GET",
    u: "/v1/commissions",
    b: null,
  },
  {
    m: "PUT",
    u: "/v1/commissions/targets",
    b: {
      amountCents: 1,
    },
  },
  {
    m: "GET",
    u: "/v1/commissions/targets/a0d5d4ca-ac46-472d-872a-bb068d92fd18",
    b: null,
  },
  {
    m: "POST",
    u: "/v1/leads/78765b3c-fc07-4573-ac31-64d8b42d29dd/attribution",
    b: {
      properties: "x",
    },
  },
  {
    m: "GET",
    u: "/v1/leads/be2e670f-787c-4b87-aecf-f727a775289b/attribution",
    b: null,
  },
  {
    m: "POST",
    u: "/v1/funnel/snapshot",
    b: {
      properties: "x",
    },
  },
  {
    m: "GET",
    u: "/v1/funnel/snapshots",
    b: null,
  },
  {
    m: "GET",
    u: "/v1/metrics/e6d1a6b2-9209-4f85-aef5-fd6105668d60",
    b: null,
  },
  {
    m: "PATCH",
    u: "/v1/metrics/a1fed368-fe3a-4ec7-808c-5c2f09638fb0",
    b: {
      active: true,
    },
  },
  {
    m: "POST",
    u: "/v1/metrics/28316df7-1b38-4a7f-9289-dea6f84dd0e5/compute",
    b: {
      from: "x",
      to: "x",
    },
  },
  {
    m: "GET",
    u: "/v1/metrics/f584a5cd-5081-45a8-b971-c8cc42e681ed/snapshots",
    b: null,
  },
  {
    m: "GET",
    u: "/v1/imports",
    b: null,
  },
  {
    m: "GET",
    u: "/v1/imports/d95d8519-43eb-46ec-b02b-a052fd228b03",
    b: null,
  },
  {
    m: "POST",
    u: "/v1/imports",
    b: {
      entity: "people",
      csv: "x",
      mapping: {},
    },
  },
  {
    m: "POST",
    u: "/v1/imports/1c4e4209-9d84-472a-9255-6d8a6bc6a4c8/commit",
    b: {
      unitId: "x",
    },
  },
  {
    m: "GET",
    u: "/v1/classes/925f437f-7fc7-4125-a243-5588fa4f3e23/attendance-report",
    b: null,
  },
  {
    m: "POST",
    u: "/v1/plan-versions",
    b: {
      name: "x",
      planType: "STANDARD",
      billingPeriod: "MONTHLY",
      unitPriceCents: 1,
      seatPriceCents: 1,
      minUnits: 1,
      maxUnits: 1,
      trialDays: 1,
      notes: "x",
      value: "x",
    },
  },
  {
    m: "GET",
    u: "/v1/plan-versions",
    b: null,
  },
  {
    m: "GET",
    u: "/v1/plan-versions/e7ebf388-0b4f-494b-b797-cc67a893311e",
    b: null,
  },
  {
    m: "POST",
    u: "/v1/plan-versions/a613af89-4c8c-4595-949c-58e666d19105/publish",
    b: {
      planId: "72ca281b-5279-450e-9f1d-5001cee85016",
      units: 1,
      seats: 1,
      priceOverrideCents: 1,
    },
  },
  {
    m: "GET",
    u: "/v1/tenants/12a4f18f-7f0c-42f3-9dd0-104f8cc5415e/subscription",
    b: null,
  },
  {
    m: "POST",
    u: "/v1/tenants/64578b11-22a5-4883-af8a-bac7c6acb1dd/subscription",
    b: {
      planVersionId: "dcdd5cd3-bb3a-4f80-b51c-8e4ccd1aa726",
      status: "TRIAL",
      currentPeriodEnd: "x",
      priceOverrideCents: 1,
    },
  },
  {
    m: "POST",
    u: "/v1/tenants/9e48f2c4-ed1b-49ba-bbe9-58f184af1a90/subscription/transition",
    b: {
      planVersionId: "755942d1-fd3a-498e-ab1a-637e8ccf6a2f",
      mode: "TRIAL",
      notes: "x",
    },
  },
  {
    m: "GET",
    u: "/v1/tenants/e08f1f00-d1cd-4325-b8b2-babaf783759d/subscription/transitions",
    b: null,
  },
  {
    m: "GET",
    u: "/v1/tenants/0c6022ca-eb9e-4f4e-b351-d13f6fc270cf/export",
    b: null,
  },
  {
    m: "PUT",
    u: "/v1/tenants/014c83c4-31db-4947-92fe-4f88db03dc99/messaging/providers",
    b: {
      channel: "WHATSAPP",
      config: {},
      active: true,
    },
  },
  {
    m: "POST",
    u: "/v1/tenants/57f8be96-3ada-4426-8a77-b0ab16113a1c/messaging/send",
    b: {
      channel: "WHATSAPP",
      payload: {},
    },
  },
  {
    m: "POST",
    u: "/v1/tenants/a570a2c2-fbef-4968-adef-da8bc8071dbb/messaging/opt-out",
    b: {
      channel: "WHATSAPP",
    },
  },
  {
    m: "GET",
    u: "/v1/tenants/efd0c55a-516f-4507-b8ba-c2f7e0520395/messaging/deliveries",
    b: null,
  },
  {
    m: "POST",
    u: "/v1/messaging/webhook/3d04ac5b-0d9e-4c7c-9503-fed719634d01",
    b: {},
  },
  {
    m: "POST",
    u: "/v1/rooms",
    b: {
      capacity: 1,
    },
  },
  {
    m: "GET",
    u: "/v1/rooms",
    b: null,
  },
  {
    m: "PATCH",
    u: "/v1/rooms/f3bf0dbf-e1d0-43f5-986a-6d59b53895e8",
    b: {
      capacity: 1,
    },
  },
  {
    m: "POST",
    u: "/v1/holidays",
    b: {
      date: "x",
    },
  },
  {
    m: "GET",
    u: "/v1/holidays",
    b: null,
  },
  {
    m: "DELETE",
    u: "/v1/holidays/67325832-f5ce-43b4-b92b-323098279e93",
    b: null,
  },
  {
    m: "POST",
    u: "/v1/classes/aee8582b-b9d4-4e94-8a1f-3e3212fe92f5/schedules",
    b: {
      weekday: 1,
      startMinute: 1,
      endMinute: 1,
    },
  },
  {
    m: "GET",
    u: "/v1/classes/c9fd3dca-f29f-42ee-a05d-1e9831e2c3bf/schedules",
    b: null,
  },
  {
    m: "DELETE",
    u: "/v1/classes/de18e7b9-5d7f-41e3-a39a-ed39c65ad3f8/schedules/489eb28a-8501-47c7-805a-14c6e8aa9fa3",
    b: null,
  },
  {
    m: "POST",
    u: "/v1/classes/9532a0f9-a151-423f-9e87-82d5d1434fce/sessions/expand",
    b: {
      from: "x",
      to: "x",
    },
  },
  {
    m: "POST",
    u: "/v1/webhook-endpoints",
    b: {
      events: [],
    },
  },
  {
    m: "GET",
    u: "/v1/webhook-endpoints",
    b: null,
  },
  {
    m: "PATCH",
    u: "/v1/webhook-endpoints/1941331c-f110-4509-94e8-05935a2965f8",
    b: {
      enabled: true,
      events: [],
    },
  },
  {
    m: "POST",
    u: "/v1/webhook-endpoints/47c32991-2ad0-4e2e-8649-34914d552f8e/rotate-secret",
    b: {
      properties: "x",
    },
  },
  {
    m: "POST",
    u: "/v1/webhook-dispatch",
    b: {
      properties: "x",
    },
  },
  {
    m: "POST",
    u: "/v1/webhook-deliveries/7ea39bf1-f385-448c-a8d5-b2e28ca8f8d4/process",
    b: {
      properties: "x",
    },
  },
  {
    m: "GET",
    u: "/v1/webhook-deliveries",
    b: null,
  },
  {
    m: "GET",
    u: "/v1/webhook-dlq",
    b: null,
  },
  {
    m: "POST",
    u: "/v1/webhook-dlq/737c415b-fc50-42be-ba12-01b391b700a4/replay",
    b: {
      properties: "x",
    },
  },
  {
    m: "POST",
    u: "/v1/comm-event-defs",
    b: {
      eventKey: "x",
      channel: "inapp",
    },
  },
  {
    m: "GET",
    u: "/v1/comm-event-defs",
    b: null,
  },
  {
    m: "PATCH",
    u: "/v1/comm-event-defs/b433e382-edcf-4aa1-a211-e3af261c176a",
    b: {
      enabled: true,
    },
  },
  {
    m: "POST",
    u: "/v1/comm-messages",
    b: {
      channel: "inapp",
      recipientUserId: "x",
      payload: {},
    },
  },
  {
    m: "GET",
    u: "/v1/comm-messages",
    b: null,
  },
  {
    m: "POST",
    u: "/v1/comm-messages/3eb6337f-2105-4a05-bc77-edc301852749/deliver",
    b: {
      properties: "x",
    },
  },
  {
    m: "POST",
    u: "/v1/comm-sync",
    b: {
      properties: "x",
    },
  },
  {
    m: "POST",
    u: "/v1/classes",
    b: {
      capacity: 1,
    },
  },
  {
    m: "GET",
    u: "/v1/classes",
    b: null,
  },
  {
    m: "PATCH",
    u: "/v1/classes/511da34a-0001-42aa-8ba0-6f625a849386",
    b: {
      capacity: 1,
    },
  },
  {
    m: "POST",
    u: "/v1/classes/d2da7476-d24b-43ad-a6bf-ce6de7b85bbd/transition",
    b: {
      to: "PLANNED",
    },
  },
  {
    m: "GET",
    u: "/v1/classes/e9a1bd18-5265-4856-a9d1-64c4b8e6605e/occupancy",
    b: null,
  },
  {
    m: "POST",
    u: "/v1/classes/00105d4e-2bde-4a25-a5c0-1223b7c2c38b/teachers",
    b: {
      userId: "x",
    },
  },
  {
    m: "DELETE",
    u: "/v1/classes/7cf73284-d023-4ca7-bffe-9e1a3393ce08/teachers/2d28bd06-6e1a-4c94-82a9-a305228de872",
    b: null,
  },
  {
    m: "POST",
    u: "/v1/offers",
    b: {
      priceCents: 1,
    },
  },
  {
    m: "GET",
    u: "/v1/classes/20fed691-8026-4cdd-9d4a-38d5fc72f294/offers",
    b: null,
  },
  {
    m: "PATCH",
    u: "/v1/offers/dd1ae21e-b4a9-4ae2-a05d-1e765374b48a",
    b: {
      priceCents: 1,
      active: true,
    },
  },
  {
    m: "POST",
    u: "/v1/reminder-policies",
    b: {
      kind: "TASK_DUE",
      offsetMinutes: 1,
      channel: "inapp",
      maxPerDay: 1,
    },
  },
  {
    m: "PATCH",
    u: "/v1/reminder-policies/8bee9f42-af4b-4774-8c21-98c60bd7b594",
    b: {
      enabled: true,
      offsetMinutes: 1,
      maxPerDay: 1,
    },
  },
  {
    m: "GET",
    u: "/v1/reminder-policies",
    b: null,
  },
  {
    m: "POST",
    u: "/v1/leads/32ed3007-d986-477f-8a85-6e649d3c0d7f/opt-out",
    b: {
      properties: "x",
    },
  },
  {
    m: "GET",
    u: "/v1/leads/ce8d9153-acd5-493e-a3de-23d5c98ccdf0/opt-out",
    b: null,
  },
  {
    m: "POST",
    u: "/v1/reminders/generate",
    b: {
      properties: "x",
    },
  },
  {
    m: "POST",
    u: "/v1/reminders/dispatch",
    b: {
      properties: "x",
    },
  },
  {
    m: "GET",
    u: "/v1/reminders",
    b: null,
  },
  {
    m: "POST",
    u: "/v1/tuition/plans",
    b: {
      dueDay: 1,
    },
  },
  {
    m: "GET",
    u: "/v1/tuition/plans",
    b: null,
  },
  {
    m: "POST",
    u: "/v1/tenants/f81d829e-b5ab-4e6a-8b47-2f4c3f6ae9da/plan",
    b: {
      planId: "bdf1c790-7b19-4e1f-b83c-c7ff1aa8d538",
    },
  },
];

describe("E2E adversarial — catch paths de todas as rotas", () => {
  beforeAll(async () => {
    db = await startTestDb();
    app = await buildApp({ pool: db.pool, logger: false });
    token = await login();
  });
  afterAll(async () => {
    await app.close();
    await db.teardown();
  });

  for (const c of CASES) {
    it(`${c.m} ${c.u} → erro de domínio mapeado (nunca 500)`, async () => {
      const opts: Record<string, unknown> = { method: c.m, url: c.u, headers: H() };
      if (c.b) opts.payload = c.b;
      const r1 = await app.inject(opts as never);
      if (r1.statusCode >= 500) console.error("R1-500", c.m, c.u, c.b, String(r1.body));
      expect(r1.statusCode).toBeLessThan(500);
      const r2 = await app.inject(opts as never);
      expect(r2.statusCode).toBeLessThan(500);
      if (r2.statusCode >= 400) {
        const j = r2.json() as { error?: unknown };
        expect(j.error).toBeDefined();
      }
    });
  }
});
