/**
 * F3-1 — enrollments/contracts (fake PG, 100×4 perFile).
 */
import { describe, expect, it, vi } from "vitest";
import {
  ContractRuleError,
  EnrollmentRuleError,
  VersionConflictError,
  createEnrollment,
  getEnrollment,
  transitionEnrollment,
  createContract,
  getContract,
  listContracts,
  signContract,
  supersedeContract,
  mapEnrollmentError,
} from "../src/enrollment-repositories.js";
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

const ENROLLMENT = {
  id: "e1",
  tenant_id: "A",
  course_id: "c1",
  person_id: "p1",
  status: "DRAFT",
};
const CONTRACT = (o: Partial<Record<string, unknown>> = {}) => ({
  id: "k1",
  tenant_id: "A",
  enrollment_id: "e1",
  version: 1,
  status: "DRAFT",
  terms: { totalCents: 120000, installmentCount: 12, dueDay: 5 },
  superseded_by: null,
  ...o,
});
const TERMS = { totalCents: 120000, installmentCount: 12, dueDay: 5 };

describe("createEnrollment", () => {
  it("exige personId e courseId", async () => {
    const { client } = fakeClient(() => [ENROLLMENT]);
    await expect(
      createEnrollment(client, "A", { personId: "", courseId: "c1" }),
    ).rejects.toBeInstanceOf(EnrollmentRuleError);
    await expect(
      createEnrollment(client, "A", { personId: "p1", courseId: "" }),
    ).rejects.toBeInstanceOf(EnrollmentRuleError);
  });
  it("FK 23503 → EnrollmentRuleError tipado; outro código de PG → rethrow", async () => {
    const { client } = fakeClient(() => [ENROLLMENT]);
    const q = client.query as unknown as { mockRejectedValueOnce: (v: unknown) => void };
    q.mockRejectedValueOnce({ code: "23503" });
    await expect(
      createEnrollment(client, "A", { personId: "px", courseId: "cx" }),
    ).rejects.toBeInstanceOf(EnrollmentRuleError);
    q.mockRejectedValueOnce({ code: "08006" });
    await expect(
      createEnrollment(client, "A", { personId: "px", courseId: "cx" }),
    ).rejects.toMatchObject({ code: "08006" });
  });
  it("insere com NULL em classId opcional", async () => {
    const { client, queries } = fakeClient(() => [ENROLLMENT]);
    const e = await createEnrollment(client, "A", { personId: "p1", courseId: "c1" });
    expect(e.status).toBe("DRAFT");
    expect(queries[0]?.values[4]).toBeNull();
  });
  it("insere com classId quando fornecido e mapeia a entidade", async () => {
    const { client, queries } = fakeClient(() => [{ ...ENROLLMENT, status: "ACTIVE" }]);
    const e = await createEnrollment(client, "A", {
      personId: "p1",
      courseId: "c1",
      classId: "cl1",
    });
    expect(e).toEqual({
      id: "e1",
      tenantId: "A",
      courseId: "c1",
      personId: "p1",
      status: "ACTIVE",
    });
    expect(queries[0]?.values[4]).toBe("cl1");
  });
});

describe("getEnrollment / transitionEnrollment", () => {
  it("404 quando inexistente", async () => {
    const { client } = fakeClient(() => []);
    await expect(getEnrollment(client, "A", "x")).rejects.toBeInstanceOf(NotFoundError);
  });
  it("transição inválida 422 (ENDED→ACTIVE)", async () => {
    const { client } = fakeClient(() => [{ ...ENROLLMENT, status: "ENDED" }]);
    await expect(transitionEnrollment(client, "A", "e1", "ACTIVE")).rejects.toBeInstanceOf(
      EnrollmentRuleError,
    );
  });
  it("cancelamento exige motivo", async () => {
    const { client } = fakeClient(() => [ENROLLMENT]);
    await expect(transitionEnrollment(client, "A", "e1", "CANCELED")).rejects.toBeInstanceOf(
      EnrollmentRuleError,
    );
  });
  it("ACTIVE exige contrato vigente", async () => {
    const { client } = fakeClient((q) => (q.text.includes("FROM contracts") ? [] : [ENROLLMENT]));
    await expect(transitionEnrollment(client, "A", "e1", "ACTIVE")).rejects.toBeInstanceOf(
      EnrollmentRuleError,
    );
  });
  it("DRAFT→ACTIVE com contrato vigente atualiza (reason=null)", async () => {
    const { client, queries } = fakeClient((q) =>
      q.text.includes("FROM contracts") ? [{}] : [ENROLLMENT],
    );
    const e = await transitionEnrollment(client, "A", "e1", "ACTIVE");
    expect(e.status).toBe("DRAFT"); // resposta fake do SELECT; o UPDATE é validado via query
    const upd = queries.find((q) => q.text.startsWith("UPDATE course_enrollments"));
    expect(upd?.values[3]).toBeNull();
  });
  it("DRAFT→CANCELED com motivo atualiza", async () => {
    const { client } = fakeClient((q) => (q.text.includes("FROM contracts") ? [{}] : [ENROLLMENT]));
    const e = await transitionEnrollment(client, "A", "e1", "CANCELED", "desistiu");
    expect(e.id).toBe("e1");
  });

  // F3-A09 — transição condicional: UPDATE ... WHERE status = esperado; status
  // mudou entre a leitura e o write (concorrência) → VersionConflictError 409,
  // nunca um UPDATE cego por cima do estado novo.
  describe("F3-A09: UPDATE condicional (WHERE status=esperado)", () => {
    it("SQL do UPDATE carrega AND status = <esperado>", async () => {
      const { client, queries } = fakeClient((q) =>
        q.text.includes("FROM contracts") ? [{}] : [ENROLLMENT],
      );
      await transitionEnrollment(client, "A", "e1", "ACTIVE");
      const upd = queries.find((q) => q.text.startsWith("UPDATE course_enrollments"));
      expect(upd?.text).toContain("AND status = $5");
      expect(upd?.values[4]).toBe("DRAFT");
    });
    it("UPDATE afetou 0 linhas (status mudou na corrida) → VersionConflictError", async () => {
      const { client } = fakeClient((q) => {
        if (q.text.startsWith("UPDATE course_enrollments")) return [];
        if (q.text.includes("FROM contracts")) return [{}];
        return [ENROLLMENT];
      });
      await expect(transitionEnrollment(client, "A", "e1", "ACTIVE")).rejects.toBeInstanceOf(
        VersionConflictError,
      );
    });
  });
});

describe("contratos", () => {
  it("terms inválidos 422 (float/zero/dueDay)", async () => {
    const { client } = fakeClient(() => [CONTRACT()]);
    await expect(
      createContract(client, "A", "e1", { ...TERMS, totalCents: 100.5 }),
    ).rejects.toBeInstanceOf(ContractRuleError);
    await expect(
      createContract(client, "A", "e1", { ...TERMS, totalCents: 0 }),
    ).rejects.toBeInstanceOf(ContractRuleError);
    await expect(
      createContract(client, "A", "e1", { ...TERMS, dueDay: 31 }),
    ).rejects.toBeInstanceOf(ContractRuleError);
    await expect(
      createContract(client, "A", "e1", { ...TERMS, installmentCount: 0 }),
    ).rejects.toBeInstanceOf(ContractRuleError);
    await expect(
      createContract(client, "A", "e1", { ...TERMS, discountPercent: 150 }),
    ).rejects.toBeInstanceOf(ContractRuleError);
  });
  it("createContract exige enrollment existente (404)", async () => {
    const { client } = fakeClient(() => []);
    await expect(createContract(client, "A", "x", TERMS)).rejects.toBeInstanceOf(NotFoundError);
  });
  it("createContract happy path insere versão 1", async () => {
    const { client, queries } = fakeClient((q) =>
      q.text.startsWith("INSERT INTO contracts") ? [CONTRACT()] : [ENROLLMENT],
    );
    const k = await createContract(client, "A", "e1", TERMS);
    expect(k).toEqual({
      id: "k1",
      tenantId: "A",
      enrollmentId: "e1",
      version: 1,
      status: "DRAFT",
      terms: TERMS,
      supersededBy: null,
    });
    expect(queries.at(-1)?.values[3]).toBe(JSON.stringify(TERMS));
  });
  it("createContract aceita discountPercent válido", async () => {
    const { client } = fakeClient((q) =>
      q.text.startsWith("INSERT INTO contracts")
        ? [CONTRACT({ terms: { ...TERMS, discountPercent: 10 } })]
        : [ENROLLMENT],
    );
    const k = await createContract(client, "A", "e1", { ...TERMS, discountPercent: 10 });
    expect(k.terms.discountPercent).toBe(10);
  });
  it("createContract INSERT 23505 (retry/duplo clique/concorrência) → VersionConflictError 409, nunca 500", async () => {
    const { client } = fakeClient((q) => {
      if (q.text.includes("INSERT INTO contracts")) {
        throw Object.assign(
          new Error(
            'duplicate key value violates unique constraint "contracts_enrollment_id_version_key"',
          ),
          { code: "23505" },
        );
      }
      return [ENROLLMENT];
    });
    await expect(createContract(client, "A", "e1", TERMS)).rejects.toBeInstanceOf(
      VersionConflictError,
    );
  });

  it("createContract INSERT com código não-23505 (ex. 08006) → rethrow cru (não engolir)", async () => {
    const { client } = fakeClient((q) => {
      if (q.text.includes("INSERT INTO contracts")) {
        throw Object.assign(new Error("connection failure"), { code: "08006" });
      }
      return [ENROLLMENT];
    });
    await expect(createContract(client, "A", "e1", TERMS)).rejects.toMatchObject({ code: "08006" });
  });

  it("supersede INSERT 23505 concorrente → VersionConflictError 409 (pre-check não é atômico)", async () => {
    const { client } = fakeClient((q) => {
      if (q.text.includes("INSERT INTO contracts")) {
        throw Object.assign(new Error("dup"), { code: "23505" });
      }
      if (q.text.startsWith("SELECT id, tenant_id")) return [CONTRACT({ status: "ACTIVE" })];
      if (q.text.startsWith("SELECT signed_by"))
        return [{ signed_by: "pai", signed_via: "digital" }];
      if (q.text.startsWith("UPDATE contracts SET status = 'SUPERSEDED'")) return [{}];
      return [];
    });
    await expect(supersedeContract(client, "A", "k1", TERMS)).rejects.toBeInstanceOf(
      VersionConflictError,
    );
  });

  it("supersede INSERT com código não-23505 → rethrow cru", async () => {
    const { client } = fakeClient((q) => {
      if (q.text.includes("INSERT INTO contracts")) {
        throw Object.assign(new Error("connection failure"), { code: "08006" });
      }
      if (q.text.startsWith("SELECT id, tenant_id")) return [CONTRACT({ status: "ACTIVE" })];
      if (q.text.startsWith("SELECT signed_by"))
        return [{ signed_by: "pai", signed_via: "digital" }];
      if (q.text.startsWith("UPDATE contracts SET status = 'SUPERSEDED'")) return [{}];
      return [];
    });
    await expect(supersedeContract(client, "A", "k1", TERMS)).rejects.toMatchObject({
      code: "08006",
    });
  });

  it("signContract happy path ativa e registra quem/quando/meio", async () => {
    const { client } = fakeClient(() => [CONTRACT({ status: "ACTIVE", signed_by: "pai" })]);
    const k = await signContract(client, "A", "k1", { signedBy: "pai", signedVia: "digital" });
    expect(k.status).toBe("ACTIVE");
  });
  it("signContract exige DRAFT (row vazia no UPDATE)", async () => {
    const { client } = fakeClient((q) =>
      q.text.startsWith("UPDATE contracts SET status = 'ACTIVE'")
        ? []
        : [CONTRACT({ status: "ACTIVE" })],
    );
    await expect(
      signContract(client, "A", "k1", { signedBy: "pai", signedVia: "digital" }),
    ).rejects.toBeInstanceOf(ContractRuleError);
  });
  it("signContract inexistente/cross-tenant → 404 antes do UPDATE", async () => {
    const { client } = fakeClient(() => []);
    await expect(
      signContract(client, "A", "k1", { signedBy: "pai", signedVia: "digital" }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
  it("signContract exige signedBy/signedVia", async () => {
    const { client } = fakeClient(() => [CONTRACT()]);
    await expect(
      signContract(client, "A", "k1", { signedBy: "", signedVia: "x" }),
    ).rejects.toBeInstanceOf(ContractRuleError);
    await expect(
      signContract(client, "A", "k1", { signedBy: "pai", signedVia: "" }),
    ).rejects.toBeInstanceOf(ContractRuleError);
  });
  it("supersede cria v2 e marca v1 SUPERSEDED", async () => {
    const rows: Record<string, unknown>[] = [
      CONTRACT({ status: "ACTIVE", signed_by: "pai", signed_via: "digital" }),
    ];
    const { client } = fakeClient((q) => {
      if (q.text.startsWith("UPDATE contracts SET status = 'SUPERSEDED'")) return [{}];
      if (q.text.startsWith("INSERT INTO contracts"))
        return [CONTRACT({ version: 2, id: "k2", status: "ACTIVE" })];
      if (q.text.includes("SELECT 1 FROM contracts WHERE enrollment_id")) return [];
      return rows;
    });
    const k = await supersedeContract(client, "A", "k1", { ...TERMS, totalCents: 90000 });
    expect(k.version).toBe(2);
  });

  // F3-A04 — substituição atômica: invariante "nunca zero contrato ACTIVE por
  // matrícula com contrato vigente" → nova versão nasce ACTIVE na MESMA tx.
  describe("F3-A04: supersede nasce ACTIVE (invariante 1 ACTIVE por matrícula)", () => {
    const signed = () => CONTRACT({ status: "ACTIVE", signed_by: "pai", signed_via: "digital" });
    it("v2 retorna status ACTIVE (não DRAFT)", async () => {
      const { client } = fakeClient((q) => {
        if (q.text.startsWith("UPDATE contracts SET status = 'SUPERSEDED'")) return [{}];
        if (q.text.startsWith("INSERT INTO contracts"))
          return [CONTRACT({ version: 2, id: "k2", status: "ACTIVE" })];
        if (q.text.includes("SELECT 1 FROM contracts WHERE enrollment_id")) return [];
        return [signed()];
      });
      const k = await supersedeContract(client, "A", "k1", TERMS);
      expect(k.status).toBe("ACTIVE");
    });
    it("INSERT grava ACTIVE + herda assinatura (signed_by/signed_via/signed_at)", async () => {
      const { client, queries } = fakeClient((q) => {
        if (q.text.startsWith("UPDATE contracts SET status = 'SUPERSEDED'")) return [{}];
        if (q.text.startsWith("INSERT INTO contracts"))
          return [CONTRACT({ version: 2, id: "k2", status: "ACTIVE" })];
        if (q.text.includes("SELECT 1 FROM contracts WHERE enrollment_id")) return [];
        return [signed()];
      });
      await supersedeContract(client, "A", "k1", TERMS);
      const ins = queries.find((q) => q.text.startsWith("INSERT INTO contracts"));
      expect(ins?.text).toContain("'ACTIVE'");
      expect(ins?.text).toContain("signed_by");
      expect(ins?.text).toContain("signed_at");
      expect(ins?.values).toContain("pai");
      expect(ins?.values).toContain("digital");
    });
  });

  it("supersede exige ACTIVE (422)", async () => {
    const { client } = fakeClient(() => [CONTRACT({ status: "DRAFT" })]);
    await expect(supersedeContract(client, "A", "k1", TERMS)).rejects.toBeInstanceOf(
      ContractRuleError,
    );
  });
  it("concorrência: v2 já existe → 409", async () => {
    const { client } = fakeClient((q) =>
      q.text.includes("SELECT 1 FROM contracts WHERE enrollment_id")
        ? [{}]
        : [CONTRACT({ status: "ACTIVE" })],
    );
    await expect(supersedeContract(client, "A", "k1", TERMS)).rejects.toBeInstanceOf(
      VersionConflictError,
    );
  });
  it("concorrência: perdeu ACTIVE no UPDATE → 409", async () => {
    const { client } = fakeClient((q) => {
      if (q.text.startsWith("UPDATE contracts SET status = 'SUPERSEDED'")) return [];
      if (q.text.startsWith("INSERT INTO contracts")) return [CONTRACT({ version: 2, id: "k2" })];
      if (q.text.includes("SELECT 1 FROM contracts WHERE enrollment_id")) return [];
      return [CONTRACT({ status: "ACTIVE" })];
    });
    await expect(supersedeContract(client, "A", "k1", TERMS)).rejects.toBeInstanceOf(
      VersionConflictError,
    );
  });
  it("getContract 404 / listContracts ordena por version", async () => {
    const { client } = fakeClient(() => []);
    await expect(getContract(client, "A", "x")).rejects.toBeInstanceOf(NotFoundError);
    const { client: c2 } = fakeClient(() => [CONTRACT(), CONTRACT({ version: 2 })]);
    const ks = await listContracts(c2, "A", "e1");
    expect(ks).toHaveLength(2);
  });
});

describe("mapEnrollmentError", () => {
  it("mapeia 422/404/409/500", () => {
    expect(mapEnrollmentError(new EnrollmentRuleError())).toEqual({ status: 422 });
    expect(mapEnrollmentError(new ContractRuleError())).toEqual({ status: 422 });
    expect(mapEnrollmentError(new NotFoundError("x"))).toEqual({ status: 404 });
    expect(mapEnrollmentError(new VersionConflictError())).toEqual({ status: 409 });
    expect(mapEnrollmentError(new Error("x"))).toEqual({ status: 500 });
  });
});
