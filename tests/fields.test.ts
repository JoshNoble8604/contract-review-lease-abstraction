import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { SECTIONS } from "../lib/fields";
import { wrapStep } from "../tools/sync.mjs";
import { datesIn, numbersIn, quoteIn, norm, toDate } from "../lib/verify";

// The places code is shared between the app and Tray (tools/sync.mjs), and the Tray files' own rules.
const TRAY = join(__dirname, "..", "tray");
function load(file: string): any {
  const exports: any = {};
  new Function("exports", readFileSync(join(TRAY, file), "utf8"))(exports);
  return exports;
}

describe("the app and Tray agree", () => {
  it("CON-P's grouping step carries the same sections and fields as lib/fields.ts (run node tools/sync.mjs)", () => {
    expect(load("CON-P.group-step.js").SECTIONS).toEqual(SECTIONS);
  });
  it("lib/check-step.gen.ts is CON-EXTRACT's check step as it is now (run node tools/sync.mjs)", () => {
    const step = readFileSync(join(TRAY, "CON-EXTRACT.check-step.js"), "utf8");
    expect(readFileSync(join(__dirname, "..", "lib", "check-step.gen.ts"), "utf8")).toBe(wrapStep(step));
  });
  it("every field has a kind it can be checked as, and options where it is a choice", () => {
    for (const s of SECTIONS) for (const f of s.fields) {
      expect(["text", "date", "money", "number", "enum", "yesno", "clause"]).toContain(f.kind);
      if (f.kind === "enum") expect(f.options?.length).toBeGreaterThan(1);
      expect(f.key).toMatch(/^[a-z0-9_]{1,40}$/);
    }
    expect(new Set(SECTIONS.map((s) => s.id)).size).toBe(SECTIONS.length);
  });
});

describe("the Tray files", () => {
  const files = readdirSync(TRAY).filter((f) => f.endsWith(".js"));
  it("no script holds {$. , which Tray would try to fill in (even in a comment)", () => {
    for (const f of files) expect(readFileSync(join(TRAY, f), "utf8"), f).not.toContain("{$.");
  });
  it("the prompts only refer to steps their workflow has", () => {
    const read = readFileSync(join(TRAY, "CON-READ.sort-prompt.txt"), "utf8").match(/\{\$\.steps\.[\w-]+/g);
    expect([...new Set(read)].sort()).toEqual(["{$.steps.script-1", "{$.steps.trigger"]);
    const ext = readFileSync(join(TRAY, "CON-EXTRACT.prompt.txt"), "utf8").match(/\{\$\.steps\.[\w.-]+\}/g);
    expect([...new Set(ext)].sort()).toEqual(["{$.steps.script-2.result.spec}", "{$.steps.script-2.result.transcript}", "{$.steps.trigger.data.file_name}"]);
  });
  it("the manifest names every hand-written step file", () => {
    const listed = readFileSync(join(TRAY, "manifest.tsv"), "utf8").split("\n").filter((l) => l && !l.startsWith("#")).map((l) => l.split("\t")[3]);
    const all = readdirSync(TRAY).filter((f) => /\.(js|txt)$/.test(f));
    expect(listed.sort()).toEqual(all.sort());
  });
});

describe("reading a date as a lease prints it", () => {
  it.each([
    ["April 1, 2021", "2021-04-01"],
    ["April 1st, 2021", "2021-04-01"],
    ["the 1st day of April, 2021", "2021-04-01"],
    ["the first day of April 2021", "2021-04-01"],
    ["the twenty-first day of June, 2023", "2023-06-21"],
    ["1 April 2021", "2021-04-01"],
    ["01-Apr-21", "2021-04-01"],
    ["2021-04-01", "2021-04-01"],
  ])("%s", (text, iso) => {
    expect(datesIn(text)).toContain(iso);
  });
  it("reads a numeric date both day/month and month/day, as leases come from both sides of the Atlantic", () => {
    expect(datesIn("commencing 01/04/2021")).toEqual(["2021-01-04", "2021-04-01"]);
    expect(datesIn("on 31/01/2028")).toEqual(["2028-01-31"]);
  });
  it("takes a typed value in any of those forms", () => {
    expect(toDate("2021-4-1")).toBe("2021-04-01");
    expect(toDate("January 31, 2028")).toBe("2028-01-31");
    expect(toDate("soon")).toBeNull();
  });
});

describe("reading amounts and quotes", () => {
  it("finds every figure, with or without currency signs and thousands separators", () => {
    expect(numbersIn("$52,448.00 per annum, payable in monthly installments of $4,370.67")).toEqual([52448, 4370.67]);
    expect(numbersIn("A$ 52 448 per year")).toContain(52448);
  });
  it("matches a quote however the page broke its lines, curled its quotes or spaced its punctuation", () => {
    const page = norm("Tenant shall not assign this Lease or sublet the Premises without Landlord’s prior\nwritten consent , which shall not be unreasonably with-\nheld.");
    expect(quoteIn("without Landlord's prior written consent, which shall not be unreasonably withheld.", page)).toBe(true);
    expect(quoteIn("Tenant shall not assign ... unreasonably withheld", page)).toBe(true);
    expect(quoteIn("unreasonably withheld ... Tenant shall not assign", page)).toBe(false);
    expect(quoteIn("Tenant may assign freely", page)).toBe(false);
  });
});

import { FIELDS_VERSION } from "../lib/fields";
import { readFileSync as rf } from "node:fs";
describe("the field version", () => {
  it("is the one CON-P writes on every review", () => {
    const src = rf(require("node:path").join(__dirname, "..", "tray", "CON-P.check-step.js"), "utf8");
    expect(src).toContain(`fields_version: ${FIELDS_VERSION},`);
  });
});
