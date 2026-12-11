import { defineFunction } from "@trayai/helix-sdk";
import { APP_USERS, userOf } from "../lib/access";

export const access = APP_USERS;

// The signed-in person's app preferences (for now: whether the guided tour opens on its own),
// kept per user in the project's key-value store so they follow the person to any browser.
export default defineFunction(async (ctx) => {
  const who = userOf(ctx);
  if (!who) return { ok: false, prefs: {} };
  const prefs = ((await ctx.kv().getItem(`prefs:${who}`)) as Record<string, unknown> | null) ?? {};
  return { ok: true, prefs };
});
