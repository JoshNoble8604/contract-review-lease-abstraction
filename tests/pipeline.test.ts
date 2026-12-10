import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// The Tray step scripts are plain JS pasted verbatim into Tray; load them the way Tray runs them.
// The lease below is invented: no customer document is ever put in a test.
function load(file: string): any {
  const exports: any = {};
  new Function("exports", readFileSync(join(__dirname, "..", "tray", file), "utf8"))(exports);
  return exports;
}
const layout = load("CON-READ.layout-step.js");
const keep = load("CON-READ.keep-step.js");
const plan = load("CON-P.plan-step.js");
const group = load("CON-P.group-step.js");
const check = load("CON-P.check-step.js");
const pick = load("CON-EXTRACT.pages-step.js");
const transcript = load("CON-EXTRACT.transcript-step.js");
const extractCheck = load("CON-EXTRACT.check-step.js");
const tablesStep = load("CON-P.tables-step.js");
const attach = load("CON-P.attach-step.js");

// A DP-READ page from lines of text, one line per 3% of the page.
function dpPage(number: number, lines: string[]) {
  return {
    number,
    blocks: [{ kind: "text", lines: lines.map((text, i) => ({ text, box: { left: 0.1, top: 0.05 + i * 0.03, width: 0.6, height: 0.02 },
      words: text.split(" ").map((w, k) => ({ text: w, box: { left: 0.1 + k * 0.05, top: 0.05 + i * 0.03, width: 0.04, height: 0.02 }, confidence: 0.99 })) })) }],
  };
}

const P1 = ["COMMERCIAL LEASE AGREEMENT",
  "THIS LEASE is made as of April 1, 2021 between HARBOR POINT PROPERTIES LLC (\"Landlord\") and",
  "SANDWICH CO REAL ESTATE, LLC (\"Tenant\").",
  "BASIC LEASE INFORMATION",
  "Premises: Unit 344, Harbor Point Mall, 7000 Harbor Point Circle, Hanover, Maryland 21076",
  "Rentable Area: approximately 800 square feet",
  "Commencement Date: April 1, 2021",
  "Expiration Date: January 31, 2028"];
const P2 = ["ARTICLE 4 - RENT",
  "4.1 Minimum Annual Rent. Tenant shall pay Minimum Annual Rent as follows:",
  "Lease Year 1: $52,448.00 per annum, payable in monthly installments of $4,370.67",
  "Lease Year 2: $54,021.44 per annum, payable in monthly installments of $4,501.79",
  "Rent is due on the first day of each calendar month."];
const P3 = ["ARTICLE 5 - SECURITY DEPOSIT",
  "Tenant shall deposit with Landlord the sum of $360.00 as a security deposit.",
  "ARTICLE 6 - OPTION TO EXTEND",
  "Tenant shall have one (1) option to extend the Term for five (5) years, by notice given",
  "not less than 180 days before the Expiration Date."];
const P4 = ["ARTICLE 14 - ASSIGNMENT AND SUBLETTING",
  "14.1 Tenant shall not assign this Lease or sublet the Premises without Landlord's prior",
  "written consent, which shall not be unreasonably withheld."];
const P5 = ["ARTICLE 22 - HOLDING OVER",
  "22.1 If Tenant holds over after the Expiration Date, Tenant shall pay rent at 150% of",
  "the Minimum Annual Rent then in effect.",
  "Any security deposit is returned within thirty days of the end of the Term."];
const P6 = ["NOTICES. Notices to Landlord: Harbor Point Properties LLC, 225 West Washington Street,",
  "Indianapolis, Indiana 46204-3438",
  "IN WITNESS WHEREOF the parties have signed this Lease.",
  "LANDLORD: ______________ TENANT: ______________"];

type Sort = { page: number; sections: string[]; doc_type?: string | null; heading?: string | null; has_signatures?: boolean };

/** Run a part through CON-READ's two scripts, with the model's sort given. */
function readPart(firstPage: number, texts: string[][], sorts: Sort[]) {
  const doc = { pages: texts.map((t, i) => dpPage(i + 1, t)) };
  const lay = layout.step({ doc, t: { data: { part: { first_page: firstPage } } } });
  return keep.step({ model: JSON.stringify({ pages: sorts }), layout: lay });
}
const partFile = (p: ReturnType<typeof readPart>, k: number) => ({ first_page: p.index[0].n, last_page: p.index[p.index.length - 1].n, url: `part-${k}`, body: { pages: p.pages } });

/** CON-EXTRACT for one candidate: fetch its pages from the part files, write the transcript, check what the model said. */
function extract(c: any, files: Record<string, any>, model: unknown) {
  expect(c.fetch).toHaveLength(3);
  const [body1, body2, body3] = c.fetch.map((u: string) => JSON.stringify(files[u]));
  const pages = pick.step({ body1, body2, body3, t: { data: { candidate: c } } }).pages;
  const t = transcript.step({ pages, t: { data: { candidate: c } } });
  expect(t.transcript).toContain(`=== PAGE ${c.pages[0]} ===`);
  expect(t.spec).toContain(`SECTION: ${c.label}`);
  return extractCheck.step({ pages, model: JSON.stringify(model), t: { data: { candidate: c } } });
}

function run(parts: ReturnType<typeof readPart>[], models: Record<string, unknown>, errors: any[] = [], pageCount?: number) {
  const index = parts.flatMap((p) => p.index);
  const pf = parts.map((p, i) => partFile(p, i + 1));
  const bodies = Object.fromEntries(pf.map((f) => [f.url, f.body]));
  const part_files = pf.map(({ body, ...f }) => f);
  const g = group.step({ index, part_files });
  const total = pageCount ?? index.length;
  const pl = plan.plan({ job_id: "j1", file_name: "lease.pdf", parts: [{ url: "https://a", first_page: 1, page_count: Math.min(20, total) }] });
  pl.page_count = total;
  const sections = g.to_read.filter((c: any) => !errors.some((e) => e.ref === c.id)).map((c: any) => extract(c, bodies, models[c.id] ?? { rows: [] }));
  return { g, r: check.step({ plan: pl, index, candidates: g.candidates, sections, errors, part_files }) };
}

const v = (value: string | null, quote = "", page: number | null = null, inferred = false) => ({ value, quote, page, inferred });
const LEASE_MODELS: Record<string, unknown> = {
  parties: { rows: [{
    document_type: v("Lease", "COMMERCIAL LEASE AGREEMENT", 1),
    agreement_date: v("2021-04-01", "THIS LEASE is made as of April 1, 2021", 1),
    tenant_name: v("SANDWICH CO REAL ESTATE, LLC", "SANDWICH CO REAL ESTATE, LLC (\"Tenant\")", 1),
    landlord_name: v("HARBOR POINT PROPERTIES LLC", "HARBOR POINT PROPERTIES LLC (\"Landlord\")", 1),
    landlord_address_1: v("225 West Washington Street", "Harbor Point Properties LLC, 225 West Washington Street,", 6),
    landlord_city: v("Indianapolis", "Indianapolis, Indiana 46204-3438", 6),
    landlord_state: v("Indiana", "Indianapolis, Indiana 46204-3438", 6),
    landlord_zip: v("46204-3438", "Indianapolis, Indiana 46204-3438", 6),
    landlord_country: v("USA", "", null, true),
  }], note: "" },
  premises: { rows: [{
    located_in: v("Harbor Point Mall", "Premises: Unit 344, Harbor Point Mall", 1),
    street: v("7000 Harbor Point Circle", "7000 Harbor Point Circle, Hanover, Maryland 21076", 1),
    unit: v("Unit 344", "Premises: Unit 344", 1),
    city: v("Hanover", "Hanover, Maryland 21076", 1),
    state: v("Maryland", "Hanover, Maryland 21076", 1),
    zip: v("21076", "Hanover, Maryland 21076", 1),
    rentable_area: v("800", "Rentable Area: approximately 800 square feet", 1),
    area_measure: v("Square Feet", "800 square feet", 1),
    area_comments: v("approximately", "approximately 800 square feet", 1),
  }] },
  term: { rows: [{
    commencement_date: v("2021-04-01", "Commencement Date: April 1, 2021", 1),
    expiration_date: v("2028-01-31", "Expiration Date: January 31, 2028", 1),
  }] },
  rent: { rows: [
    { effective_from: v("2021-04-01", "Lease Year 1: $52,448.00 per annum", 2, true), annual_amount: v("52448.00", "Lease Year 1: $52,448.00 per annum", 2),
      period_amount: v("4370.67", "payable in monthly installments of $4,370.67", 2), frequency: v("Monthly", "payable in monthly installments", 2),
      due_day: v("first day of each calendar month", "Rent is due on the first day of each calendar month.", 2), currency: v("USD", "", null, true) },
    { annual_amount: v("54021.44", "Lease Year 2: $54,021.44 per annum", 2), period_amount: v("4501.79", "monthly installments of $4,501.79", 2),
      frequency: v("Monthly", "payable in monthly installments", 2), currency: v("USD", "", null, true) },
  ] },
  renewal: { rows: [{
    option_length: v("five (5) years", "option to extend the Term for five (5) years", 3), option_uom: v("Days", "not less than 180 days", 3),
    notice_period: v("180", "not less than 180 days before the Expiration Date.", 3),
    option_party: v("Tenant", "Tenant shall have one (1) option to extend", 3),
    option_terms: v("Tenant shall have one (1) option to extend the Term for five (5) years, by notice given not less than 180 days before the Expiration Date.", "", 3),
  }] },
  deposit: { rows: [{ total_amount: v("360.00", "the sum of $360.00 as a security deposit", 3), currency: v("USD", "", null, true),
    deposit_terms: v("Tenant shall deposit with Landlord the sum of $360.00 as a security deposit.", "", 3) }] },
  subletting: { rows: [{ in_lease: v("Yes", "ARTICLE 14 - ASSIGNMENT AND SUBLETTING", 4), reference: v("14.1", "14.1 Tenant shall not assign", 4),
    clause: v("14.1 Tenant shall not assign this Lease or sublet the Premises without Landlord's prior written consent, which shall not be unreasonably withheld.", "", 4) }] },
  holdover: { rows: [{ in_lease: v("Yes", "ARTICLE 22 - HOLDING OVER", 5), reference: v("22.1", "22.1 If Tenant holds over", 5),
    clause: v("22.1 If Tenant holds over after the Expiration Date, Tenant shall pay rent at 150% of the Minimum Annual Rent then in effect.", "", 5) }] },
};

function leaseParts() {
  return [
    readPart(1, [P1, P2, P3, P4], [
      { page: 1, sections: ["parties", "premises", "term"], doc_type: "lease", heading: "BASIC LEASE INFORMATION" },
      { page: 2, sections: ["rent"], heading: "ARTICLE 4 - RENT" },
      { page: 3, sections: ["deposit", "renewal"], heading: "ARTICLE 5 - SECURITY DEPOSIT" },
      { page: 4, sections: ["subletting", "bogus"], heading: "ARTICLE 14 - ASSIGNMENT AND SUBLETTING" },
    ]),
    readPart(5, [P5, P6], [
      { page: 5, sections: ["holdover"], heading: "ARTICLE 22 - HOLDING OVER" },
      { page: 6, sections: ["parties"], has_signatures: true },
    ]),
  ];
}

describe("a lease, read end to end", () => {
  const { g, r } = run(leaseParts(), LEASE_MODELS);
  const sec = (id: string) => r.sections.find((s: any) => s.section === id);

  it("reads each section from the pages sorted for it; parties always adds the opening and signature pages", () => {
    const pages = Object.fromEntries(g.candidates.map((c: any) => [c.id, c.pages]));
    expect(pages).toEqual({ parties: [1, 2, 6], premises: [1], term: [1], rent: [2], renewal: [3], deposit: [3], subletting: [4], holdover: [5] });
    expect(g.to_read).toHaveLength(8);
    expect(g.doc_type).toBe("lease");
    expect(g.candidates[0].fields.map((f: any) => f.key)).toContain("tenant_name");
  });

  it("drops a section the model invented", () => {
    expect(r.page_index.find((p: any) => p.n === 4).tagged).toEqual(["subletting"]);
  });

  it("passes every value found as printed, in house form", () => {
    const row = sec("parties").rows[0];
    expect(row.agreement_date).toMatchObject({ value: "2021-04-01", ok: true, page: 1 });
    expect(row.tenant_name).toMatchObject({ value: "SANDWICH CO REAL ESTATE, LLC", ok: true });
    expect(row.landlord_zip).toMatchObject({ value: "46204-3438", ok: true, page: 6 });
    expect(row.landlord_country).toMatchObject({ value: "USA", ok: true, inferred: true });
    expect(row.landlord_email).toMatchObject({ empty: true, ok: true });
    expect(sec("premises").rows[0].rentable_area).toMatchObject({ value: "800", ok: true });
    expect(sec("term").rows[0].expiration_date).toMatchObject({ value: "2028-01-31", ok: true });
    expect(sec("deposit").rows[0].total_amount).toMatchObject({ value: "360.00", ok: true });
    expect(sec("renewal").rows[0].option_terms.ok).toBe(true);
    // A clause over a line break is still word for word.
    expect(sec("holdover").rows[0].clause.ok).toBe(true);
    expect(sec("holdover").status).toBe("ready");
  });

  it("outlines each value where it was read", () => {
    const b = sec("term").rows[0].commencement_date.boxes;
    expect(b).toHaveLength(1);
    expect(b[0].page).toBe(1);
    expect(b[0].top).toBeCloseTo(0.05 + 6 * 0.03);
  });

  it("holds a worked-out date for a person, and keeps one row per rent period", () => {
    const rent = sec("rent");
    expect(rent.rows).toHaveLength(2);
    expect(rent.rows[0].annual_amount).toMatchObject({ value: "52448.00", ok: true });
    expect(rent.rows[0].period_amount).toMatchObject({ value: "4370.67", ok: true });
    expect(rent.rows[0].effective_from).toMatchObject({ ok: false, inferred: true });
    expect(rent.rows[0].effective_from.why).toMatch(/Worked out/);
    expect(rent.status).toBe("held");
  });

  it("knows it is a lease, and that it states everything a lease must", () => {
    expect(r.doc_type).toBe("Lease");
    expect(r.sections.flatMap((s: any) => s.checks).filter((c: any) => c.key === "required")).toEqual([]);
    expect(r.held).toBe(2); // rent's worked-out date, and page 5's deposit wording that the deposit section did not read
  });

  it("flags a page whose words name a deposit the deposit section did not read", () => {
    expect(r.flags).toEqual([{ page: 5, reason: "Mentions a security deposit, but was not read for that section" }]);
  });

  it("keeps every section in the order of lib/fields.ts, and the word files for the app", () => {
    expect(r.sections.map((s: any) => s.section)).toEqual(["parties", "premises", "term", "rent", "renewal", "deposit", "subletting", "holdover"]);
    expect(r.word_files).toEqual([{ first_page: 1, last_page: 4, url: "part-1" }, { first_page: 5, last_page: 6, url: "part-2" }]);
  });
});

describe("nothing the model says is trusted until it is on the page", () => {
  it("fails a quote that is not printed, and a value its quote does not print", () => {
    const models = { ...LEASE_MODELS, term: { rows: [{
      commencement_date: v("2021-04-01", "The Term commences on April 1, 2021", 1),
      expiration_date: v("2028-02-28", "Expiration Date: January 31, 2028", 1),
    }] } };
    const { r } = run(leaseParts(), models);
    const row = r.sections.find((s: any) => s.section === "term").rows[0];
    expect(row.commencement_date.ok).toBe(false);
    expect(row.commencement_date.why).toMatch(/not printed/);
    expect(row.expiration_date.ok).toBe(false);
    expect(row.expiration_date.why).toMatch(/do not print 2028-02-28/);
  });
  it("fails a value that is not a date, an amount or one of the options", () => {
    const models = { ...LEASE_MODELS, premises: { rows: [{ street: v("7000 Harbor Point Circle", "7000 Harbor Point Circle", 1),
      city: v("Hanover", "Hanover", 1), rentable_area: v("about eight hundred", "approximately 800 square feet", 1), area_measure: v("Acres", "800 square feet", 1) }] } };
    const { r } = run(leaseParts(), models);
    const row = r.sections.find((s: any) => s.section === "premises").rows[0];
    expect(row.rentable_area.why).toMatch(/not a number/);
    expect(row.area_measure.why).toMatch(/not one of/);
  });
  it("an answer that cannot be read holds the section, and says so", () => {
    const { r } = run(leaseParts(), { ...LEASE_MODELS, deposit: "Sorry, I cannot help with that" as unknown });
    const dep = r.sections.find((s: any) => s.section === "deposit");
    expect(dep.status).toBe("held");
    expect(dep.checks.find((c: any) => c.key === "read").detail).toMatch(/could not be read/);
  });
});

describe("an amendment, which states only what it changes", () => {
  const parts = [readPart(1, [["FIRST AMENDMENT TO LEASE", "This First Amendment is dated June 21, 2023 between HARBOR POINT PROPERTIES LLC (\"Landlord\")",
    "and SANDWICH CO REAL ESTATE, LLC (\"Tenant\").", "1. The Expiration Date is extended to January 31, 2033."]],
  [{ page: 1, sections: ["parties", "term"], doc_type: "amendment" }])];
  const { g, r } = run(parts, {
    parties: { rows: [{ document_type: v("Amendment", "FIRST AMENDMENT TO LEASE", 1), agreement_date: v("2023-06-21", "dated June 21, 2023", 1),
      tenant_name: v("SANDWICH CO REAL ESTATE, LLC", "SANDWICH CO REAL ESTATE, LLC", 1), landlord_name: v("HARBOR POINT PROPERTIES LLC", "HARBOR POINT PROPERTIES LLC", 1) }] },
    term: { rows: [{ expiration_date: v("2033-01-31", "The Expiration Date is extended to January 31, 2033.", 1) }] },
  });
  it("reads only the sections it has pages for, and keeps the rest as not found", () => {
    expect(g.to_read.map((c: any) => c.id)).toEqual(["parties", "term"]);
    const rent = r.sections.find((s: any) => s.section === "rent");
    expect(rent).toMatchObject({ rows: [], pages: [], status: "ready" });
    expect(rent.checks[0].detail).toMatch(/No page/);
    const prem = r.sections.find((s: any) => s.section === "premises");
    expect(prem.rows).toHaveLength(1);
    expect(prem.rows[0].street.empty).toBe(true);
  });
  it("does not ask an amendment for what a lease must state", () => {
    expect(r.doc_type).toBe("Amendment");
    expect(r.held).toBe(0);
  });
  it("asks a lease that is missing its rent and premises for them", () => {
    const { r: lease } = run([readPart(1, [["LEASE", "between A LLC (Landlord) and B LLC (Tenant)"]], [{ page: 1, sections: ["parties"], doc_type: "lease" }])],
      { parties: { rows: [{ document_type: v("Lease", "LEASE", 1), tenant_name: v("B LLC", "B LLC (Tenant)", 1), landlord_name: v("A LLC", "A LLC (Landlord)", 1) }] } });
    const req = (id: string) => lease.sections.find((s: any) => s.section === id).checks.find((c: any) => c.key === "required");
    expect(req("premises").detail).toBe("Not found: Street, City.");
    expect(req("rent").detail).toBe("Not found: Annual amount.");
    expect(req("parties")).toBeUndefined();
  });
});

describe("pages that cannot be accounted for", () => {
  it("flags a part that could not be read, an unsorted page and a page with no text", () => {
    const part = readPart(1, [P1, []], [{ page: 1, sections: ["parties", "premises", "term"], doc_type: "lease" }]);
    const { r } = run([part], LEASE_MODELS, [{ stage: "read", ref: 2, message: "IDP timed out" }], 3);
    expect(r.flags.map((f: any) => f.page)).toEqual([2, 3]);
    expect(r.flags[0].reason).toBe("No text could be read on this page");
    expect(r.flags[1].reason).toBe("The page is missing from the read");
  });
  it("reads a section from the pages that name it when the model tagged none", () => {
    const part = readPart(1, [P1, P3], [{ page: 1, sections: ["parties"] }, { page: 2, sections: [] }]);
    const { g } = run([part], {});
    const dep = g.candidates.find((c: any) => c.id === "deposit");
    expect(dep).toMatchObject({ pages: [2], source: "cues" });
  });
  it("reads at most 12 pages a section, and holds it naming the rest", () => {
    const texts = Array.from({ length: 15 }, (_, i) => [`Rent schedule page ${i + 1}`]);
    const part = readPart(1, texts, texts.map((_, i) => ({ page: i + 1, sections: ["rent"] })));
    const { g, r } = run([part], { rent: { rows: [] } });
    expect(g.candidates.find((c: any) => c.id === "rent").dropped).toEqual([13, 14, 15]);
    const rent = r.sections.find((s: any) => s.section === "rent");
    expect(rent.status).toBe("held");
    expect(rent.checks.find((c: any) => c.key === "pages").detail).toMatch(/page 13, 14, 15/);
  });
  it("fetches only the part files that hold a section's pages, at most three, padded to three links", () => {
    const parts = [1, 21, 41, 61, 81].map((first, k) => readPart(first, [[`Page ${first}`], [`Page ${first + 1}`]],
      [{ page: first, sections: ["rent"] }, { page: first + 1, sections: [], has_signatures: k === 4 }]));
    const { g } = run(parts, { rent: { rows: [] }, parties: { rows: [{}] } }, [], 82);
    const rent = g.candidates.find((c: any) => c.id === "rent");
    expect(rent.files.map((f: any) => f.first_page)).toEqual([1, 21, 41]);
    expect(rent.dropped).toEqual([61, 81]);
    expect(rent.fetch).toEqual(["part-1", "part-2", "part-3"]);
    const parties = g.candidates.find((c: any) => c.id === "parties");
    expect(parties.pages).toEqual([1, 2, 82]);
    expect(parties.fetch).toEqual(["part-1", "part-5", "part-5"]);
  });
  it("keeps each page once when the same part file is fetched twice", () => {
    const body = JSON.stringify({ pages: [{ n: 2, lines: [] }, { n: 1, lines: [] }, { n: 3, lines: [] }] });
    const got = pick.step({ body1: body, body2: body, body3: body, t: { data: { candidate: { pages: [1, 2] } } } });
    expect(got.pages.map((p: any) => p.n)).toEqual([1, 2]);
  });
});

// A schedule-style lease (invented), the shape that tripped the first real reads (2026-12-09): the
// term only on a schedule page the model tagged as rent, a rent-free period in a special
// provision nobody tagged, the floor area stated in words and differently on a plan, and dates
// the lease implies but never prints.
const S1 = ["RETAIL LEASE", "THIS LEASE is made between KESTREL HOLDINGS PTY LTD (Landlord) and SANDWICH CO REALTY PTY LTD (Tenant).",
  "1. DEFINITIONS", "Start Date means the date in item 4"];
const S2 = ["SCHEDULE", "Item 2 Annual rent: $40,000.00 plus GST", "Item 3 Permitted use: food retail",
  "Item 4 Lease term: 5 years from 1 March 2024 (the Start Date)",
  "Item 5 Rent payments: by equal monthly payments in advance on the first of each month"];
const S3 = ["Item 11 Options: TWO (2) options of 5 years each",
  "Item 12 Option exercise: no earlier than NINE (9) months before the term ends",
  "Item 13 Bond: none"];
const S4 = ["SPECIAL CONDITION 3 - RENT HOLIDAY", "There is a rent holiday for the first three (3) months of the term."];
const S5 = ["SPECIAL CONDITION 5", "The parties agree the floor area of the premises is about 120 square metres."];
const S6 = ["FLOOR PLAN", "TENANCY 3", "131m2", "STORAGE 12m2"];
const SCHEDULE_SORT: Sort[] = [
  { page: 1, sections: ["parties"], doc_type: "lease" }, { page: 2, sections: ["rent"] }, { page: 3, sections: ["renewal"] },
  { page: 4, sections: [] }, { page: 5, sections: [] }, { page: 6, sections: ["premises"] },
];

describe("a schedule-style lease: pages the sort misses still reach their section", () => {
  const part = readPart(1, [S1, S2, S3, S4, S5, S6], SCHEDULE_SORT);
  const g = group.step({ index: part.index, part_files: [partFile(part, 1)].map(({ body, ...f }) => f) });
  const pages = (id: string) => g.candidates.find((c: any) => c.id === id).pages;

  it("knows a schedule page by its numbered items or its heading", () => {
    expect(part.index.map((e: any) => e.schedule)).toEqual([false, true, true, false, false, false]);
  });

  it("reads the term from a schedule page the model tagged only as rent", () => {
    // Page 3 is a schedule page too, and its option item names the term.
    expect(pages("term")).toEqual([2, 3]);
  });

  it("reads an options item for renewal and a bond item for deposit on a schedule page nobody tagged", () => {
    const untagged = readPart(1, [S1, S2, S3, S4, S5, S6], SCHEDULE_SORT.map((x) => (x.page === 3 ? { ...x, sections: [] } : x)));
    const g2 = group.step({ index: untagged.index, part_files: [partFile(untagged, 1)].map(({ body, ...f }) => f) });
    expect(g2.candidates.find((c: any) => c.id === "renewal").pages).toEqual([3]);
    expect(g2.candidates.find((c: any) => c.id === "deposit").pages).toEqual([3]);
  });

  it("does not take a sentence that refers to a schedule for a schedule page", () => {
    const p = readPart(1, [["See Schedule 2 for insurance requirements.", "The premises must be insured."], ["FIRST SCHEDULE", "The Premises"]], [{ page: 1, sections: [] }, { page: 2, sections: [] }]);
    expect(p.index.map((e: any) => e.schedule)).toEqual([false, true]);
  });

  it("reads a rent-free period for rent, and an area stated in words for premises, though nobody tagged them", () => {
    expect(pages("rent")).toEqual([2, 4]);
    expect(pages("premises")).toContain(5);
    expect(pages("premises")).toContain(6);
  });

  it("tells the model a schedule item overrides the clause, a stated area beats a plan, and how a field is worked out", () => {
    const prompt = readFileSync(join(__dirname, "..", "tray", "CON-EXTRACT.prompt.txt"), "utf8");
    expect(prompt).toMatch(/overrides the general clause/);
    expect(prompt).toMatch(/plan or drawing/);
    const spec = transcript.spec(g.candidates.find((c: any) => c.id === "renewal"));
    expect(spec).toMatch(/first_notice: .*Can be worked out when not printed: the day the term .* ends, less the notice period/);
  });
});

describe("dates and amounts the lease implies are worked out after every section is read", () => {
  const part = readPart(1, [S1, S2, S3, S4, S5, S6], SCHEDULE_SORT);
  const files = [partFile(part, 1)];
  const g = group.step({ index: part.index, part_files: files.map(({ body, ...f }) => f) });
  const bodies = { "part-1": files[0].body };
  const models: Record<string, unknown> = {
    term: { rows: [{ commencement_date: v("2024-03-01", "5 years from 1 March 2024", 2), term_length: v("5 years", "5 years from 1 March 2024", 2) }] },
    rent: { rows: [
      { effective_from: v("2024-06-01", "rent holiday for the first three (3) months of the term", 4, true), annual_amount: v("40000.00", "Annual rent: $40,000.00", 2),
        frequency: v("Monthly", "equal monthly payments in advance", 2) },
    ] },
    renewal: { rows: [1, 2].map((k) => ({
      option_length: v("5 years", "TWO (2) options of 5 years each", 3),
      notice_period: v("9", "no earlier than NINE (9) months before the term ends", 3), option_uom: v("Months", "NINE (9) months before the term ends", 3),
      notice_type: v("Earliest", "no earlier than NINE (9) months before the term ends", 3),
      // The model's own working-out of the first start date: right, so it passes once worked out here.
      ...(k === 1 ? { start_date: v("2029-03-01", "TWO (2) options of 5 years each", 3, true) } : {}),
    })) },
  };
  const sections = g.to_read.map((c: any) => extract(c, bodies, models[c.id] ?? { rows: [] }));
  const pl = plan.plan({ job_id: "j2", file_name: "s.pdf", parts: [{ url: "https://a", first_page: 1, page_count: 6 }] });
  const r = check.step({ plan: pl, index: part.index, candidates: g.candidates, sections, errors: [], part_files: [] });
  const sec = (id: string) => r.sections.find((s: any) => s.section === id);

  it("works out the expiry from the commencement and the length", () => {
    expect(sec("term").rows[0].expiration_date).toMatchObject({ value: "2029-02-28", ok: true, inferred: true });
    expect(sec("term").rows[0].expiration_date.why).toMatch(/Worked out: commencement 2024-03-01 plus 5 years, less a day/);
    expect(sec("term").checks.filter((c: any) => !c.ok)).toEqual([]);
  });

  it("works out each renewal term's dates and its first notice date, one after another", () => {
    const [a, b] = sec("renewal").rows;
    expect([a.start_date.value, a.end_date.value, a.first_notice.value]).toEqual(["2029-03-01", "2034-02-28", "2028-05-28"]);
    expect([b.start_date.value, b.end_date.value, b.first_notice.value]).toEqual(["2034-03-01", "2039-02-28", "2033-05-28"]);
    expect(a.start_date).toMatchObject({ ok: true, inferred: true });
    expect(sec("renewal").status).toBe("ready");
  });

  it("works out the payment from the annual rent, and the last period's end from the term", () => {
    const row = sec("rent").rows[0];
    expect(row.period_amount).toMatchObject({ value: "3333.33", ok: true });
    expect(row.effective_to).toMatchObject({ value: "2029-02-28", ok: true });
    // The start after the rent-free period is the model's working-out: a person confirms it.
    expect(row.effective_from).toMatchObject({ value: "2024-06-01", ok: false });
  });

  it("never replaces a value read from the page, but says what the working-out gives", () => {
    const rows = [{ commencement_date: { value: "2024-03-01", ok: true }, term_length: { value: "5 years", ok: true },
      expiration_date: { value: "2029-03-31", quote: "x", ok: false, why: "The quoted words do not print 2029-03-31." } }];
    const secs = [{ section: "term", rows, checks: [] }];
    check.derive(secs);
    expect(rows[0].expiration_date.value).toBe("2029-03-31");
    expect(rows[0].expiration_date.ok).toBe(false);
    expect(rows[0].expiration_date.why).toMatch(/Worked out from the document: 2029-02-28/);
  });

  it("works out nothing from a length that failed its own check", () => {
    const rows = [{ commencement_date: { value: "2024-03-01", ok: true }, term_length: { value: "5 years", quote: "x", ok: false } }];
    check.derive([{ section: "term", rows, checks: [] }]);
    expect((rows[0] as any).expiration_date).toBeUndefined();
  });

  it("gives no first notice date for a deadline, only for an earliest time", () => {
    const row: any = { notice_period: { value: "180", ok: true }, option_uom: { value: "Days", ok: true }, notice_type: { value: "Latest", ok: true } };
    check.derive([{ section: "term", rows: [{ expiration_date: { value: "2028-01-31", ok: true } }], checks: [] }, { section: "renewal", rows: [row], checks: [] }]);
    expect(row.first_notice).toBeUndefined();
    expect(row.start_date.value).toBe("2028-02-01");
  });

  it("works out nothing from rent periods that do not run forwards", () => {
    const rows: any[] = [{ effective_from: { value: "2025-01-01", ok: true } }, { effective_from: { value: "2024-01-01", ok: true } }];
    check.derive([{ section: "rent", rows, checks: [] }]);
    expect(rows[0].effective_to).toBeUndefined();
  });

  it("takes a day the month does not have for no date, and adds a year to 29 February to the end of February", () => {
    expect(check.parseIso("2024-02-31")).toBeNull();
    expect(extractCheck.toDate("31 February 2024")).toBeNull();
    const rows: any[] = [{ commencement_date: { value: "2024-02-29", ok: true }, term_length: { value: "1 year", ok: true } }];
    check.derive([{ section: "term", rows, checks: [] }]);
    expect(rows[0].expiration_date.value).toBe("2025-02-27");
  });

  it("reads lengths in words or figures", () => {
    expect(check.lengthOf("twenty-one years")).toEqual({ n: 21, unit: "years" });
    expect(check.lengthOf("twenty five years")).toEqual({ n: 25, unit: "years" });
    expect(check.lengthOf("5 years and 6 months")).toEqual({ n: 66, unit: "months" });
    expect(check.lengthOf("5 years from 1 March, 6 months notice")).toBeNull();
    expect(check.lengthOf("1.3 months")).toBeNull();
    expect(check.lengthOf("FIVE (5) Years")).toEqual({ n: 5, unit: "years" });
    expect(check.lengthOf("TWO (2) options of FIVE (5) years each")).toEqual({ n: 5, unit: "years" });
    expect(check.lengthOf("twelve months")).toEqual({ n: 12, unit: "months" });
    expect(check.lengthOf("ten years")).toEqual({ n: 10, unit: "years" });
    expect(check.lengthOf("5")).toBeNull();
  });
});

describe("a date OCR has garbled is not taken from the page", () => {
  it("fails a day with the wrong ending, which is how a dropped digit shows", () => {
    const f = { key: "commencement_date", kind: "date" };
    const text = { 1: extractCheck.norm("This Lease commences on the 3th June 2022 and runs for ten years") };
    const r = extractCheck.checkField(f, v("2022-06-03", "the 3th June 2022", 1), text, [1]);
    expect(r.ok).toBe(false);
    expect(r.why).toMatch(/read as "3th"/);
    expect(extractCheck.misprintedDay("1st, 2nd, 3rd, 4th, 11th, 12th, 13th, 21st, 22nd")).toBeNull();
    expect(extractCheck.misprintedDay("the 21th day")).toBe("21th");
  });
});

// A rent schedule set out as a table (invented). Text-only OCR reads each cell as its own line, at
// the row's height; a wrapped cell puts its second line below the row.
function tablePage(number: number) {
  const row = (top: number, cells: [number, string][]) => cells.map(([left, text]) => ({ text, box: { left, top, width: 0.15, height: 0.02 }, words: [] }));
  return { number, blocks: [{ kind: "text", lines: [
    ...row(0.05, [[0.1, "ARTICLE 4 - BASE RENT"]]),
    ...row(0.10, [[0.1, "Period"], [0.4, "Annual Rent"], [0.7, "Monthly Rent"]]),
    ...row(0.14, [[0.1, "Lease Year 1 (April 1, 2021 -"], [0.4, "$52,448.00"], [0.7, "$4,370.67"]]),
    ...row(0.17, [[0.1, "March 31, 2022)"]]),
    ...row(0.21, [[0.1, "Lease Year 2"], [0.4, "$54,021.44"], [0.7, "$4,501.79"]]),
    ...row(0.25, [[0.1, "Lease Year 3"], [0.4, "$55,642.08"], [0.7, "$4,636.84"]]),
  ] }] };
}

describe("a rent table: read again with tables on, that page only", () => {
  const lay = layout.step({ doc: { pages: [dpPage(1, P1), tablePage(2), dpPage(3, P3)] }, t: { data: { part: { first_page: 1 } } } });
  const part = keep.step({ model: JSON.stringify({ pages: [{ page: 1, sections: ["parties", "premises", "term"], doc_type: "lease" }, { page: 2, sections: ["rent"] }, { page: 3, sections: ["renewal", "deposit"] }] }), layout: lay });
  const files = [{ first_page: 1, last_page: 3, url: "part-1" }];
  const pages = [1, 2, 3].map((n) => ({ n, url: `https://pages/${n}` }));

  it("knows a page whose words sit in rows and columns of figures, and no other", () => {
    expect(part.index.map((e: any) => e.tabular)).toEqual([false, true, false]);
  });

  it("sends only rent, term or renewal table pages back, with the page's own PDF", () => {
    expect(group.step({ index: part.index, part_files: files, pages }).table_pages).toEqual([{ n: 2, url: "https://pages/2", ocr_url: "" }]);
    // No page PDFs from the app: nothing is read again.
    expect(group.step({ index: part.index, part_files: files }).table_pages).toEqual([]);
    // A table page that only premises reads is not worth a second read.
    const premisesOnly = part.index.map((e: any) => (e.n === 2 ? { ...e, sections: ["premises"], cues: [] } : e));
    expect(group.step({ index: premisesOnly, part_files: files, pages }).table_pages).toEqual([]);
  });

  it("reads at most four table pages a contract, rent's first", () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ n: i + 1, sections: i < 6 ? ["rent"] : ["renewal"], cues: [], tabular: true, read: true }));
    const g = group.step({ index: many, part_files: [{ first_page: 1, last_page: 8, url: "p" }], pages: many.map((e) => ({ n: e.n, url: `https://p/${e.n}` })) });
    expect(g.table_pages.map((p: any) => p.n)).toEqual([1, 2, 3, 4]);
  });

  it("keeps a table's rows, under the page's number in the whole contract", () => {
    const doc = { contractVersion: "1.3.0", pages: [{ number: 1, blocks: [
      { kind: "text", lines: [] },
      { kind: "table", lines: [], table: [
        [{ text: "Period" }, { text: "Annual Rent" }, { text: "Monthly Rent" }],
        [{ text: "Lease Year 1 (April 1, 2021 - March 31, 2022)" }, { text: "$52,448.00" }, { text: "$4,370.67" }],
        [{ text: "" }, { text: "" }, { text: "" }],
      ] },
    ] }] };
    expect(tablesStep.step({ doc, page: { n: 2, url: "https://pages/2" } })).toEqual({ n: 2, ocr_url: "", tables: [[
      ["Period", "Annual Rent", "Monthly Rent"], ["Lease Year 1 (April 1, 2021 - March 31, 2022)", "$52,448.00", "$4,370.67"],
    ]] });
    expect(tablesStep.step({ doc: { pages: [{ number: 1, blocks: [] }] }, page: { n: 5 } })).toEqual({ n: 5, ocr_url: "", tables: [] });
  });

  it("gives each section the tables on its own pages, and shows them after the page's text", () => {
    const g = group.step({ index: part.index, part_files: files, pages });
    const t = [{ n: 2, tables: [[["Period", "Annual Rent"], ["Lease Year 1 (April 1, 2021 - March 31, 2022)", "$52,448.00"]]] }];
    const a = attach.step({ to_read: g.to_read, tables: t });
    const rent = a.to_read.find((c: any) => c.id === "rent");
    expect(rent.tables).toEqual({ 2: t[0].tables });
    expect(a.to_read.find((c: any) => c.id === "deposit").tables).toBeUndefined();
    expect(a.table_pages).toEqual([2]);
    const body = JSON.stringify({ pages: part.pages });
    const pg = pick.step({ body1: body, body2: body, body3: body, t: { data: { candidate: rent } } }).pages;
    const out = transcript.step({ pages: pg, t: { data: { candidate: rent } } }).transcript;
    expect(out).toContain("=== PAGE 2 ===\nARTICLE 4 - BASE RENT");
    expect(out).toContain("--- TABLE 1 ON PAGE 2");
    expect(out).toContain("Lease Year 1 (April 1, 2021 - March 31, 2022) | $52,448.00");
  });

  it("still checks a quote against the page text, so a quote from the table layout fails", () => {
    const text = { 2: extractCheck.norm(part.pages[1].lines.map((l: any) => l.t).join("\n")) };
    expect(extractCheck.checkField({ key: "annual_amount", kind: "money" }, v("52448.00", "Lease Year 1 (April 1, 2021 - ... $52,448.00", 2), text, [2]).ok).toBe(true);
    expect(extractCheck.checkField({ key: "annual_amount", kind: "money" }, v("52448.00", "March 31, 2022) | $52,448.00", 2), text, [2]).ok).toBe(false);
  });

  it("marks the pages read again with tables on in the review", () => {
    const pl = plan.plan({ job_id: "j3", file_name: "t.pdf", parts: [{ url: "https://a", first_page: 1, page_count: 3 }], pages: [{ n: 2, url: "https://pages/2" }, { n: 0, url: "x" }] });
    expect(pl.pages).toEqual([{ n: 2, url: "https://pages/2", ocr_url: "" }]);
    const r = check.step({ plan: pl, index: part.index, candidates: [], sections: [], errors: [], part_files: [], table_pages: [2] });
    expect(r.page_index.find((p: any) => p.n === 2)).toMatchObject({ tabular: true, table_read: true });
    expect(r.page_index.find((p: any) => p.n === 1)).toMatchObject({ tabular: false, table_read: false });
  });
});

describe("DP-READ when the caller turns Merlin features off", () => {
  const normalise = load("DP-READ.normalise-step.js");
  const signatures = load("DP-READ.signatures-step.js");
  const box = { top: 0.1, left: 0.1, width: 0.2, height: 0.02 };
  const page = { number: 1, lines: [{ items: [{ text: "The Tenant pays rent monthly.", bounding_box: box, confidence: 99 }] }] };
  const t = { data: { document_id: "invented.pdf" } };

  it("reads the pages from Merlin's whole response when tables, forms and signatures are absent", () => {
    const doc = normalise.step({ idp: { pages: [page] }, t });
    expect(doc.pages).toHaveLength(1);
    expect(JSON.stringify(doc.pages[0])).toContain("The Tenant pays rent monthly.");
    const out = signatures.step({ doc, idp: { pages: [page] } });
    expect(out.pages).toHaveLength(1);
  });

  it("keeps a table when only tables were asked for", () => {
    const row = (...texts: string[]) => ({ cells: texts.map((text) => ({ text, bounding_box: box })) });
    const tables = [{ pageNumber: 1, bounding_box: box, rows: [row("Year", "Rent"), row("1", "$40,000.00")] }];
    const doc = normalise.step({ idp: { pages: [page], tables }, t });
    expect(JSON.stringify(doc)).toContain("$40,000.00");
  });
});

describe("a guessed currency follows the premises' country", () => {
  const { derive } = load("CON-P.check-step.js");
  const f = (value: string, extra: object = {}) => ({ value, quote: value, page: 1, ok: true, inferred: false, ...extra });
  const guess = (value: string) => ({ value, quote: "", page: null, ok: true, inferred: true });
  const lease = (rentCur: any, depCur: any, country = "Australia"): any[] => [
    { section: "premises", rows: [{ country: f(country) }], checks: [] },
    { section: "rent", rows: [{ annual_amount: f("48000.00"), currency: rentCur }], checks: [] },
    { section: "deposit", rows: [{ total_amount: f("12000.00"), currency: depCur }], checks: [] },
  ];

  it("replaces a guess that disagrees, and fills an empty one", () => {
    const s = lease(guess("AUD"), guess("USD"));
    derive(s);
    expect(s[1].rows[0].currency.value).toBe("AUD");
    expect(s[2].rows[0].currency.value).toBe("AUD");
    expect(s[2].rows[0].currency.why).toContain("guessed USD");
    const empty = lease({ value: null, empty: true, ok: true }, guess("AUD"));
    derive(empty);
    expect(empty[1].rows[0].currency.value).toBe("AUD");
  });

  it("keeps a currency printed in the lease, and leaves an unknown country alone", () => {
    const printed = lease(f("USD"), guess("USD"));
    derive(printed);
    expect(printed[1].rows[0].currency.value).toBe("USD");
    expect(printed[2].rows[0].currency.value).toBe("AUD");
    const elsewhere = lease(guess("USD"), guess("USD"), "Atlantis");
    derive(elsewhere);
    expect(elsewhere[2].rows[0].currency.value).toBe("USD");
  });
});

describe("reading a contract again from its saved reading, without Merlin IDP", () => {
  const saved = load("DP-READ.saved-step.js");
  const plan = load("CON-P.plan-step.js");
  const attach = load("CON-P.attach-step.js");
  const check = load("CON-P.check-step.js");
  const tablesStep = load("CON-P.tables-step.js");

  it("DP-READ uses a saved reading only for an https link (a condition step in the import file)", () => {
    const kit = JSON.parse(readFileSync(join(__dirname, "..", "kit", "contracts.tray.json"), "utf8"));
    const dp = kit.workflows.find((w: any) => w.title.includes("(DP-READ)"));
    const c = dp.steps["boolean-condition-1"].properties.conditions.value[0].value;
    expect([c.value1.value, c.comparison_type.value, c.value2.value]).toEqual(["$.steps.trigger.data.ocr_url", "starts with", "https://"]);
    const shape = dp.steps_structure.find((n: any) => n.name === "boolean-condition-1").content;
    expect(shape.true[0].name).toBe("http-client-1");
    expect(shape.false[0].name).toBe("merlin-idp-1");
  });

  it("a saved reading is the object DP-READ returned, however the file store encoded it", () => {
    const doc = { contractVersion: "1.3.0", pages: [{ number: 1, blocks: [] }] };
    expect(saved.step({ body: doc })).toEqual(doc);
    expect(saved.step({ body: JSON.stringify(doc) })).toEqual(doc);
    expect(saved.step({ body: JSON.stringify(JSON.stringify(doc)) })).toEqual(doc);
    expect(() => saved.step({ body: { pages: [] } })).toThrow(/no pages/);
    expect(() => saved.step({ body: "<html>expired</html>" })).toThrow(/not JSON/);
  });

  it("every part and page carries ocr_url, '' when there is none", () => {
    const p = plan.plan({ job_id: "j1", file_name: "a.pdf",
      parts: [{ url: "https://f/1", first_page: 1, page_count: 20, ocr_url: "https://f/o1" }, { url: "https://f/2", first_page: 21, page_count: 3 }],
      pages: [{ n: 2, url: "https://f/p2" }] });
    expect(p.parts.map((x: any) => x.ocr_url)).toEqual(["https://f/o1", ""]);
    expect(p.pages[0].ocr_url).toBe("");
  });

  it("the review lists each part's and table page's saved reading for the app to keep", () => {
    const t = tablesStep.step({ doc: { pages: [] }, page: { n: 2 }, ocr_url: "https://f/t2" });
    const a = attach.attach([], [t]);
    expect(a.table_files).toEqual([{ n: 2, ocr_url: "https://f/t2" }]);
    const r = check.check({ plan: { job_id: "j1", file_name: "a.pdf", parts: [], page_count: 1 }, index: [], candidates: [], sections: [], errors: [],
      part_files: [{ first_page: 1, last_page: 20, url: "https://f/w1", ocr_url: "https://f/o1" }, { first_page: 21, last_page: 23, url: "https://f/w2" }],
      table_pages: [], table_files: a.table_files });
    expect(r.ocr_files).toEqual({ parts: [{ first_page: 1, last_page: 20, url: "https://f/o1" }], tables: [{ n: 2, url: "https://f/t2" }] });
  });
});

describe("a quote with superscript ordinals, as OCR prints them", () => {
  const extractCheck = load("CON-EXTRACT.check-step.js");
  it("finds 1st in a page that prints 1ˢᵗ, and a ligature as its letters", () => {
    expect(extractCheck.norm("1ˢᵗ day of April")).toBe("1st day of april");
    expect(extractCheck.quoteIn("payable on the 1st day of April", extractCheck.norm("Rent is payable on the 1ˢᵗ day of April in each year"))).toBeTruthy();
    expect(extractCheck.quoteIn("the ﬁrst day", extractCheck.norm("on the first day"))).toBeTruthy();
    expect(extractCheck.quoteIn("payable on the 2nd day of April", extractCheck.norm("payable on the 1ˢᵗ day of April"))).toBeFalsy();
  });
});

describe("a document that changes an existing lease reports only what it states", () => {
  const ts = load("CON-EXTRACT.transcript-step.js");
  const c = { section: "rent", label: "Base rent", hint: "the rent", repeat: true, fields: [] };
  it("tells the model an amendment states only some terms", () => {
    expect(ts.spec({ ...c, doc_type: "amendment" })).toMatch(/^DOCUMENT: an amendment, rider or variation.*leave every other field null/);
    expect(ts.spec({ ...c, doc_type: "renewal" })).toMatch(/^DOCUMENT: a renewal or extension/);
  });
  it("says nothing of the kind for a lease, or when the type is unknown", () => {
    expect(ts.spec({ ...c, doc_type: "lease" })).toMatch(/^SECTION:/);
    expect(ts.spec(c)).toMatch(/^SECTION:/);
  });
});

describe("CON-API: drafting a rejection's follow-up", () => {
  const api = load("CON-API.read-step.js");
  const brief = load("CON-API.reject-brief-step.js");
  const draft = load("CON-API.reject-check-step.js");
  const req = (b: any) => api.read({ body: { action: "contract_rejected", rejection_id: "20261201000000-abcdef-mx1", job_id: "20261201000000-abcdef",
    file_name: "Lease.pdf", reason: "unsigned", reason_label: "Unsigned or a draft", next: "Get the signed copy.", task: "request_executed_copy",
    note: "No signatures on page 12.", facts: { landlord_name: "Harbour Holdings Ltd", street: "1 Quay St", city: "Auckland", bad: 5 }, ...b } });

  it("checks the request and keeps only short string facts", () => {
    const r = req({});
    expect(r.action).toBe("contract_rejected");
    expect(r.record_input.facts).toEqual({ landlord_name: "Harbour Holdings Ltd", street: "1 Quay St", city: "Auckland" });
    expect(req({ task: "send_email" }).action).toBe("invalid");
    expect(req({ note: "short" }).invalid_reason).toMatch(/note/);
    expect(req({ job_id: "../x" }).action).toBe("invalid");
  });

  it("briefs the model with the task, the note and the lease as read", () => {
    const b = brief.brief(req({}).record_input);
    expect(b.brief).toMatch(/signed and dated copy/);
    expect(b.brief).toMatch(/No signatures on page 12/);
    expect(b.brief).toMatch(/Landlord: Harbour Holdings Ltd/);
    expect(b.to_hint).toBe("Harbour Holdings Ltd");
    expect(brief.brief(req({ task: "conflict_summary" }).record_input)).toMatchObject({ internal: true, to_hint: "Legal team" });
  });

  it("accepts only a draft with a subject and a body", () => {
    expect(draft.check('Here you go: {"subject":"Signed lease","body":"Hello,\\nPlease send the signed copy of the lease."}', { to_hint: "Landlord" }))
      .toEqual({ ok: true, subject: "Signed lease", body: "Hello,\nPlease send the signed copy of the lease.", to_hint: "Landlord", message: "" });
    expect(draft.check("I cannot help with that.", {}).ok).toBe(false);
    expect(draft.check('{"subject":"x","body":"short"}', {}).ok).toBe(false);
  });
});
