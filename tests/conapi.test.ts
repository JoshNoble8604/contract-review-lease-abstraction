import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Loaded the way Tray runs a script step: plain JS with an exports object.
const step: any = {};
new Function("exports", readFileSync(join(__dirname, "..", "tray", "CON-API.read-step.js"), "utf8"))(step);

const part = { url: "https://files.test/p1.pdf", first_page: 1, page_count: 20 };

describe("CON-API reads the request", () => {
  it("contract: a well-formed contract job starts CON-P", () => {
    const r = step.step({ t: { body: { action: "contract", job_id: "20261204-abc123", file_name: "Lease.pdf", parts: [part] } } });
    expect(r.action).toBe("contract");
    expect(r.record_input).toEqual({ job_id: "20261204-abc123", file_name: "Lease.pdf", parts: [{ ...part, ocr_url: "" }], pages: [], sections: [] });
  });

  it("contract: passes on a part's and a page's saved reading, and only an https link", () => {
    const r = step.step({ t: { body: { action: "contract", job_id: "20261204-abc123", file_name: "Lease.pdf",
      parts: [{ ...part, ocr_url: "https://files.test/ocr-1.json" }, { ...part, first_page: 21, ocr_url: "file:///etc/passwd" }],
      pages: [{ n: 2, url: "https://p/2", ocr_url: "https://files.test/t-2.json" }] } } });
    expect(r.record_input.parts.map((p: any) => p.ocr_url)).toEqual(["https://files.test/ocr-1.json", ""]);
    expect(r.record_input.pages[0].ocr_url).toBe("https://files.test/t-2.json");
  });
  it("contract: passes on each page's own PDF, dropping a bad one", () => {
    const pages = [{ n: 1, url: "https://p/1" }, { n: 2, url: "http://p/2" }, { n: 0, url: "https://p/0" }];
    const r = step.step({ t: { body: { action: "contract", job_id: "20261204-abc123", file_name: "Lease.pdf", parts: [part], pages } } });
    expect(r.record_input.pages).toEqual([{ n: 1, url: "https://p/1", ocr_url: "" }]);
  });
  it("contract: refuses a malformed job, saying why", () => {
    const bad = (body: any) => step.read({ body: { action: "contract", job_id: "20261204-abc123", file_name: "Lease.pdf", parts: [part], ...body } });
    expect(bad({ job_id: "x" }).invalid_reason).toMatch(/job_id/);
    expect(bad({ file_name: "Lease.docx" }).invalid_reason).toMatch(/\.pdf/);
    expect(bad({ parts: [] }).invalid_reason).toMatch(/1 to 200/);
    expect(bad({ parts: [{ ...part, url: "http://x" }] }).action).toBe("invalid");
    expect(bad({ parts: [{ ...part, page_count: 21 }] }).action).toBe("invalid");
  });
  it("contract_status and contract_forget name the storage keys CON-P writes", () => {
    expect(step.read({ body: { action: "contract_status", job_id: "job-000001" } }).record_input.storage_key).toBe("contract_review:job-000001");
    expect(step.read({ body: { action: "contract_forget", job_ids: ["job-000001", "job-000001-a2"] } }).record_input.storage_keys)
      .toEqual(["contract_review:job-000001", "contract_review:job-000001-a2"]);
    expect(step.read({ body: { action: "contract_forget", job_ids: [] } }).action).toBe("invalid");
  });
  it("anything else is unknown; a test fire's nested data is read too", () => {
    expect(step.read({ body: { action: "sweep" } }).action).toBe("unknown");
    expect(step.read({ data: { action: "contract_status", job_id: "job-000001" } }).action).toBe("contract_status");
  });
});
