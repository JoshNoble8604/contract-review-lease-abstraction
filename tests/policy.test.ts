import { describe, expect, it } from "vitest";
import { can, changesBetween, correctors, effective, normalise, refuseSave, roleOf, rolesOf, type PolicyDoc } from "../lib/policy";
import { dueAt } from "../lib/remove";

const config = { admins: "boss-1" };
const doc = (over: Partial<PolicyDoc> = {}): PolicyDoc => ({ second_person: false, retention_days: 0, names: {}, ...over });
const saved = (p: PolicyDoc, version = 1) => ({ version, policy: p, saved_by: "ann", saved_at: "2026-12-01T00:00:00Z", note: "", changes: [] });

describe("roles from Helix", () => {
  it("nobody without a role; settings admins always; nobody signed out", () => {
    const e = effective(null, config);
    expect(e.source).toBe("settings");
    expect(can(e, "stranger", "view", config, [])).toBe(false);
    expect(can(e, "stranger", "view", config, ["someone_elses_role"])).toBe(false);
    expect(can(e, "boss-1", "admin", config, [])).toBe(true);
    expect(can(e, "", "view", config, ["admin"])).toBe(false);
  });

  it("roles stack: reviewer < approver < admin; fields editor only changes fields", () => {
    const e = effective(saved(doc()), config);
    expect(roleOf(["reviewer", "approver"])).toBe("approver");
    expect([can(e, "rae", "review", config, ["reviewer"]), can(e, "rae", "approve", config, ["reviewer"]), can(e, "rae", "fields", config, ["reviewer"])]).toEqual([true, false, false]);
    expect([can(e, "abe", "approve", config, ["approver"]), can(e, "abe", "delete", config, ["approver"])]).toEqual([true, false]);
    expect([can(e, "ann", "delete", config, ["admin"]), can(e, "ann", "admin", config, ["admin"]), can(e, "ann", "fields", config, ["admin"])]).toEqual([true, true, true]);
    expect([can(e, "fae", "view", config, ["fields_editor"]), can(e, "fae", "review", config, ["fields_editor"]), can(e, "fae", "fields", config, ["fields_editor"])]).toEqual([true, false, true]);
  });

  it("reads only this app's roles from the platform", () => {
    expect(rolesOf({ identity: { user: { roles: ["admin", "other", "reviewer"] } } })).toEqual(["reviewer", "admin"]);
    expect(rolesOf({ identity: null })).toEqual([]);
  });

  it("a broken record locks everyone but the settings admins", () => {
    for (const bad of [{ version: 2, policy: { ...doc(), second_person: "yes" } }, { version: 2, policy: "x" }, { version: 0, policy: doc() }, { broken: "kv down" }]) {
      const e = effective(bad, config);
      expect(e.ok).toBe(false);
      expect(can(e, "ann", "view", config, ["admin"])).toBe(false);
      expect(can(e, "boss-1", "admin", config)).toBe(true);
    }
  });

  it("refuses a policy that fails its check", () => {
    expect(refuseSave(doc({ retention_days: 1.5 }))).toMatch(/retention/);
    expect(refuseSave(doc())).toBe("");
  });

  it("drops rejection owners who don't handle rejections, keeps names only for owners, and words the changes", () => {
    const n = normalise(doc({ names: { abe: "Abe", gone: "X" }, reject_owners: { unsigned: "abe", wrong_property: "rae" } }), new Set(["abe"]));
    expect(n).toEqual({ second_person: false, retention_days: 0, names: { abe: "Abe" }, reject_owners: { unsigned: "abe" } });
    expect(normalise(doc({ reject_owners: { unsigned: "rae" } }), null).reject_owners).toEqual({ unsigned: "rae" });
    const c = changesBetween(doc(), doc({ second_person: true, retention_days: 30, names: { abe: "Abe" }, reject_owners: { unsigned: "abe" } }));
    expect(c).toEqual(["a second person must approve", "decided contracts deleted after 30 days", "\"unsigned\" rejections go to Abe"]);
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
