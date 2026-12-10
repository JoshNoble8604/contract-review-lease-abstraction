import { defineSchedule } from "@trayai/helix-sdk";
import { INDEX_KEY, jobKey, readJobs, saveJob, type Job } from "../../lib/jobs";
import { refreshJob } from "../../lib/collect";
import { loadPolicy } from "../../lib/access";
import { deleteJob, dueAt } from "../../lib/remove";
import { cleanUploads } from "../../lib/cleanup";
import { store } from "../../lib/store";
import { alertsFor, logNew, merlinMonthly, usageKey } from "../../lib/alerts";

// Every minute: collect the review of every contract still being read, whether or not anyone
// has the app open. Tray's file links expire after a few hours, so a review left uncollected
// overnight would otherwise be lost. Does nothing (and costs no Tray run) when nothing is reading.
//
// Once an hour it also applies the retention period set on Admin controls: an approved or
// rejected contract is deleted everywhere that many days after the decision. A broken policy
// record deletes nothing (fail closed).
const RETENTION_KEY = "retention_checked_at";
const RETENTION_EVERY_MS = 60 * 60_000;

export default defineSchedule({
  cron: "* * * * *",
  handler: async (ctx) => {
    const kv = ctx.kv();
    const ids = ((await kv.getItem(INDEX_KEY)) as string[] | null) ?? [];
    const { jobs, unread } = await readJobs(kv, ids);
    if (unread) ctx.log.warn("Some contracts could not be read this minute", { unread });
    const open = jobs.filter((j) => j.status === "processing" || j.status === "stalled");
    // One contract that cannot be collected must not hold up the rest; it is tried again next minute.
    for (const job of open) {
      try {
        const before = job.status;
        const after = await refreshJob(ctx as any, job);
        jobs[jobs.indexOf(job)] = after;
        if (after.status !== before) ctx.log.info("Contract status changed", { id: job.id, from: before, to: after.status });
      } catch (e: any) {
        ctx.log.error("Contract not collected", { id: job.id, error: String(e?.message ?? e) });
      }
    }

    // Alerts: each logged once as an error (helix logs --errors); the app shows them as a banner.
    try {
      const used = Number(await kv.getItem(usageKey())) || 0;
      await logNew(kv, ctx.log, alertsFor(jobs, used, merlinMonthly(ctx.config)));
    } catch (e: any) { ctx.log.warn("Alerts not checked", { error: String(e?.message ?? e) }); }

    const last = Date.parse(String((await kv.getItem(RETENTION_KEY)) ?? ""));
    if (!isNaN(last) && Date.now() - last < RETENTION_EVERY_MS) return;
    await kv.setItem(RETENTION_KEY, new Date().toISOString());
    try { await cleanUploads(ctx as any, store(ctx as any)); }
    catch (e: any) { ctx.log.warn("Stale uploads not removed", { error: String(e?.message ?? e) }); }
    let days = 0;
    try { const policy = await loadPolicy(ctx); days = policy.ok ? policy.policy.retention_days : 0; }
    catch { return; } // Unreadable controls delete nothing; the next hour tries again.
    if (!days) return;
    const now = Date.now();
    const due: Job[] = [];
    for (const job of jobs) {
      // A file decided before decisions were dated: its clock starts now, never earlier than the decision.
      if (job.decided && !job.decided_at) {
        const before = structuredClone(job);
        job.decided_at = new Date(now).toISOString();
        await saveJob(kv, before, job).catch(() => undefined);
        continue;
      }
      const t = dueAt(job, days);
      if (t !== null && t <= now) due.push(job);
    }
    // A few per run: each delete is a Tray call, and the run has 180 seconds. The rest go next hour.
    for (const job of due.slice(0, 20)) {
      try { await deleteJob(ctx, job, "retention", `${job.decided} more than ${days} days ago`); }
      catch (e: any) { ctx.log.error("Retention delete failed", { id: job.id, error: String(e?.message ?? e) }); }
    }
    if (due.length > 20) ctx.log.info("Retention: more contracts due", { remaining: due.length - 20 });
  },
});
