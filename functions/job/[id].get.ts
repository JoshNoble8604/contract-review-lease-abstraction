import { defineFunction } from "@trayai/helix-sdk";
import { z } from "zod";
import { APP_USERS, requireCan } from "../../lib/access";
import { ID_RE, STORE_BUSY, StoreBusy, hasDecisions, jobKey, readFile, type Job } from "../../lib/jobs";
import { refreshJob } from "../../lib/collect";
import { emptyDecisions, type Decisions } from "../../lib/abstract";
import { store } from "../../lib/store";
import { schemaVersion } from "../../lib/schemaStore";

/** Only people holding one of the app's Helix roles (APP_USERS in lib/access.ts). */
export const access = APP_USERS;

// One job, as the app holds it, and once it is ready, the review (without its page words, which
// job/<id>/words serves in slices) and the decisions on it. Results are collected from Tray by the
// scheduled collector; this asks Tray itself only if the collector has not checked lately.
export const input = z.object({ id: z.string().regex(ID_RE) });

export default defineFunction<typeof input>(async (ctx) => {
  await requireCan(ctx, "view");
  const kv = ctx.kv();
  let job = (await kv.getItem(jobKey(ctx.input.id))) as Job | null;
  if (!job) ctx.error(404, "No review with that id.");
  job = await refreshJob(ctx as any, job!);
  let review: any = null;
  let decisions: Decisions = emptyDecisions();
  if (job.status === "ready") {
    // A ready contract always has a review; one that cannot be read is "try again" (503), never
    // an empty contract. Decisions are expected once anyone has saved.
    try {
      const rf = await readFile(store(ctx), `reviews/${job.id}.json`, { expected: true });
      review = JSON.parse(rf!.data.toString("utf8"));
      const df = await readFile(store(ctx), `decisions/${job.id}.json`, { expected: hasDecisions(job) });
      if (df) decisions = JSON.parse(df.data.toString("utf8"));
    } catch (e) {
      if (!(e instanceof StoreBusy)) throw e;
      ctx.log.warn("Contract not read in time", { id: job.id, error: e.message });
      ctx.error(503, STORE_BUSY);
    }
  }
  const out = review ? { ...review, words: undefined, has_words: !!review.words?.pages?.length } : null;
  // The sections and fields it was read with, which the screen shows and exports.
  const schema = await schemaVersion(ctx, job.schema_version);
  return { job, review: out, decisions, sections: schema.sections, schema_version: schema.version };
});
