import { describe, expect, it } from "vitest";
import { jobChanges, jobKey, mergeJob, saveJob, type Job } from "../lib/jobs";

const base = (): Job => ({
  id: "20260101000000-abc", file_name: "x.pdf", created_at: "t", created_by: "u", page_count: 3,
  parts: [{ index: 0, first_page: 1, page_count: 3 }], status: "processing", message: "", finished_at: null,
  sections: 0, held: 0, attempt: 1,
});
const memKv = (init: Record<string, unknown> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: async (k: string) => structuredClone(m.get(k) ?? null), setItem: async (k: string, v: unknown) => { m.set(k, structuredClone(v)); }, m };
};

describe("job writes", () => {
  it("lists only changed fields", () => {
    const a = base(); const b = { ...a, status: "ready" as const, held: 2 };
    expect(jobChanges(a, b)).toEqual({ status: "ready", held: 2 });
  });

  it("keeps another writer's changes", async () => {
    const kv = memKv({ [jobKey(base().id)]: base() });
    const collector = base(); const reviewer = base();
    const c0 = structuredClone(collector); collector.status = "ready"; collector.sections = 8;
    const r0 = structuredClone(reviewer); reviewer.decided = "approved"; reviewer.decided_by = "r";
    await saveJob(kv, c0, collector);
    const saved = await saveJob(kv, r0, reviewer);
    expect(saved).toMatchObject({ status: "ready", sections: 8, decided: "approved", decided_by: "r" });
  });

  it("joins saved readings from two collectors", () => {
    const latest = { ...base(), ocr: { parts: [1], tables: [] } };
    const before = base();
    expect(mergeJob(latest, before, { ocr: { parts: [21], tables: [4] } })!.ocr).toEqual({ parts: [1, 21], tables: [4] });
  });

  it("drops a stale attempt's result after a retry", async () => {
    const kv = memKv({ [jobKey(base().id)]: { ...base(), attempt: 2 } });
    const old = base(); const o0 = structuredClone(old); old.status = "failed";
    const saved = await saveJob(kv, o0, old);
    expect(saved.status).toBe("processing");
    expect(saved.attempt).toBe(2);
  });

  it("a retry itself always lands", async () => {
    const kv = memKv({ [jobKey(base().id)]: { ...base(), status: "ready" } });
    const j = base(); const j0 = structuredClone(j); j.attempt = 2; j.status = "processing";
    expect((await saveJob(kv, j0, j)).attempt).toBe(2);
  });

  it("writes nothing when nothing changed", async () => {
    const kv = memKv(); const j = base();
    await saveJob(kv, structuredClone(j), j);
    expect(kv.m.size).toBe(0);
  });
});
