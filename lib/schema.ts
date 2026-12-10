import { SECTIONS, type FieldDef, type Kind, type SectionDef } from "./fields";

// The sections and fields an admin has defined, as versions. lib/fields.ts holds the built-in
// list (version 0); an admin saves a new version from the app's Admin controls, and every contract
// read from then on is read with it: the app sends it to Tray with the contract (CON-API action
// "contract", sections), where it decides how pages are sorted (CON-READ), which pages each
// section reads (CON-P) and what the model fills in (CON-EXTRACT). Each contract notes the version
// it was read with (job.schema_version), and is shown and exported with that version's fields.
// Every version is kept (schema/v<n>.json) and never edited.
//
// What a version cannot change: the worked-out rules (a built-in field's `derived`, done by
// CON-P's check for these section and field keys) and the checks for each kind of value. A field
// with a built-in key keeps its built-in rule; a new field has none.

export const SCHEMA_KEY = "schema:current";
export const SCHEMA_HISTORY_KEY = "schema:history";
export const schemaPath = (version: number) => `schema/v${version}.json`;

export type SchemaRecord = {
  version: number; sections: SectionDef[]; saved_by: string; saved_at: string; note: string; changes: string[];
  /** What the admin chose on the Fields page; sections is compiled from it. Absent on versions saved
   *  before the Fields page (those held whole sections) and on the built-in list. */
  settings?: FieldSettings;
  /** Set only on the record currently in force when the saved one fails its check (fail closed). */
  problem?: string;
};
export type SchemaHistoryEntry = Omit<SchemaRecord, "sections" | "settings" | "problem">;

export const KINDS: Array<{ kind: Kind; label: string; help: string }> = [
  { kind: "text", label: "Text", help: "copied exactly as printed" },
  { kind: "date", label: "Date", help: "any printed date, kept as YYYY-MM-DD" },
  { kind: "money", label: "Amount of money", help: "a plain number, e.g. 4370.67" },
  { kind: "number", label: "Number", help: "a plain number, e.g. 800" },
  { kind: "enum", label: "One of a list", help: "one of the options you list" },
  { kind: "yesno", label: "Yes or no", help: "Yes or No, with the words that say so" },
  { kind: "clause", label: "Clause", help: "the clause itself, word for word" },
];

export const LIMITS = { sections: 20, fieldsPerSection: 60, fields: 250, options: 40, cues: 25, bytes: 150_000 };
export const SECTION_ID_RE = /^[a-z][a-z0-9_]{1,39}$/;
export const FIELD_KEY_RE = /^[a-z][a-z0-9_]{1,39}$/;

const BUILT_IN_SECTIONS = new Map(SECTIONS.map((s) => [s.id, s]));
export const isBuiltInSection = (id: string) => BUILT_IN_SECTIONS.has(id);
export const builtInField = (sid: string, key: string): FieldDef | undefined => BUILT_IN_SECTIONS.get(sid)?.fields.find((f) => f.key === key);

const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v)).replace(/\s+/g, " ").trim();
const list = (v: unknown) => (Array.isArray(v) ? v : typeof v === "string" ? v.split(/[,\n]/) : []).map(str).filter(Boolean);
const uniq = (xs: string[]) => xs.filter((x, i) => xs.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i);

/** An admin's sections, tidied (spaces trimmed, empty options dropped, each built-in field's worked-out
 *  rule put back), and what is wrong with them; saved only when nothing is. */
export function normaliseSchema(input: unknown): { sections: SectionDef[]; problems: string[] } {
  const problems: string[] = [];
  const raw = Array.isArray(input) ? input : [];
  if (!raw.length) problems.push("Define at least one section.");
  if (raw.length > LIMITS.sections) problems.push(`At most ${LIMITS.sections} sections.`);
  const ids = new Set<string>();
  let total = 0;
  const sections: SectionDef[] = raw.slice(0, LIMITS.sections).map((rs: any, si: number) => {
    const id = str(rs?.id).toLowerCase();
    const label = str(rs?.label);
    const name = label || id || `section ${si + 1}`;
    if (!SECTION_ID_RE.test(id)) problems.push(`${name}: its id must be 2 to 40 lower-case letters, digits or _ , starting with a letter.`);
    else if (ids.has(id)) problems.push(`Two sections have the id "${id}".`);
    ids.add(id);
    if (!label) problems.push(`Section ${id || si + 1} needs a name.`);
    else if (label.length > 80) problems.push(`${name}: the name is longer than 80 characters.`);
    const sort = str(rs?.sort);
    if (!sort) problems.push(`${name}: say what a page about it states (this sorts the pages).`);
    else if (sort.length > 500) problems.push(`${name}: what a page about it states is longer than 500 characters.`);
    const hint = str(rs?.hint) || sort;
    if (hint.length > 500) problems.push(`${name}: where it is in a document is longer than 500 characters.`);
    const cues = uniq(list(rs?.cues));
    if (cues.length > LIMITS.cues) problems.push(`${name}: at most ${LIMITS.cues} cue words.`);
    if (cues.some((c) => c.length > 60)) problems.push(`${name}: a cue is longer than 60 characters.`);
    const rawFields: any[] = Array.isArray(rs?.fields) ? rs.fields : [];
    if (!rawFields.length) problems.push(`${name}: add at least one field.`);
    if (rawFields.length > LIMITS.fieldsPerSection) problems.push(`${name}: at most ${LIMITS.fieldsPerSection} fields.`);
    total += rawFields.length;
    const keys = new Set<string>();
    const fields: FieldDef[] = rawFields.slice(0, LIMITS.fieldsPerSection).map((rf: any, fi: number) => {
      const key = str(rf?.key).toLowerCase();
      const flabel = str(rf?.label);
      const fname = `${name} › ${flabel || key || `field ${fi + 1}`}`;
      if (!FIELD_KEY_RE.test(key)) problems.push(`${fname}: its key must be 2 to 40 lower-case letters, digits or _ , starting with a letter.`);
      else if (keys.has(key)) problems.push(`${name}: two fields have the key "${key}".`);
      keys.add(key);
      if (!flabel) problems.push(`${fname}: needs a name.`);
      else if (flabel.length > 80) problems.push(`${fname}: the name is longer than 80 characters.`);
      const kind = str(rf?.kind) as Kind;
      if (!KINDS.some((k) => k.kind === kind)) problems.push(`${fname}: choose what kind of value it is.`);
      const fhint = str(rf?.hint) || flabel.toLowerCase();
      if (fhint.length > 600) problems.push(`${fname}: its description is longer than 600 characters.`);
      const f: FieldDef = { key, label: flabel, kind, hint: fhint };
      if (kind === "enum") {
        const options = uniq(list(rf?.options));
        if (!options.length) problems.push(`${fname}: list the values it can take.`);
        if (options.length > LIMITS.options) problems.push(`${fname}: at most ${LIMITS.options} values.`);
        if (options.some((o) => o.length > 60 || o.includes("|"))) problems.push(`${fname}: a value is longer than 60 characters or holds "|".`);
        f.options = options;
      }
      const tab = str(rf?.tango?.[0]), tfield = str(rf?.tango?.[1]);
      if (tab || tfield) {
        if (!tab || !tfield) problems.push(`${fname}: give both the Tango tab and the Tango field, or neither.`);
        if (tab.length > 80 || tfield.length > 80) problems.push(`${fname}: a Tango name is longer than 80 characters.`);
        f.tango = [tab, tfield];
      }
      if (rf?.required) f.required = true;
      if (rf?.inferable) f.inferable = true;
      const rule = builtInField(id, key)?.derived;
      if (rule) f.derived = rule;
      return f;
    });
    const s: SectionDef = { id, label, repeat: !!rs?.repeat, hint, sort, fields };
    if (cues.length) s.cues = cues;
    if (rs?.opening) s.opening = true;
    if (rs?.tables) s.tables = true;
    return s;
  });
  if (total > LIMITS.fields) problems.push(`At most ${LIMITS.fields} fields in all.`);
  const json = JSON.stringify(sections);
  // Tray fills in "{$." wherever it appears in a step's settings; the definitions reach prompts.
  if (json.includes("{$")) problems.push('"{$" cannot be used anywhere in a section or field.');
  if (json.length > LIMITS.bytes) problems.push("The definitions are too long; shorten some descriptions.");
  return { sections, problems: [...new Set(problems)] };
}

/** What changed from one version to the next, in words for the history. */
export function schemaChanges(before: SectionDef[], after: SectionDef[]): string[] {
  const out: string[] = [];
  const old = new Map(before.map((s) => [s.id, s]));
  const now = new Map(after.map((s) => [s.id, s]));
  for (const s of before) if (!now.has(s.id)) out.push(`removed section ${s.label}`);
  for (const s of after) {
    const o = old.get(s.id);
    if (!o) { out.push(`added section ${s.label} (${s.fields.length} field${s.fields.length === 1 ? "" : "s"})`); continue; }
    const what: string[] = [];
    if (o.label !== s.label) what.push(`renamed from ${o.label}`);
    if (o.sort !== s.sort) what.push("page description");
    if (o.hint !== s.hint) what.push("where it is");
    if (o.repeat !== s.repeat) what.push(s.repeat ? "now repeats" : "no longer repeats");
    if (JSON.stringify(o.cues ?? []) !== JSON.stringify(s.cues ?? [])) what.push("cue words");
    if (!!o.opening !== !!s.opening) what.push(s.opening ? "now reads the opening and signature pages" : "no longer reads the opening and signature pages");
    if (!!o.tables !== !!s.tables) what.push(s.tables ? "now reads tables" : "no longer reads tables");
    const of = new Map(o.fields.map((f) => [f.key, f]));
    const nf = new Map(s.fields.map((f) => [f.key, f]));
    for (const f of o.fields) if (!nf.has(f.key)) what.push(`removed field ${f.label}`);
    for (const f of s.fields) {
      const p = of.get(f.key);
      if (!p) { what.push(`added field ${f.label}`); continue; }
      if (JSON.stringify(p) !== JSON.stringify(f)) what.push(`changed field ${f.label}`);
    }
    if (o.fields.map((f) => f.key).filter((k) => nf.has(k)).join() !== s.fields.map((f) => f.key).filter((k) => of.has(k)).join()) what.push("field order");
    if (what.length) out.push(`${s.label}: ${what.join(", ")}`);
  }
  const order = (xs: SectionDef[], keep: Map<string, unknown>) => xs.map((s) => s.id).filter((id) => keep.has(id)).join();
  if (order(before, now) !== order(after, old)) out.push("section order");
  return out;
}

/** A stored record, checked again: a record that no longer passes is not used. A record saved from
 *  the Fields page is rebuilt from its settings, so a built-in field can never be lost or changed by it. */
export function readRecord(v: unknown): SchemaRecord | null {
  const r = v as SchemaRecord | null;
  if (!r || typeof r !== "object" || !(Number(r.version) >= 1)) return null;
  const base = { version: Number(r.version), saved_by: str(r.saved_by), saved_at: str(r.saved_at), note: str(r.note), changes: Array.isArray(r.changes) ? r.changes.map(str) : [] };
  if (r.settings) {
    const { settings, problems } = normaliseSettings(r.settings);
    if (problems.length) return null;
    return { ...base, settings, sections: compileSettings(settings) };
  }
  const { sections, problems } = normaliseSchema(r.sections);
  if (problems.length) return null;
  return { ...base, sections };
}

/** Why a stored record cannot be used, for the banner; "" when it can. */
export function recordProblem(v: unknown): string {
  const r = v as SchemaRecord | null;
  if (!r || typeof r !== "object") return "the saved fields are unreadable";
  if (!(Number(r.version) >= 1)) return "the version number is unreadable";
  const problems = r.settings ? normaliseSettings(r.settings).problems : normaliseSchema(r.sections).problems;
  return problems[0] ?? "";
}

/** The built-in list (lib/fields.ts), as version 0. Tidied the same way a saved version is, so the
 *  two compare field by field. */
export const BUILT_IN: SchemaRecord = { version: 0, sections: normaliseSchema(SECTIONS).sections, saved_by: "", saved_at: "", note: "Built in", changes: [] };


// ---------------------------------------------------------------------------------------------
// The Fields page: the built-in sections and fields stay as they
// are built, and an admin changes only what cannot break them.
//  - A built-in field: a name to show it under, guidance added to what the AI is told (the built-in
//    description is kept), and hidden, only when nothing needs it (not required, not worked out,
//    not read by a worked-out rule).
//  - Fields of their own, in a built-in section or a section of their own.
//  - Sections of their own: a name and what a page about it states (that sorts the pages).
// A field or section keeps its stored key once saved, so renaming it keeps the values read.

export type FieldType = "text" | "number" | "date" | "money" | "yesno" | "clause";
export const FIELD_TYPES: Array<{ type: FieldType; label: string }> = [
  { type: "text", label: "Text" }, { type: "number", label: "Number" }, { type: "date", label: "Date" },
  { type: "money", label: "Amount of money" }, { type: "yesno", label: "Yes or no" }, { type: "clause", label: "Clause (word for word)" },
];
export type CustomFieldDef = { key: string; label: string; section: string; type: FieldType; required: boolean; guide: string };
export type CustomSectionDef = { id: string; label: string; about: string };
export type BuiltinOverride = { label?: string; hidden?: boolean; guide?: string };
export type FieldSettings = { fields: Record<string, BuiltinOverride>; custom: CustomFieldDef[]; sections: CustomSectionDef[] };
export const EMPTY_SETTINGS: FieldSettings = { fields: {}, custom: [], sections: [] };
export const MAX_CUSTOM = 24;
export const MAX_CUSTOM_SECTIONS = 6;

/** Built-in field keys a worked-out rule or check in CON-P reads (tray/CON-P.check-step.js); never
 *  hidden. tests/schema.test.ts fails if the step reads a key missing here. */
export const RULE_INPUTS = new Set(["document_type", "unit", "country", "commencement_date", "expiration_date", "term_length",
  "effective_from", "effective_to", "annual_amount", "period_amount", "frequency", "currency", "start_date", "end_date",
  "option_length", "option_uom", "notice_period", "notice_type", "first_notice"]);

export type BuiltinRow = { id: string; section: string; section_label: string; key: string; label: string; hint: string; required: boolean; hideable: boolean };

/** Every built-in field, as the Fields page lists it. id is "<section>.<key>". */
export function builtinRows(): BuiltinRow[] {
  return SECTIONS.flatMap((s) => s.fields.map((f) => ({
    id: `${s.id}.${f.key}`, section: s.id, section_label: s.label, key: f.key, label: f.label, hint: f.hint,
    required: !!f.required, hideable: !f.required && !f.derived && !RULE_INPUTS.has(f.key),
  })));
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^(\d)/, "f_$1").slice(0, 40) || "field";
function freshKey(label: string, taken: Set<string>): string {
  let base = slug(label); if (base.length < 2) base = `${base}_x`;
  let k = base, n = 2;
  while (taken.has(k)) k = `${base.slice(0, 36)}_${n++}`;
  taken.add(k);
  return k;
}

/** An admin's settings, tidied, with keys given to new fields and sections, and what is wrong. */
export function normaliseSettings(input: unknown): { settings: FieldSettings; problems: string[] } {
  const problems: string[] = [];
  const raw: any = input && typeof input === "object" ? input : {};
  const rows = new Map(builtinRows().map((r) => [r.id, r]));

  const fields: Record<string, BuiltinOverride> = {};
  for (const [id, o] of Object.entries(raw.fields && typeof raw.fields === "object" ? raw.fields : {}) as Array<[string, any]>) {
    const row = rows.get(id);
    if (!row) { problems.push(`There is no built-in field "${id}".`); continue; }
    const e: BuiltinOverride = {};
    const label = str(o?.label), guide = str(o?.guide);
    if (label) { if (label.length > 60) problems.push(`${row.label}: the name to show is longer than 60 characters.`); e.label = label; }
    if (guide) { if (guide.length > 300) problems.push(`${row.label}: the guidance is longer than 300 characters.`); e.guide = guide; }
    if (o?.hidden) { if (!row.hideable) problems.push(`${row.label} cannot be hidden: ${row.required ? "a lease must state it" : "a worked-out rule needs it"}.`); else e.hidden = true; }
    if (Object.keys(e).length) fields[id] = e;
  }

  const sectionIds = new Set(SECTIONS.map((s) => s.id));
  const rawSections: any[] = Array.isArray(raw.sections) ? raw.sections : [];
  if (rawSections.length > MAX_CUSTOM_SECTIONS) problems.push(`At most ${MAX_CUSTOM_SECTIONS} sections of your own.`);
  const sections: CustomSectionDef[] = rawSections.slice(0, MAX_CUSTOM_SECTIONS).map((rs, i) => {
    const label = str(rs?.label), about = str(rs?.about);
    const name = label || `Section ${i + 1}`;
    if (!label) problems.push(`Give every section of your own a name.`);
    else if (label.length > 60) problems.push(`${name}: the name is longer than 60 characters.`);
    if (!about) problems.push(`${name}: say what a page about it states (this is how its pages are found).`);
    else if (about.length > 400) problems.push(`${name}: what a page about it states is longer than 400 characters.`);
    let id = str(rs?.id).toLowerCase();
    if (id) {
      if (!SECTION_ID_RE.test(id)) problems.push(`${name}: its stored name "${id}" is not valid.`);
      else if (sectionIds.has(id)) problems.push(`Two sections have the stored name "${id}".`);
      sectionIds.add(id);
    } else id = freshKey(label || "section", sectionIds);
    return { id, label, about };
  });
  const mine = new Set(sections.map((s) => s.id));

  const rawCustom: any[] = Array.isArray(raw.custom) ? raw.custom : [];
  if (rawCustom.length > MAX_CUSTOM) problems.push(`At most ${MAX_CUSTOM} fields of your own.`);
  const takenBy = new Map<string, Set<string>>(SECTIONS.map((s) => [s.id, new Set(s.fields.map((f) => f.key))]));
  const custom: CustomFieldDef[] = rawCustom.slice(0, MAX_CUSTOM).map((rf, i) => {
    const label = str(rf?.label), guide = str(rf?.guide);
    const name = label || `Field ${i + 1}`;
    if (!label) problems.push("Give every field of your own a name.");
    else if (label.length > 60) problems.push(`${name}: the name is longer than 60 characters.`);
    if (guide.length > 300) problems.push(`${name}: where to find it is longer than 300 characters.`);
    const section = str(rf?.section).toLowerCase();
    if (!SECTIONS.some((s) => s.id === section) && !mine.has(section)) problems.push(`${name}: choose the section it belongs to.`);
    const type = str(rf?.type) as FieldType;
    if (!FIELD_TYPES.some((t) => t.type === type)) problems.push(`${name}: choose what kind of value it is.`);
    if (!takenBy.has(section)) takenBy.set(section, new Set());
    const taken = takenBy.get(section)!;
    let key = str(rf?.key).toLowerCase();
    if (key) {
      if (!FIELD_KEY_RE.test(key)) problems.push(`${name}: its stored name "${key}" is not valid.`);
      else if (taken.has(key)) problems.push(`${name}: another field in its section has the stored name "${key}".`);
      taken.add(key);
    } else key = freshKey(label || "field", taken);
    return { key, label, section, type, required: !!rf?.required, guide };
  });
  for (const s of sections) if (!custom.some((c) => c.section === s.id)) problems.push(`${s.label || "A section of your own"}: add at least one field to it.`);

  const settings: FieldSettings = { fields, custom, sections };
  if (JSON.stringify(settings).includes("{$")) problems.push('"{$" cannot be used anywhere in a field or section.');
  return { settings, problems: [...new Set(problems)] };
}

const KIND_OF: Record<FieldType, Kind> = { text: "text", number: "number", date: "date", money: "money", yesno: "yesno", clause: "clause" };

/** The sections the pipeline reads, built from the built-in list and the settings. */
export function compileSettings(settings: FieldSettings): SectionDef[] {
  const field = (c: CustomFieldDef): FieldDef => {
    const f: FieldDef = { key: c.key, label: c.label, kind: KIND_OF[c.type], hint: c.guide || c.label.toLowerCase() };
    if (c.required) f.required = true;
    return f;
  };
  const built = BUILT_IN.sections.map((s) => ({
    ...s,
    fields: [
      ...s.fields.flatMap((f) => {
        const o = settings.fields[`${s.id}.${f.key}`];
        if (!o) return [f];
        if (o.hidden) return [];
        return [{ ...f, ...(o.label ? { label: o.label } : {}), ...(o.guide ? { hint: `${f.hint}. ${o.guide}` } : {}) }];
      }),
      ...settings.custom.filter((c) => c.section === s.id).map(field),
    ],
  }));
  const own: SectionDef[] = settings.sections.map((s) => ({
    id: s.id, label: s.label, repeat: false, hint: s.about, sort: s.about, fields: settings.custom.filter((c) => c.section === s.id).map(field),
  }));
  return [...built, ...own];
}

/** What changed between two settings, in words for the history. */
export function settingsChanges(before: FieldSettings, after: FieldSettings): string[] {
  const out: string[] = [];
  const rows = new Map(builtinRows().map((r) => [r.id, r]));
  const ids = new Set([...Object.keys(before.fields), ...Object.keys(after.fields)]);
  for (const id of ids) {
    const a = before.fields[id] ?? {}, b = after.fields[id] ?? {};
    const name = rows.get(id)?.label ?? id;
    if ((a.label ?? "") !== (b.label ?? "")) out.push(b.label ? `${name} shown as "${b.label}"` : `${name} shown under its own name again`);
    if ((a.guide ?? "") !== (b.guide ?? "")) out.push(b.guide ? `guidance for ${name} changed` : `guidance for ${name} removed`);
    if (!!a.hidden !== !!b.hidden) out.push(b.hidden ? `${name} hidden` : `${name} shown again`);
  }
  const bs = new Map(before.sections.map((s) => [s.id, s])), as = new Map(after.sections.map((s) => [s.id, s]));
  for (const s of before.sections) if (!as.has(s.id)) out.push(`removed section ${s.label}`);
  for (const s of after.sections) {
    const o = bs.get(s.id);
    if (!o) out.push(`added section ${s.label}`);
    else { if (o.label !== s.label) out.push(`section ${o.label} renamed ${s.label}`); if (o.about !== s.about) out.push(`what ${s.label} covers changed`); }
  }
  const k = (c: CustomFieldDef) => `${c.section}.${c.key}`;
  const bc = new Map(before.custom.map((c) => [k(c), c])), ac = new Map(after.custom.map((c) => [k(c), c]));
  for (const c of before.custom) if (!ac.has(k(c))) out.push(`removed field ${c.label}`);
  for (const c of after.custom) {
    const o = bc.get(k(c));
    if (!o) { out.push(`added field ${c.label}`); continue; }
    if (JSON.stringify(o) !== JSON.stringify(c)) out.push(`changed field ${c.label}`);
  }
  return out;
}
