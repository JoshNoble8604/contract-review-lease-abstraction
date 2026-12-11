import { defineFunction } from "@trayai/helix-sdk";
import { audit, refuse } from "../lib/events";
import { z } from "zod";
import { APP_USERS, requireCan } from "../lib/access";
import {
  MAX_RETENTION_DAYS, POLICY_HISTORY_KEY, POLICY_KEY, changesBetween, normalise, refuseSave, settingsAdmins,
  type HistoryEntry, type PolicyRecord,
} from "../lib/policy";
import { store } from "../lib/store";
import { REJECT_CODES } from "../lib/rejections";
import { helixRoster } from "../lib/helixRoster";

export const access = APP_USERS;

// Save a new version of the approval policy. Admins only. Each version is also written once to
// policy/v<n>.json and never edited. Attributed to the signed-in Tray user. Roles are not here:
// they are given on the Helix project's Access Control tab. A rejection reason is only given to
// someone who holds Approver or Admin there (or a settings admin); anyone else goes back to the role.

const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
export const input = z.object({
  policy: z.object({
    second_person: z.boolean(),
    retention_days: z.number().int().min(0).max(MAX_RETENTION_DAYS),
    names: z.record(z.string(), z.string().max(80)).default({}),
    reject_owners: z.record(z.enum(REJECT_CODES), id).optional(),
  }),
  /** The version the admin was looking at; refused if someone saved since. */
  expect_version: z.number().int().min(0),
  note: z.string().max(200).default(""),
});

export default defineFunction<typeof input>(async (ctx) => {
  const { user, policy: current } = await requireCan(ctx, "admin");
  const no = (status: number, message: string) => refuse(ctx, { by: user, action: "policy.save", target: "policy" }, status, message);
  if (current.version !== ctx.input.expect_version) {
    await no(409, `Someone saved a new version (${current.version}) since you opened this page. Reload to see it.`);
  }
  // Who may handle a rejection, from Helix; if Helix can't be read, the owners are kept as sent
  // (resolving a rejection still needs Approver or Admin at the time).
  const roster = await helixRoster(ctx as any);
  const handlers = roster.ok
    ? new Set([...roster.members.filter((m) => m.roles.includes("approver") || m.roles.includes("admin")).map((m) => m.id), ...settingsAdmins(ctx.config)])
    : null;
  if (!roster.ok) ctx.log.warn("Helix roles not read; rejection owners kept as sent", { message: roster.message });
  const names = { ...ctx.input.policy.names, ...Object.fromEntries(roster.members.filter((m) => m.name).map((m) => [m.id, m.name])) };
  const draft = normalise({ ...ctx.input.policy, names }, handlers);
  const why = refuseSave(draft);
  if (why) await no(400, why);
  const changes = changesBetween(current.policy, draft);
  if (!changes.length && current.source === "saved" && current.ok) await no(400, "Nothing has changed.");
  const record: PolicyRecord = { version: current.version + 1, policy: draft, saved_by: user, saved_at: new Date().toISOString(), note: ctx.input.note, changes };
  const kv = ctx.kv();
  // The KV record is what is enforced, so it is written first; a failure here saves nothing.
  try { await kv.setItem(POLICY_KEY, record); }
  catch (e: any) { ctx.log.error("Approval policy not saved", { error: String(e?.message ?? e) }); ctx.error(503, "The policy could not be saved just now. Nothing changed; try again."); }
  // Two admins saving at once: KV has no compare-and-set, so read it back and tell the loser.
  const back = (await kv.getItem(POLICY_KEY).catch(() => null)) as PolicyRecord | null;
  if (!back || back.saved_at !== record.saved_at || back.saved_by !== record.saved_by) {
    ctx.log.warn("Admin controls save overtaken", { version: record.version, by: user });
    await no(409, "Someone else saved the policy at the same moment. Reload to see what is in force, then make your change again.");
  }
  // The copies below are the record of what was saved; a failure is logged, not fatal, because
  // the controls themselves are already in force.
  try { await store(ctx).put(`policy/v${record.version}.json`, JSON.stringify(record), { contentType: "application/json" }); }
  catch (e: any) { ctx.log.error("Admin controls version file not written", { version: record.version, error: String(e?.message ?? e) }); }
  try {
    const history = ((await kv.getItem(POLICY_HISTORY_KEY)) as HistoryEntry[] | null) ?? [];
    const { policy: _p, ...entry } = record;
    history.push(current.ok ? entry : { ...entry, changes: ["restarted after a failed check", ...changes] });
    await kv.setItem(POLICY_HISTORY_KEY, history.slice(-200));
  } catch (e: any) { ctx.log.error("Admin history not updated", { version: record.version, error: String(e?.message ?? e) }); }
  ctx.log.info("Admin controls saved", { version: record.version, by: user, changes });
  await audit(ctx, { by: user, action: "policy.save", target: "policy", detail: `version ${record.version}: ${changes.join("; ")}` });
  return { ok: true, message: `Saved as version ${record.version}.`, version: record.version };
});
