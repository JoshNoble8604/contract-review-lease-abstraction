import { defineFunction } from "@trayai/helix-sdk";
import { APP_USERS, requireCan } from "../lib/access";
import { INDEX_KEY, readJobs } from "../lib/jobs";
import { alertsFor, merlinMonthly, usageKey } from "../lib/alerts";

/** Only people holding one of the app's Helix roles (APP_USERS in lib/access.ts). */
export const access = APP_USERS;

// What needs attention now: failed or stalled contracts, and Merlin IDP pages against the monthly
// allowance. Shown as a banner in the app; the scheduled collector logs the same alerts once each.
export default defineFunction(async (ctx) => {
  await requireCan(ctx, "view");
  const kv = ctx.kv();
  const ids = ((await kv.getItem(INDEX_KEY)) as string[] | null) ?? [];
  const { jobs } = await readJobs(kv, ids);
  const used = Number(await kv.getItem(usageKey())) || 0;
  const limit = merlinMonthly(ctx.config);
  return { alerts: alertsFor(jobs, used, limit), merlin: { month: usageKey().slice(7), used, limit } };
});
