import { defineFunction } from "@trayai/helix-sdk";
import { APP_USERS, policyOr503, userOf } from "../lib/access";
import { POLICY_HISTORY_KEY, ROLES_MANAGED_IN_HELIX, can, roleOf, rolesOf, settingsAdmins, type HistoryEntry } from "../lib/policy";

export const access = APP_USERS;

// The approval policy in force, its history, and what the signed-in person may do with it.
// Anyone holding a role may read it; only admins may change it (policy.post.ts). Who holds which
// role is on the Helix project's Access Control tab (members.get.ts lists them).
export default defineFunction(async (ctx) => {
  const user = userOf(ctx);
  const e = await policyOr503(ctx);
  // The history is a convenience copy; if it cannot be read the page still opens.
  let history: HistoryEntry[] = [];
  try { history = ((await ctx.kv().getItem(POLICY_HISTORY_KEY)) as HistoryEntry[] | null) ?? []; }
  catch (e: any) { ctx.log.warn("Admin history could not be read", { error: String(e?.message ?? e) }); }
  const roles = rolesOf(ctx);
  const admin = can(e, user, "admin", ctx.config, roles);
  return {
    ok: e.ok,
    problem: e.problem,
    source: e.source,
    version: e.version,
    policy: e.policy,
    saved_by: e.record?.saved_by ?? "",
    saved_at: e.record?.saved_at ?? "",
    history: admin ? history.slice().reverse() : [],
    settings_admins: admin ? settingsAdmins(ctx.config) : [],
    you: { id: user, roles, role: settingsAdmins(ctx.config).includes(user) ? "admin" : roleOf(roles), settings_admin: settingsAdmins(ctx.config).includes(user), can_edit: admin },
    roles_note: ROLES_MANAGED_IN_HELIX,
    console_url: `https://app.helix.tray.ai/workspaces/${(ctx.config as any)?.workspaceId ?? ""}/projects/${(ctx.config as any)?.helixProjectId ?? ""}/access-control`,
  };
});
