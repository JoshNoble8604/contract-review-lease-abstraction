import { useEffect, useMemo, useState } from "react";
import { getJson, postJson } from "./api";
import type { FieldDef, Kind, SectionDef } from "@project/lib/fields";
import { KINDS, isBuiltInSection, normaliseSchema, schemaChanges, type SchemaHistoryEntry } from "@project/lib/schema";

// Admin controls › Sections and fields: what a lease abstract holds. An admin edits a draft of the
// sections (what a page about each one states, so pages are sorted into it) and their fields
// (what the model fills in, how each value is checked, where it goes in the Tango file), and saves
// it as a new version. Contracts read from then on use it; one already read is read again to use it
// (from its saved OCR, so no pages are spent). Every version is kept and can be started from again.

type View = {
  version: number; sections: SectionDef[]; saved_by: string; saved_at: string; note: string;
  built_in: SectionDef[]; history: SchemaHistoryEntry[]; can_edit: boolean;
};
// The draft keeps lists as the text being typed, so a comma can be typed before the next value.
type DraftField = Omit<FieldDef, "options" | "tango"> & { options: string; tangoTab: string; tangoField: string; fresh: boolean };
type DraftSection = Omit<SectionDef, "fields" | "cues"> & { cues: string; fields: DraftField[]; fresh: boolean };

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^[^a-z]+/, "").replace(/_+$/, "").slice(0, 40);
const when = (iso: string) => { const d = new Date(iso); return isNaN(d.getTime()) ? "" : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }); };

function toDraft(sections: SectionDef[]): DraftSection[] {
  return sections.map((s) => ({
    ...s, cues: (s.cues ?? []).join(", "), fresh: false,
    fields: s.fields.map((f) => ({ ...f, options: (f.options ?? []).join(", "), tangoTab: f.tango?.[0] ?? "", tangoField: f.tango?.[1] ?? "", fresh: false })),
  }));
}
function fromDraft(draft: DraftSection[]): unknown[] {
  return draft.map(({ fresh: _f, cues, fields, ...s }) => ({
    ...s, cues: cues.split(","),
    fields: fields.map(({ fresh: _g, options, tangoTab, tangoField, ...f }) => ({
      ...f, ...(f.kind === "enum" ? { options: options.split(",") } : {}), ...(tangoTab || tangoField ? { tango: [tangoTab, tangoField] } : {}),
    })),
  }));
}
const move = <T,>(xs: T[], i: number, by: number) => {
  const j = i + by;
  if (j < 0 || j >= xs.length) return xs;
  const out = [...xs];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
};

export default function Schema({ onSaved }: { onSaved?: () => void }) {
  const [view, setView] = useState<View | null>(null);
  const [draft, setDraft] = useState<DraftSection[]>([]);
  const [openId, setOpenId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [from, setFrom] = useState<string>("");

  async function refresh() {
    try {
      const v = await getJson<View>("/schema");
      setView(v); setDraft(toDraft(v.sections)); setFrom(""); setError("");
    } catch (e) { setError((e as Error).message); }
  }
  useEffect(() => { void refresh(); }, []);

  const editable = !!view?.can_edit;
  const checked = useMemo(() => normaliseSchema(fromDraft(draft)), [draft]);
  const changes = useMemo(() => (view ? schemaChanges(view.sections, checked.sections) : []), [view, checked]);
  const savedIds = useMemo(() => new Set((view?.sections ?? []).map((s) => s.id)), [view]);

  const setSection = (i: number, patch: Partial<DraftSection>) => setDraft((d) => d.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const setField = (i: number, k: number, patch: Partial<DraftField>) =>
    setDraft((d) => d.map((s, j) => (j === i ? { ...s, fields: s.fields.map((f, m) => (m === k ? { ...f, ...patch } : f)) } : s)));

  function addSection() {
    setDraft((d) => [...d, { id: "", label: "", repeat: false, hint: "", sort: "", cues: "", fresh: true,
      fields: [{ key: "", label: "", kind: "text", hint: "", options: "", tangoTab: "", tangoField: "", fresh: true }] }]);
    setOpenId(draft.length);
  }
  function addField(i: number) {
    setDraft((d) => d.map((s, j) => (j === i ? { ...s, fields: [...s.fields, { key: "", label: "", kind: "text" as Kind, hint: "", options: "", tangoTab: "", tangoField: "", fresh: true }] } : s)));
  }
  async function startFrom(v: number) {
    setResult(null);
    try {
      const rec = v === 0 ? { sections: view!.built_in } : await getJson<{ sections: SectionDef[] }>(`/schema/${v}`);
      setDraft(toDraft(rec.sections)); setFrom(v === 0 ? "the built-in list" : `version ${v}`); setOpenId(null);
    } catch (e) { setResult({ ok: false, text: (e as Error).message }); }
  }
  async function save() {
    if (!view) return;
    setSaving(true); setResult(null);
    try {
      const r = await postJson<{ ok: boolean; message: string }>("/schema", { sections: fromDraft(draft), expect_version: view.version, note });
      setResult({ ok: r.ok, text: r.message }); setNote("");
      await refresh();
      onSaved?.();
    } catch (e) { setResult({ ok: false, text: (e as Error).message }); }
    finally { setSaving(false); }
  }

  if (error) return <div className="banner error" role="alert">{error}</div>;
  if (!view) return <p className="muted">Loading the sections…</p>;

  return (
    <div className="schema">
      <section className="panel">
        <h2>Sections and fields</h2>
        <p className="muted small">
          {view.version
            ? `Version ${view.version} is in force${view.saved_at ? `, saved ${when(view.saved_at)}` : ""}.`
            : "The built-in list is in force: nothing has been saved here yet."}{" "}
          Each section is a part of a lease the pipeline looks for. Pages are sorted into sections by what they state, and the AI fills in each section's
          fields from that section's pages only. A saved version is used for every contract read from then on. To apply it to a contract already read,
          open the contract and choose <strong>Read it again</strong>: that reuses the saved OCR, so it spends no OCR pages.
        </p>
        {!editable && <p className="muted small">Only admins can change these.</p>}
      </section>

      {result && <div className={`banner ${result.ok ? "ok" : "error"}`} role="status">{result.text}</div>}
      {from && <div className="banner info small">Started from {from}. Nothing changes until you save.</div>}

      {draft.map((s, i) => {
        const open = openId === i;
        const builtIn = isBuiltInSection(s.id);
        const idLocked = !s.fresh && savedIds.has(s.id);
        return (
          <section key={i} className="panel schema-section">
            <div className="schema-head">
              <button className="link schema-toggle" onClick={() => setOpenId(open ? null : i)} aria-expanded={open}>
                <span className="caret">{open ? "▾" : "▸"}</span> <strong>{s.label || "New section"}</strong>
                <span className="muted small"> · {s.fields.length} field{s.fields.length === 1 ? "" : "s"}{s.repeat ? " · repeats" : ""}{builtIn ? " · built in" : ""}</span>
              </button>
              {editable && (
                <span className="row-act">
                  <button className="link" disabled={i === 0} onClick={() => setDraft((d) => move(d, i, -1))} aria-label="Move up">↑</button>
                  <button className="link" disabled={i === draft.length - 1} onClick={() => setDraft((d) => move(d, i, 1))} aria-label="Move down">↓</button>
                  <button className="link danger" onClick={() => { setDraft((d) => d.filter((_, j) => j !== i)); setOpenId(null); }}>Remove</button>
                </span>
              )}
            </div>
            {!open && s.sort && <p className="muted small schema-sort">A page about it {s.sort}</p>}
            {open && (
              <div className="schema-body">
                <div className="schema-grid">
                  <label>Name
                    <input value={s.label} disabled={!editable} maxLength={80} placeholder="e.g. Permitted use"
                      onChange={(e) => setSection(i, { label: e.target.value, ...(s.fresh && (!s.id || s.id === slug(s.label)) ? { id: slug(e.target.value) } : {}) })} />
                  </label>
                  <label>Id <span className="muted small">{idLocked ? "(fixed once saved)" : "(lower case, used in exports)"}</span>
                    <input value={s.id} disabled={!editable || idLocked} maxLength={40} onChange={(e) => setSection(i, { id: slug(e.target.value) })} />
                  </label>
                </div>
                <label>A page about this section… <span className="muted small">(this sorts the pages: say what such a page states)</span>
                  <textarea rows={2} value={s.sort} disabled={!editable} maxLength={500} placeholder="e.g. states what the premises may be used for, or what the tenant may sell"
                    onChange={(e) => setSection(i, { sort: e.target.value })} />
                </label>
                <label>Where it is in a document <span className="muted small">(for the AI filling it in)</span>
                  <textarea rows={2} value={s.hint} disabled={!editable} maxLength={500} placeholder="e.g. the permitted use clause, or the use item of the lease schedule"
                    onChange={(e) => setSection(i, { hint: e.target.value })} />
                </label>
                <label>Cue words <span className="muted small">(optional, comma separated: a page with one of these is read for this section if the AI tagged no page)</span>
                  <input value={s.cues} disabled={!editable} placeholder="e.g. permitted use, use of premises" onChange={(e) => setSection(i, { cues: e.target.value })} />
                </label>
                <div className="schema-flags">
                  <label className="option"><input type="checkbox" checked={s.repeat} disabled={!editable} onChange={(e) => setSection(i, { repeat: e.target.checked })} />
                    <span><strong>Repeats</strong><span className="muted small">One row per item, like rent periods or renewal options.</span></span></label>
                  <label className="option"><input type="checkbox" checked={!!s.opening} disabled={!editable} onChange={(e) => setSection(i, { opening: e.target.checked })} />
                    <span><strong>Read the opening and signature pages</strong><span className="muted small">Always read the first two pages and the signature pages too.</span></span></label>
                  <label className="option"><input type="checkbox" checked={!!s.tables} disabled={!editable} onChange={(e) => setSection(i, { tables: e.target.checked })} />
                    <span><strong>Read its tables</strong><span className="muted small">A page laid out as a table is read again with table OCR (one more OCR page each).</span></span></label>
                </div>

                <h3>Fields</h3>
                <div className="schema-fields">
                  {s.fields.map((f, k) => (
                    <div key={k} className="schema-field">
                      <div className="schema-grid four">
                        <label>Name
                          <input value={f.label} disabled={!editable} maxLength={80} placeholder="e.g. Permitted use"
                            onChange={(e) => setField(i, k, { label: e.target.value, ...(f.fresh && (!f.key || f.key === slug(f.label)) ? { key: slug(e.target.value) } : {}) })} />
                        </label>
                        <label>Key
                          <input value={f.key} disabled={!editable || (!f.fresh && !s.fresh && savedIds.has(s.id))} maxLength={40} onChange={(e) => setField(i, k, { key: slug(e.target.value) })} />
                        </label>
                        <label>Kind of value
                          <select value={f.kind} disabled={!editable} onChange={(e) => setField(i, k, { kind: e.target.value as Kind })}>
                            {KINDS.map((x) => <option key={x.kind} value={x.kind}>{x.label}</option>)}
                          </select>
                          <span className="muted small">{KINDS.find((x) => x.kind === f.kind)?.help}</span>
                        </label>
                        <span className="row-act">
                          {editable && <>
                            <button className="link" disabled={k === 0} onClick={() => setSection(i, { fields: move(s.fields, k, -1) })} aria-label="Move up">↑</button>
                            <button className="link" disabled={k === s.fields.length - 1} onClick={() => setSection(i, { fields: move(s.fields, k, 1) })} aria-label="Move down">↓</button>
                            <button className="link danger" onClick={() => setSection(i, { fields: s.fields.filter((_, m) => m !== k) })}>Remove</button>
                          </>}
                        </span>
                      </div>
                      <label>What to read <span className="muted small">(tell the AI exactly what this value is)</span>
                        <textarea rows={2} value={f.hint} disabled={!editable} maxLength={600} placeholder="e.g. the use the tenant may make of the premises, as printed"
                          onChange={(e) => setField(i, k, { hint: e.target.value })} />
                      </label>
                      {f.kind === "enum" && (
                        <label>Values it can take <span className="muted small">(comma separated)</span>
                          <input value={f.options} disabled={!editable} placeholder="e.g. Retail, Food, Office" onChange={(e) => setField(i, k, { options: e.target.value })} />
                        </label>
                      )}
                      <div className="schema-grid four">
                        <label>Tango tab <input value={f.tangoTab} disabled={!editable} maxLength={80} onChange={(e) => setField(i, k, { tangoTab: e.target.value })} /></label>
                        <label>Tango field <input value={f.tangoField} disabled={!editable} maxLength={80} onChange={(e) => setField(i, k, { tangoField: e.target.value })} /></label>
                        <label className="option tight"><input type="checkbox" checked={!!f.required} disabled={!editable} onChange={(e) => setField(i, k, { required: e.target.checked })} />
                          <span>A lease must state it</span></label>
                        <label className="option tight"><input type="checkbox" checked={!!f.inferable} disabled={!editable} onChange={(e) => setField(i, k, { inferable: e.target.checked })} />
                          <span>May be inferred when not printed</span></label>
                      </div>
                      {f.derived && <p className="muted small">Worked out when not printed, by a built-in rule: {f.derived}.</p>}
                    </div>
                  ))}
                </div>
                {editable && <button className="ghost" onClick={() => addField(i)} disabled={s.fields.length >= 60}>Add field</button>}
              </div>
            )}
          </section>
        );
      })}

      {editable && (
        <>
          <div className="schema-actions">
            <button className="ghost" onClick={addSection} disabled={draft.length >= 20}>Add section</button>
            <button className="link" onClick={() => void startFrom(0)}>Start from the built-in list</button>
            {changes.length > 0 && <button className="link" onClick={() => { setDraft(toDraft(view.sections)); setFrom(""); }}>Discard changes</button>}
          </div>
          {checked.problems.length > 0 && changes.length > 0 && (
            <div className="banner warn small" role="alert"><strong>Fix before saving:</strong><ul className="plain">{checked.problems.slice(0, 10).map((p) => <li key={p}>{p}</li>)}</ul></div>
          )}
          {changes.length > 0 && (
            <div className="banner info small"><strong>Changes:</strong> {changes.join("; ")}.</div>
          )}
          <div className="save-bar">
            <input aria-label="Why" placeholder="Why are you changing this? (kept in the history)" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
            <button className="primary" onClick={() => void save()} disabled={saving || !changes.length || checked.problems.length > 0}>{saving ? "Saving…" : "Save new version"}</button>
          </div>
        </>
      )}

      <section className="panel">
        <h2>History</h2>
        {view.history.length ? (
          <table className="history">
            <thead><tr><th>Version</th><th>What changed</th><th>When</th>{editable && <th aria-label="Actions" />}</tr></thead>
            <tbody>
              {view.history.map((h) => (
                <tr key={h.version}>
                  <td className="nowrap"><strong>{h.version}</strong>{h.version === view.version && <span className="muted small"> (in force)</span>}</td>
                  <td>{h.changes.join("; ")}{h.note && <div className="muted small">“{h.note}”</div>}</td>
                  <td className="nowrap muted">{when(h.saved_at)}</td>
                  {editable && <td className="row-act">{h.version !== view.version && <button className="link" onClick={() => void startFrom(h.version)}>Start from this</button>}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="muted">No versions saved yet: the built-in list is in force.</p>}
        <p className="muted small">Each version is kept as saved and never edited. A contract is shown with the version it was read with.</p>
      </section>
    </div>
  );
}
