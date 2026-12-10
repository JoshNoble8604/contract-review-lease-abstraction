import { describe, expect, it } from "vitest";
import { addUsage, alertsFor, logNew, usageKey, LOGGED_KEY } from "../lib/alerts";
import type { Job } from "../lib/jobs";

const now = Date.parse("2026-12-09T12:00:00Z");
const job = (o: Partial<Job>): Job => ({
  id: "a", file_name: "lease.pdf", created_at: "2026-12-09T11:00:00Z", created_by: "u", page_count: 3,
  parts: [{ index: 0, first_page: 1, page_count: 3 }], status: "ready", message: "", finished_at: null, sections: 0, held: 0, attempt: 1, ...o,
});
const memKv = () => { const m = new Map<string, unknown>(); return { m, getItem: async (k: string) => m.get(k) ?? null, setItem: async (k: string, v: unknown) => { m.set(k, v); } }; };

describe("alerts", () => {
  it("flags failed and stalled contracts, not decided or old ones", () => {
    const a = alertsFor([
      job({ id: "f", status: "failed", message: "boom" }),
      job({ id: "s", status: "stalled" }),
      job({ id: "d", status: "failed", decided: "rejected" }),
      job({ id: "o", status: "failed", created_at: "2026-11-01T00:00:00Z" }),
      job({ id: "r" }),
    ], 0, 1000, now);
    expect(a.map((x) => x.job)).toEqual(["f", "s"]);
    expect(a[0].text).toContain("boom");
  });

  it("warns at 80% and errs at 100% of Merlin pages", () => {
    expect(alertsFor([], 799, 1000, now)).toEqual([]);
    expect(alertsFor([], 800, 1000, now)[0].level).toBe("warn");
    expect(alertsFor([], 1000, 1000, now)[0].level).toBe("error");
  });

  it("counts usage per month", async () => {
    const kv = memKv(); const d = new Date(now);
    await addUsage(kv, 30, d); await addUsage(kv, 4, d); await addUsage(kv, 0, d);
    expect(kv.m.get(usageKey(d))).toBe(34);
    expect(usageKey(d)).toBe("merlin:2026-12");
  });

  it("logs each alert once, and again if it clears and returns", async () => {
    const kv = memKv(); const lines: string[] = [];
    const log = { error: (m: string) => lines.push(m), warn: (m: string) => lines.push(m) };
    const a = alertsFor([job({ id: "f", status: "failed" })], 0, 1000, now);
    await logNew(kv, log, a); await logNew(kv, log, a);
    expect(lines).toHaveLength(1);
    await logNew(kv, log, []); expect(kv.m.get(LOGGED_KEY)).toEqual([]);
    await logNew(kv, log, a); expect(lines).toHaveLength(2);
  });
});
