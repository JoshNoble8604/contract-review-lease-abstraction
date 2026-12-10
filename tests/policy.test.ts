import { describe, expect, it } from "vitest";
import { can, changesBetween, correctors, effective, normalise, refuseSave, roleOf, type PolicyDoc } from "../lib/policy";
import { dueAt } from "../lib/remove";

const config = { admins: "boss-1" };
const doc = (over: Partial<PolicyDoc> = {}): PolicyDoc => ({
  admins: ["ann"], approvers: ["abe"], reviewers: ["rae"], second_person: false, retention_days: 0, names: {}, ...over,
});
const saved = (p: PolicyDoc, version = 1) => ({ version, policy: p, saved_by: "ann", saved_at: "2026-12-01T00:00:00Z", note: "", changes: [] });

describe("admin controls", () => {
  it("before anything is saved: only settings admins, nobody else", () => {
    const e = effective(null, config);
    expect(e.source).toBe("settings");
    expect(can(e, "stranger", "review", config)).toBe(false);
    expect(can(e, "stranger", "approve", config)).toBe(false);
    expect(can(e, "stranger", "delete", config)).toBe(false);
    expect(can(e, "boss-1", "admin", config)).toBe(true);
    expect(can(e, "", "view", config)).toBe(false);
  });

  it("roles stack: reviewer < approver < admin", () => {
    const e = effective(saved(doc()), config);
    expect(roleOf(e.policy, "rae")).toBe("reviewer");
    expect([can(e, "rae", "review", config), can(e, "rae", "approve", config)]).toEqual([true, false]);
    expect([can(e, "abe", "approve", config), can(e, "abe", "delete", config)]).toEqual([true, false]);
    expect([can(e, "ann", "delete", config), can(e, "ann", "admin", config)]).toEqual([true, true]);
    expect(can(e, "stranger", "view", config)).toBe(false);
    expect(can(effective(saved(doc({ reviewers: "*" })), config), "stranger", "review", config)).toBe(true);
  });

  it("a broken record locks everyone but the settings admins", () => {
    for (const bad of [{ version: 2, policy: { ...doc(), admins: [] } }, { version: 2, policy: "x" }, { version: 0, policy: doc() }, { broken: "kv down" }]) {
      const e = effective(bad, config);
      expect(e.ok).toBe(false);
      expect(can(e, "ann", "view", config)).toBe(false);
      expect(can(e, "boss-1", "admin", config)).toBe(true);
    }
  });

  it("refuses a save with no admin, or one that drops your own admin role", () => {
    expect(refuseSave(doc({ admins: [] }), "ann", config)).toMatch(/no admin/);
    expect(refuseSave(doc({ admins: ["abe"] }), "ann", config)).toMatch(/own admin role/);
    expect(refuseSave(doc({ admins: ["abe"] }), "boss-1", config)).toBe("");
    expect(refuseSave(doc({ retention_days: 1.5 }), "ann", config)).toMatch(/retention/);
  });

  it("keeps each person in their highest role only, and words the changes", () => {
    const n = normalise(doc({ admins: ["ann"], approvers: ["ann", "abe"], reviewers: ["abe", "rae"], names: { ann: "Ann", gone: "X" } }));
    expect(n).toMatchObject({ admins: ["ann"], approvers: ["abe"], reviewers: ["rae"], names: { ann: "Ann" } });
    const c = changesBetween(doc(), doc({ approvers: [], admins: ["ann", "abe"], reviewers: "*", second_person: true, retention_days: 30, names: { abe: "Abe" } }));
    expect(c).toEqual(["Abe approver → admin", "removed rae…", "anyone signed in may review", "a second person must approve", "decided contracts deleted after 30 days"]);
  });

  it("second person: those who saved real corrections", () => {
    expect(correctors([
      { action: "save", by: "rae", summary: "changed Premises, Base rent" },
      { action: "save", by: "abe", summary: "saved" },
      { action: "approve", by: "ann", summary: "approved the contract" },
    ])).toEqual(["rae"]);
  });

  it("retention counts from the decision, and never touches undecided files", () => {
    const job: any = { decided: "approved", decided_at: "2026-12-01T00:00:00Z", created_at: "2026-11-01T00:00:00Z" };
    expect(dueAt(job, 0)).toBeNull();
    expect(dueAt({ ...job, decided: null }, 30)).toBeNull();
    expect(new Date(dueAt(job, 30)!).toISOString()).toBe("2026-12-31T00:00:00.000Z");
  });
});

describe("before admin controls are saved", () => {
  const config = { admins: "ann" };
  it("lets only the settings admins in", () => {
    const e = effective(null, config);
    expect(can(e, "ann", "review", config)).toBe(true);
    expect(can(e, "stranger", "view", config)).toBe(false);
    expect(can(e, "stranger", "review", config)).toBe(false);
  });
});
