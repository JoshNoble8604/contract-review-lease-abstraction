import { defineFunction } from "@trayai/helix-sdk";
import { z } from "zod";
import { requireCan, userOf } from "../lib/access";
import { grantAccess, readAccess, revokeAccess } from "../lib/appAccess";

// Give or take away the right to open the app. Admins only, and never your own access.
const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
export const input = z.object({ grant: z.array(id).max(200).default([]), revoke: z.array(id).max(50).default([]) });

export default defineFunction<typeof input>(async (ctx) => {
  const { user } = await requireCan(ctx, "admin");
  if (ctx.input.revoke.includes(userOf(ctx))) ctx.error(400, "You cannot take away your own access to the app.");
  try {
    if (ctx.input.grant.length) await grantAccess(ctx, [...new Set(ctx.input.grant)]);
    for (const r of ctx.input.revoke) await revokeAccess(ctx, r);
  } catch (e: any) {
    ctx.log.error("App access not changed", { by: user, error: String(e?.message ?? e) });
    ctx.error(502, String(e?.message ?? e));
  }
  ctx.log.info("App access changed", { by: user, granted: ctx.input.grant, revoked: ctx.input.revoke });
  return readAccess(ctx);
});
