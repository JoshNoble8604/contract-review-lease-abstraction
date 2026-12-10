// What leaves the app: the lease abstract (rows for the Word document) and the Tango load file
// (one line per field, under its Tango tab and field name). Built from the sections as they
// stand with a reviewer's changes; rows a person took out are left out.

import type { Shown, ShownField } from "./abstract";

export type AbstractLine = { label: string; value: string; page: number | null; status: string };
export type AbstractBlock = { title: string; lines: AbstractLine[] };

/** How a field stands, in a word or two a reader of the abstract understands. */
export function statusOf(f: ShownField, confirmed: boolean): string {
  if (f.empty) return "";
  if (f.was !== undefined) return "corrected";
  if (confirmed) return "checked by a person";
  if (!f.ok) return "to check";
  if (f.inferred) return "inferred";
  return "found on page";
}

const rowsOf = (s: Shown) => s.rows.filter((r) => !r.removed);

/** The abstract, one block per section (one per row in a repeating section). Empty fields are kept, blank. */
export function abstractBlocks(sections: Shown[]): AbstractBlock[] {
  const out: AbstractBlock[] = [];
  for (const s of sections) {
    const rows = rowsOf(s);
    if (!rows.length) { out.push({ title: s.label, lines: [{ label: "", value: "None in this document.", page: null, status: "" }] }); continue; }
    rows.forEach((r, i) => out.push({
      title: s.repeat ? `${s.label} ${i + 1} of ${rows.length}` : s.label,
      lines: r.fields.map((f) => ({ label: f.def.label, value: f.value, page: f.empty ? null : f.page, status: statusOf(f, s.confirmed) })),
    }));
  }
  return out;
}

export const TANGO_HEADER = ["Tango tab", "Tango field", "Row", "Value", "Page", "Status", "Section", "Field", "Quote"];

/** The Tango load file's lines: every field, Tango-mapped ones under their Tango tab and field. */
export function tangoRows(sections: Shown[]): string[][] {
  const out: string[][] = [];
  for (const s of sections) {
    rowsOf(s).forEach((r, i) => r.fields.forEach((f) => {
      out.push([f.def.tango?.[0] ?? "", f.def.tango?.[1] ?? "", s.repeat ? String(i + 1) : "", f.value, f.empty || f.page == null ? "" : String(f.page),
        statusOf(f, s.confirmed), s.label, f.def.label, f.def.kind === "clause" ? "" : f.quote]);
    }));
  }
  return out;
}

/** RFC 4180 CSV; a leading =, +, - or @ is quoted with an apostrophe so a spreadsheet never runs it. */
export function toCsv(rows: string[][]): string {
  const cell = (v: string) => {
    let t = String(v ?? "");
    if (/^[=+\-@]/.test(t)) t = "'" + t;
    return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  return rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
