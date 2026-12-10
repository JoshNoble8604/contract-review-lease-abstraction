// Admin controls: who may do what with contracts, and how long decided contracts are kept.
//
// The policy in force lives in KV under POLICY_KEY; every saved version is also written once to
// policy/v<n>.json and never edited. Admins named in the project settings (config "admins",
// comma-separated Tray user ids) may always open and repair the policy, so it can never lock
// everyone out. A policy record that does not read back as a valid policy is not used: until an
// admin saves it again, only settings admins may change anything (fail closed).

export type Role = "admin" | "approver" | "reviewer";
export type Action = "view" | "review" | "approve" | "delete" | "admin";

export type PolicyDoc = {
  admins: string[];
  approvers: string[];
  /** "*": anyone signed in to the app may open, upload and correct contracts. */
  reviewers: "*" | string[];
  /** The person who approves must not be one who saved corrections on the contract. */
  second_person: boolean;
  /** Approved and rejected contracts are deleted this many days after the decision; 0 keeps them. */
  retention_days: number;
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

export const ROLE_TEXT: Record<Role, string> = {
  reviewer: "Reviewer: opens contracts, uploads, corrects and saves, reads a file again",
  approver: "Approver: everything a reviewer does, and approves, rejects or reopens",
  admin: "Admin: everything, deletes contracts and changes these controls",
};

/** Admins named in the project settings. */
export function settingsAdmins(config: any): string[] {
  return String(config?.admins ?? "").split(",").map((s) => s.trim()).filter((s) => ID_RE.test(s));
}

/** The policy before anyone has saved one: only the settings admins, until they name who else may use it. */
export function defaultPolicy(config: any): PolicyDoc {
  return { admins: settingsAdmins(config), approvers: [], reviewers: [], second_person: false, retention_days: 0, names: {} };
}

/** Why a stored policy cannot be used, or "" when it can. */
export function problemWith(p: any): string {
  if (!p || typeof p !== "object") return "the record is missing or unreadable";
  const ids = (a: any) => Array.isArray(a) && a.every((x) => typeof x === "string" && ID_RE.test(x));
  if (!ids(p.admins)) return "the admin list is not a list of user ids";
  if (!p.admins.length) return "it names no admin";
  if (!ids(p.approvers)) return "the approver list is not a list of user ids";
  if (p.reviewers !== "*" && !ids(p.reviewers)) return "the reviewer list is not a list of user ids";
  if (typeof p.second_person !== "boolean") return "the second-person rule is not on or off";
  if (!Number.isInteger(p.retention_days) || p.retention_days < 0 || p.retention_days > MAX_RETENTION_DAYS) return "the retention period is not a whole number of days";
  if (!p.names || typeof p.names !== "object") return "the names are unreadable";
  if (p.reject_owners !== undefined && (!p.reject_owners || typeof p.reject_owners !== "object"
    || !Object.values(p.reject_owners).every((x) => typeof x === "string" && ID_RE.test(x)))) return "the rejection owners are not user ids";
  return "";
}

export type Effective = { policy: PolicyDoc; source: "saved" | "settings"; ok: boolean; problem: string; version: number; record: PolicyRecord | null };

/** The policy to enforce, from what KV holds. */
export function effective(stored: any, config: any): Effective {
  if (stored == null) return { policy: defaultPolicy(config), source: "settings", ok: true, problem: "", version: 0, record: null };
  const problem = problemWith(stored?.policy) || (Number.isInteger(stored?.version) && stored.version > 0 ? "" : "the version number is unreadable");
  if (problem) {
    // Fail closed: nobody but the settings admins, who can repair it.
    const closed: PolicyDoc = { admins: settingsAdmins(config), approvers: [], reviewers: [], second_person: true, retention_days: 0, names: {} };
    return { policy: closed, source: "saved", ok: false, problem, version: Number(stored?.version) || 0, record: null };
  }
  return { policy: stored.policy, source: "saved", ok: true, problem: "", version: stored.version, record: stored };
}

export function roleOf(p: PolicyDoc, user: string): Role | "" {
  if (!user) return "";
  if (p.admins.includes(user)) return "admin";
  if (p.approvers.includes(user)) return "approver";
  if (p.reviewers === "*" || p.reviewers.includes(user)) return "reviewer";
  return "";
}

const RANK: Record<Role, number> = { reviewer: 1, approver: 2, admin: 3 };
const NEEDS: Record<Action, Role> = { view: "reviewer", review: "reviewer", approve: "approver", delete: "admin", admin: "admin" };

export function can(e: Effective, user: string, action: Action, config: any): boolean {
  if (!user) return false;
  if (settingsAdmins(config).includes(user)) return true;
  const r = roleOf(e.policy, user);
  return !!r && RANK[r] >= RANK[NEEDS[action]];
}

export const REFUSED: Record<Action, string> = {
  view: "You are not on this app's list of people. Send your user id to an admin (it is shown on Admin controls).",
  review: "Only reviewers, approvers and admins may change contracts.",
  approve: "Only approvers and admins may approve, reject or reopen a contract.",
  delete: "Only admins may delete contracts.",
  admin: "Only admins may change the admin controls.",
};

/** Why an admin may not save this draft, or "". */
export function refuseSave(draft: PolicyDoc, by: string, config: any): string {
  const p = problemWith(draft);
  if (p) return `That policy cannot be saved: ${p}.`;
  if (!settingsAdmins(config).includes(by) && !draft.admins.includes(by)) return "You cannot take away your own admin role.";
  return "";
}

/** One person in exactly one role (the highest given), names kept only for listed people. */
export function normalise(d: PolicyDoc): PolicyDoc {
  const admins = [...new Set(d.admins)];
  const approvers = [...new Set(d.approvers)].filter((x) => !admins.includes(x));
  const reviewers = d.reviewers === "*" ? "*" : [...new Set(d.reviewers)].filter((x) => !admins.includes(x) && !approvers.includes(x));
  const listed = new Set([...admins, ...approvers, ...(reviewers === "*" ? [] : reviewers)]);
  const names = Object.fromEntries(Object.entries(d.names ?? {}).filter(([k, v]) => listed.has(k) && String(v).trim()).map(([k, v]) => [k, String(v).trim().slice(0, 80)]));
  // A rejection reason can only go to an approver or an admin: anyone else is dropped (back to the role).
  const handlers = new Set([...admins, ...approvers]);
  const reject_owners = Object.fromEntries(Object.entries(d.reject_owners ?? {}).filter(([, v]) => handlers.has(v)));
  return { admins, approvers, reviewers, second_person: !!d.second_person, retention_days: Math.trunc(d.retention_days), names,
    ...(Object.keys(reject_owners).length ? { reject_owners } : {}) };
}

/** What changed between two versions, in words for the history. */
export function changesBetween(a: PolicyDoc, b: PolicyDoc): string[] {
  const out: string[] = [];
  const name = (id: string) => b.names[id] || a.names[id] || `${id.slice(0, 8)}…`;
  const roles = (p: PolicyDoc) => {
    const m = new Map<string, Role>();
    (p.reviewers === "*" ? [] : p.reviewers).forEach((x) => m.set(x, "reviewer"));
    p.approvers.forEach((x) => m.set(x, "approver"));
    p.admins.forEach((x) => m.set(x, "admin"));
    return m;
  };
  const ra = roles(a), rb = roles(b);
  rb.forEach((r, id) => { if (!ra.has(id)) out.push(`added ${name(id)} as ${r}`); else if (ra.get(id) !== r) out.push(`${name(id)} ${ra.get(id)} → ${r}`); });
  ra.forEach((_, id) => { if (!rb.has(id)) out.push(`removed ${name(id)}`); });
  if ((a.reviewers === "*") !== (b.reviewers === "*")) out.push(b.reviewers === "*" ? "anyone signed in may review" : "only listed people may review");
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
