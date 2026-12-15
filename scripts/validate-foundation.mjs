import { readFileSync, existsSync } from "node:fs";
import Ajv2020 from "ajv/dist/2020.js";
const root = new URL("../", import.meta.url);
const read = (name) => JSON.parse(readFileSync(new URL(name, root), "utf8"));
const manifest = read("context/manifest.json");
const schema = read("context/manifest.schema.json");
const ajv = new Ajv2020({ allErrors: true, strict: true });
const validate = ajv.compile(schema);
if (!validate(manifest)) throw new Error(ajv.errorsText(validate.errors));
const dir = new URL(".", root);
for (const path of manifest.entrypoints) {
  if (path.startsWith("/") || path.split("/").includes("..") || !existsSync(new URL(path, dir)))
    throw new Error(`Invalid or missing entrypoint: ${path}`);
}
const ids = manifest.evidence.map((x) => x.id);
if (new Set(ids).size !== ids.length) throw new Error("Duplicate evidence ID");
for (const e of manifest.evidence)
  if (e.status === "PASS" && !e.url.startsWith("https://"))
    throw new Error(`PASS without HTTPS evidence: ${e.id}`);
for (const [id, contract] of Object.entries(manifest.contracts))
  if (contract.status === "PASS" && contract.blockers.length)
    throw new Error(`PASS with blockers: ${id}`);
if (
  manifest.foundationReadiness.status === "FROZEN" &&
  (manifest.foundationReadiness.review !== "PASS" || manifest.approval.foundation !== "APPROVED")
)
  throw new Error("Freeze without independent review");
if (manifest.approval.masterPrompt === "APPROVED" && manifest.approval.foundation !== "APPROVED")
  throw new Error("Master prompt approved before foundation");
if (
  manifest.approval.production === "APPROVED" &&
  (manifest.approval.foundation !== "APPROVED" ||
    Object.values(manifest.contracts).some((c) => c.status !== "PASS"))
)
  throw new Error("Production approval with blocked contracts");
console.log(
  "PASS: foundation schema, references and status consistency (not commercial certification)",
);
