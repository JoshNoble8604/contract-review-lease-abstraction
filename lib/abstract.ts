// The lease abstract rules the app applies on top of CON-P's read: what a reviewer has changed,
// what still needs a person, and the checks run again on the values a reviewer typed or picked.
// Plain functions with tests (tests/abstract.test.ts); the screens only call them.

import { reasonOf } from "./rejections";
import { SECTIONS, changedSince, type FieldDef, type SectionDef } from "./fields";
import type { Box, Check, FieldRead, Review, Row, Section } from "./types";
import type { Job } from "./jobs";
import type { PageWords } from "./locate";
import { checkField, pageTexts } from "./verify";

/** A field's place in a section: "<row>.<key>", e.g. "0.street", "2.annual_amount". */
export const fieldId = (row: number, key: string) => `${row}.${key}`;

/** What a reviewer changed on one section. Values are the reviewer's; the read is kept beside them. */
export type SectionEdit = {
  /** A field's value as the reviewer set it, by field id. */
  values?: Record<string, string>;
  /** The words a reviewer picked or boxed on the page for a field: its new quote. */
  quotes?: Record<string, { text: string; page: number }>;
  /** A box a reviewer drew for a field, by field id. */
  boxes?: Record<string, Box>;
  /** Rows in a repeating section once a person added some (read rows + added). */
  rows?: number;
  /** Rows a person took out (not a rent period or option at all). */
  removed_rows?: number[];
  /** A person checked the section against the page and it is right as it now stands. */
  confirmed?: boolean;
};

export type HistoryEntry = { action: "save" | "approve" | "reject" | "reopen"; by: string; at: string; summary: string; note?: string };

export type Decisions = {
  sections: Record<string, SectionEdit>;
  /** A flagged page a person has looked at. */
  pages: Record<string, "checked">;
  state: "approved" | "rejected" | null;
  history: HistoryEntry[];
};

export const emptyDecisions = (): Decisions => ({ sections: {}, pages: {}, state: null, history: [] });

/** One edit over another: a value, quote or box replaces the earlier one for that field. */
export function mergeEdit(a: SectionEdit | undefined, b: SectionEdit | undefined): SectionEdit {
  const out: SectionEdit = { ...(a ?? {}), ...(b ?? {}) };
  for (const k of ["values", "quotes", "boxes"] as const) {
    if (a?.[k] || b?.[k]) (out as any)[k] = { ...(a?.[k] ?? {}), ...(b?.[k] ?? {}) };
  }
  return out;
}

export type ShownField = FieldRead & {
  id: string;
  key: string;
  def: FieldDef;
  /** The value as read, when a person changed it. */
  was?: string;
};
export type ShownRow = { index: number; fields: ShownField[]; removed: boolean; added: boolean };
export type Shown = Omit<Section, "rows"> & {
  rows: ShownRow[];
  liveChecks: Check[];
  confirmed: boolean;
  edited: boolean;
  /** Still needs a person. */
  open: boolean;
};

const blankField = (): FieldRead => ({ value: "", quote: "", page: null, ok: true, empty: true, why: "Not stated on the pages read." });

/** A section CON-P did not return (an older review, or a section added to lib/fields.ts since). */
function missingSection(def: SectionDef): Section {
  const id = def.id;
  return { id, section: id, label: def.label, repeat: def.repeat, pages: [], source: "none", rows: def.repeat ? [] : [{}], note: "", status: "ready",
    checks: [{ key: "found", ok: true, label: "Pages for this section", detail: "No page of the document states this section." }] };
}

/** Each section with the reviewer's changes applied, in the order of the sections the contract was
 *  read with (lib/schema.ts: an admin's version, or the built-in list of lib/fields.ts). */
export function applyDecisions(review: Review, d: Decisions, sections: SectionDef[] = SECTIONS): Shown[] {
  const words = (review as any).words as PageWords | undefined;
  const byId = new Map((review.sections ?? []).map((s) => [s.section, s]));
  // Fields read under an older meaning (FIELDS_VERSION in lib/fields.ts) wait for a person.
  const changed = changedSince(Number((review as any).fields_version) || 1);
  // A worked-out value (CON-P's derive) rests on other values: once a person changes one of
  // those, the worked-out value is no longer known to follow and waits for a person. The term's
  // dates feed rent's last period and every renewal date; rent and renewal feed only themselves.
  const readOf = new Map((review.sections ?? []).map((s) => [s.section, s]));
  const touched = (id: string) => {
    const e = d.sections[id];
    if (!e) return false;
    const rows = readOf.get(id)?.rows ?? [];
    // A value put back as it was read is no change.
    const changedValue = Object.entries(e.values ?? {}).some(([fid, v]) => {
      const [row, key] = fid.split(".");
      return v !== (rows[Number(row)]?.[key]?.value ?? "");
    });
    return changedValue || Object.keys(e.quotes ?? {}).length > 0 || (e.rows !== undefined && e.rows !== rows.length) || (e.removed_rows ?? []).length > 0;
  };
  const staleFrom: Record<string, boolean> = {
    term: touched("term"),
    rent: touched("term") || touched("rent"),
    renewal: touched("term") || touched("renewal"),
  };
  const shown = sections.map((def) => {
    const s = byId.get(def.id) ?? missingSection(def);
    const e = d.sections[def.id] ?? {};
    const nums = [...s.pages];
    const texts = pageTexts(words, nums);
    const count = def.repeat ? Math.max(s.rows.length, e.rows ?? 0) : 1;
    let edited = false;
    const rows: ShownRow[] = Array.from({ length: count }, (_, index) => {
      const read: Row = s.rows[index] ?? {};
      const fields = def.fields.map((f): ShownField => {
        const id = fieldId(index, f.key);
        const r = read[f.key] ?? blankField();
        const value = e.values?.[id];
        const q = e.quotes?.[id];
        // A value put back as it was read, with no words picked, is no change.
        if ((value === undefined || value === r.value) && !q) {
          if (r.derived && staleFrom[def.id] && r.ok)
            return { ...r, ok: false, why: `Worked out (${r.derived}) from a value a person has since changed: check it.`, id, key: f.key, def: f };
          if (!r.empty && r.ok && changed.has(`${def.id}.${f.key}`))
            return { ...r, ok: false, why: "What this field means changed after this contract was read: check it against the page, or read the contract again.", id, key: f.key, def: f };
          return { ...r, id, key: f.key, def: f };
        }
        edited = true;
        const v = value ?? r.value;
        // A reviewer's own words from the page are checked on that page; otherwise the read's quote.
        const quote = q?.text ?? (f.kind === "clause" ? v : r.quote);
        const page = q?.page ?? r.page;
        const pages = q && !nums.includes(q.page) ? [...nums, q.page] : nums;
        const live = Object.keys(texts).length || q ? checkField(f, v, quote, page, q && !texts[q.page] ? { ...texts, ...pageTexts(words, [q.page]) } : texts, pages) : { ...r, value: v };
        return { ...live, boxes: r.boxes, id, key: f.key, def: f, ...(v !== r.value ? { was: r.value } : {}) };
      });
      return { index, fields, removed: (e.removed_rows ?? []).includes(index), added: index >= s.rows.length };
    });
    if (e.rows !== undefined || e.removed_rows?.length) edited = true;
    return { s, def, e, rows, edited };
  });

  // What the document is, as it now stands: a lease must state more than an amendment.
  const parties = shown.find((x) => x.def.id === "parties");
  const docType = parties?.rows[0]?.fields.find((f) => f.key === "document_type")?.value || review.doc_type || "";

  return shown.map(({ s, def, e, rows, edited }) => {
    const live = rows.filter((r) => !r.removed);
    const all = live.flatMap((r) => r.fields);
    const bad = all.filter((f) => !f.ok), filled = all.filter((f) => !f.empty);
    const checks: Check[] = s.checks.filter((c) => c.key !== "fields" && c.key !== "required");
    if (s.pages.length || filled.length) {
      checks.push({ key: "fields", ok: bad.length === 0, label: "Every value found on the page",
        detail: bad.length ? `${bad.length} of ${filled.length} value(s) could not be confirmed on the page.` : filled.length ? `${filled.length} value(s) found as printed.` : "Nothing for this section on the pages read." });
    }
    if (docType === "Lease") {
      const missing = def.fields.filter((f) => f.required && !live.some((r) => r.fields.some((x) => x.key === f.key && !x.empty))).map((f) => f.label);
      if (missing.length) checks.push({ key: "required", ok: false, label: "Everything a lease must state", detail: `Not found: ${missing.join(", ")}.` });
    }
    const confirmed = !!e.confirmed;
    const { rows: _read, ...rest } = s;
    return { ...rest, label: def.label, repeat: def.repeat, rows, liveChecks: checks, confirmed, edited,
      open: !confirmed && !checks.every((c) => c.ok) } as Shown;
  });
}

/** The document type as it now stands. */
export function docTypeOf(review: Review, shown: Shown[]): string {
  return shown.find((s) => s.section === "parties")?.rows[0]?.fields.find((f) => f.key === "document_type")?.value || review.doc_type || "";
}

/** Flagged pages nobody has dealt with yet. */
export function openFlags(review: Review, d: Decisions) {
  return (review.flags ?? []).filter((f) => !d.pages[String(f.page)]);
}

/** How many things on a contract still need a person. */
export function toCheck(review: Review, d: Decisions, sections: SectionDef[] = SECTIONS): number {
  return applyDecisions(review, d, sections).filter((s) => s.open).length + openFlags(review, d).length;
}

export type Bucket = "needs_review" | "ready" | "approved" | "rejected" | "processing" | "failed";
export const BUCKETS: Array<{ key: Bucket | "all"; label: string }> = [
  { key: "needs_review", label: "Needs review" },
  { key: "ready", label: "Ready to approve" },
  { key: "processing", label: "In progress" },
  { key: "approved", label: "Approved" },
  { key: "rejected", label: "Rejected" },
  { key: "failed", label: "Failed" },
  { key: "all", label: "Everything" },
];

/** Where a contract sits in the queue. The job record carries the counts the list needs. */
export function bucketOf(job: Job & { decided?: "approved" | "rejected" | null; open?: number }): Bucket {
  if (job.decided === "approved") return "approved";
  if (job.decided === "rejected") return "rejected";
  if (job.status === "processing") return "processing";
  if (job.status === "failed" || job.status === "stalled") return "failed";
  return (job.open ?? job.held) > 0 ? "needs_review" : "ready";
}

/** The one line the queue shows for why a contract is where it is. */
export function whyLine(job: Job & { decided?: string | null; open?: number; open_sections?: number; open_pages?: number }): { text: string; tone: "red" | "amber" | "" } {
  const b = bucketOf(job as any);
  const kind = job.doc_type ? `${job.doc_type} · ` : "";
  if (b === "processing") return { text: `Reading ${job.page_count} pages`, tone: "" };
  if (b === "failed") return { text: job.message || "The review did not finish", tone: "red" };
  if (b === "approved") return { text: `${kind}Approved`, tone: "" };
  if (b === "rejected") {
    const r = (job as any).rejection as { code: string; status: string } | undefined;
    if (!r) return { text: `${kind}Rejected`, tone: "" };
    const label = reasonOf(r.code).label;
    return r.status === "open" ? { text: `Rejected: ${label} · to resolve`, tone: "amber" } : { text: `Rejected: ${label} · ${r.status}`, tone: "" };
  }
  const secs = job.open_sections ?? 0, pages = job.open_pages ?? 0;
  if (b === "needs_review") {
    const parts = [secs && `${secs} section${secs === 1 ? "" : "s"} to check`, pages && `${pages} page${pages === 1 ? "" : "s"} flagged`].filter(Boolean);
    return { text: kind + (parts.length ? parts.join(" · ") : `${job.open ?? job.held} to check`), tone: pages ? "red" : "amber" };
  }
  return { text: `${kind}All checks passed`, tone: "" };
}
