import { describe, expect, it } from "vitest";
import { cleanUploads, idTime, staleUploads } from "../lib/cleanup";
import { eachPart, loadPdf } from "../lib/split";
import { PDFDocument } from "pdf-lib";

const now = Date.UTC(2026, 11, 9, 12, 0, 0);

describe("stale uploads", () => {
  it("reads the time from an upload id", () => {
    expect(idTime("20261209110000-abc")).toBe(Date.UTC(2026, 11, 9, 11, 0, 0));
    expect(idTime("tests")).toBeNaN();
  });

  it("finds uploads older than a day, ignoring other names", () => {
    expect(staleUploads(["20261208110000-a", "20261209110000-b", "notes"], now)).toEqual(["20261208110000-a"]);
  });

  it("deletes a stale upload, and parts left without a job record", async () => {
    const gone: string[] = [];
    const ctx = {
      kv: () => ({ getItem: async (k: string) => (k === "job:20261201000000-kept" ? { id: "kept" } : null) }),
      files: () => ({ deleteMany: async (p: string) => { gone.push(p); } }),
      log: { info: () => {} },
    };
    const app = { names: async () => ["20261201000000-lost", "20261201000000-kept", "20261209115900-new"], deleteMany: async (p: string) => { gone.push(p); } };
    expect(await cleanUploads(ctx, app, now)).toBe(2);
    expect(gone).toEqual(["uploads/20261201000000-lost", "contracts/20261201000000-lost", "uploads/20261201000000-kept"]);
  });
});

describe("splitting one part at a time", () => {
  it("makes parts and single pages from one parse", async () => {
    const d = await PDFDocument.create();
    for (let i = 0; i < 45; i++) d.addPage();
    const src = await loadPdf(await d.save());
    const parts = []; for await (const p of eachPart(src)) parts.push([p.first_page, p.page_count]);
    expect(parts).toEqual([[1, 20], [21, 20], [41, 5]]);
    let singles = 0; for await (const p of eachPart(src, 1)) singles += p.page_count;
    expect(singles).toBe(45);
  });
});
