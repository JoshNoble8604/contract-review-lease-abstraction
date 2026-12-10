import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SECTIONS } from "../lib/fields";
import { RULE_INPUTS, builtinRows, compileSettings, normaliseSettings, readRecord, settingsChanges, EMPTY_SETTINGS } from "../lib/schema";
import { metrics, scoreChecks, weekOf } from "../lib/metrics";
import { hashOf, verifyChain, type AuditEvent } from "../lib/events";

describe("field settings (the Fields page)", () => {
  it("knows every built-in field a worked-out rule reads, so none of them can be hidden", () => {
    const step = readFileSync(join(__dirname, "..", "tray", "CON-P.check-step.js"), "utf8");
    const keys = SECTIONS.flatMap((s) => s.fields.map((f) => f.key));
    const read = keys.filter((k) => new RegExp(`['"\`.]${k}\\b`).test(step));
    expect(read.filter((k) => !RULE_INPUTS.has(k))).toEqual([]);
    const rows = builtinRows();
    expect(rows.find((r) => r.key === "notice_period")!.hideable).toBe(false);
    expect(rows.find((r) => r.key === "expiration_date")!.hideable).toBe(false);
    expect(rows.some((r) => r.hideable)).toBe(true);
  });

  it("no settings: the built-in list, unchanged", () => {
    const c = compileSettings(EMPTY_SETTINGS);
    expect(c.map((s) => s.id)).toEqual(SECTIONS.map((s) => s.id));
    expect(c.flatMap((s) => s.fields).length).toBe(SECTIONS.flatMap((s) => s.fields).length);
  });

  it("gives new fields and sections stored names once, and keeps them", () => {
    const { settings, problems } = normaliseSettings({
      sections: [{ label: "Signage", about: "states what signs the tenant may put up" }],
      custom: [{ label: "Sign size", section: "signage", type: "text", guide: "" }, { label: "Rent (2)", section: "rent", type: "money" }],
    });
    expect(problems).toEqual([]);
    expect(settings.sections[0].id).toBe("signage");
    expect(settings.custom.map((c) => c.key)).toEqual(["sign_size", "rent_2"]);
    const again = normaliseSettings({ ...settings, custom: settings.custom.map((c) => ({ ...c, label: c.label + " renamed" })) });
    expect(again.settings.custom.map((c) => c.key)).toEqual(["sign_size", "rent_2"]);
  });

  it("refuses what would break the pipeline", () => {
    const bad = (s: any) => normaliseSettings(s).problems.join(" ");
    expect(bad({ custom: [{ label: "X", section: "nowhere", type: "text" }] })).toMatch(/choose the section/);
    expect(bad({ custom: [{ label: "X", section: "rent", type: "rocket" }] })).toMatch(/kind of value/);
    expect(bad({ sections: [{ label: "Lonely", about: "x" }] })).toMatch(/add at least one field/);
    expect(bad({ custom: [{ label: "X {$.steps}", section: "rent", type: "text" }] })).toMatch(/\{\$/);
    expect(bad({ fields: { "term.expiration_date": { hidden: true } } })).toMatch(/cannot be hidden/);
    expect(bad({ custom: [{ key: "annual_amount", label: "Clash", section: "rent", type: "money" }] })).toMatch(/stored name/);
  });

  it("an older version that held whole sections is still read; a broken new one is not", () => {
    expect(readRecord({ version: 2, sections: SECTIONS, saved_by: "a", saved_at: "t", note: "", changes: [] })?.sections.length).toBe(SECTIONS.length);
    expect(readRecord({ version: 3, settings: { fields: { "x.y": { label: "?" } }, custom: [], sections: [] } })).toBeNull();
  });

  it("says what changed, in words", () => {
    const after = normaliseSettings({ fields: { "term.commencement_date": { label: "Start" } }, custom: [{ label: "Use", section: "premises", type: "text" }] }).settings;
    expect(settingsChanges(EMPTY_SETTINGS, after)).toEqual(['Commencement date shown as "Start"', "added field Use"]);
  });
});

describe("metrics and checks", () => {
  const job = (id: string, extra: any = {}) => ({ id, file_name: `${id}.pdf`, created_at: "2026-12-07T10:00:00Z", page_count: 10, status: "ready", held: 0, parts: [], message: "", ...extra }) as any;
  it("counts what went through with nothing held, what people corrected, and what checks found", () => {
    const jobs = [
      job("a", { held_why: [], stats: { fields: 10, corrected: 0, corrected_keys: [] }, saves: 1, doc_type: "Lease" }),
      job("b", { held_why: ["Every value found on the page"], stats: { fields: 10, corrected: 2, corrected_keys: ["rent.annual_amount", "term.term_length"] }, saves: 1, doc_type: "Lease" }),
      job("c", { status: "failed" }),
    ];
    const m = metrics(jobs);
    expect(m).toMatchObject({ docs: 2, straight: 1, reviewed: 2, fieldsReviewed: 20, corrected: 2, failed: 1 });
    expect(m.reasons).toEqual([{ reason: "Every value found on the page", count: 1 }]);
    expect(m.weeks[0].week).toBe(weekOf("2026-12-07T10:00:00Z"));
    const sc = scoreChecks(jobs, new Map([["a", { job_id: "a", checked_by: "r", checked_at: "t", fields: 8, right: 7, wrong: ["rent.annual_amount"] }]]));
    expect(sc).toMatchObject({ contracts: 1, fields: 8, right: 7, autoContracts: 1, autoRight: 7 });
    expect(sc.wrongBy).toEqual([["rent.annual_amount", 1]]);
  });
});

describe("audit chain", () => {
  const ev = (prev: string, at: string, action = "upload"): AuditEvent => {
    const base = { at, by: "u", action, target: "t", ok: true, detail: "", prev };
    return { ...base, hash: hashOf(base) };
  };
  it("finds an altered event and a missing one, but not the oldest one's predecessor", () => {
    const a = ev("older-than-shown", "2026-12-01T00:00:00Z"), b = ev(a.hash, "2026-12-02T00:00:00Z"), c = ev(b.hash, "2026-12-03T00:00:00Z");
    expect(verifyChain([c, b, a]).ok).toBe(true);
    expect(verifyChain([c, a]).problems.join()).toMatch(/missing/);
    expect(verifyChain([{ ...b, detail: "x" }, a]).problems.join()).toMatch(/altered/);
  });
});
