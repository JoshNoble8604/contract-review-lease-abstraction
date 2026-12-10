import { callContractsApi } from "./trayapi";
import { allowedHost } from "./hosts";
import { addUsage } from "./alerts";
import { getFile, saveJob, statusOf, trayJobId, type Job } from "./jobs";
import { applyDecisions, emptyDecisions, openFlags } from "./abstract";
import { store } from "./store";
import { keepReadings } from "./ocr";
import { schemaVersion } from "./schemaStore";

// Collecting a finished review from Tray. CON-P leaves a link to its review file under
// contract_review:<tray job id>; CON-API contract_status reads it back. Tray's file links expire after
// a few hours, so collection must not wait for someone to open the app: the scheduled collector
// (functions/_scheduled/collect.ts) runs this every minute for every job still being read, and
// the screens only read the app's own records. Each check is a Tray run, so a job is checked at
// most once per CHECK_EVERY_MS however many screens are open.

export const CHECK_EVERY_MS = 45_000;

/** The words of every page a person may need (read for a section, or flagged), from the part
 *  files CON-READ wrote. Page words never pass through CON-P: Tray caps run storage near 0.5 MB a key. */
async function collectWords(ctx: any, review: any): Promise<{ v: number; pages: Array<{ n: number; w: unknown[] }> }> {
  const wanted = new Set<number>();
  (review.sections ?? []).forEach((s: any) => (s.pages ?? []).forEach((n: number) => wanted.add(n)));
  (review.flags ?? []).forEach((f: any) => wanted.add(f.page));
  const files = (review.word_files ?? []).filter((f: any) => allowedHost(f.url, ctx.config) && [...wanted].some((n) => n >= f.first_page && n <= f.last_page));
  const pages: Array<{ n: number; w: unknown[] }> = [];
  for (let i = 0; i < files.length; i += 5) {
    const got = await Promise.all(files.slice(i, i + 5).map(async (f: any) => {
      try {
        let body: any = await ctx.http.get(f.url, { timeout: 60_000 }).text();
        for (let k = 0; k < 2 && typeof body === "string"; k++) body = JSON.parse(body);
        return body?.pages ?? [];
      } catch (e: any) {
        ctx.log.warn("word file could not be read", { first_page: f.first_page, error: String(e?.message ?? e) });
        return [];
      }
    }));
    got.flat().forEach((p: any) => {
      if (wanted.has(p.n)) pages.push({ n: p.n, w: (p.lines ?? []).flatMap((l: any) => l.w ?? []) });
    });
  }
  pages.sort((a, b) => a.n - b.n);
  return { v: 1, pages };
}

/** Ask Tray once whether a job's run finished or failed; null while it is still running. */
async function fetchReview(ctx: any, job: Job): Promise<any | null> {
  const res = await callContractsApi<{ record?: any }>(ctx, { action: "contract_status", job_id: trayJobId(job) }, 30_000);
  const r = res.record ?? {};
  if (r.ok === false && !r.pending) return { ok: false, message: r.message || "The review failed in Tray." };
  const url = r.file?.url;
  if (!r.ok || !url) return null;
  if (!allowedHost(url, ctx.config)) return { ok: false, message: "Tray returned a review link outside its file store, so it was not downloaded." };
  const text = await ctx.http.get(url, { timeout: 60_000 }).text();
  let review: any;
  try { review = JSON.parse(text); } catch { return { ok: false, message: "The review file could not be read." }; }
  if (review.ok !== false) {
    review.words = await collectWords(ctx, review);
    // Before Tray's links expire: reading this contract again then costs no OCR pages.
    await keepReadings(ctx, job, review);
    if (job.schema_problem) {
      // Fail closed: the saved fields failed their check, so nothing passes without a person.
      for (const s of review.sections ?? []) {
        s.checks = [...(s.checks ?? []), { key: "settings", ok: false, label: "Field settings in force", detail: `Read with the built-in fields because the saved ones failed their check (${job.schema_problem}). Check every value.` }];
      }
    }
    await store(ctx).put(`reviews/${job.id}.json`, JSON.stringify(review), { contentType: "application/json" });
  }
  return review;
}

/**
 * Bring one job up to date: collect its review if Tray has finished (at most one check per
 * CHECK_EVERY_MS unless forced), mark it failed or stalled, and keep the counts the queue shows.
 * Returns the job as it now stands.
 */
export async function refreshJob(ctx: any, job: Job, force = false): Promise<Job> {
  if (job.status !== "processing" && job.status !== "stalled") return job;
  const kv = ctx.kv();
  const before = structuredClone(job);
  let review: any = null;
  const stored = await getFile(store(ctx), `reviews/${job.id}.json`);
  if (stored) {
    try { review = JSON.parse(stored.data.toString("utf8")); } catch { review = { ok: false, message: "The review file could not be read." }; }
  } else if (force || !job.checked_at || Date.now() - Date.parse(job.checked_at) >= CHECK_EVERY_MS) {
    job.checked_at = new Date().toISOString();
    try { review = await fetchReview(ctx, job); }
    catch (e: any) { ctx.log.warn("contract_status failed", { id: job.id, error: String(e?.message ?? e) }); }
  }
  const s = statusOf(job, review);
  const ok = review && review.ok !== false;
  if (ok) {
    const d0 = emptyDecisions();
    const shown = applyDecisions(review, d0, (await schemaVersion(ctx, job.schema_version)).sections);
    const flagsOpen = openFlags(review, d0).length;
    const sectionsOpen = shown.filter((s) => s.open).length;
    Object.assign(job, { finished_at: review.finished_at ?? new Date().toISOString(),
      sections: shown.filter((s) => s.rows.some((r) => r.fields.some((f) => !f.empty))).length, doc_type: review.doc_type || undefined,
      held: review.held ?? 0, open: sectionsOpen + flagsOpen, open_sections: sectionsOpen, open_pages: flagsOpen,
      // Why it was held as read, before any person: for Metrics.
      held_why: [...new Set([
        ...shown.filter((s) => s.open).flatMap((s) => s.liveChecks.filter((c) => !c.ok).map((c) => c.label)),
        ...(flagsOpen ? ["A page that may hold terms no section read"] : []),
      ])] });
    if (before.status === "processing" || before.status === "stalled") {
      const had = new Set(job.run_saved_tables ?? []);
      const fresh = (review.ocr_files?.tables ?? []).filter((t: any) => !had.has(Number(t.n))).length;
      if (fresh) {
        job.merlin_pages = (job.merlin_pages ?? 0) + fresh;
        await addUsage(kv, fresh).catch(() => undefined);
      }
    }
  }
  Object.assign(job, s);
  return saveJob(kv, before, job);
}
