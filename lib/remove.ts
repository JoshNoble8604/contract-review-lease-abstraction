import { callContractsApi } from "./trayapi";
import { jobKey, removeFromIndex, trayJobId, type Job } from "./jobs";
import { store } from "./store";

// Delete a contract everywhere: its PDF and parts, every review and decision on it, its JSON, its place in
// the queue, and the result links CON-P left in Tray storage. Used by the Delete action and by
// the retention rule. A failure to clear Tray is logged, not fatal: the app's copy is gone.
export async function deleteJob(ctx: any, job: Job, by: string, why: string): Promise<void> {
  const kv = ctx.kv();
  const files = ctx.files();
  const app = store(ctx);
  await files.deleteMany(`contracts/${job.id}`).catch(() => undefined);
  const attempts = Math.max(1, job.attempt ?? 1);
  for (const kind of ["reviews", "decisions"]) {
    await app.delete(`${kind}/${job.id}.json`).catch(() => undefined);
    for (let a = 1; a < attempts; a++) await app.delete(`${kind}/${job.id}.attempt-${a}.json`).catch(() => undefined);
  }
  await app.delete(`abstracts/${job.id}.json`).catch(() => undefined);
  const runs = Array.from({ length: attempts }, (_, i) => trayJobId({ id: job.id, attempt: i + 1 }));
  try { await callContractsApi(ctx, { action: "contract_forget", job_ids: runs }, 30_000); }
  catch (e: any) { ctx.log.warn("Tray results not forgotten", { id: job.id, error: String(e?.message ?? e) }); }
  await kv.removeItem(jobKey(job.id));
  await removeFromIndex(kv, job.id);
  ctx.log.info("Contract deleted", { id: job.id, by, why });
}

/** When a decided contract falls due for deletion under a retention period, or null. */
export function dueAt(job: Job, retentionDays: number): number | null {
  if (!retentionDays || !job.decided || !job.decided_at) return null;
  const from = Date.parse(job.decided_at);
  return isNaN(from) ? null : from + retentionDays * 86_400_000;
}
