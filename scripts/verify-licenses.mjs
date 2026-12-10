#!/usr/bin/env node
// verify-licenses.mjs — D-13: valida licenças das deps (licenses.json do license-checker)
// contra config/licenses.allowlist.json. Fora da allowlist ou UNKNOWN = FALHA.
import { readFileSync, existsSync } from "node:fs";

const config = JSON.parse(readFileSync("config/licenses.allowlist.json", "utf8"));
const allow = new Set(config.allow);
const own = new Set(config.ownPackages ?? []);
const file = process.argv[2] ?? "licenses.json";
if (!existsSync(file)) {
  console.error(`FAIL: ${file} ausente (relatório obrigatório — Req 14)`);
  process.exit(1);
}
const licenses = JSON.parse(readFileSync(file, "utf8"));
const problems = [];
const found = new Map();
for (const [pkg, meta] of Object.entries(licenses)) {
  // workspaces privados do monorepo: UNLICENSED intencional (código próprio)
  // (license-checker usa chaves "name@version" — normaliza para o nome)
  const baseName = pkg.replace(/@[^@]*$/, "");
  if (own.has(baseName) && String(meta.licenses) === "UNLICENSED") continue;
  const lics = meta.licenses;
  // license-checker emite string, array, ou expressões "(MIT OR Apache-2.0)"; '*' = família.
  const raw = Array.isArray(lics) ? lics.map(String) : [String(lics)];
  for (const rawL of raw) {
    for (const l of rawL.split(/\s+OR\s+|\s+AND\s+|\(|\)|\s*,\s*/).filter(Boolean)) {
      found.set(l, (found.get(l) ?? 0) + 1);
      if (l === "UNKNOWN" || !allow.has(l)) {
        problems.push(`${pkg}: licença ${rawL} fora da allowlist`);
        break;
      }
    }
  }
}
const summary = {
  schemaVersion: 1,
  job: "sbom-licenses",
  packages: Object.keys(licenses).length,
  licensesFound: [...found.entries()].map(([l, n]) => `${l} (${n})`),
  problems,
};
console.log(JSON.stringify(summary, null, 2));
if (problems.length) {
  console.error(`LICENSES FAIL:\n${problems.join("\n")}`);
  process.exit(1);
}
console.log("LICENSES PASS");
