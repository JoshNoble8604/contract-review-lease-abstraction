import { defineFunction } from "@trayai/helix-sdk";
import { APP_USERS, requireCan } from "../lib/access";
import { INDEX_KEY, readJobs } from "../lib/jobs";

/** Only people holding one of the app's Helix roles (APP_USERS in lib/access.ts). */
export const access = APP_USERS;

// The contracts reviewed so far, newest first.
export default defineFunction(async (ctx) => {
  await requireCan(ctx, "view");
  const kv = ctx.kv();
  const ids = ((await kv.getItem(INDEX_KEY)) as string[] | null) ?? [];
  const { jobs, unread } = await readJobs(kv, ids.slice(0, 200));
  if (unread) ctx.log.warn("Some contracts could not be read", { unread });
  return { jobs, unread };
});
