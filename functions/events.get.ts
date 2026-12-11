import { defineFunction } from "@trayai/helix-sdk";
import { z } from "zod";
import { APP_USERS, requireCan } from "../lib/access";
import { recentEvents, verifyChain } from "../lib/events";

/** Only people holding one of the app's Helix roles (APP_USERS in lib/access.ts). */
export const access = APP_USERS;

// The audit log, newest first, for admins: every decision, refusal, upload, re-read, delete,
// check and settings save, and whether the events shown hang together.
export const input = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) });

export default defineFunction<typeof input>(async (ctx) => {
  await requireCan(ctx, "admin");
  const events = await recentEvents(ctx, ctx.input.days, 1000);
  return { events, chain: verifyChain(events) };
});
