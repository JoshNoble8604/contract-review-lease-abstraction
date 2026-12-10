import { defineFunction } from "@trayai/helix-sdk";
import { z } from "zod";
import { requireCan } from "../../../lib/access";
import { ID_RE, jobKey, type Job } from "../../../lib/jobs";
import { deleteJob } from "../../../lib/remove";

// Delete a contract, everywhere (lib/remove.ts). Permanent, admins only. The screen asks for a
// second click before calling this.
export const input = z.object({ id: z.string().regex(ID_RE), confirm: z.literal(true) });

export default defineFunction<typeof input>(async (ctx) => {
  const { user } = await requireCan(ctx, "delete");
  const job = (await ctx.kv().getItem(jobKey(ctx.input.id))) as Job | null;
  if (!job) ctx.error(404, "No review with that id.");
  if (job!.status === "processing") ctx.error(409, "This contract is being read now; delete it when the read finishes.");
  await deleteJob(ctx, job!, user, "deleted by an admin");
  return { ok: true };
});
