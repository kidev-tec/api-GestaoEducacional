import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
const required = [
  "package-lock.json",
  "AGENTS.md",
  "context/manifest.json",
  "apps/api/package.json",
];
const checks = required.map((path) => ({
  name: path,
  pass: existsSync(new URL(`../${path}`, import.meta.url)),
}));
checks.push({ name: "Node 22", pass: process.versions.node.split(".")[0] === "22" });
for (const [name, command, args] of [
  ["npm", "npm", ["--version"]],
  ["Python 3", "python3", ["--version"]],
  ["Docker daemon (integration tests)", "docker", ["info", "--format", "{{.ServerVersion}}"]],
]) {
  const r = spawnSync(command, args, {
    stdio: "ignore",
    shell: process.platform === "win32" && command === "npm",
  });
  checks.push({ name, pass: r.status === 0 });
}
console.log(JSON.stringify({ checks }, null, 2));
if (checks.some((c) => !c.pass)) process.exitCode = 1;
