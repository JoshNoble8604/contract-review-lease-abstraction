import type { Shown } from "./abstract";

// Rejecting a contract: a hard stop, never a dead end. Every rejection gives a reason from the list
// below and a note, goes to the person who handles that reason (set on the Approval policy page;
// otherwise any approver), and stays open until they resolve it with what was done. The Tray agent
// (CON-REJECT) is told about each one and drafts the follow-up the reason calls for; a person sends it.
//
// Every rejection is also kept in one log (KV REJECTIONS_KEY, newest first) that the Metrics page
// counts and downloads, so the reasons, and the notes on reads that were too wrong to correct, can
// be used to improve the read.

export type RejectCode =
  | "not_lease" | "unsigned" | "incomplete" | "wrong_property" | "superseded"
  | "duplicate" | "key_term_missing" | "terms_conflict" | "read_wrong" | "other";

export type RejectReason = {
  code: RejectCode;
  label: string;
  /** What the reason means, shown when it is picked. */
  about: string;
  /** What has to happen next, shown to the person who handles it. */
  next: string;
  /** Who handles it when the policy names no one: any approver, or an admin. */
  owner_role: "approver" | "admin";
  /** What the Tray agent drafts for it; null: nothing to draft. */
  agent: null | "request_executed_copy" | "request_complete_copy" | "confirm_property" | "request_current_version" | "request_missing_term" | "conflict_summary";
  /** True when the reason says the read itself went wrong: these notes are what improves extraction. */
  extraction: boolean;
};

export const REJECT_REASONS: RejectReason[] = [
  { code: "unsigned", label: "Unsigned or a draft", about: "Not the executed copy: unsigned, undated, marked draft, or with tracked changes.",
    next: "Get the signed, dated copy from the landlord or the legal team, then upload it.", owner_role: "approver", agent: "request_executed_copy", extraction: false },
  { code: "incomplete", label: "Pages missing or unreadable", about: "Pages, schedules or exhibits referred to are not in the file, or the scan cannot be read.",
    next: "Get a complete, legible copy with every page, schedule and exhibit, then upload it.", owner_role: "approver", agent: "request_complete_copy", extraction: false },
  { code: "key_term_missing", label: "A key term is not in the document", about: "The rent, term, parties or premises are not stated anywhere in the file (for example set in a side letter).",
    next: "Find the document that sets the term (side letter, schedule, earlier lease) and upload it with this one.", owner_role: "approver", agent: "request_missing_term", extraction: false },
  { code: "superseded", label: "Superseded by a newer version", about: "A later lease, renewal or amendment replaces this one.",
    next: "Find and upload the version in force; this one is kept as history.", owner_role: "approver", agent: "request_current_version", extraction: false },
  { code: "terms_conflict", label: "Terms conflict with another document", about: "This document contradicts the master lease or an amendment on file, and it is not clear which governs.",
    next: "Legal review: decide which document governs, then reopen and abstract from that.", owner_role: "admin", agent: "conflict_summary", extraction: false },
  { code: "wrong_property", label: "Wrong store or property", about: "The lease is for a different store or premises than the one it was filed under.",
    next: "Confirm with the property team which store it belongs to, and file it there.", owner_role: "approver", agent: "confirm_property", extraction: false },
  { code: "not_lease", label: "Not a lease document", about: "A letter, plan, invoice or other document with no lease terms to abstract.",
    next: "File it where it belongs; nothing to abstract.", owner_role: "approver", agent: null, extraction: false },
  { code: "duplicate", label: "Already on file", about: "The same document has been abstracted before.",
    next: "Nothing to do: the copy on file is the one used.", owner_role: "approver", agent: null, extraction: false },
  { code: "read_wrong", label: "The read is too wrong to correct", about: "So many values are wrong, or the sections so mixed up, that correcting it by hand is not worth it.",
    next: "Logged for improving the read. Read it again once it is improved, or abstract it by hand.", owner_role: "admin", agent: null, extraction: true },
  { code: "other", label: "Something else", about: "Say what in the note.",
    next: "Read the note and decide.", owner_role: "approver", agent: null, extraction: false },
];

export const REJECT_CODES = REJECT_REASONS.map((r) => r.code) as [RejectCode, ...RejectCode[]];
export const reasonOf = (code: string): RejectReason => REJECT_REASONS.find((r) => r.code === code) ?? REJECT_REASONS[REJECT_REASONS.length - 1];
/** A rejection note must say something: at least this many characters. */
export const MIN_NOTE = 10;

/** What the agent made of a rejection: a draft for the owner, or why there is none. */
export type AgentDraft = { status: "sent" | "drafted" | "none" | "failed"; at?: string; subject?: string; body?: string; to_hint?: string; error?: string };

export type Rejection = {
  id: string;
  job_id: string;
  file_name: string;
  doc_type?: string;
  code: RejectCode;
  note: string;
  by: string;
  at: string;
  /** The user id that handles it, or "" for any approver (any admin when the reason is an admin's). */
  owner: string;
  owner_role: "approver" | "admin";
  status: "open" | "resolved" | "withdrawn";
  resolved_by?: string;
  resolved_at?: string;
  resolution?: string;
  agent?: AgentDraft;
  /** What the agent needs to write the follow-up: parties, premises and dates as read and corrected. */
  facts?: Record<string, string>;
};

export const REJECTIONS_KEY = "rejections";
export const MAX_KEPT = 2000;

/** The person who handles a reason under this policy: a named user, or "" for the role. */
export function ownerFor(code: RejectCode, owners: Record<string, string> | undefined): string {
  return owners?.[code] ?? "";
}

/** May this person resolve this rejection? Its owner, any admin, or (when it has no owner) its role. */
export function mayResolve(r: Rejection, user: string, role: string): boolean {
  if (role === "admin") return true;
  if (r.owner) return r.owner === user;
  return r.owner_role === "approver" && role === "approver";
}

/** Rejections in the period, counted by reason, most first. */
export function countByReason(list: Rejection[]): Array<{ code: RejectCode; label: string; n: number; open: number }> {
  const m = new Map<RejectCode, { n: number; open: number }>();
  for (const r of list) {
    const c = m.get(r.code) ?? { n: 0, open: 0 };
    c.n++; if (r.status === "open") c.open++;
    m.set(r.code, c);
  }
  return [...m.entries()].map(([code, c]) => ({ code, label: reasonOf(code).label, ...c })).sort((a, b) => b.n - a.n);
}

/** One CSV of the log, for the people improving the read. Cells that could run as a formula are quoted. */
export function rejectionsCsv(list: Rejection[], names: Record<string, string> = {}): string {
  const cell = (v: unknown) => {
    let s = String(v ?? "");
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const who = (id?: string) => (id ? names[id] || id : "");
  const head = ["rejected_at", "file", "document", "reason", "about_the_read", "note", "rejected_by", "owner", "status", "resolution", "resolved_by", "resolved_at"];
  const rows = list.map((r) => [r.at, r.file_name, r.doc_type ?? "", reasonOf(r.code).label, reasonOf(r.code).extraction ? "yes" : "", r.note,
    who(r.by), r.owner ? who(r.owner) : `any ${r.owner_role}`, r.status, r.resolution ?? "", who(r.resolved_by), r.resolved_at ?? ""]);
  return [head, ...rows].map((r) => r.map(cell).join(",")).join("\n") + "\n";
}

const FACT_KEYS = ["tenant_name", "landlord_name", "landlord_email", "located_in", "street", "unit", "city", "agreement_date", "commencement_date", "expiration_date"];

/** The parties, premises and dates as they stand (corrections included), for the agent's draft. */
export function factsFrom(shown: Shown[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of shown) for (const r of s.rows) {
    if (r.removed) continue;
    for (const f of r.fields) if (FACT_KEYS.includes(f.key) && !f.empty && f.value && !out[f.key]) out[f.key] = String(f.value).slice(0, 200);
  }
  return out;
}
