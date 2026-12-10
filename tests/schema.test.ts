import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SECTIONS } from "../lib/fields";
import { BUILT_IN, normaliseSchema, readRecord, schemaChanges } from "../lib/schema";
import { applyDecisions, emptyDecisions } from "../lib/abstract";

// Sections and fields an admin defines in the app (lib/schema.ts), and how each Tray step uses the
// ones sent with a contract. The definitions and pages below are invented.
const TRAY = join(__dirname, "..", "tray");
function load(file: string): any {
  const exports: any = {};
  new Function("exports", readFileSync(join(TRAY, file), "utf8"))(exports);
  return exports;
}
const layout = load("CON-READ.layout-step.js");
const keep = load("CON-READ.keep-step.js");
const plan = load("CON-P.plan-step.js");
const group = load("CON-P.group-step.js");
const check = load("CON-P.check-step.js");
const api = load("CON-API.read-step.js");
const transcript = load("CON-EXTRACT.transcript-step.js");

const USE = {
  id: "use_clause", label: "Permitted use", repeat: false, sort: "states what the premises may be used for",
  hint: "the permitted use clause", cues: ["permitted use"],
  fields: [{ key: "permitted_use", label: "Permitted use", kind: "text", hint: "the use the tenant may make of the premises, as printed" }],
};
const custom = () => normaliseSchema([...BUILT_IN.sections.filter((s) => s.id !== "holdover"), USE]).sections;

function dpPage(number: number, lines: string[]) {
  return { number, blocks: [{ kind: "text", lines: lines.map((text, i) => ({ text, box: { left: 0.1, top: 0.05 + i * 0.03, width: 0.6, height: 0.02 }, words: [] })) }] };
}

describe("an admin's sections are checked before they are saved", () => {
  it("the built-in list passes, and is the same list tidied", () => {
    const r = normaliseSchema(SECTIONS);
    expect(r.problems).toEqual([]);
    expect(schemaChanges(BUILT_IN.sections, r.sections)).toEqual([]);
  });

  it("refuses what Tray or the app could not use, saying why", () => {
    const bad = normaliseSchema([
      { id: "9use", label: "Use", sort: "x", fields: [{ key: "a b", label: "A", kind: "text" }] },
      { id: "dup", label: "One", sort: "x", fields: [{ key: "pick", label: "Pick", kind: "enum", options: "" }] },
      { id: "dup", label: "Two", sort: "x {$.steps.trigger}", fields: [{ key: "t", label: "T", kind: "date", tango: ["Basic Info", ""] }] },
      { id: "empty", label: "Empty", sort: "", fields: [] },
    ]);
    const text = bad.problems.join(" | ");
    expect(text).toMatch(/Use: its id must be/);
    expect(text).toMatch(/its key must be/);
    expect(text).toMatch(/list the values it can take/);
    expect(text).toMatch(/Two sections have the id "dup"/);
    expect(text).toMatch(/"\{\$" cannot be used/);
    expect(text).toMatch(/both the Tango tab and the Tango field/);
    expect(text).toMatch(/Empty: say what a page about it states/);
    expect(text).toMatch(/Empty: add at least one field/);
    expect(normaliseSchema([]).problems).toEqual(["Define at least one section."]);
  });

  it("keeps a built-in field's worked-out rule, and gives a new field none", () => {
    const sent = JSON.parse(JSON.stringify(SECTIONS));
    const term = sent.find((s: any) => s.id === "term");
    term.fields.find((f: any) => f.key === "expiration_date").derived = "made up";
    term.fields.push({ key: "break_date", label: "Break date", kind: "date", derived: "made up" });
    const t = normaliseSchema(sent).sections.find((s) => s.id === "term")!;
    expect(t.fields.find((f) => f.key === "expiration_date")!.derived).toBe(SECTIONS.find((s) => s.id === "term")!.fields.find((f) => f.key === "expiration_date")!.derived);
    expect(t.fields.find((f) => f.key === "break_date")!.derived).toBeUndefined();
    expect(t.fields.find((f) => f.key === "break_date")!.hint).toBe("break date");
  });

  it("says what changed, for the history", () => {
    const after = custom();
    after.find((s) => s.id === "rent")!.fields.pop();
    expect(schemaChanges(BUILT_IN.sections, after)).toEqual([
      "removed section Holdover", "Base rent: removed field Rent clause", "added section Permitted use (1 field)"]);
  });

  it("a stored version that no longer passes is not used", () => {
    expect(readRecord({ version: 3, sections: custom(), saved_by: "u", saved_at: "t", note: "", changes: [] })!.sections).toHaveLength(8);
    expect(readRecord({ version: 3, sections: [{ id: "x" }] })).toBeNull();
    expect(readRecord({ version: 0, sections: custom() })).toBeNull();
  });
});

describe("Tray reads with the sections the app sends", () => {
  it("CON-API passes them to CON-P, and refuses malformed ones", () => {
    const part = { url: "https://files.test/p1.pdf", first_page: 1, page_count: 3 };
    const ok = api.step({ t: { body: { action: "contract", job_id: "20261210-abc123", file_name: "L.pdf", parts: [part], sections: custom() } } });
    expect(ok.action).toBe("contract");
    expect(ok.record_input.sections.map((s: any) => s.id)).toContain("use_clause");
    const bad = api.step({ t: { body: { action: "contract", job_id: "20261210-abc123", file_name: "L.pdf", parts: [part], sections: [{ id: "x y", fields: [] }] } } });
    expect(bad.action).toBe("invalid");
    expect(bad.invalid_reason).toMatch(/sections/);
  });

  it("CON-P's plan passes them on, and each one's page description to CON-READ", () => {
    const p = plan.plan({ job_id: "j-123456", file_name: "L.pdf", parts: [{ url: "https://x/p.pdf", first_page: 1, page_count: 2 }], sections: custom() });
    expect(p.sections).toHaveLength(8);
    expect(p.sort_sections.find((s: any) => s.id === "use_clause")).toEqual({ id: "use_clause", label: "Permitted use", sort: USE.sort, cues: ["permitted use"] });
    expect(plan.plan({ job_id: "j-123456", parts: [{ url: "https://x/p.pdf", first_page: 1, page_count: 2 }] }).sort_sections).toEqual([]);
  });

  it("with none sent, CON-READ's sorting prompt lists the built-in sections exactly as before", () => {
    const out = layout.layout({ pages: [dpPage(1, ["Nothing here"])] }, 1);
    expect(out.sections_text.split("\n")).toEqual(SECTIONS.map((s) => `- "${s.id}": ${s.sort}`));
    expect(out.section_ids).toEqual(SECTIONS.map((s) => s.id));
  });

  it("CON-READ lists the sections sent, and an admin's cue words point a page to theirs", () => {
    const sort = plan.plan({ job_id: "j-123456", parts: [{ url: "https://x/p.pdf", first_page: 1, page_count: 2 }], sections: custom() }).sort_sections;
    const out = layout.layout({ pages: [dpPage(1, ["12. PERMITTED-USE", "The tenant may use the premises only as a sandwich shop."]), dpPage(2, ["22. HOLDING OVER", "The tenant holds over."])] }, 1, sort);
    expect(out.sections_text).toContain('- "use_clause": states what the premises may be used for');
    expect(out.sections_text).not.toContain('"holdover"');
    expect(out.pages[0].cues).toContain("use_clause");
    // Holdover was taken out, so its own pattern no longer tags a page.
    expect(out.pages[1].cues).not.toContain("holdover");
    const kept = keep.keep({ pages: [{ page: 1, sections: ["use_clause", "holdover", "made_up"] }, { page: 2, sections: ["holdover"] }] }, out);
    expect(kept.index[0].sections).toEqual(["use_clause"]);
    expect(kept.index[1].sections).toEqual([]);
  });

  it("CON-P groups pages into the sections sent, in their order, opening and table pages by their settings", () => {
    const sections = custom();
    sections.find((s) => s.id === "use_clause")!.tables = true;
    const index = [
      { n: 1, sections: [], cues: [], has_signatures: false },
      { n: 2, sections: [], cues: [], has_signatures: false },
      { n: 3, sections: ["use_clause"], cues: ["use_clause"], tabular: true },
      { n: 4, sections: [], cues: [], has_signatures: true },
    ];
    const g = group.group(index, [{ first_page: 1, last_page: 4, url: "https://x/words.json" }], [{ n: 3, url: "https://x/page-3.pdf" }], sections);
    expect(g.candidates.map((c: any) => c.id)).toEqual(sections.map((s) => s.id));
    const use = g.candidates.find((c: any) => c.id === "use_clause");
    expect(use.pages).toEqual([3]);
    expect(use.fields).toEqual(sections.find((s) => s.id === "use_clause")!.fields);
    expect(g.candidates.find((c: any) => c.id === "parties").pages).toEqual([1, 2, 4]);
    expect(g.table_pages).toEqual([{ n: 3, url: "https://x/page-3.pdf", ocr_url: "" }]);
    expect(g.candidates.some((c: any) => c.id === "holdover")).toBe(false);
    // None sent: the built-in list.
    expect(group.group(index, [], [], []).candidates.map((c: any) => c.id)).toEqual(SECTIONS.map((s) => s.id));
  });

  it("CON-EXTRACT asks for one row per item of a repeating section an admin added", () => {
    const spec = transcript.spec({ section: "fees", label: "Other fees", repeat: true, hint: "fees other than rent", fields: [{ key: "amount", kind: "money", hint: "the fee" }] });
    expect(spec).toContain("return one row per separate other fees item");
  });

  it("CON-P works out a value only into a field the section still has", () => {
    const fields = SECTIONS.find((s) => s.id === "term")!.fields.filter((f) => f.key !== "expiration_date");
    const row = { commencement_date: { value: "2021-04-01", ok: true, quote: "x", page: 1 }, term_length: { value: "FIVE (5) Years", ok: true, quote: "x", page: 1 } };
    const sections = [{ id: "term", section: "term", fields, rows: [row], checks: [] }];
    check.derive(sections);
    expect((row as any).expiration_date).toBeUndefined();
    const withIt = [{ id: "term", section: "term", fields: SECTIONS.find((s) => s.id === "term")!.fields, rows: [{ ...row }], checks: [] }];
    check.derive(withIt);
    expect((withIt[0].rows[0] as any).expiration_date.value).toBe("2026-03-31");
  });
});

describe("the app shows a contract with the sections it was read with", () => {
  it("an admin's section is shown and checked; one it does not have is not", () => {
    const review: any = {
      ok: true, doc_type: "Lease", flags: [], sections: [
        { id: "use_clause", section: "use_clause", label: "Permitted use", repeat: false, pages: [3], source: "sorted", note: "", status: "ready", checks: [],
          rows: [{ permitted_use: { value: "a sandwich shop", quote: "only as a sandwich shop", page: 3, ok: true } }] },
      ],
    };
    const shown = applyDecisions(review, emptyDecisions(), custom());
    expect(shown.map((s) => s.section)).toEqual(custom().map((s) => s.id));
    const use = shown.find((s) => s.section === "use_clause")!;
    expect(use.rows[0].fields[0]).toMatchObject({ key: "permitted_use", value: "a sandwich shop", ok: true });
    expect(shown.some((s) => s.section === "holdover")).toBe(false);
  });
});
