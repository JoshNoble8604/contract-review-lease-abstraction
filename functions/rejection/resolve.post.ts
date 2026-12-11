import { defineFunction } from "@trayai/helix-sdk";
import { z } from "zod";
import { APP_USERS, requireCan } from "../../lib/access";
import { audit, refuse } from "../../lib/events";
import { jobKey, saveJob, type Job } from "../../lib/jobs";
import { roleOf, rolesOf, settingsAdmins } from "../../lib/policy";
import { MIN_NOTE, mayResolve, reasonOf } from "../../lib/rejections";
import { putRejection, readRejections, rejectionPath } from "../../lib/rejectionStore";
import { store } from "../../lib/store";

/** Only people holding one of the app's Helix roles (APP_USERS in lib/access.ts). */
export const access = APP_USERS;

// Close a rejection with what was done (the signed copy arrived and was uploaded, it was filed
// elsewhere, legal decided). Only the person who handles that reason, or an admin. The contract
// stays rejected: a new copy is a new upload, and reopening is a separate decision.
export const input = z.object({
  id: z.string().regex(/^[\w-]{6,90}$/),
  resolution: z.string().max(1000),
});

export default defineFunction<typeof input>(async (ctx) => {
  const { user, policy } = await requireCan(ctx, "approve");
  const no = (status: number, message: string) => refuse(ctx, { by: user, action: "rejection.resolve", target: ctx.input.id }, status, message);
  const kv = ctx.kv();
  const r = (await readRejections(kv)).find((x) => x.id === ctx.input.id);
  if (!r) ctx.error(404, "No rejection with that id.");
  if (r!.status !== "open") await no(409, `This rejection is already ${r!.status}.`);
  const role = settingsAdmins(ctx.config).includes(user) ? "admin" : roleOf(rolesOf(ctx));
  if (!mayResolve(r!, user, role)) await no(403, `This rejection is handled by ${r!.owner ? policy.policy.names?.[r!.owner] || "someone else" : `an ${r!.owner_role}`}.`);
  const resolution = ctx.input.resolution.trim();
  if (resolution.length < MIN_NOTE) await no(400, `Say what was done (at least ${MIN_NOTE} characters).`);
  const done = { ...r!, status: "resolved" as const, resolved_by: user, resolved_at: new Date().toISOString(), resolution };
  await putRejection(kv, done);
  try { await store(ctx).put(rejectionPath(done.id), JSON.stringify(done), { contentType: "application/json" }); }
  catch (e: any) { ctx.log.error("Rejection file not updated", { id: done.id, error: String(e?.message ?? e) }); }
  const job = (await kv.getItem(jobKey(r!.job_id))) as Job | null;
  if (job?.rejection?.id === done.id) {
    const before = structuredClone(job);
    job.rejection = { ...job.rejection, status: "resolved" };
    await saveJob(kv, before, job);
  }
  await audit(ctx, { by: user, action: "rejection.resolve", target: r!.job_id, detail: `${reasonOf(r!.code).label} · ${resolution}` });
  ctx.log.info("Rejection resolved", { id: done.id, reason: done.code });
  return { ok: true, rejection: done };
});
