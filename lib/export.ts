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

/** The version of the JSON below; raised only when a key is renamed or removed (adding one is not a change). */
export const CONTRACT_JSON_VERSION = 1;

export type ContractJsonField = {
  section: string; row: number | null; key: string; label: string; value: string; page: number | null;
  status: string; quote: string; was?: string; tango_tab?: string; tango_field?: string;
};

/** The contract as a downstream system loads it: `data` holds plain values by section and field key
 *  (a repeating section is a list, one entry per row), and `fields` the same values with where each
 *  was read and how it was checked. Rows a person took out are left out; empty fields are "". */
export function contractJson(job: { id: string; file_name: string; schema_version?: number; finished_at?: string | null },
  sections: Shown[], decision: { state: "approved" | "rejected" | null; by?: string; at?: string }, docType = "") {
  const data: Record<string, Record<string, string> | Array<Record<string, string>>> = {};
  const fields: ContractJsonField[] = [];
  for (const s of sections) {
    const rows = rowsOf(s).map((r, i) => {
      const values: Record<string, string> = {};
      for (const f of r.fields) {
        values[f.def.key] = f.value;
        fields.push({ section: s.id, row: s.repeat ? i + 1 : null, key: f.def.key, label: f.def.label, value: f.value,
          page: f.empty ? null : f.page ?? null, status: statusOf(f, s.confirmed), quote: f.def.kind === "clause" ? "" : f.quote ?? "",
          ...(f.was !== undefined ? { was: f.was } : {}),
          ...(f.def.tango ? { tango_tab: f.def.tango[0], tango_field: f.def.tango[1] } : {}) });
      }
      return values;
    });
    data[s.id] = s.repeat ? rows : rows[0] ?? {};
  }
  return {
    format: "contract-review/contract", version: CONTRACT_JSON_VERSION,
    contract: { id: job.id, file_name: job.file_name, document_type: docType || null, read_at: job.finished_at ?? null,
      fields_version: job.schema_version ?? null },
    decision: { status: decision.state ?? "not decided", by: decision.by ?? null, at: decision.at ?? null },
    open_items: sections.filter((s) => s.open).map((s) => s.id),
    sections: sections.map((s) => ({ id: s.id, label: s.label, repeats: s.repeat })),
    data, fields,
  };
}

/** Where an approved contract's JSON is kept, for downstream systems (GET /job/<id>/abstract). */
export const contractJsonPath = (id: string) => `abstracts/${id}.json`;
