#!/usr/bin/env node
// verify-coverage-reports.mjs — D-10 (Req 13/14): para cada workspace com threshold,
// coverage/coverage-summary.json deve existir e total.{statements,branches,functions,lines}.pct == 100.
// Arquivo ausente = FALHA. Nenhum arquivo é excluído; nenhum threshold é lido aqui
// (a fonte da verdade de thresholds são os vitest configs).
import { readFileSync, existsSync } from "node:fs";

const workspaces = ["apps/api", "packages/core", "packages/education", "packages/infra"];
const METRICS = ["statements", "branches", "functions", "lines"];
const problems = [];
const summary = { schemaVersion: 1, job: "unit-coverage", workspaces: [] };

for (const ws of workspaces) {
  const file = `${ws}/coverage/coverage-summary.json`;
  if (!existsSync(file)) {
    problems.push(`${ws}: ${file} AUSENTE (relatório obrigatório — Req 14)`);
    summary.workspaces.push({ workspace: ws, status: "missing" });
    continue;
  }
  const total = JSON.parse(readFileSync(file, "utf8")).total ?? {};
  const pct = {};
  let ok = true;
  for (const m of METRICS) {
    const v = total[m]?.pct;
    pct[m] = v;
    if (v !== 100) {
      problems.push(`${ws}: ${m} = ${v}% (esperado 100)`);
      ok = false;
    }
  }
  summary.workspaces.push({ workspace: ws, status: ok ? "pass" : "fail", pct });
}

console.log(JSON.stringify(summary, null, 2));
if (problems.length) {
  console.error(`COVERAGE REPORTS FAIL:\n${problems.join("\n")}`);
  process.exit(1);
}
console.log(`COVERAGE REPORTS PASS (${workspaces.length} workspaces 100×4)`);
