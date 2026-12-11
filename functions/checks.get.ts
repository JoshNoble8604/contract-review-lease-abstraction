import { defineFunction } from "@trayai/helix-sdk";
import { APP_USERS, requireCan } from "../lib/access";
import { CHECKS_KEY, type CheckSummary } from "../lib/checks";

/** Only people holding one of the app's Helix roles (APP_USERS in lib/access.ts). */
export const access = APP_USERS;

// The newest check of each contract's read, for the To check tab and Metrics.
export default defineFunction(async (ctx) => {
  await requireCan(ctx, "view");
  const index = ((await ctx.kv().getItem(CHECKS_KEY)) as Record<string, CheckSummary> | null) ?? {};
  return { checks: Object.values(index) };
});
