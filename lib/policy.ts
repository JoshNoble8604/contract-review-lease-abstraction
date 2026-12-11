// Approval policy: the rules for approving contracts, how long decided contracts are kept, and who
// handles each rejection reason. Who may do what is NOT here: people are given a role on this app's
// Access Control tab in Helix (helix.config.ts `roles`), and the platform puts it on
// ctx.identity.user.roles. Admins named in the project settings (config "admins") may do everything
// once they hold any of the app's roles (the platform lets nobody without one in), and can always
// repair a policy that failed its check.
//
// The policy in force lives in KV under POLICY_KEY; every saved version is also written once to
// policy/v<n>.json and never edited. A policy record that does not read back as valid is not used:
// until an admin saves it again, only settings admins may change anything (fail closed).

/** The ladder roles, lowest first; fields_editor sits beside it (it only changes the Fields page). */
export type Role = "admin" | "approver" | "reviewer";
export type Action = "view" | "review" | "approve" | "fields" | "delete" | "admin";

/** Role ids declared in helix.config.ts. Keep in step with `roles` there. */
export const APP_ROLES = ["reviewer", "approver", "fields_editor", "admin"] as const;
export type AppRole = (typeof APP_ROLES)[number];

export type PolicyDoc = {
  /** The person who approves must not be one who saved corrections on the contract. */
  second_person: boolean;
  /** Approved and rejected contracts are deleted this many days after the decision; 0 keeps them. */
  retention_days: number;
  /** Display names for the people named below (rejection owners). */
  names: Record<string, string>;
  /** Who handles each rejection reason (reason code → user id); a reason not named goes to its role. */
  reject_owners?: Record<string, string>;
};

export type PolicyRecord = { version: number; policy: PolicyDoc; saved_by: string; saved_at: string; note: string; changes: string[] };
export type HistoryEntry = Omit<PolicyRecord, "policy">;

export const POLICY_KEY = "policy";
export const POLICY_HISTORY_KEY = "policy_history";
export const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const MAX_RETENTION_DAYS = 3650;

export const ROLE_NAME: Record<AppRole, string> = { reviewer: "Reviewer", approver: "Approver", fields_editor: "Fields editor", admin: "Admin" };
export const ROLE_TEXT: Record<AppRole, string> = {
  reviewer: "opens contracts, uploads, corrects and saves, reads a file again",
  approver: "everything a reviewer does, and approves, rejects, reopens and resolves rejections",
  fields_editor: "changes the sections and fields on the Fields page",
  admin: "everything, including deleting contracts and this approval policy",
};

/** Where people are given a role, shown wherever roles used to be edited. */
export const ROLES_MANAGED_IN_HELIX =
  "Roles are given on this app's Access Control tab in Helix: Reviewer, Approver, Fields editor or Admin. Someone with no role can't use the app. A change applies on their next request, with no redeploy.";

/** Admins named in the project settings. */
export function settingsAdmins(config: any): string[] {
  return String(config?.admins ?? "").split(",").map((s) => s.trim()).filter((s) => ID_RE.test(s));
}

/** The policy before anyone has saved one. */
export function defaultPolicy(): PolicyDoc {
  return { second_person: false, retention_days: 0, names: {} };
}

/** Why a stored policy cannot be used, or "" when it can. (Role lists from before 2026-12-11 are ignored.) */
export function problemWith(p: any): string {
  if (!p || typeof p !== "object") return "the record is missing or unreadable";
  if (typeof p.second_person !== "boolean") return "the second-person rule is not on or off";
  if (!Number.isInteger(p.retention_days) || p.retention_days < 0 || p.retention_days > MAX_RETENTION_DAYS) return "the retention period is not a whole number of days";
  if (!p.names || typeof p.names !== "object") return "the names are unreadable";
  if (p.reject_owners !== undefined && (!p.reject_owners || typeof p.reject_owners !== "object"
    || !Object.values(p.reject_owners).every((x) => typeof x === "string" && ID_RE.test(x)))) return "the rejection owners are not user ids";
  return "";
}

export type Effective = { policy: PolicyDoc; source: "saved" | "settings"; ok: boolean; problem: string; version: number; record: PolicyRecord | null };

/** The policy to enforce, from what KV holds. */
export function effective(stored: any, _config?: any): Effective {
  if (stored == null) return { policy: defaultPolicy(), source: "settings", ok: true, problem: "", version: 0, record: null };
  const problem = problemWith(stored?.policy) || (Number.isInteger(stored?.version) && stored.version > 0 ? "" : "the version number is unreadable");
  if (problem) {
    // Fail closed: nobody but the settings admins, who can repair it.
    return { policy: { second_person: true, retention_days: 0, names: {} }, source: "saved", ok: false, problem, version: Number(stored?.version) || 0, record: null };
  }
  const p = stored.policy;
  const policy: PolicyDoc = { second_person: p.second_person, retention_days: p.retention_days, names: p.names, ...(p.reject_owners ? { reject_owners: p.reject_owners } : {}) };
  return { policy, source: "saved", ok: true, problem: "", version: stored.version, record: stored };
}

/** The Helix roles the platform says the signed-in person holds (only this app's). */
export function rolesOf(ctx: any): AppRole[] {
  const r = ctx?.identity?.user?.roles;
  return Array.isArray(r) ? (APP_ROLES as readonly string[]).filter((x) => r.map(String).includes(x)) as AppRole[] : [];
}

/** The highest ladder role among the roles held ("" when none; a fields editor alone has none). */
export function roleOf(roles: readonly string[]): Role | "" {
  if (roles.includes("admin")) return "admin";
  if (roles.includes("approver")) return "approver";
  if (roles.includes("reviewer")) return "reviewer";
  return "";
}

const RANK: Record<Role, number> = { reviewer: 1, approver: 2, admin: 3 };
const NEEDS: Record<Exclude<Action, "view" | "fields">, Role> = { review: "reviewer", approve: "approver", delete: "admin", admin: "admin" };

/** May this person do this? Settings admins always may; otherwise their Helix roles decide, and a
 *  policy that failed its check stops everyone else (fail closed). */
export function can(e: Effective, user: string, action: Action, config: any, roles: readonly string[] = []): boolean {
  if (!user) return false;
  if (settingsAdmins(config).includes(user)) return true;
  if (!e.ok) return false;
  const held = (APP_ROLES as readonly string[]).filter((x) => roles.includes(x));
  if (action === "view") return held.length > 0;
  if (action === "fields") return held.includes("fields_editor") || held.includes("admin");
  const r = roleOf(held);
  return !!r && RANK[r] >= RANK[NEEDS[action]];
}

export const REFUSED: Record<Action, string> = {
  view: "You don't hold a role in this app. An admin gives you one on the app's Access Control tab in Helix.",
  review: "Only reviewers, approvers and admins may change contracts.",
  approve: "Only approvers and admins may approve, reject or reopen a contract.",
  fields: "Only fields editors and admins may change the sections and fields.",
  delete: "Only admins may delete contracts.",
  admin: "Only admins may change the approval policy.",
};

/** Why an admin may not save this draft, or "". */
export function refuseSave(draft: PolicyDoc): string {
  const p = problemWith(draft);
  return p ? `That policy cannot be saved: ${p}.` : "";
}

/** Tidy a draft. When `handlers` (people holding Approver or Admin) is known, a rejection reason
 *  given to anyone else goes back to its role; names are kept only for the owners. */
export function normalise(d: PolicyDoc, handlers?: ReadonlySet<string> | null): PolicyDoc {
  const reject_owners = Object.fromEntries(Object.entries(d.reject_owners ?? {}).filter(([, v]) => !handlers || handlers.has(v)));
  const owners = new Set(Object.values(reject_owners));
  const names = Object.fromEntries(Object.entries(d.names ?? {}).filter(([k, v]) => owners.has(k) && String(v).trim()).map(([k, v]) => [k, String(v).trim().slice(0, 80)]));
  return { second_person: !!d.second_person, retention_days: Math.trunc(d.retention_days), names,
    ...(Object.keys(reject_owners).length ? { reject_owners } : {}) };
}

/** What changed between two versions, in words for the history. */
export function changesBetween(a: PolicyDoc, b: PolicyDoc): string[] {
  const out: string[] = [];
  const name = (id: string) => b.names[id] || a.names[id] || `${id.slice(0, 8)}…`;
  if (a.second_person !== b.second_person) out.push(b.second_person ? "a second person must approve" : "second-person approval off");
  if (a.retention_days !== b.retention_days) out.push(b.retention_days ? `decided contracts deleted after ${b.retention_days} days` : "decided contracts kept until deleted");
  const ro = a.reject_owners ?? {}, rn = b.reject_owners ?? {};
  for (const code of new Set([...Object.keys(ro), ...Object.keys(rn)])) {
    if (ro[code] !== rn[code]) out.push(`"${code.replace(/_/g, " ")}" rejections go to ${rn[code] ? name(rn[code]) : "any of its role"}`);
  }
  return out;
}

/** People who saved corrections on a contract (a save that changed something). */
export function correctors(history: Array<{ action: string; by: string; summary: string }>): string[] {
  return [...new Set(history.filter((h) => h.action === "save" && h.summary !== "saved").map((h) => h.by))];
}
