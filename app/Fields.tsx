import Help from "./Help";
import { useEffect, useState } from "react";
import { getJson, postJson } from "./api";
import type { BuiltinOverride, BuiltinRow, CustomFieldDef, CustomSectionDef, FieldSettings, FieldType } from "@project/lib/schema";

// Fields: what fields editors and admins change about the fields without code.
// The built-in sections and fields stay as built: an admin gives a field the name their team uses,
// adds to what the AI is told about where it is printed, or hides one nothing needs. Fields of
// their own go in a built-in section or a section of their own. Every save is a new version that
// is never edited; this page only edits a draft and sends it, and the server decides.

type HistoryEntry = { version: number; saved_by: string; saved_at: string; note: string; changes: string[] };
export type FieldsView = {
  ok: boolean; problem: string; version: number; source: "none" | "saved"; settings: FieldSettings;
  saved_by: string; saved_at: string; history: HistoryEntry[]; builtins: BuiltinRow[];
  types: Array<{ type: FieldType; label: string }>; max_custom: number; max_sections: number;
  you: { id: string; can_edit: boolean };
};

function when(iso: string): string {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "" : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export async function loadFields(): Promise<{ view: FieldsView | null; message: string }> {
  try { return { view: await getJson<FieldsView>("/schema"), message: "" }; }
  catch (e) { return { view: null, message: (e as Error).message }; }
}

const blankField = (section: string): CustomFieldDef => ({ key: "", label: "", section, type: "text", required: false, guide: "" });
const blankSection = (): CustomSectionDef => ({ id: "", label: "", about: "" });
const clean = (m: string) => m.replace(/^\/schema failed \(HTTP \d+\): /, "").replace(/^\{"[^"]*":\s*"?|"?\}$/g, "");

export default function Fields({ onBack, onChanged }: { onBack: () => void; onChanged: (v: FieldsView) => void }) {
  const [view, setView] = useState<FieldsView | null>(null);
  const [error, setError] = useState("");
  const [custom, setCustom] = useState<CustomFieldDef[]>([]);
  const [sections, setSections] = useState<CustomSectionDef[]>([]);
  const [builtin, setBuiltin] = useState<Record<string, BuiltinOverride>>({});
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  function show(v: FieldsView) {
    setView(v);
    setCustom(v.settings.custom.map((c) => ({ ...c })));
    setSections(v.settings.sections.map((s) => ({ ...s })));
    setBuiltin(JSON.parse(JSON.stringify(v.settings.fields ?? {})));
    onChanged(v);
  }
  async function refresh() {
    const r = await loadFields();
    if (r.view) show(r.view);
    setError(r.message);
  }
  useEffect(() => { void refresh(); }, []);

  const editable = !!view?.you.can_edit;
  const setB = (id: string, patch: BuiltinOverride) => setBuiltin((b) => ({ ...b, [id]: { ...(b[id] ?? {}), ...patch } }));
  const setC = (i: number, patch: Partial<CustomFieldDef>) => setCustom((l) => l.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const setS = (i: number, patch: Partial<CustomSectionDef>) => setSections((l) => l.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const unnamed = custom.some((c) => !c.label.trim()) || sections.some((s) => !s.label.trim() || !s.about.trim());
  const full = custom.length >= (view?.max_custom ?? 24);

  // Sections a field of your own can go in: the built-in ones, then yours (a new one by its position).
  const builtinSections = view ? [...new Map(view.builtins.map((b) => [b.section, b.section_label])).entries()] : [];
  const sectionChoices: Array<[string, string]> = [
    ...builtinSections,
    ...sections.map((s, i): [string, string] => [s.id || `new:${i}`, s.label || `New section ${i + 1}`]),
  ];

  async function save() {
    if (!view) return;
    setSaving(true); setResult(null);
    // Only what differs from the built-in field is sent; the server drops the rest anyway.
    const fields: Record<string, BuiltinOverride> = {};
    Object.entries(builtin).forEach(([id, o]) => {
      const e: BuiltinOverride = {};
      if (o.label?.trim()) e.label = o.label.trim();
      if (o.guide?.trim()) e.guide = o.guide.trim();
      if (o.hidden) e.hidden = true;
      if (Object.keys(e).length) fields[id] = e;
    });
    // A new section has no stored name until saved: give it one here so its fields can point at it.
    const ids = new Set(builtinSections.map(([id]) => id));
    const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^(\d)/, "s_$1").slice(0, 36) || "section";
    const named = sections.map((s) => {
      if (s.id) { ids.add(s.id); return s; }
      let id = slug(s.label), n = 2;
      while (ids.has(id) || id.length < 2) id = `${slug(s.label)}_${n++}`;
      ids.add(id);
      return { ...s, id };
    });
    const sectionOf = (c: CustomFieldDef) => c.section.startsWith("new:") ? named[Number(c.section.slice(4))]?.id ?? "" : c.section;
    const settings: FieldSettings = {
      fields,
      sections: named.map((s) => ({ ...s, label: s.label.trim(), about: s.about.trim() })),
      custom: custom.map((c) => ({ ...c, section: sectionOf(c), label: c.label.trim(), guide: c.guide.trim() })),
    };
    try {
      const r = await postJson<{ ok: boolean; message: string }>("/schema", { settings, expect_version: view.version, note });
      setResult({ ok: r.ok, text: r.message || (r.ok ? "Saved." : "Not saved.") });
      if (r.ok) setNote("");
      await refresh();
    } catch (e) {
      setResult({ ok: false, text: clean((e as Error).message) });
    } finally { setSaving(false); }
  }

  return (
    <main className="metrics policy fields-page">
      <div className="metrics-head">
        <h1>Fields <Help title="Fields">
          <p>The sections and fields read from every contract.</p>
          <ul>
            <li><strong>Built-in fields</strong> can be renamed, given a guide (a hint the read follows, such as where the value is usually found), or hidden. Fields the checks depend on cannot be hidden.</li>
            <li><strong>Your fields</strong> and <strong>Your sections</strong> add what your leases need beyond the built-in ones. A required field that is not found in a lease holds it for review.</li>
          </ul>
          <p>Changes apply to contracts read after you save. Every version is kept with who saved it and why.</p>
        </Help></h1>
        {view && (
          <p className="muted small">
            {view.source === "none" ? "No changes saved yet: every field is as built."
              : `Version ${view.version}${view.saved_by ? `, saved by ${view.saved_by === view.you.id ? "you" : view.saved_by}` : ""}${view.saved_at ? ` on ${when(view.saved_at)}` : ""}.`}
            {" "}{editable ? "You can change them: you are an admin." : "Only an admin can change them."}
            {" "}Changes apply to contracts read after you save; read a contract again to apply them there (no OCR pages are used).
          </p>
        )}
      </div>

      {error && <div className="banner error" role="alert">{error}</div>}
      {view && !view.ok && (
        <div className="banner error" role="alert">
          <strong>Every new contract is held for review.</strong> The saved field settings failed their check: {view.problem}.{" "}
          {editable ? "Review them below and save to restart them." : "An admin must save them again."}
        </div>
      )}
      {result && <div className={`banner ${result.ok ? "ok" : "error"}`} role="status">{result.text}</div>}

      {view && (
        <div className="metrics-grid">
          <section className="panel wide">
            <h2>Your fields</h2>
            <p className="muted small">
              Fields the AI reads from every contract as well as the built-in ones, in the section you choose, and in the abstract and Tango file.
              A required field that a lease does not state holds its section for review.
            </p>
            <table className="people custom-fields">
              <thead><tr><th>Name</th><th>Section</th><th>Type</th><th>Required</th><th>Where to find it (for the AI)</th><th /></tr></thead>
              <tbody>
                {custom.map((c, i) => (
                  <tr key={c.key ? `${c.section}.${c.key}` : `new-${i}`}>
                    <td>{editable
                      ? <input aria-label={`Name of field ${i + 1}`} value={c.label} maxLength={60} placeholder="e.g. Permitted use"
                          onChange={(e) => setC(i, { label: e.target.value })} />
                      : c.label}
                      {c.key && <div className="muted small"><code>{c.key}</code></div>}</td>
                    <td>{editable && !c.key
                      ? <select aria-label={`Section of ${c.label || `field ${i + 1}`}`} value={c.section} onChange={(e) => setC(i, { section: e.target.value })}>
                          {sectionChoices.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                        </select>
                      : sectionChoices.find(([id]) => id === c.section)?.[1] ?? c.section}</td>
                    <td>{editable
                      ? <select aria-label={`Type of ${c.label || `field ${i + 1}`}`} value={c.type} onChange={(e) => setC(i, { type: e.target.value as FieldType })}>
                          {view.types.map((t) => <option key={t.type} value={t.type}>{t.label}</option>)}
                        </select>
                      : view.types.find((t) => t.type === c.type)?.label}</td>
                    <td><input type="checkbox" aria-label={`${c.label || `Field ${i + 1}`} is required`} checked={c.required} disabled={!editable}
                      onChange={(e) => setC(i, { required: e.target.checked })} /></td>
                    <td>{editable
                      ? <input className="wide-input" aria-label={`Where to find ${c.label || `field ${i + 1}`}`} value={c.guide} maxLength={300}
                          placeholder="e.g. The use clause, often headed “Permitted Use”" onChange={(e) => setC(i, { guide: e.target.value })} />
                      : c.guide || <span className="muted">—</span>}</td>
                    <td>{editable && <button className="link" onClick={() => setCustom((l) => l.filter((_, j) => j !== i))}>Remove</button>}</td>
                  </tr>
                ))}
                {!custom.length && <tr><td colSpan={6} className="muted">No fields of your own yet.</td></tr>}
              </tbody>
            </table>
            {editable && (
              <div className="add-person">
                <button className="ghost" onClick={() => setCustom((l) => [...l, blankField(sectionChoices[0]?.[0] ?? "parties")])} disabled={full}>Add a field</button>
                {full && <span className="muted small">At most {view.max_custom} fields of your own.</span>}
              </div>
            )}
            <p className="muted small">A field keeps its stored name once saved, so renaming it later keeps the values already read; its section is fixed then too.
              Removing one stops it being read; contracts already read keep their value.</p>
          </section>

          <section className="panel wide">
            <h2>Your sections</h2>
            <p className="muted small">
              A part of a contract the built-in sections do not cover, such as permitted use or signage. The AI finds its pages from what you say a page about it states,
              and reads only those pages for its fields. Add its fields above.
            </p>
            <table className="people custom-fields">
              <thead><tr><th>Name</th><th>What a page about it states (for the AI)</th><th /></tr></thead>
              <tbody>
                {sections.map((s, i) => (
                  <tr key={s.id || `new-${i}`}>
                    <td>{editable
                      ? <input aria-label={`Name of section ${i + 1}`} value={s.label} maxLength={60} placeholder="e.g. Permitted use" onChange={(e) => setS(i, { label: e.target.value })} />
                      : s.label}
                      {s.id && <div className="muted small"><code>{s.id}</code></div>}</td>
                    <td>{editable
                      ? <input className="wide-input" aria-label={`What a page about ${s.label || `section ${i + 1}`} states`} value={s.about} maxLength={400}
                          placeholder="e.g. states what the premises may be used for, or what the tenant may sell" onChange={(e) => setS(i, { about: e.target.value })} />
                      : s.about}</td>
                    <td>{editable && <button className="link" onClick={() => {
                      const key = s.id || `new:${i}`;
                      setSections((l) => l.filter((_, j) => j !== i));
                      // Its fields go with it; later new sections move up one place.
                      setCustom((l) => l.filter((c) => c.section !== key).map((c) => {
                        const m = /^new:(\d+)$/.exec(c.section);
                        return m && Number(m[1]) > i ? { ...c, section: `new:${Number(m[1]) - 1}` } : c;
                      }));
                    }}>Remove</button>}</td>
                  </tr>
                ))}
                {!sections.length && <tr><td colSpan={3} className="muted">No sections of your own yet.</td></tr>}
              </tbody>
            </table>
            {editable && (
              <div className="add-person">
                <button className="ghost" disabled={sections.length >= view.max_sections} onClick={() => setSections((l) => [...l, blankSection()])}>Add a section</button>
                {sections.length >= view.max_sections && <span className="muted small">At most {view.max_sections} sections of your own.</span>}
              </div>
            )}
          </section>

          <section className="panel wide">
            <h2>Built-in fields</h2>
            <p className="muted small">
              Give a field the name your team uses, or add to what the AI is already told (shown in grey) about where your contracts state it.
              Only fields nothing needs can be hidden: not one a lease must state, and not one a worked-out date or amount uses.
            </p>
            <table className="people builtins">
              <thead><tr><th>Field</th><th>Show as</th><th>Where to find it (for the AI)</th><th>Hide</th></tr></thead>
              <tbody>
                {view.builtins.map((b, i) => {
                  const o = builtin[b.id] ?? {};
                  const first = i === 0 || view.builtins[i - 1].section !== b.section;
                  return [
                    first && <tr key={`h-${b.section}`} className="group-row"><th colSpan={4}>{b.section_label}</th></tr>,
                    <tr key={b.id}>
                      <td>{b.label}{b.required && <span className="muted small"> · required</span>}</td>
                      <td>{editable
                        ? <input aria-label={`Show ${b.label} as`} value={o.label ?? ""} maxLength={60} placeholder={b.label} onChange={(e) => setB(b.id, { label: e.target.value })} />
                        : o.label || <span className="muted">—</span>}</td>
                      <td>{editable
                        ? <input className="wide-input" aria-label={`Where to find ${b.label}`} value={o.guide ?? ""} maxLength={300}
                            placeholder="Add your own guidance" onChange={(e) => setB(b.id, { guide: e.target.value })} />
                        : o.guide && <div>{o.guide}</div>}
                        <div className="muted small built-in-guide">Built in: {b.hint}</div></td>
                      <td title={b.hideable ? "" : b.required ? "A lease must state this field, so it cannot be hidden" : "A worked-out date or amount uses this field, so it cannot be hidden"}>
                        <input type="checkbox" aria-label={`Hide ${b.label}`} checked={!!o.hidden} disabled={!editable || !b.hideable}
                          onChange={(e) => setB(b.id, { hidden: e.target.checked })} />
                      </td>
                    </tr>,
                  ];
                })}
              </tbody>
            </table>

            {editable && (
              <div className="save-line">
                <input aria-label="Why" placeholder="Why (kept in the history)" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
                <button className="primary" onClick={() => void save()} disabled={saving || unnamed}>{saving ? "Saving…" : "Save new version"}</button>
                {unnamed && <span className="muted small">Give every field and section of your own a name, and say what each section's pages state.</span>}
              </div>
            )}
          </section>

          <section className="panel wide">
            <h2>History</h2>
            {view.history.length ? (
              <ul className="reasons history">
                {view.history.map((h) => (
                  <li key={`${h.version}-${h.saved_at}`}>
                    <span><strong>Version {h.version}</strong>: {h.changes.length ? h.changes.join("; ") : "no change"}
                      {h.note && <span className="muted"> · {h.note}</span>}</span>
                    <span className="muted small">{h.saved_by === view.you.id ? "you" : h.saved_by} · {when(h.saved_at)}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="muted">No versions saved yet.</p>}
            <p className="muted small">Each save is a new version that is never edited, and every save or refused save is in the audit log.</p>
          </section>
        </div>
      )}
    </main>
  );
}
