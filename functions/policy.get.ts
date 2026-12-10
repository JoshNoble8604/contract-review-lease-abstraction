import { defineFunction } from "@trayai/helix-sdk";
import { policyOr503, userOf } from "../lib/access";
import { POLICY_HISTORY_KEY, can, roleOf, settingsAdmins, type HistoryEntry } from "../lib/policy";

// The admin controls in force, their history, and what the signed-in person may do with them.
// Anyone signed in may read them (someone not listed needs to see their own user id to ask for
// access); only admins may change them (policy.post.ts).
export default defineFunction(async (ctx) => {
  const user = userOf(ctx);
  const e = await policyOr503(ctx);
  // The history is a convenience copy; if it cannot be read the page still opens.
  let history: HistoryEntry[] = [];
  try { history = ((await ctx.kv().getItem(POLICY_HISTORY_KEY)) as HistoryEntry[] | null) ?? []; }
  catch (e: any) { ctx.log.warn("Admin history could not be read", { error: String(e?.message ?? e) }); }
  const admin = can(e, user, "admin", ctx.config);
  return {
    ok: e.ok,
    problem: e.problem,
    source: e.source,
    version: e.version,
    // Someone not on the list sees the rules but not who is on it.
    policy: can(e, user, "view", ctx.config) ? e.policy : { ...e.policy, admins: [], approvers: [], reviewers: e.policy.reviewers === "*" ? "*" : [], names: {} },
    saved_by: e.record?.saved_by ?? "",
    saved_at: e.record?.saved_at ?? "",
    history: admin ? history.slice().reverse() : [],
    settings_admins: admin ? settingsAdmins(ctx.config) : [],
    you: { id: user, role: roleOf(e.policy, user), settings_admin: settingsAdmins(ctx.config).includes(user), can_edit: admin },
  };
});
