import { defineFunction } from "@trayai/helix-sdk";
import { policyOr503, userOf } from "../lib/access";
import { can, roleOf, settingsAdmins, type Action } from "../lib/policy";

// Who is signed in, as the platform says, and what the admin controls let them do. The screens
// use this only to hide buttons; every function checks again for itself.
export default defineFunction(async (ctx) => {
  const user = userOf(ctx);
  const policy = await policyOr503(ctx);
  const actions: Action[] = ["view", "review", "approve", "delete", "admin"];
  return {
    user_id: user,
    role: roleOf(policy.policy, user),
    settings_admin: settingsAdmins(ctx.config).includes(user),
    can: Object.fromEntries(actions.map((a) => [a, can(policy, user, a, ctx.config)])) as Record<Action, boolean>,
    second_person: policy.policy.second_person,
    policy_ok: policy.ok,
    policy_problem: policy.problem,
  };
});
