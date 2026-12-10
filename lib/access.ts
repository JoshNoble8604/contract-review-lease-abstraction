import { POLICY_KEY, REFUSED, can, effective, type Action, type Effective } from "./policy";
import { audit } from "./events";

// Every function that reads or changes a contract asks here first. The decision is made on the
// server from the signed-in Tray user and the stored policy, never from anything the browser says.

export const userOf = (ctx: any): string => String(ctx.userId ?? ctx.identity?.user?.id ?? "");

/** The store could not be read (twice). Not the same as a policy that fails its check: nothing is
 *  known, so callers refuse with "try again" rather than reporting the controls as broken. */
export class PolicyUnreadable extends Error {}

export async function loadPolicy(ctx: any): Promise<Effective> {
  let last: unknown;
  for (let i = 0; i < 2; i++) {
    try { return effective(await ctx.kv().getItem(POLICY_KEY), ctx.config); }
    catch (e) { last = e; if (i === 0) await new Promise((r) => setTimeout(r, 300)); }
  }
  ctx.log.error("Admin controls could not be read", { error: String((last as any)?.message ?? last) });
  throw new PolicyUnreadable("The admin controls could not be read just now. Try again in a moment.");
}

/** Like loadPolicy, but a store failure becomes a 503 for the caller. */
export async function policyOr503(ctx: any): Promise<Effective> {
  try { return await loadPolicy(ctx); }
  catch (e) { if (e instanceof PolicyUnreadable) ctx.error(503, e.message); throw e; }
}

/** The signed-in user, if they may do this; otherwise a 403 with the reason (503 if unknown). */
export async function requireCan(ctx: any, action: Action): Promise<{ user: string; policy: Effective }> {
  const user = userOf(ctx);
  const policy = await policyOr503(ctx);
  if (!can(policy, user, action, ctx.config)) {
    ctx.log.warn("Refused", { action, user, policy_ok: policy.ok });
    await audit(ctx, { by: user || "signed out", action: "refused", target: String(ctx.path ?? ""), ok: false, detail: `needs ${action}` });
    ctx.error(403, policy.ok ? REFUSED[action] : `The admin controls failed their check (${policy.problem}); an admin named in the project settings must save them again.`);
  }
  return { user, policy };
}
