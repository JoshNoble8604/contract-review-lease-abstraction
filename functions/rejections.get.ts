import { defineFunction } from "@trayai/helix-sdk";
import { requireCan } from "../lib/access";
import { roleOf, settingsAdmins } from "../lib/policy";
import { REJECT_REASONS, mayResolve } from "../lib/rejections";
import { readRejections } from "../lib/rejectionStore";

// Every rejection, newest first, with the reasons and who handles each, for the queue, the
// contract page, Metrics (counts and the download) and the Approval policy page (owners).
export default defineFunction(async (ctx) => {
  const { user, policy } = await requireCan(ctx, "view");
  const role = settingsAdmins(ctx.config).includes(user) ? "admin" : roleOf(policy.policy, user);
  const list = await readRejections(ctx.kv());
  return {
    rejections: list.map((r) => ({ ...r, you_resolve: r.status === "open" && mayResolve(r, user, role) })),
    reasons: REJECT_REASONS,
    owners: policy.policy.reject_owners ?? {},
    names: policy.policy.names ?? {},
  };
});
