import { defineFunction } from "@trayai/helix-sdk";
import { z } from "zod";
import { APP_USERS, requireCan } from "../lib/access";
import { audit, refuse } from "../lib/events";
import { ID_RE, StoreBusy, jobKey, readFile, type Job } from "../lib/jobs";
import { applyDecisions, emptyDecisions } from "../lib/abstract";
import { CHECKS_KEY, checkPath, labelsOf, summarise, type Check, type CheckSummary } from "../lib/checks";
import { edit } from "../lib/editInput";
import { SECTION_ID_RE } from "../lib/schema";
import { schemaVersion } from "../lib/schemaStore";
import { store } from "../lib/store";

/** Only people holding one of the app's Helix roles (APP_USERS in lib/access.ts). */
export const access = APP_USERS;

// Save a person's check of a read (the To check tab, "Check the read"). The person sends what the
// pages say, as edits to the read; the labels are worked out here against the read itself, never
// taken from the browser. Nothing about the contract changes: not its review, its decisions or
// whether it is approved.
export const input = z.object({
  id: z.string().regex(ID_RE),
  sections: z.record(z.string().regex(SECTION_ID_RE), edit).default({}),
});

export default defineFunction<typeof input>(async (ctx) => {
  const { user } = await requireCan(ctx, "review");
  const { id } = ctx.input;
  const no = (status: number, message: string) => refuse(ctx, { by: user, action: "check", target: id }, status, message);
  const kv = ctx.kv();
  const job = (await kv.getItem(jobKey(id))) as Job | null;
  if (!job) ctx.error(404, "No review with that id.");
  if (job!.status !== "ready") await no(409, "This contract has no finished read to check.");
  let rf: { data: Buffer } | null = null;
  try { rf = await readFile(store(ctx), `reviews/${id}.json`, { expected: true }); }
  catch (e) {
    if (!(e instanceof StoreBusy)) throw e;
    ctx.error(503, "The check was not saved: the file store is slow just now. Try again in a moment.");
  }
  const review = JSON.parse(rf!.data.toString("utf8"));
  const schema = await schemaVersion(ctx, job!.schema_version);
  const unknown = Object.keys(ctx.input.sections).filter((sid) => !schema.sections.some((s) => s.id === sid));
  if (unknown.length) await no(400, `This contract has no section ${unknown.join(", ")}.`);

  const shown = applyDecisions(review, { ...emptyDecisions(), sections: ctx.input.sections }, schema.sections);
  const { labels, read } = labelsOf(shown);
  const at = new Date().toISOString();
  const check: Check = { job_id: id, file_name: job!.file_name, checked_by: user, checked_at: at, labels, read };
  try { await store(ctx).put(checkPath(id, at), JSON.stringify(check), { contentType: "application/json" }); }
  catch (e: any) { ctx.log.error("Check not written", { id, error: String(e?.message ?? e) }); ctx.error(503, "The check was not saved just now. Try again."); }

  // The index for the queue and Metrics. KV has no compare-and-set: read back, and try once more
  // if another check landed at the same moment. The check's own file is the record either way.
  const sum = summarise(check);
  for (let i = 0; i < 2; i++) {
    const index = ((await kv.getItem(CHECKS_KEY).catch(() => null)) as Record<string, CheckSummary> | null) ?? {};
    index[id] = sum;
    await kv.setItem(CHECKS_KEY, index);
    const back = ((await kv.getItem(CHECKS_KEY).catch(() => null)) as Record<string, CheckSummary> | null) ?? {};
    if (back[id]?.checked_at === at) break;
  }
  await audit(ctx, { by: user, action: "check", target: id, detail: `${sum.right} of ${sum.fields} fields read right` });
  ctx.log.info("Read checked", { id, fields: sum.fields, right: sum.right });
  return { ok: true, check: sum };
});
