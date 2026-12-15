// A review job as the app keeps it. The PDF parts live in the file store under contracts/<id>/,
// the finished review (collected from CON-P) at reviews/<id>.json, and this record in KV so the
// list and the status can be read without opening files.

export type JobStatus = "processing" | "ready" | "failed" | "stalled";

export type Job = {
  id: string;
  file_name: string;
  created_at: string;
  created_by: string;
  page_count: number;
  parts: { index: number; first_page: number; page_count: number }[];
  status: JobStatus;
  message: string;
  finished_at: string | null;
  /** Sections with something in them. */
  sections: number;
  held: number;
  /** Each page was also kept as a PDF of its own (lib/run.ts pagePath), for a table page's second read. */
  page_files?: boolean;
  /** What the document is (Lease, Amendment, ...), once read. */
  doc_type?: string;
  /** Set when a reviewer approves or rejects the contract. */
  decided?: "approved" | "rejected" | null;
  /** The open (or last) rejection: its reason, who handles it, and whether it is resolved. */
  rejection?: { id: string; code: string; status: "open" | "resolved" | "withdrawn"; owner: string; owner_role: "approver" | "admin" };
  decided_by?: string;
  /** When it was approved or rejected; the retention period counts from here. */
  decided_at?: string;
  /** When the app last asked Tray whether this run finished. */
  checked_at?: string;
  /** Who started the upload; only they can add to it. */
  owner?: string;
  /** When the current run started (a retry restarts the clock). */
  started_at?: string;
  /** Runs of this job so far; a retry starts another, with its own id in Tray. */
  attempt?: number;
  /** What still needs a person, after reviewers' decisions; the queue sorts on it. */
  open?: number;
  open_sections?: number;
  open_pages?: number;
  /** Saved readings kept (lib/ocr.ts): the first page of each part, and each page read with tables on.
   *  Reading the contract again uses them instead of Merlin IDP. */
  ocr?: { parts: number[]; tables: number[] };
  /** Merlin IDP pages this contract's runs sent for reading (saved readings excluded). */
  merlin_pages?: number;
  /** The version of the sections and fields the contract was last read with (lib/schema.ts); 0 or
   *  none: the built-in list. It is shown and exported with that version's fields. */
  schema_version?: number;
  /** Why the read was held for a person, as the failing checks' labels (lib/collect.ts). */
  held_why?: string[];
  /** What reviewers changed, as of the last save or decision (lib/checks.ts reviewStats). */
  stats?: { fields: number; corrected: number; corrected_keys: string[] };
  /** Set when the saved fields failed their check at the start of this read: every section is held. */
  schema_problem?: string;
  /** Table pages that had a saved reading when the current run started (the rest are read fresh). */
  run_saved_tables?: number[];
  /** An approved contract's JSON is saved at abstracts/<id>.json (lib/export.ts). */
  json_saved?: boolean;
  /** Saves recorded in decisions/<id>.json; tells a missing decisions file from a slow read. */
  saves?: number;
};

/** A job not finished after this long is reported as stalled rather than left spinning: twice
 *  the time a run of its size takes (about a minute per 20 pages), and never under 15 minutes. */
export const STALL_MS = 15 * 60 * 1000;
export function stallMs(job: Pick<Job, "parts">): number {
  return Math.max(STALL_MS, 2 * 60_000 * Math.max(1, job.parts?.length ?? 1));
}

export const jobKey = (id: string) => `job:${id}`;
/** The id CON-P knows a run by: the job id, with the attempt after a retry. */
export const trayJobId = (job: Pick<Job, "id" | "attempt">) => (job.attempt && job.attempt > 1 ? `${job.id}-a${job.attempt}` : job.id);
export const INDEX_KEY = "jobs";

/** Read many jobs; one that cannot be read (a store timeout) is skipped and counted, not fatal. */
export async function readJobs(kv: { getItem(k: string): Promise<unknown> }, ids: string[]): Promise<{ jobs: Job[]; unread: number }> {
  let unread = 0;
  const got = await Promise.all(ids.map((id) => kv.getItem(jobKey(id)).catch(() => { unread++; return null; })));
  return { jobs: got.filter(Boolean) as Job[], unread };
}
export const ID_RE = /^[\w-]{6,60}$/;

export function newId(executionId: string): string {
  return new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14) + "-" + executionId.replace(/[^\w]/g, "").slice(0, 10);
}

/** Status of a job given whether its review file exists yet. */
export function statusOf(job: Job, review: { ok?: boolean; message?: string } | null, now = Date.now()): Pick<Job, "status" | "message"> {
  if (review) return review.ok === false ? { status: "failed", message: review.message || "The review failed." } : { status: "ready", message: "" };
  const since = Date.parse((job as any).started_at ?? job.created_at);
  if (now - since > stallMs(job)) {
    return { status: "stalled", message: `The review has not finished after ${Math.round(stallMs(job) / 60000)} minutes. Retry it, or check CON-P's runs in Tray for job ${trayJobId(job)}.` };
  }
  return { status: "processing", message: "" };
}

/** files().get that answers null for a missing file. On the deployed platform a missing file
 *  throws ("Files platform error: 404 File not found") instead of returning null as in dev. */
export async function getFile(files: { get(path: string): Promise<{ data: Buffer } | null> }, path: string): Promise<{ data: Buffer } | null> {
  try {
    return await files.get(path);
  } catch (e: any) {
    if (/\b404\b|not found/i.test(String(e?.message ?? e))) return null;
    throw e;
  }
}

/** Thrown when a file the app knows it has could not be read in time. Answered as 503 "try again". */
export class StoreBusy extends Error {}
export const STORE_BUSY = "This contract couldn't be loaded just now (the file store is slow). Try again in a moment.";

/** getFile for a file the app should be able to read, with patience. The platform's file store
 *  sometimes stalls for 30-60 s and then answers "not found" for a file that is there (seen
 *  2026-12-07: a review that read in 0.1 s timed out on four opens in a row, then read fine).
 *  So each try gives up after `timeoutMs`, and a failed or timed-out try is tried again. When the
 *  file must exist (`expected`), "not found" is tried again too, and if no try finds it, StoreBusy
 *  is thrown rather than the file being treated as missing. A file that may not exist yet is
 *  returned as null on the first "not found", as before. */
export async function readFile(
  files: { get(path: string): Promise<{ data: Buffer } | null> }, path: string,
  opts: { expected: boolean; tries?: number; timeoutMs?: number; waitMs?: number },
): Promise<{ data: Buffer } | null> {
  const { expected, tries = 3, timeoutMs = 7000, waitMs = 500 } = opts;
  for (let i = 0; i < tries; i++) {
    if (i) await new Promise((r) => setTimeout(r, waitMs));
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const got = await Promise.race([
        getFile(files, path),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new StoreBusy(`timed out reading ${path}`)), timeoutMs); }),
      ]);
      if (got || !expected) return got;
    } catch { /* timed out or failed: try again */ }
    finally { clearTimeout(timer); }
  }
  throw new StoreBusy(`could not read ${path}`);
}

/** Whether a contract has saved decisions: set by every save, and implied by a decision made
 *  before the count was kept. */
export const hasDecisions = (job: Job): boolean => (job.saves ?? 0) > 0 || job.decided != null;

/** Put a job at the head of the queue index. KV has no transactions, so two uploads at the same
 *  moment could each write an index missing the other's job; the write is read back and retried
 *  until this job is in it. */
export async function addToIndex(kv: { getItem(k: string): Promise<unknown>; setItem(k: string, v: unknown): Promise<void> }, id: string): Promise<void> {
  for (let i = 0; i < 5; i++) {
    const index = ((await kv.getItem(INDEX_KEY)) as string[] | null) ?? [];
    if (index[0] === id) return;
    await kv.setItem(INDEX_KEY, [id, ...index.filter((x) => x !== id)].slice(0, 500));
    await new Promise((r) => setTimeout(r, 50 + Math.random() * 150));
    const back = ((await kv.getItem(INDEX_KEY)) as string[] | null) ?? [];
    if (back.includes(id)) return;
  }
  throw new Error("The queue could not be updated; refresh and try again.");
}

/** Take a job out of the queue index, read back and retried the same way. */
export async function removeFromIndex(kv: { getItem(k: string): Promise<unknown>; setItem(k: string, v: unknown): Promise<void> }, id: string): Promise<void> {
  for (let i = 0; i < 5; i++) {
    const index = ((await kv.getItem(INDEX_KEY)) as string[] | null) ?? [];
    if (!index.includes(id)) return;
    await kv.setItem(INDEX_KEY, index.filter((x) => x !== id));
    await new Promise((r) => setTimeout(r, 50 + Math.random() * 150));
  }
}

type JobStore = { getItem(k: string): Promise<unknown>; setItem(k: string, v: unknown): Promise<void> };

/** The fields a writer changed: `after` against the copy it started from. */
export function jobChanges(before: Job, after: Job): Partial<Job> {
  const out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (JSON.stringify((before as any)[k]) !== JSON.stringify((after as any)[k])) out[k] = (after as any)[k];
  }
  return out as Partial<Job>;
}

/**
 * Apply one writer's changes to the latest stored record. KV has no transactions, so two writers
 * (the scheduled collector, a page polling GET /job, a reviewer's decision, a retry) each re-read
 * and change only what they changed. Saved readings are a union. A change made for an earlier
 * attempt is dropped once a retry has started another: it belongs to a run nobody waits on.
 */
export function mergeJob(latest: Job | null, before: Job, changes: Partial<Job>): Job | null {
  if (!latest) return { ...before, ...changes } as Job;
  if (!("attempt" in changes) && (latest.attempt ?? 1) !== (before.attempt ?? 1)) return null;
  const next = { ...latest, ...changes } as Job;
  if (changes.ocr && latest.ocr) {
    const u = (a: number[], b: number[]) => [...new Set([...a, ...b])].sort((x, y) => x - y);
    next.ocr = { parts: u(latest.ocr.parts, changes.ocr.parts), tables: u(latest.ocr.tables, changes.ocr.tables) };
  }
  return next;
}

/** Save `after` as changes to `before` (see mergeJob). Returns the record as stored. */
export async function saveJob(kv: JobStore, before: Job, after: Job): Promise<Job> {
  const changes = jobChanges(before, after);
  if (!Object.keys(changes).length) return after;
  const latest = (await kv.getItem(jobKey(after.id))) as Job | null;
  const next = mergeJob(latest, before, changes);
  if (!next) return latest!;
  await kv.setItem(jobKey(after.id), next);
  return next;
}
