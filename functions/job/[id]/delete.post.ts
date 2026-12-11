import { defineFunction } from "@trayai/helix-sdk";
import { audit, refuse } from "../../../lib/events";
import { z } from "zod";
import { APP_USERS, requireCan } from "../../../lib/access";
import { ID_RE, jobKey, type Job } from "../../../lib/jobs";
import { deleteJob } from "../../../lib/remove";

/** Only people holding one of the app's Helix roles (APP_USERS in lib/access.ts). */
export const access = APP_USERS;

// Delete a contract, everywhere (lib/remove.ts). Permanent, admins only. The screen asks for a
// second click before calling this.
export const input = z.object({ id: z.string().regex(ID_RE), confirm: z.literal(true) });

export default defineFunction<typeof input>(async (ctx) => {
  const { user } = await requireCan(ctx, "delete");
  const no = (status: number, message: string) => refuse(ctx, { by: user, action: "delete", target: ctx.input.id }, status, message);
  const job = (await ctx.kv().getItem(jobKey(ctx.input.id))) as Job | null;
  if (!job) ctx.error(404, "No review with that id.");
  if (job!.status === "processing") await no(409, "This contract is being read now; delete it when the read finishes.");
  await deleteJob(ctx, job!, user, "deleted by an admin");
  await audit(ctx, { by: user, action: "delete", target: job!.id, detail: job!.file_name });
  return { ok: true };
});
