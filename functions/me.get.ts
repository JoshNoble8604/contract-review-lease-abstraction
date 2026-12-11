import { defineFunction } from "@trayai/helix-sdk";
import { policyOr503, userOf } from "../lib/access";
import { can, roleOf, rolesOf, settingsAdmins, type Action } from "../lib/policy";

// Who is signed in, as the platform says, the Helix roles they hold on this app, and what those
// let them do. Open to anyone who can open the app (no `access` rule), so the app can tell
// someone without a role how to get one instead of failing on every other route. The screens use
// this only to hide buttons; every function checks again for itself.
export default defineFunction(async (ctx) => {
  const user = userOf(ctx);
  const roles = rolesOf(ctx);
  const settings_admin = settingsAdmins(ctx.config).includes(user);
  const policy = await policyOr503(ctx);
  const actions: Action[] = ["view", "review", "approve", "fields", "delete", "admin"];
  return {
    user_id: user,
    name: String((ctx as any).identity?.user?.name ?? ""),
    roles,
    role: settings_admin ? "admin" : roleOf(roles),
    settings_admin,
    can: Object.fromEntries(actions.map((a) => [a, can(policy, user, a, ctx.config, roles)])) as Record<Action, boolean>,
    second_person: policy.policy.second_person,
    policy_ok: policy.ok,
    policy_problem: policy.problem,
  };
});
