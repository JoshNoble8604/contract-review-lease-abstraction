import { describe, it, expect } from "vitest";
import { PDFDocument } from "pdf-lib";
import { splitPdf } from "../lib/split";
import { statusOf, STALL_MS, stallMs, trayJobId, newId, ID_RE, type Job } from "../lib/jobs";

async function pdfOf(pages: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage([612, 792]).drawText(`page ${i + 1}`);
  return doc.save();
}

describe("splitting a contract into parts Merlin IDP can read", () => {
  it("splits 45 pages into 20 + 20 + 5, numbered from where each starts", async () => {
    const { page_count, parts } = await splitPdf(await pdfOf(45));
    expect(page_count).toBe(45);
    expect(parts.map((p) => [p.index, p.first_page, p.page_count])).toEqual([[1, 1, 20], [2, 21, 20], [3, 41, 5]]);
    for (const p of parts) expect((await PDFDocument.load(p.bytes)).getPageCount()).toBe(p.page_count);
  });
  it("keeps a short file in one part", async () => {
    const { parts } = await splitPdf(await pdfOf(13));
    expect(parts).toHaveLength(1);
    expect(parts[0].page_count).toBe(13);
  });
  it("refuses a file that is not a PDF", async () => {
    await expect(splitPdf(new TextEncoder().encode("not a pdf"))).rejects.toThrow();
  });
});

describe("a job's status", () => {
  const job = { id: "j", created_at: new Date(Date.now() - 60_000).toISOString() } as Job;
  it("is processing until the review lands, then ready", () => {
    expect(statusOf(job, null).status).toBe("processing");
    expect(statusOf(job, { ok: true }).status).toBe("ready");
  });
  it("is failed when the review says so, with its message", () => {
    expect(statusOf(job, { ok: false, message: "boom" })).toEqual({ status: "failed", message: "boom" });
  });
  it("is stalled when nothing has landed in twice the time a run of its size takes, never under 15 minutes", () => {
    const old = { ...job, parts: [{}], created_at: new Date(Date.now() - STALL_MS - 1000).toISOString() } as any;
    expect(statusOf(old, null).status).toBe("stalled");
    expect(stallMs({ parts: new Array(25) } as any)).toBe(50 * 60_000);
    const retried = { ...old, started_at: new Date().toISOString() };
    expect(statusOf(retried, null).status).toBe("processing");
  });
  it("gives a retry its own id in Tray", () => {
    expect(trayJobId({ id: "20261124-abcdef", attempt: 1 })).toBe("20261124-abcdef");
    expect(trayJobId({ id: "20261124-abcdef", attempt: 3 })).toBe("20261124-abcdef-a3");
  });
  it("makes ids CON-API accepts", () => {
    expect(newId("4f1c2b3a-9d8e-7f6a-5b4c-3d2e1f0a9b8c")).toMatch(ID_RE);
  });
});
