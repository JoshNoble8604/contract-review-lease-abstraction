// How the pipeline is doing, from the contracts in the queue and the checks people saved: the
// Metrics page. Plain functions with tests (tests/fieldsettings.test.ts).

import type { Job } from "./jobs";
import type { CheckSummary } from "./checks";

export type Window = "30" | "90" | "all";

export function inWindow(jobs: Job[], win: Window, now = Date.now()): Job[] {
  if (win === "all") return jobs;
  const from = now - Number(win) * 86_400_000;
  return jobs.filter((j) => Date.parse(j.created_at) >= from);
}

/** Monday of the job's week, as YYYY-MM-DD (UTC). */
export function weekOf(iso: string): string {
  const d = new Date(iso);
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day);
  return d.toISOString().slice(0, 10);
}

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export type FieldStat = { field: string; read: number; corrected: number; rate: number | null };
export type Metrics = {
  docs: number; straight: number; stp: number | null;
  reviewed: number; fieldsReviewed: number; corrected: number; correctedRate: number | null; accuracy: number | null; docsCorrected: number;
  medianHoursToDecision: number | null; waiting: number; failed: number; pages: number; merlinPages: number;
  held: number; reasons: Array<{ reason: string; count: number }>;
  fields: FieldStat[];
  weeks: Array<{ week: string; docs: number; stp: number | null; reviewed: number; fields: number; accuracy: number | null; checked: number }>;
  types: Array<{ type: string; docs: number; stp: number | null; corrected: number }>;
};

const ratio = (a: number, b: number) => (b ? a / b : null);

export function metrics(jobs: Job[], checks: Map<string, CheckSummary> = new Map()): Metrics {
  const read = jobs.filter((j) => j.status === "ready");
  const straightOf = (j: Job) => !(j.held_why?.length) && !(j.open_sections ?? 0) && !(j.open_pages ?? 0) && !j.stats?.corrected;
  const straight = read.filter((j) => j.held_why ? !j.held_why.length : straightOf(j)).length;
  const reviewed = read.filter((j) => (j.saves ?? 0) > 0 && j.stats);
  const fieldsReviewed = reviewed.reduce((n, j) => n + (j.stats?.fields ?? 0), 0);
  const corrected = reviewed.reduce((n, j) => n + (j.stats?.corrected ?? 0), 0);
  const hours = read.filter((j) => j.decided_at).map((j) => (Date.parse(j.decided_at!) - Date.parse(j.created_at)) / 3_600_000).filter((h) => h >= 0);

  const reasons = new Map<string, number>();
  read.forEach((j) => (j.held_why ?? []).forEach((r) => reasons.set(r, (reasons.get(r) ?? 0) + 1)));

  const byField = new Map<string, { corrected: number }>();
  reviewed.forEach((j) => (j.stats?.corrected_keys ?? []).forEach((k) => byField.set(k, { corrected: (byField.get(k)?.corrected ?? 0) + 1 })));
  const fields: FieldStat[] = [...byField.entries()].map(([field, v]) => ({ field, read: reviewed.length, corrected: v.corrected, rate: ratio(v.corrected, reviewed.length) }))
    .sort((a, b) => b.corrected - a.corrected);

  const weeks = new Map<string, Job[]>();
  read.forEach((j) => { const w = weekOf(j.created_at); weeks.set(w, [...(weeks.get(w) ?? []), j]); });
  const types = new Map<string, Job[]>();
  read.forEach((j) => { const t = j.doc_type || "Not known"; types.set(t, [...(types.get(t) ?? []), j]); });
  const isStraight = (j: Job) => (j.held_why ? !j.held_why.length : straightOf(j));

  return {
    docs: read.length, straight, stp: ratio(straight, read.length),
    reviewed: reviewed.length, fieldsReviewed, corrected, correctedRate: ratio(corrected, fieldsReviewed),
    accuracy: ratio(fieldsReviewed - corrected, fieldsReviewed), docsCorrected: reviewed.filter((j) => (j.stats?.corrected ?? 0) > 0).length,
    medianHoursToDecision: median(hours), waiting: read.filter((j) => !j.decided).length,
    failed: jobs.filter((j) => j.status === "failed" || j.status === "stalled").length,
    pages: read.reduce((n, j) => n + j.page_count, 0), merlinPages: jobs.reduce((n, j) => n + (j.merlin_pages ?? 0), 0),
    held: read.filter((j) => (j.held_why?.length ?? 0) > 0).length,
    reasons: [...reasons.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
    fields,
    weeks: [...weeks.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([week, js]) => {
      const rv = js.filter((j) => (j.saves ?? 0) > 0 && j.stats);
      const f = rv.reduce((n, j) => n + (j.stats?.fields ?? 0), 0), c = rv.reduce((n, j) => n + (j.stats?.corrected ?? 0), 0);
      return { week, docs: js.length, stp: ratio(js.filter(isStraight).length, js.length), reviewed: rv.length, fields: f, accuracy: ratio(f - c, f), checked: js.filter((j) => checks.has(j.id)).length };
    }),
    types: [...types.entries()].sort((a, b) => b[1].length - a[1].length).map(([type, js]) => ({
      type, docs: js.length, stp: ratio(js.filter(isStraight).length, js.length), corrected: js.reduce((n, j) => n + (j.stats?.corrected ?? 0), 0),
    })),
  };
}

export type CheckScore = { contracts: number; fields: number; right: number; autoContracts: number; autoFields: number; autoRight: number; wrongBy: Array<[string, number]> };

/** How the reads score against the checks people saved, overall and on reads nothing held. */
export function scoreChecks(jobs: Job[], checks: Map<string, CheckSummary>): CheckScore {
  const s: CheckScore = { contracts: 0, fields: 0, right: 0, autoContracts: 0, autoFields: 0, autoRight: 0, wrongBy: [] };
  const wrong = new Map<string, number>();
  for (const j of jobs) {
    const c = checks.get(j.id);
    if (!c) continue;
    const auto = !!j.held_why && !j.held_why.length;
    s.contracts++; s.fields += c.fields; s.right += c.right;
    if (auto) { s.autoContracts++; s.autoFields += c.fields; s.autoRight += c.right; }
    new Set(c.wrong).forEach((k) => wrong.set(k, (wrong.get(k) ?? 0) + 1));
  }
  s.wrongBy = [...wrong.entries()].sort((a, b) => b[1] - a[1]);
  return s;
}
