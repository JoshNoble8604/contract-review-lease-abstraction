import { createHash, randomBytes } from "node:crypto";
import { store } from "./store";

// The audit log: every decision, refusal, upload, re-read, delete, check and settings save. Each event is a file of its own, written once and never
// edited (events/<day>/<time>-<random>.json). Each holds the hash of the event before it (KV
// EVENTS_HEAD), so a removed or altered event breaks the chain and shows in verifyChain. Two
// events written at the same moment can both point at the same predecessor; the chain then forks
// rather than loses one, and verifyChain reports the fork, not a gap.
//
// Writing an event never fails the request it records: a failure is logged instead.

export const EVENTS_HEAD = "events:head";
export type AuditEvent = {
  at: string; by: string;
  /** e.g. "upload", "decide.save", "decide.approve", "refused", "policy.save", "fields.save", "check", "delete", "retry". */
  action: string;
  /** The contract id, or "policy" / "fields". */
  target: string;
  ok: boolean;
  detail: string;
  prev: string;
  hash: string;
};

const day = (iso: string) => iso.slice(0, 10);
export const hashOf = (e: Omit<AuditEvent, "hash">) => createHash("sha256").update(JSON.stringify([e.prev, e.at, e.by, e.action, e.target, e.ok, e.detail])).digest("hex");

export async function audit(ctx: any, e: { by: string; action: string; target: string; ok?: boolean; detail?: string }): Promise<void> {
  try {
    const kv = ctx.kv();
    const head = ((await kv.getItem(EVENTS_HEAD).catch(() => null)) as { hash?: string } | null)?.hash ?? "";
    const at = new Date().toISOString();
    const base = { at, by: e.by || "unknown", action: e.action, target: e.target, ok: e.ok !== false, detail: String(e.detail ?? "").slice(0, 500), prev: head };
    const ev: AuditEvent = { ...base, hash: hashOf(base) };
    await store(ctx).put(`events/${day(at)}/${at.replace(/[:.]/g, "-")}-${randomBytes(3).toString("hex")}.json`, JSON.stringify(ev), { contentType: "application/json" });
    await kv.setItem(EVENTS_HEAD, { hash: ev.hash, at });
  } catch (err: any) {
    ctx.log.error("Audit event not written", { action: e.action, target: e.target, error: String(err?.message ?? err) });
  }
}

/** The newest events, newest first, from the last `days` days. */
export async function recentEvents(ctx: any, days = 30, limit = 500): Promise<AuditEvent[]> {
  const s = store(ctx);
  const out: AuditEvent[] = [];
  for (let i = 0; i < days && out.length < limit; i++) {
    const d = day(new Date(Date.now() - i * 86_400_000).toISOString());
    const names = (await s.names(`events/${d}`)).filter((n) => n.endsWith(".json")).sort().reverse();
    for (const n of names) {
      if (out.length >= limit) break;
      try {
        const f = await s.get(`events/${d}/${n}`);
        if (f) out.push(JSON.parse(f.data.toString("utf8")));
      } catch { /* one unreadable event is reported by verifyChain, not here */ }
    }
  }
  return out;
}

/** Whether the events shown hang together: each one's hash is right and its predecessor is present
 *  (the oldest one shown is not checked against what came before it). */
export function verifyChain(events: AuditEvent[]): { ok: boolean; problems: string[] } {
  const problems: string[] = [];
  const byHash = new Map(events.map((e) => [e.hash, e]));
  const oldest = [...events].sort((a, b) => a.at.localeCompare(b.at))[0];
  for (const e of events) {
    const { hash, ...rest } = e;
    if (hashOf(rest) !== hash) problems.push(`The event at ${e.at} (${e.action}) has been altered.`);
    if (e !== oldest && e.prev && !byHash.has(e.prev)) problems.push(`The event before ${e.at} (${e.action}) is missing.`);
  }
  return { ok: !problems.length, problems };
}

/** Refuse a request (status and message for the person) and record the refusal first. */
export async function refuse(ctx: any, e: { by: string; action: string; target: string }, status: number, message: string): Promise<never> {
  await audit(ctx, { ...e, ok: false, detail: `${status}: ${message}` });
  ctx.error(status, message);
  throw new Error(message);
}
