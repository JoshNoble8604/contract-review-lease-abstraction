import { stallMs, type Job } from "./jobs";

// Alerts: what someone should look at without being asked. They are logged once each as errors
// (helix logs --errors) by the scheduled collector. The app shows no banner (failed or stalled
// contracts appear in the queue's figures); GET /alerts lists them for a Slack or email hook later.

/** Merlin IDP pages the workspace may read a month (Tray's default allowance), unless set in config. */
export const MERLIN_MONTHLY_DEFAULT = 1000;
export const merlinMonthly = (config: any) => Math.max(1, Number(config?.merlinMonthlyPages) || MERLIN_MONTHLY_DEFAULT);
export const usageKey = (now = new Date()) => `merlin:${now.toISOString().slice(0, 7)}`;
export const LOGGED_KEY = "alerts:logged";
/** A failed contract stays an alert this long, or until someone reads it again or decides it. */
export const FAILED_ALERT_MS = 7 * 86_400_000;

type Kv = { getItem(k: string): Promise<unknown>; setItem(k: string, v: unknown): Promise<void> };

/** Count Merlin IDP pages this app sent for reading. An estimate: Tray retrying a step by itself
 *  reads again uncounted, and two writers at the same moment can lose one count. */
export async function addUsage(kv: Kv, pages: number, now = new Date()): Promise<void> {
  if (!(pages > 0)) return;
  const k = usageKey(now);
  const used = Number(await kv.getItem(k)) || 0;
  await kv.setItem(k, used + pages);
}

export type Alert = { id: string; level: "error" | "warn"; text: string; job?: string };

export function alertsFor(jobs: Job[], used: number, limit: number, now = Date.now()): Alert[] {
  const out: Alert[] = [];
  for (const j of jobs) {
    if (j.status === "failed" && !j.decided) {
      const at = Date.parse(j.started_at ?? j.created_at);
      if (!(now - at > FAILED_ALERT_MS)) out.push({ id: `failed:${j.id}:${j.attempt ?? 1}`, level: "error", job: j.id, text: `${j.file_name} failed: ${j.message || "no reason given"}` });
    }
    if (j.status === "stalled") out.push({ id: `stalled:${j.id}:${j.attempt ?? 1}`, level: "error", job: j.id, text: `${j.file_name} has not finished after ${Math.round(stallMs(j) / 60_000)} minutes.` });
  }
  const month = new Date(now).toISOString().slice(0, 7);
  const pct = used / limit;
  if (pct >= 1) out.push({ id: `merlin:${month}:100`, level: "error", text: `About ${used} of ${limit} Merlin IDP pages used this month: new readings may be refused. Reading a contract again from its saved text still works.` });
  else if (pct >= 0.8) out.push({ id: `merlin:${month}:80`, level: "warn", text: `About ${used} of ${limit} Merlin IDP pages used this month (${Math.round(pct * 100)}%).` });
  return out;
}

/** Log each alert the first time it is seen; returns the ones logged now. */
export async function logNew(kv: Kv, log: { error(m: string, d?: object): void; warn(m: string, d?: object): void }, alerts: Alert[]): Promise<Alert[]> {
  const seen = new Set(((await kv.getItem(LOGGED_KEY)) as string[] | null) ?? []);
  const fresh = alerts.filter((a) => !seen.has(a.id));
  for (const a of fresh) log[a.level]("ALERT " + a.text, { alert: a.id, job: a.job });
  // Keep only alerts still standing, so one that clears and comes back is logged again.
  if (fresh.length || seen.size !== alerts.length) await kv.setItem(LOGGED_KEY, alerts.map((a) => a.id));
  return fresh;
}
