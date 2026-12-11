import { defineFunction } from "@trayai/helix-sdk";
import { z } from "zod";
import { APP_USERS, requireCan } from "../../lib/access";
import { schemaVersion } from "../../lib/schemaStore";

/** Only people holding one of the app's Helix roles (APP_USERS in lib/access.ts). */
export const access = APP_USERS;

// One saved version of the sections and fields (0: the built-in list), to look at or start a new
// version from.
export const input = z.object({ version: z.coerce.number().int().min(0).max(100000) });

export default defineFunction<typeof input>(async (ctx) => {
  await requireCan(ctx, "view");
  const rec = await schemaVersion(ctx, ctx.input.version);
  if (rec.version !== ctx.input.version) ctx.error(404, `Version ${ctx.input.version} is not kept.`);
  return rec;
});
