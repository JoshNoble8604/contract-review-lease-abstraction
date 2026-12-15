import { defineFunction } from "@trayai/helix-sdk";
import { z } from "zod";
import { APP_USERS, requireCan } from "../../../lib/access";
import { ID_RE, STORE_BUSY, StoreBusy, jobKey, readFile, type Job } from "../../../lib/jobs";
import { contractJsonPath } from "../../../lib/export";
import { store } from "../../../lib/store";

/** Only people holding one of the app's Helix roles (APP_USERS in lib/access.ts). */
export const access = APP_USERS;

// An approved contract's fields as JSON (lib/export.ts contractJson), for downstream systems.
// Saved when the contract is approved; a contract not approved (or reopened since) has none: 409.
export const input = z.object({ id: z.string().regex(ID_RE) });

export default defineFunction<typeof input>(async (ctx) => {
  await requireCan(ctx, "view");
  const job = (await ctx.kv().getItem(jobKey(ctx.input.id))) as Job | null;
  if (!job) ctx.error(404, "No contract with that id.");
  if (job!.decided !== "approved") ctx.error(409, "This contract is not approved, so it has no JSON yet.");
  if (!job!.json_saved) ctx.error(404, "This contract was approved before contracts kept a JSON copy. Reopen and approve it again to make one.");
  let got: { data: Buffer } | null = null;
  try { got = await readFile(store(ctx), contractJsonPath(job!.id), { expected: true }); }
  catch (e) {
    if (!(e instanceof StoreBusy)) throw e;
    ctx.log.warn("Contract JSON not read in time", { id: job!.id, error: e.message });
    ctx.error(503, STORE_BUSY);
  }
  return JSON.parse(got!.data.toString("utf8"));
});
