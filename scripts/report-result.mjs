#!/usr/bin/env node
// report-result.mjs — D-14: escreve results/<job-id>.json (contrato JSON por job).
// Uso: node scripts/report-result.mjs <job-id> [status] [detalhes]
import { mkdirSync, writeFileSync } from "node:fs";

const [job, status = "pass", details] = process.argv.slice(2);
if (!job) {
  console.error("usage: report-result.mjs <job-id> [pass|fail] [details]");
  process.exit(2);
}
const record = {
  schemaVersion: 1,
  repo: "api-GestaoEducacional",
  job,
  // Req 23: em runs pull_request, GITHUB_SHA é o merge-ref — preferir o head do PR
  sha: process.env.PR_HEAD_SHA || process.env.GITHUB_SHA || "local",
  ref: process.env.GITHUB_REF ?? "local",
  runId: process.env.GITHUB_RUN_ID ?? "local",
  runUrl: process.env.GITHUB_SERVER_URL
    ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
    : "local",
  status,
  ...(details ? { details } : {}),
};
mkdirSync("results", { recursive: true });
const path = `results/${job}.json`;
writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`);
console.log(JSON.stringify({ written: path, status }));
if (status === "fail") process.exitCode = 1;
