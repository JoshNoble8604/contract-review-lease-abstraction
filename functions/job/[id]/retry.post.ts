import { defineFunction } from "@trayai/helix-sdk";
import { audit, refuse } from "../../../lib/events";
import { z } from "zod";
import { APP_USERS, requireCan } from "../../../lib/access";
import { ID_RE, getFile, jobKey, saveJob, type Job } from "../../../lib/jobs";
import { startRun } from "../../../lib/run";
import { store } from "../../../lib/store";

/** Only people holding one of the app's Helix roles (APP_USERS in lib/access.ts). */
export const access = APP_USERS;

// Read a contract again, from the parts already kept: for a run that failed or stalled, or a
// finished one a reviewer wants read afresh. The previous review and any decisions on it are set
// aside (kept as reviews/<id>.attempt-<n>.json and decisions/<id>.attempt-<n>.json), not deleted.
// The pages' saved readings are reused (no OCR pages spent) unless fresh_ocr asks for a new read.
export const input = z.object({ id: z.string().regex(ID_RE), fresh_ocr: z.boolean().optional() });

export default defineFunction<typeof input>(async (ctx) => {
  const { user } = await requireCan(ctx, "review");
  const no = (status: number, message: string) => refuse(ctx, { by: user, action: "retry", target: ctx.input.id }, status, message);
  const kv = ctx.kv();
  const files = store(ctx);
  const job = (await kv.getItem(jobKey(ctx.input.id))) as Job | null;
  if (!job) ctx.error(404, "No review with that id.");
  if (job!.status === "processing") await no(409, "This contract is being read now.");
  if (job!.decided === "approved") await no(409, "This contract is approved. Reopen it before reading it again.");
  // Reading a rejected file again sets the rejection aside, which is the approver's call.
  if (job!.decided) await requireCan(ctx, "approve");
  const attempt = job!.attempt ?? 1;
  for (const kind of ["reviews", "decisions"]) {
    const old = await getFile(files, `${kind}/${job!.id}.json`);
    if (old) {
      await files.put(`${kind}/${job!.id}.attempt-${attempt}.json`, old.data, { contentType: "application/json" });
      await files.delete(`${kind}/${job!.id}.json`).catch(() => undefined);
    }
  }
  let before = structuredClone(job!);
  Object.assign(job!, { status: "processing", message: "", finished_at: null, sections: 0, held: 0, open: undefined,
    open_sections: undefined, doc_type: undefined, open_pages: undefined, decided: null, json_saved: undefined, attempt: attempt + 1, started_at: new Date().toISOString() });
  await saveJob(kv, before, job!);
  before = structuredClone(job!);
  try {
    await startRun(ctx, job!, { freshOcr: ctx.input.fresh_ocr === true });
  } catch (e: any) {
    Object.assign(job!, { status: "failed", message: `The review could not be started: ${String(e?.message ?? e).slice(0, 300)}` });
    await saveJob(kv, before, job!);
    ctx.error(502, job!.message);
  }
  await saveJob(kv, before, job!);
  await audit(ctx, { by: user, action: "retry", target: job!.id, detail: `${job!.file_name}, attempt ${attempt + 1}${ctx.input.fresh_ocr ? ", fresh OCR" : ""}` });
  ctx.log.info("Review restarted", { id: job!.id, attempt: attempt + 1, saved_readings: ctx.input.fresh_ocr ? 0 : (job!.ocr?.parts.length ?? 0) });
  return job;
});
