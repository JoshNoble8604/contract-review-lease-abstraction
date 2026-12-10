import type { Job } from "./jobs";
import { allowedHost } from "./hosts";

// Saved readings: Merlin IDP's output for each part (and for each page read again with tables on),
// kept beside the contract's PDFs. Reading a contract again sends a link to each one and DP-READ
// returns it without calling Merlin IDP, so a change to a prompt, a field or a check is retested
// without paying for OCR again. They live in ctx.files() with the PDFs (the pipeline needs download
// links), so deleting the contract (contracts/<id>/...) deletes them too.

const pad = (n: number) => String(n).padStart(4, "0");
// Flat names beside the PDFs: two readings saved at once into a new sub-folder made the file store
// refuse the second ("Object with name ocr already exists in the folder", 2026-12-09).
export const ocrPartPath = (id: string, firstPage: number) => `contracts/${id}/ocr-part-${pad(firstPage)}.json`;
export const ocrTablePath = (id: string, n: number) => `contracts/${id}/ocr-tables-${pad(n)}.json`;

type Files = { put(path: string, data: string, opts?: { contentType?: string }): Promise<unknown>; head?(path: string): Promise<unknown> };
type Http = { get(url: string, opts?: { timeout?: number }): { text(): Promise<string> } };

/** A saved reading must be DP-READ's response: an object with pages, perhaps JSON inside JSON. */
export function readingOk(text: string): boolean {
  let v: unknown = text;
  for (let i = 0; i < 3 && typeof v === "string"; i++) {
    try { v = JSON.parse(v); } catch { return false; }
  }
  const o = v as any;
  const doc = o?.response?.pages ? o.response : o;
  return Array.isArray(doc?.pages) && doc.pages.length > 0;
}

/**
 * Copy the readings a finished review lists (review.ocr_files) into the app's files before Tray's
 * links expire, and note them on the job. One that cannot be fetched or is not a reading is
 * skipped: that part is simply read by Merlin IDP again next time.
 */
export async function keepReadings(
  ctx: { http: Http; files(): Files; config?: any; log: { warn(m: string, d?: object): void } },
  job: Job, review: any,
): Promise<void> {
  const parts: Array<{ first_page: number; url: string }> = review?.ocr_files?.parts ?? [];
  const tables: Array<{ n: number; url: string }> = review?.ocr_files?.tables ?? [];
  const got = { parts: new Set(job.ocr?.parts ?? []), tables: new Set(job.ocr?.tables ?? []) };
  const jobs = [
    ...parts.map((p) => ({ kind: "parts" as const, key: Number(p.first_page), url: p.url, path: ocrPartPath(job.id, Number(p.first_page)) })),
    ...tables.map((t) => ({ kind: "tables" as const, key: Number(t.n), url: t.url, path: ocrTablePath(job.id, Number(t.n)) })),
  ].filter((j) => j.key >= 1 && allowedHost(j.url, ctx.config));
  for (let i = 0; i < jobs.length; i += 4) {
    await Promise.all(jobs.slice(i, i + 4).map(async (j) => {
      try {
        const text = await ctx.http.get(j.url, { timeout: 60_000 }).text();
        if (!readingOk(text)) throw new Error("not a reading with pages");
        await ctx.files().put(j.path, text, { contentType: "application/json" });
        got[j.kind].add(j.key);
      } catch (e: any) {
        // The scheduled collector and an open screen can collect the same review at once; the
        // second save is refused ("already saved by another concurrent process") but the file is there.
        const there = await Promise.resolve(ctx.files().head?.(j.path)).catch(() => null);
        if (there) { got[j.kind].add(j.key); return; }
        ctx.log.warn("saved reading not kept", { id: job.id, kind: j.kind, at: j.key, error: String(e?.message ?? e) });
      }
    }));
  }
  job.ocr = { parts: [...got.parts].sort((a, b) => a - b), tables: [...got.tables].sort((a, b) => a - b) };
}
