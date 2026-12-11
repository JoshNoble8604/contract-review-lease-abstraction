import { defineFunction } from "@trayai/helix-sdk";
import { APP_USERS, requireCan } from "../lib/access";
import { roleOf, rolesOf, settingsAdmins } from "../lib/policy";
import { REJECT_REASONS, mayResolve } from "../lib/rejections";
import { readRejections } from "../lib/rejectionStore";

/** Only people holding one of the app's Helix roles (APP_USERS in lib/access.ts). */
export const access = APP_USERS;

// Every rejection, newest first, with the reasons and who handles each, for the queue, the
// contract page, Metrics (counts and the download) and the Approval policy page (owners).
export default defineFunction(async (ctx) => {
  const { user, policy } = await requireCan(ctx, "view");
  const role = settingsAdmins(ctx.config).includes(user) ? "admin" : roleOf(rolesOf(ctx));
  const list = await readRejections(ctx.kv());
  return {
    rejections: list.map((r) => ({ ...r, you_resolve: r.status === "open" && mayResolve(r, user, role) })),
    reasons: REJECT_REASONS,
    owners: policy.policy.reject_owners ?? {},
    names: policy.policy.names ?? {},
  };
});
