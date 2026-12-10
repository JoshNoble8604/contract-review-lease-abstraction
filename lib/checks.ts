// A person's check of what was read from a contract (the To check tab and "Check the read"), which
// the Metrics page scores. A check never approves, rejects or changes the contract's review; it
// says, field by field, what the page actually says, so every read can be scored against it,
// including ones approved with nothing held. Each check is a file of its own, never edited
// (checks/<id>/<time>.json); the newest per contract counts, and a summary of it is kept in
// the KV index CHECKS_KEY for the queue and Metrics.
//
// A label is 1 (the value read was right), the right value as a string, or null (the page does not
// state it but a value was read). Only fields where something was read or a person gave a value
// get a label, so a lease's many empty fields do not flatter the score.

import type { Shown } from "./abstract";

export type Label = 1 | string | null;
export type Check = {
  job_id: string; file_name: string; checked_by: string; checked_at: string;
  /** "<section>.<row>.<key>" -> label. */
  labels: Record<string, Label>;
  /** What was read for each labelled field ("" for nothing), so the check stands alone. */
  read: Record<string, string>;
};
export type CheckSummary = { job_id: string; checked_by: string; checked_at: string; fields: number; right: number;
  /** Labelled fields read wrong, as "<section>.<key>". */
  wrong: string[] };

export const CHECKS_KEY = "checks:index";
export const checkPath = (id: string, at: string) => `checks/${id}/${at.replace(/[:.]/g, "-")}.json`;

/** Labels from a review shown with a person's check applied (applyDecisions with the check's edits). */
export function labelsOf(shown: Shown[]): { labels: Record<string, Label>; read: Record<string, string> } {
  const labels: Record<string, Label> = {}, read: Record<string, string> = {};
  for (const s of shown) {
    for (const r of s.rows) {
      for (const f of r.fields) {
        const id = `${s.section}.${r.index}.${f.key}`;
        const wasRead = r.added ? "" : f.was !== undefined ? f.was : f.value;
        const now = r.removed ? "" : f.value;
        if (!wasRead && !now) continue;
        read[id] = wasRead ?? "";
        labels[id] = now === wasRead ? 1 : now ? now : null;
      }
    }
  }
  return { labels, read };
}

export function summarise(c: Check): CheckSummary {
  const ids = Object.keys(c.labels);
  const wrong = ids.filter((k) => c.labels[k] !== 1).map((k) => { const [sec, , key] = k.split("."); return `${sec}.${key}`; });
  return { job_id: c.job_id, checked_by: c.checked_by, checked_at: c.checked_at, fields: ids.length, right: ids.length - wrong.length, wrong };
}

/** What reviewers changed when they saved or approved: kept on the job for Metrics. */
export type ReviewStats = { fields: number; corrected: number; corrected_keys: string[] };
export function reviewStats(shown: Shown[]): ReviewStats {
  let fields = 0; const keys: string[] = [];
  for (const s of shown) for (const r of s.rows) for (const f of r.fields) {
    const was = r.added ? "" : f.was !== undefined ? f.was : f.value;
    const now = r.removed ? "" : f.value;
    if (!was && !now) continue;
    fields++;
    if (was !== now) keys.push(`${s.section}.${f.key}`);
  }
  return { fields, corrected: keys.length, corrected_keys: keys };
}
