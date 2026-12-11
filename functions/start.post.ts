import { defineFunction } from "@trayai/helix-sdk";
import { audit } from "../lib/events";
import { z } from "zod";
import { APP_USERS, requireCan } from "../lib/access";
import { MAX_PAGE_FILES, pagePath, partPath, startRun } from "../lib/run";
import { eachPart, loadPdf, type Part } from "../lib/split";
import { ID_RE, addToIndex, getFile, jobKey, saveJob, type Job } from "../lib/jobs";
import { store } from "../lib/store";

/** Only people holding one of the app's Helix roles (APP_USERS in lib/access.ts). */
export const access = APP_USERS;

// Start a review. Joins the uploaded slices, splits the PDF into parts of at most 20 pages
// (Merlin IDP's limit per read; Tray cannot split a PDF), keeps the parts, and starts CON-P
// through CON-API (action "contract") with a download link per part. CON-P runs on its own and
// leaves a link to the finished review in Tray; job/<id> asks CON-API for it (contract_status).

export const input = z.object({
  upload_id: z.string().regex(ID_RE),
  slices: z.number().int().min(1).max(1000),
  file_name: z.string().min(1).max(200),
  /** Admins only: join, split and store as usual, then delete it all without starting a review
   *  (no Tray run, no Merlin IDP pages). tools/loadtest.mjs uses it to time a very large upload. */
  dry_run: z.boolean().optional(),
});

/** Measured with tools/loadtest.mjs (2026-12-09): 105 MB and 400 pages joined, split and stored in
 *  84 s; 150 MB ran out of memory. The file store also refuses a single file over 100 MB. */
const MAX_BYTES = 100 * 1024 * 1024;
/** CON-API takes at most 200 parts of 20 pages (tray/CON-API.read-step.js). */
const MAX_PAGES = 4000;

export default defineFunction<typeof input>(async (ctx) => {
  const { user } = await requireCan(ctx, ctx.input.dry_run ? "admin" : "review");
  const t0 = Date.now();
  const { upload_id: id, slices } = ctx.input;
  const name = ctx.input.file_name.replace(/[^\w .()-]+/g, "_").slice(0, 200);
  if (!/\.pdf$/i.test(name)) ctx.error(400, "Only PDF files can be reviewed.");
  const files = ctx.files();
  const app = store(ctx);
  const owner = await getFile(app, `uploads/${id}/owner`);
  if (!owner) ctx.error(400, "No upload with that id; upload the file again.");
  if (owner!.data.toString("utf8") !== String((ctx as any).identity?.user?.id ?? "")) ctx.error(403, "That upload was started by someone else.");

  const chunks: Buffer[] = [];
  let size = 0;
  for (let i = 0; i < slices; i++) {
    const got = await getFile(app, `uploads/${id}/${String(i).padStart(4, "0")}`);
    if (!got) ctx.error(400, `Upload slice ${i + 1} of ${slices} is missing; upload the file again.`);
    size += got!.data.length;
    if (size > MAX_BYTES) ctx.error(400, "The PDF is larger than 100 MB: split it into smaller files and upload each.");
    chunks.push(got!.data);
  }
  const bytes = Buffer.concat(chunks);
  chunks.length = 0;
  if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") ctx.error(400, "That file is not a PDF.");

  // Parsed once; parts and single pages are made and stored one at a time, so memory holds the
  // file, its parse and one part, not every part (lib/split.ts eachPart).
  let src;
  try {
    src = await loadPdf(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length));
  } catch (e: any) {
    ctx.error(400, `The PDF could not be opened: ${String(e?.message ?? e).slice(0, 200)}`);
  }
  const page_count = src!.getPageCount();
  if (page_count > MAX_PAGES) ctx.error(400, `The PDF has ${page_count} pages; the most this app reads is ${MAX_PAGES}.`);

  await files.put(`contracts/${id}/original.pdf`, bytes, { contentType: "application/pdf" });
  const parts: Omit<Part, "bytes">[] = [];
  for await (const p of eachPart(src!)) {
    await files.put(partPath(id, p.index), Buffer.from(p.bytes), { contentType: "application/pdf" });
    parts.push({ index: p.index, first_page: p.first_page, page_count: p.page_count });
  }
  // Each page as its own PDF too (lib/run.ts startRun): a page holding a table is read again
  // with Merlin IDP's tables on, and only that page is sent.
  let page_files = false;
  if (page_count <= MAX_PAGE_FILES) {
    try {
      for await (const p of eachPart(src!, 1)) {
        await files.put(pagePath(id, p.first_page), Buffer.from(p.bytes), { contentType: "application/pdf" });
      }
      page_files = true;
    } catch (e: any) {
      ctx.log.warn("Pages could not be kept one by one; tables are read from their text only", { id, error: String(e?.message ?? e).slice(0, 200) });
    }
  }
  await app.deleteMany(`uploads/${id}`).catch(() => undefined);
  if (ctx.input.dry_run) {
    const ms = Date.now() - t0;
    await files.deleteMany(`contracts/${id}`).catch(() => undefined);
    ctx.log.info("Dry run", { id, pages: page_count, parts: parts.length, bytes: bytes.length, ms });
    return { dry_run: true, page_count, parts: parts.length, page_files, bytes: bytes.length, ms };
  }

  const job: Job = {
    id, file_name: name, created_at: new Date().toISOString(),
    created_by: String((ctx as any).identity?.user?.id ?? ""),
    page_count, parts: parts.map((p) => ({ index: p.index, first_page: p.first_page, page_count: p.page_count })),
    status: "processing", message: "", finished_at: null, sections: 0, held: 0, attempt: 1, started_at: new Date().toISOString(), page_files,
  };
  const kv = ctx.kv();
  await kv.setItem(jobKey(id), job);

  const before = structuredClone(job);
  try {
    await startRun(ctx, job);
  } catch (e: any) {
    job.status = "failed";
    job.message = `The review could not be started: ${String(e?.message ?? e).slice(0, 300)}`;
    await saveJob(kv, before, job);
    ctx.error(502, job.message);
  }
  await saveJob(kv, before, job);
  await addToIndex(kv, id);
  ctx.log.info("Review started", { id, pages: page_count, parts: parts.length });
  await audit(ctx, { by: user, action: "upload", target: id, detail: `${name}, ${page_count} pages` });
  return job;
});
