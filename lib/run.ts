import { callContractsApi } from "./trayapi";
import { trayJobId, type Job } from "./jobs";
import { ocrPartPath, ocrTablePath } from "./ocr";
import { addUsage } from "./alerts";
import { currentSchema } from "./schemaStore";

// Start (or restart) CON-P for a job whose parts are already in the file store: a fresh
// download link per part, then CON-API action "contract". Used by start.post.ts and by a retry.

const LINK_SECONDS = 6 * 60 * 60;
export const partPath = (id: string, index: number) => `contracts/${id}/part-${String(index).padStart(3, "0")}.pdf`;

export const pagePath = (id: string, n: number) => `contracts/${id}/page-${String(n).padStart(4, "0")}.pdf`;
/** Pages kept as PDFs of their own (for a table page's second read) only up to this many. */
export const MAX_PAGE_FILES = 400;

/** freshOcr: read every page with Merlin IDP even where a saved reading is kept (an OCR change). */
export async function startRun(ctx: any, job: Job, opts: { freshOcr?: boolean } = {}): Promise<void> {
  const files = ctx.files();
  const reuse = !opts.freshOcr;
  const savedTables = new Set(reuse ? job.ocr?.tables ?? [] : []);
  const link = async (path: string) => (await files.getDownloadUrl(path, { expiresIn: LINK_SECONDS })).url;
  // A saved reading the app lists but cannot find (deleted, or kept under an older name) is read
  // with Merlin IDP again rather than sent as a link that fails in Tray.
  const saved = async (path: string) => {
    try { if (!(await files.head(path))) return ""; } catch { return ""; }
    return link(path);
  };
  const parts = [];
  for (const p of job.parts) {
    const url = await link(partPath(job.id, p.index));
    // A part read before: DP-READ returns its saved reading and Merlin IDP is not called.
    // Looked for whatever the job notes: a save another collector won is not noted, but it is there.
    const ocr_url = reuse ? await saved(ocrPartPath(job.id, p.first_page)) : "";
    parts.push({ url, first_page: p.first_page, page_count: p.page_count, ocr_url });
  }
  // Each page as its own PDF, kept at upload (start.post.ts): CON-P reads a page that holds a
  // table again with Merlin IDP's tables on, and Tray cannot cut a page out of a PDF. A job
  // started before these were kept has none, and its tables are read from their text only.
  const pages = [];
  if (job.page_files) {
    for (let n = 1; n <= Math.min(job.page_count, MAX_PAGE_FILES); n++) {
      const url = await link(pagePath(job.id, n));
      pages.push({ n, url, ocr_url: savedTables.has(n) ? await saved(ocrTablePath(job.id, n)) : "" });
    }
  }
  // The sections and fields in force (an admin's version, or none: Tray's built-in list).
  const schema = await currentSchema(ctx);
  await callContractsApi(ctx, { action: "contract", job_id: trayJobId(job), file_name: job.file_name, parts, pages,
    ...(schema.version ? { sections: schema.sections } : {}) }, 60_000);
  job.schema_version = schema.problem ? 0 : schema.version;
  if (schema.problem) job.schema_problem = schema.problem; else delete job.schema_problem;
  // Pages Merlin IDP reads in this run (table pages are counted when the review comes back).
  const fresh = parts.filter((p) => !p.ocr_url).reduce((n, p) => n + p.page_count, 0);
  job.merlin_pages = (job.merlin_pages ?? 0) + fresh;
  job.run_saved_tables = [...savedTables];
  await addUsage(ctx.kv(), fresh).catch((e: any) => ctx.log.warn("Merlin usage not counted", { error: String(e?.message ?? e) }));
}
