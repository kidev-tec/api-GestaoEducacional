#!/usr/bin/env node
// verify-action-pins.mjs — D-4: todo `uses:` dos workflows deve ser owner/repo@<40-hex>
// e constar em .github/ACTIONS.lock.json com o mesmo SHA. Divergência = FALHA.
import { readFileSync, readdirSync } from "node:fs";

const lock = JSON.parse(readFileSync(".github/ACTIONS.lock.json", "utf8"));
const lockByAction = new Map(lock.map((e) => [e.action, e]));
const workflowsDir = ".github/workflows";
const problems = [];
let checked = 0;
for (const f of readdirSync(workflowsDir).filter((f) => f.endsWith(".yml"))) {
  const text = readFileSync(`${workflowsDir}/${f}`, "utf8");
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    const m = line.match(/^\s*(?:-\s+)?uses:\s*([\w.-]+\/[\w.-]+)@(\S+)\s*(?:#\s*(.*))?$/);
    if (!m) return;
    const [, action, ref, comment] = m;
    checked += 1;
    const where = `${f}:${i + 1}`;
    if (!/^[0-9a-f]{40}$/.test(ref)) {
      problems.push(`${where}: ${action}@${ref} — ref mutável (esperado SHA de 40 hex)`);
      return;
    }
    const entry = lockByAction.get(action);
    if (!entry) problems.push(`${where}: ${action} sem entrada no ACTIONS.lock.json`);
    else if (entry.sha !== ref) problems.push(`${where}: ${action}@${ref} ≠ lock (${entry.sha})`);
    if (!comment) problems.push(`${where}: ${action} sem comentário de versão/tag`);
  });
}
if (!checked) problems.push("nenhum `uses:` encontrado nos workflows");
console.log(JSON.stringify({ checked, problems }, null, 2));
if (problems.length) {
  console.error("ACTION PINS FAIL");
  process.exit(1);
}
console.log("ACTION PINS PASS");
