#!/usr/bin/env node
// gate-aggregate.mjs — D-14: cada job do config/ci-jobs.json (lane atual) precisa de
// exatamente um results/<job>.json com status "pass". Ausente/falho = FALHA (Req 14 generalizado).
import { readFileSync, readdirSync, existsSync, writeFileSync, mkdirSync } from "node:fs";

const lane = process.argv[2] ?? "pr";
const jobs = JSON.parse(readFileSync("config/ci-jobs.json", "utf8")).jobs;
const laneJobs = jobs.filter((j) => j.lane === lane);
const resultsDir = "results";
const files = existsSync(resultsDir)
  ? readdirSync(resultsDir).filter((f) => f.endsWith(".json"))
  : [];

const byJob = new Map();
for (const f of files) {
  try {
    const r = JSON.parse(readFileSync(`${resultsDir}/${f}`, "utf8"));
    if (r.job) {
      if (byJob.has(r.job)) byJob.get(r.job).duplicates += 1;
      else byJob.set(r.job, { ...r, file: f, duplicates: 0 });
    }
  } catch {
    /* non-JSON artifact — ignored, gate fails only on missing job results */
  }
}

const summary = {
  schemaVersion: 1,
  repo: "api-GestaoEducacional",
  lane,
  sha: process.env.GITHUB_SHA ?? "local",
  runUrl: process.env.GITHUB_SERVER_URL
    ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
    : "local",
  jobs: [],
  status: "pass",
};
const problems = [];
for (const j of laneJobs) {
  if (j.aggregator) continue; // o próprio agregador não pode exigir result de si
  const r = byJob.get(j.id);
  if (!r) {
    problems.push(`${j.id}: result ausente`);
    summary.jobs.push({ id: j.id, status: "missing" });
    continue;
  }
  if (r.status !== "pass") problems.push(`${j.id}: status=${r.status}`);
  if (r.duplicates > 0) problems.push(`${j.id}: ${r.duplicates + 1} results duplicados`);
  summary.jobs.push({ id: j.id, status: r.status, sha: r.sha, runUrl: r.runUrl });
}
if (lane === "pr") {
  // aggregator itself
  summary.jobs.push({
    id: "quality-gate",
    status: problems.length ? "fail" : "pass",
    sha: process.env.GITHUB_SHA ?? "local",
  });
}
summary.status = problems.length ? "fail" : "pass";
mkdirSync("results", { recursive: true });
writeFileSync("results/gate-summary.json", `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));
console.log(`\n::group::quality-gate (${lane})`);
for (const j of summary.jobs)
  console.log(`${j.status === "pass" ? "✅" : "❌"} ${j.id}: ${j.status}`);
console.log("::endgroup::");
if (problems.length) {
  console.error(`GATE FAIL:\n${problems.join("\n")}`);
  process.exit(1);
}
console.log(`GATE PASS (${lane}): ${laneJobs.length} jobs verificados`);
