// The Tray workflows of this project live in one import file (kit/contracts.tray.json), not as
// exported workflow.json files. The scan's Tray checks (tray_workflows.py) and its code-stage
// scan read workflow.json files, so this writes one per workflow to tray-export/ (git-ignored),
// at a path that depends only on the workflow's id and title, so .tray-scan-ignore entries stay put.
// Run by scan.sh before the code and workflows scans.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

// No import file (the scan's self-test runs it in a scratch repository): nothing to write.
if (!existsSync("kit/contracts.tray.json")) process.exit(0);
const kit = JSON.parse(readFileSync("kit/contracts.tray.json", "utf8"));
rmSync("tray-export", { recursive: true, force: true });
for (const w of kit.workflows) {
  const slug = w.title.replace(/[^A-Za-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  const dir = `tray-export/workflows/${w.id}--${slug}`;
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/workflow.json`, JSON.stringify(w, null, 1));
}
console.log(`Tray: ${kit.workflows.length} workflows from kit/contracts.tray.json written to tray-export/`);
