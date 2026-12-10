#!/usr/bin/env node
// Copy this repo's step scripts and prompts (tray/, listed in tray/manifest.tsv) into the Tray
// import file kit/contracts.tray.json, so importing it gives the pipeline the tests ran.
//
//   node tools/update-kit.mjs           # write the import file
//   node tools/update-kit.mjs --check   # exit 1 if it is out of date (CI)
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const kitPath = join(root, "kit", "contracts.tray.json");
const before = readFileSync(kitPath, "utf8");
const kit = JSON.parse(before);
for (const line of readFileSync(join(root, "tray", "manifest.tsv"), "utf8").split("\n")) {
  if (!line.trim() || line.startsWith("#")) continue;
  const [code, step, prop, file] = line.split("\t").map((s) => s.trim());
  const wf = kit.workflows.find((w) => w.title.includes(`(${code})`));
  if (!wf) throw new Error(`no workflow (${code}) in the import file`);
  const s = wf.steps?.[step];
  if (!s?.properties?.[prop]) throw new Error(`${wf.title} has no ${step}.${prop}`);
  s.properties[prop] = { type: "string", value: readFileSync(join(root, "tray", file), "utf8") };
}
const after = JSON.stringify(kit, null, 2) + "\n";
if (process.argv.includes("--check")) {
  if (after !== before) { console.error("kit/contracts.tray.json is out of date: run node tools/update-kit.mjs"); process.exit(1); }
  console.log("Import file is current.");
} else if (after !== before) { writeFileSync(kitPath, after); console.log("Import file updated."); }
else console.log("Import file already current.");
