import { describe, it, expect } from "vitest";
import { applyDecisions, bucketOf, emptyDecisions, mergeEdit, openFlags, toCheck, whyLine, type Decisions } from "../lib/abstract";
import { abstractBlocks, contractJson, tangoRows, toCsv } from "../lib/export";
import type { Review, Section } from "../lib/types";

// An invented lease's read, as CON-P returns it, with the words the app keeps for its pages.
const W = (n: number, text: string) => ({ n, w: text.split(" ").map((t, i) => [t, 0.01 * i, 0.1, 0.01, 0.01, 0.99] as [string, number, number, number, number, number]) });
const words = { v: 1, pages: [
  W(1, "COMMERCIAL LEASE AGREEMENT between HARBOR POINT PROPERTIES LLC (Landlord) and SANDWICH CO LLC (Tenant). Premises: 7000 Harbor Point Circle, Hanover, Maryland 21076 Commencement Date: April 1, 2021 Expiration Date: January 31, 2028"),
  W(2, "Lease Year 1: $52,448.00 per annum, payable in monthly installments of $4,370.67 Lease Year 2: $54,021.44 per annum"),
] };
const f = (value: string, quote: string, page: number | null, ok = true, extra: object = {}) => ({ value, quote, page, ok, why: ok ? `Found on page ${page}.` : "x", ...extra });
const section = (id: string, label: string, pages: number[], rows: any[], repeat = false, checks: any[] = []): Section =>
  ({ id, section: id, label, repeat, pages, source: "sorted", rows, note: "", checks, status: "ready" });
const review = {
  doc_type: "Lease", page_count: 2, page_index: [], words,
  flags: [{ page: 2, reason: "Mentions a security deposit, but was not read for that section" }],
  sections: [
    section("parties", "Document and parties", [1], [{ document_type: f("Lease", "COMMERCIAL LEASE AGREEMENT", 1), tenant_name: f("SANDWICH CO LLC", "SANDWICH CO LLC (Tenant)", 1),
      landlord_name: f("HARBOR POINT PROPERTIES LLC", "HARBOR POINT PROPERTIES LLC (Landlord)", 1) }]),
    section("premises", "Premises", [1], [{ street: f("7000 Harbor Point Circle", "Premises: 7000 Harbor Point Circle, Hanover", 1), city: f("Hanover", "Hanover, Maryland 21076", 1) }]),
    section("term", "Term", [1], [{ commencement_date: f("2021-04-01", "Commencement Date: April 1, 2021", 1), expiration_date: f("2028-01-31", "Expiration Date: January 31, 2028", 1) }]),
    section("rent", "Base rent", [2], [
      { annual_amount: f("52448.00", "Lease Year 1: $52,448.00 per annum", 2), effective_from: f("2021-04-01", "Lease Year 1", 2, false, { inferred: true }) },
      { annual_amount: f("54021.44", "Lease Year 2: $54,021.44 per annum", 2) },
    ], true),
  ],
} as unknown as Review;
const sec = (d: Decisions, id: string) => applyDecisions(review, d).find((s) => s.section === id)!;
const field = (d: Decisions, id: string, key: string, row = 0) => sec(d, id).rows[row].fields.find((x) => x.key === key)!;

describe("the abstract as read", () => {
  it("shows every section in order, with the ones the read did not return as not found", () => {
    const shown = applyDecisions(review, emptyDecisions());
    expect(shown.map((s) => s.section)).toEqual(["parties", "premises", "term", "rent", "renewal", "deposit", "subletting", "holdover"]);
    expect(shown.find((s) => s.section === "deposit")).toMatchObject({ pages: [], open: false });
  });
  it("needs a person only where a check failed: the worked-out rent date, and the flagged page", () => {
    const shown = applyDecisions(review, emptyDecisions());
    expect(shown.filter((s) => s.open).map((s) => s.section)).toEqual(["rent"]);
    expect(toCheck(review, emptyDecisions())).toBe(2);
  });
  it("fills every field of a section, empty where the read had nothing", () => {
    expect(field(emptyDecisions(), "premises", "zip")).toMatchObject({ value: "", empty: true, ok: true });
  });
});

describe("a reviewer's changes over the read", () => {
  it("checks a typed value against the read's quote, and keeps what was read", () => {
    const d: Decisions = { ...emptyDecisions(), sections: { premises: { values: { "0.city": "Baltimore" } } } };
    const c = field(d, "premises", "city");
    expect(c).toMatchObject({ value: "Baltimore", ok: false, was: "Hanover" });
    expect(sec(d, "premises").open).toBe(true);
  });
  it("takes a value with its own words from the page, and checks it there", () => {
    const d: Decisions = { ...emptyDecisions(), sections: { rent: { values: { "0.effective_from": "2021-04-01" }, quotes: { "0.effective_from": { text: "Commencement Date: April 1, 2021", page: 1 } } } } };
    expect(field(d, "rent", "effective_from")).toMatchObject({ ok: true, page: 1 });
    expect(sec(d, "rent").open).toBe(false);
  });
  it("writes a typed date in house form, and refuses one that is not a date", () => {
    const d: Decisions = { ...emptyDecisions(), sections: { term: { values: { "0.expiration_date": "January 31, 2028", "0.commencement_date": "soon" } } } };
    expect(field(d, "term", "expiration_date")).toMatchObject({ value: "2028-01-31", ok: true });
    expect(field(d, "term", "commencement_date").why).toMatch(/not a date/);
  });
  it("a confirmed section needs nobody", () => {
    const d: Decisions = { ...emptyDecisions(), sections: { rent: { confirmed: true } } };
    expect(sec(d, "rent").open).toBe(false);
  });
  it("adds a rent period, and leaves out one a person took out", () => {
    const d: Decisions = { ...emptyDecisions(), sections: { rent: { rows: 3, removed_rows: [1], values: { "2.annual_amount": "55000" } } } };
    const rent = sec(d, "rent");
    expect(rent.rows.map((r) => [r.index, r.added, r.removed])).toEqual([[0, false, false], [1, false, true], [2, true, false]]);
    expect(abstractBlocks([rent]).map((b) => b.title)).toEqual(["Base rent 1 of 2", "Base rent 2 of 2"]);
  });
  it("asks a lease for what it must state, and stops asking once it is called an amendment", () => {
    const d: Decisions = { ...emptyDecisions(), sections: { premises: { values: { "0.street": "" } } } };
    expect(sec(d, "premises").liveChecks.find((c) => c.key === "required")?.detail).toBe("Not found: Street.");
    const amend = mergeEdit(d.sections.premises, {});
    const d2: Decisions = { ...d, sections: { premises: amend, parties: { values: { "0.document_type": "Amendment" }, quotes: { "0.document_type": { text: "COMMERCIAL LEASE AGREEMENT", page: 1 } } } } };
    expect(sec(d2, "premises").liveChecks.find((c) => c.key === "required")).toBeUndefined();
  });
  it("merges edits field by field", () => {
    expect(mergeEdit({ values: { "0.a": "1" }, confirmed: true }, { values: { "0.b": "2" } })).toEqual({ values: { "0.a": "1", "0.b": "2" }, confirmed: true });
  });
  it("a flagged page looked at is no longer open", () => {
    expect(openFlags(review, { ...emptyDecisions(), pages: { "2": "checked" } })).toEqual([]);
  });
});

describe("what leaves the app", () => {
  it("puts each field under its Tango tab and field name, with page and status", () => {
    const rows = tangoRows(applyDecisions(review, emptyDecisions()));
    expect(rows.find((r) => r[1] === "Lease City")).toEqual(["Address & Other Info", "Lease City", "", "Hanover", "1", "found on page", "Premises", "City", "Hanover, Maryland 21076"]);
    expect(rows.filter((r) => r[1] === "Annual Amount").map((r) => [r[2], r[3]])).toEqual([["1", "52448.00"], ["2", "54021.44"]]);
    expect(rows.find((r) => r[1] === "Effective From")?.[5]).toBe("to check");
  });
  it("gives downstream systems plain values by section, and each field with its page and status", () => {
    const doc = contractJson({ id: "c1", file_name: "Lease.pdf", finished_at: "2026-12-01T00:00:00Z", schema_version: 3 },
      applyDecisions(review, emptyDecisions()), { state: "approved", by: "abe", at: "2026-12-02T00:00:00Z" }, "Lease");
    expect(doc.contract).toEqual({ id: "c1", file_name: "Lease.pdf", document_type: "Lease", read_at: "2026-12-01T00:00:00Z", fields_version: 3 });
    expect(doc.decision).toEqual({ status: "approved", by: "abe", at: "2026-12-02T00:00:00Z" });
    expect((doc.data.premises as any).city).toBe("Hanover");
    expect((doc.data.rent as any[]).map((r) => r.annual_amount)).toEqual(["52448.00", "54021.44"]);
    expect(doc.fields.find((x) => x.key === "city")).toMatchObject({ section: "premises", row: null, page: 1, status: "found on page",
      tango_tab: "Address & Other Info", tango_field: "Lease City" });
    expect(doc.fields.find((x) => x.key === "effective_from")).toMatchObject({ row: 1, status: "to check" });
    expect(JSON.parse(JSON.stringify(doc))).toEqual(doc);
  });
  it("writes CSV a spreadsheet cannot run", () => {
    expect(toCsv([["=HYPERLINK(\"x\")", "a,b", "plain"]])).toBe("\"'=HYPERLINK(\"\"x\"\")\",\"a,b\",plain\r\n");
  });
});

describe("the queue", () => {
  const job = { status: "ready", held: 1, open: 2, open_sections: 1, open_pages: 1, page_count: 6, doc_type: "Lease" } as any;
  it("says why a contract needs a person", () => {
    expect(bucketOf(job)).toBe("needs_review");
    expect(whyLine(job)).toEqual({ text: "Lease · 1 section to check · 1 page flagged", tone: "red" });
    expect(whyLine({ ...job, open: 0, open_sections: 0, open_pages: 0 })).toEqual({ text: "Lease · All checks passed", tone: "" });
  });
});

describe("worked-out values and older reads", () => {
  const worked: any = f("2028-01-31", "", null, true, { inferred: true, derived: "commencement 2021-04-01 plus 7 years" });
  const r2 = { ...review, fields_version: 2, sections: review.sections.map((s) => s.section === "term"
    ? { ...s, rows: [{ commencement_date: s.rows[0].commencement_date, expiration_date: worked }] } : s) } as unknown as Review;
  const exp = (d: Decisions) => applyDecisions(r2, d).find((s) => s.section === "term")!.rows[0].fields.find((x) => x.key === "expiration_date")!;

  it("keeps a worked-out value put back unchanged as it was", () => {
    const d = { ...emptyDecisions(), sections: { term: { values: { "0.expiration_date": "2028-01-31" } } } };
    expect(exp(d)).toMatchObject({ ok: true, derived: worked.derived });
  });

  it("holds a worked-out value once a person changes what it was worked out from", () => {
    const d = { ...emptyDecisions(), sections: { term: { values: { "0.commencement_date": "2021-05-01" } } } };
    expect(exp(d)).toMatchObject({ ok: false });
    expect(exp(d).why).toMatch(/since changed/);
    expect(exp(emptyDecisions())).toMatchObject({ ok: true });
  });

  it("holds a field whose meaning changed since an older read", () => {
    const old = { ...review, sections: [...review.sections, section("renewal", "Renewal options", [2], [{ option_uom: f("Years", "five (5) years", 2) }], true)] } as unknown as Review;
    const uom = applyDecisions(old, emptyDecisions()).find((s) => s.section === "renewal")!.rows[0].fields.find((x) => x.key === "option_uom")!;
    expect(uom).toMatchObject({ ok: false });
    expect(uom.why).toMatch(/means changed/);
    const now = applyDecisions({ ...old, fields_version: 2 } as unknown as Review, emptyDecisions()).find((s) => s.section === "renewal")!.rows[0].fields.find((x) => x.key === "option_uom")!;
    expect(now.ok).toBe(true);
  });
});

import { readingOk, keepReadings, ocrPartPath, ocrTablePath } from "../lib/ocr";

describe("saved readings: kept from a finished review, reused on a re-read", () => {
  const reading = JSON.stringify({ contractVersion: "1.3.0", pages: [{ number: 1, blocks: [] }] });
  it("a reading another collector saved first still counts as kept", async () => {
    const reading2 = JSON.stringify({ pages: [{ number: 1 }] });
    const ctx = { http: { get: () => ({ text: async () => reading2 }) }, log: { warn: () => undefined },
      files: () => ({ put: async () => { throw new Error("409 already saved by another concurrent process"); }, head: async () => ({ size: 10 }) }) };
    const job: any = { id: "j2" };
    await keepReadings(ctx as any, job, { ocr_files: { parts: [{ first_page: 1, url: "https://workflow-file-uploads.s3.us-west-2.amazonaws.com/o" }], tables: [] } });
    expect(job.ocr.parts).toEqual([1]);
  });

  it("a saved reading must have pages", () => {
    expect(readingOk(reading)).toBe(true);
    expect(readingOk(JSON.stringify(reading))).toBe(true);
    expect(readingOk(JSON.stringify({ pages: [] }))).toBe(false);
    expect(readingOk("<Error>AccessDenied</Error>")).toBe(false);
  });

  it("copies each part's and table page's reading and notes them on the job; a bad one is skipped", async () => {
    const put: Record<string, string> = {};
    const bodies: Record<string, string> = { "https://workflow-file-uploads.s3.us-west-2.amazonaws.com/o1": reading, "https://workflow-file-uploads.s3.us-west-2.amazonaws.com/o21": "<Error/>", "https://workflow-file-uploads.s3.us-west-2.amazonaws.com/t2": reading };
    const ctx = { http: { get: (u: string) => ({ text: async () => bodies[u] }) }, files: () => ({ put: async (p: string, d: string) => { put[p] = d; } }), log: { warn: () => undefined } };
    const job: any = { id: "j1", ocr: { parts: [41], tables: [] } };
    await keepReadings(ctx, job, { ocr_files: { parts: [{ first_page: 1, url: "https://workflow-file-uploads.s3.us-west-2.amazonaws.com/o1" }, { first_page: 21, url: "https://workflow-file-uploads.s3.us-west-2.amazonaws.com/o21" }], tables: [{ n: 2, url: "https://workflow-file-uploads.s3.us-west-2.amazonaws.com/t2" }, { n: 3, url: "file:///x" }] } });
    expect(job.ocr).toEqual({ parts: [1, 41], tables: [2] });
    expect(Object.keys(put).sort()).toEqual([ocrPartPath("j1", 1), ocrTablePath("j1", 2)].sort());
    expect(ocrPartPath("j1", 1)).toBe("contracts/j1/ocr-part-0001.json");
  });
});
