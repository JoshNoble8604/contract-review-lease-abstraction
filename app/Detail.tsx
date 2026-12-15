import { RejectForm, RejectionPanel, loadRejections, type RejectionsView } from "./Rejection";
import Help from "./Help";
import type { Me } from "./App";
import { correctors } from "@project/lib/policy";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getJson, postJson } from "./api";
import PartsDoc from "./PartsDoc";
import type { FieldBox, Marked } from "./DocView";
import { buildDocx, buildTangoCsv } from "./word";
import { contractJson } from "../lib/export";
import type { Job } from "@project/lib/jobs";
import type { CheckSummary } from "@project/lib/checks";
import type { Review } from "@project/lib/types";
import type { PageWords } from "@project/lib/locate";
import { applyDecisions, docTypeOf, emptyDecisions, mergeEdit, openFlags, type Decisions, type SectionEdit, type Shown, type ShownField } from "@project/lib/abstract";
import { abstractBlocks } from "@project/lib/export";
import { SECTIONS, type FieldDef, type SectionDef } from "@project/lib/fields";
import { numbersIn, toDate } from "@project/lib/verify";

// One contract: the PDF as received on the left, the lease abstract on the right, section by
// section, and what needs a person at the top. Every value is outlined where it was read. A
// reviewer corrects a value where it stands, picks one by clicking it on the page or drags a box
// around it, adds or takes out a rent period or option, and confirms a section. Saving keeps the
// read beside every change, with who made it and when.

// sections: the sections and fields the contract was read with (an admin's version, or the built-in list).
type Loaded = { job: Job; review: Review | null; decisions: Decisions; sections?: SectionDef[] };

/** The words whose centre falls inside a box, in the order they were read. */
function wordsIn(words: PageWords | null, box: FieldBox): string {
  const page = words?.pages.find((p) => p.n === box.page);
  if (!page) return "";
  return page.w.filter(([, l, t, w, h]) => {
    const cx = l + w / 2, cy = t + h / 2;
    return cx >= box.left && cx <= box.left + box.width && cy >= box.top && cy <= box.top + box.height;
  }).map(([text]) => text).join(" ");
}
function fromBase64(b64: string): Uint8Array {
  const s = atob(b64); const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
/** A value as a field of this kind holds it, from words picked on the page. */
function valueFrom(def: FieldDef, text: string): string {
  const t = text.trim();
  if (def.kind === "date") return toDate(t) ?? t;
  if (def.kind === "money") { const n = numbersIn(t); return n.length ? n[0].toFixed(2) : t; }
  if (def.kind === "number") { const n = numbersIn(t); return n.length ? String(n[0]) : t; }
  if (def.kind === "enum") return def.options?.find((o) => t.toLowerCase().includes(o.toLowerCase())) ?? t;
  if (def.kind === "yesno") return "Yes";
  return t;
}
/** "parties:0.tenant_name" -> section, field id, row and key. */
function parseKey(key: string) {
  const [sid, fid = ""] = key.split(":");
  const [row, k] = fid.split(".");
  return { sid, fid, row: Number(row), k };
}

export default function Detail({ me: who, id, onBack, onChanged, checked = null, toCheck = null, onChecked }: {
  me: Me | null; id: string; onBack: () => void; onChanged: () => void;
  /** The newest check of this read on file, if anyone has checked it. */
  checked?: CheckSummary | null;
  /** Opened from the To check tab: how many are left after this one, and the screen opens ready to check. */
  toCheck?: number | null; onChecked?: () => Promise<void>;
}) {
  // Checking the read: every value editable against the read itself,
  // whatever has been decided, and saving records a check, never a decision.
  const [checking, setChecking] = useState(toCheck !== null);
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Unsaved changes on this screen: per section, and which flagged pages were looked at.
  const [edits, setEdits] = useState<Record<string, SectionEdit>>({});
  const [pageEdits, setPageEdits] = useState<Record<string, "checked">>({});
  const [active, setActive] = useState<string | null>(null);
  const [focusPage, setFocusPage] = useState<number | null>(null);
  const [scrollTo, setScrollTo] = useState<{ page: number; seq: number } | null>(null);
  const showPage = (page: number) => setScrollTo((x) => ({ page, seq: (x?.seq ?? 0) + 1 }));
  // Escape lets go of the selected field.
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setActive(null); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  const [showAll, setShowAll] = useState(true);
  const [drawNote, setDrawNote] = useState<string | null>(null);
  const [note, setNote] = useState("");
  // Rejecting: the reasons, who handles each, and this contract's rejection, from /rejections.
  const [rej, setRej] = useState<RejectionsView | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const loadRej = useCallback(() => loadRejections().then(setRej).catch(() => {}), []);
  useEffect(() => { void loadRej(); }, [loadRej, id]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const inputs = useRef<Record<string, HTMLInputElement | HTMLTextAreaElement | null>>({});

  const [words, setWords] = useState<PageWords | null>(null);
  const me = who?.user_id ?? "";
  // Until /me answers, buttons show; the server refuses anything the person may not do.
  const mayReview = who?.can.review !== false, mayApprove = who?.can.approve !== false, mayDelete = who?.can.delete !== false;
  const reload = useCallback(async () => {
    try {
      const r = await getJson<Loaded>(`/job/${id}`);
      setData({ ...r, decisions: r.decisions ?? emptyDecisions() });
      setError(null);
      // The page words come separately, in slices: a long record's words do not fit in one response.
      if ((r.review as any)?.has_words) {
        const first = await getJson<PageWords & { slices: number }>(`/job/${id}/words?slice=0`);
        const rest = await Promise.all(Array.from({ length: first.slices - 1 }, (_, i) => getJson<PageWords>(`/job/${id}/words?slice=${i + 1}`)));
        setWords({ v: 1, pages: [first, ...rest].flatMap((x) => x.pages) });
      } else setWords(null);
    } catch (e) { setError((e as Error).message); }
  }, [id]);
  const [confirmDelete, setConfirmDelete] = useState(false);
  async function retry() {
    setBusy(true); setResult(null);
    try { await postJson(`/job/${id}/retry`, { id }); onBack(); }
    catch (e) { setResult({ ok: false, text: (e as Error).message }); setBusy(false); }
  }
  async function remove() {
    if (!confirmDelete) { setConfirmDelete(true); return; }
    setBusy(true);
    try { await postJson(`/job/${id}/delete`, { id, confirm: true }); onBack(); }
    catch (e) { setResult({ ok: false, text: (e as Error).message }); setBusy(false); }
  }
  const fileActions = (
    <div className="actions file-actions">
      {mayReview && (!data?.job.decided || mayApprove) && (
        <button className="ghost" disabled={busy || data?.job.decided === "approved"} title={data?.job.decided === "approved" ? "Reopen it first" : "Read the contract again from its saved page text (no OCR pages are used). This review and its decisions are set aside, not deleted."} onClick={() => void retry()}>Read it again</button>
      )}
      {mayDelete && <>
        <button className={confirmDelete ? "primary danger" : "ghost"} disabled={busy} onClick={() => void remove()}>
          {confirmDelete ? "Click again to delete permanently" : "Delete"}</button>
        {confirmDelete && <button className="link small" onClick={() => setConfirmDelete(false)}>Keep it</button>}
      </>}
    </div>
  );
  useEffect(() => { setEdits({}); setPageEdits({}); setActive(null); setResult(null); setChecking(toCheck !== null); void reload(); }, [id]);
  // While the file is being read, look again every 5 s (the app's own record; Tray is asked at most every 45 s).
  useEffect(() => {
    if (data?.job.status !== "processing") return;
    const t = setTimeout(() => void reload(), 5000);
    return () => clearTimeout(t);
  }, [data, reload]);

  const cache = useRef(new Map<number, Promise<Uint8Array>>());
  const load = useCallback((k: number) => {
    // Fetched in 512 KB slices (see functions/job/[id]/part/[k].get.ts), then joined.
    if (!cache.current.has(k)) cache.current.set(k, (async () => {
      type Slice = { content_base64: string; slices: number; bytes: number };
      const first = await getJson<Slice>(`/job/${id}/part/${k}?slice=0`);
      const rest = await Promise.all(Array.from({ length: first.slices - 1 }, (_, i) => getJson<Slice>(`/job/${id}/part/${k}?slice=${i + 1}`)));
      const pieces = [first, ...rest].map((x) => fromBase64(x.content_base64));
      const out = new Uint8Array(first.bytes);
      let at = 0;
      for (const p of pieces) { out.set(p, at); at += p.length; }
      return out;
    })());
    return cache.current.get(k)!;
  }, [id]);

  const review = data?.review ?? null;
  const saved = data?.decisions ?? emptyDecisions();
  // What the screen shows: the saved decisions with this screen's unsaved changes on top.
  const merged: Decisions = useMemo(() => {
    // Checking: the read as the pipeline left it, with only this check's changes on top.
    if (checking) return { ...emptyDecisions(), sections: Object.fromEntries(Object.entries(edits).map(([sid, e]) => [sid, mergeEdit(undefined, e)])) };
    const sections: Record<string, SectionEdit> = { ...saved.sections };
    Object.entries(edits).forEach(([sid, e]) => { sections[sid] = mergeEdit(saved.sections[sid], e); });
    return { ...saved, sections, pages: { ...saved.pages, ...pageEdits } };
  }, [saved, edits, pageEdits, checking]);
  const reviewWithWords = useMemo(() => (review ? { ...review, words: words ?? undefined } as Review : null), [review, words]);
  const defs: SectionDef[] = data?.sections?.length ? data.sections : SECTIONS;
  const sectionLabel = useMemo(() => Object.fromEntries(defs.map((x) => [x.id, x.label])) as Record<string, string>, [defs]);
  const shown: Shown[] = useMemo(() => (reviewWithWords ? applyDecisions(reviewWithWords, merged, defs) : []), [reviewWithWords, merged, defs]);
  const flags = useMemo(() => (review ? openFlags(review, merged) : []), [review, merged]);
  const decided = saved.state;
  const locked = checking ? busy : !!decided || busy;
  const dirty = Object.keys(edits).length > 0 || Object.keys(pageEdits).length > 0;
  // The second-person rule, as the server applies it: no approving your own corrections.
  const secondBlock = !!who?.second_person && (dirty || correctors(saved.history).includes(me));
  const openSections = shown.filter((s) => s.open);
  const docType = review ? docTypeOf(review, shown) : "";

  const edit = (sid: string, e: SectionEdit) => setEdits((x) => ({ ...x, [sid]: mergeEdit(x[sid], e) }));

  // An outline for every value found on the page; a box a reviewer drew wins, in their colour.
  const marks: Marked[] = useMemo(() => {
    const out: Marked[] = [];
    shown.forEach((s) => {
      const e = merged.sections[s.section] ?? {};
      s.rows.filter((r) => !r.removed).forEach((r) => r.fields.forEach((f) => {
        if (f.empty) return;
        const key = `${s.section}:${f.id}`;
        const drawn = e.boxes?.[f.id];
        const boxes = drawn ? [drawn] : f.boxes ?? [];
        const tone: Marked["tone"] = drawn || f.was !== undefined || s.confirmed ? "human" : !f.ok ? "flagged" : f.inferred ? "low" : "ok";
        const label = `${s.label}${s.repeat ? ` ${r.index + 1}` : ""}: ${f.def.label}`;
        boxes.forEach((box, i) => out.push({ key, id: `${key}:${i}`, label, box, tone, quiet: i > 0 }));
      }));
    });
    flags.forEach((f) => out.push({ key: `page:${f.page}`, label: `Page ${f.page}: ${f.reason}`, box: { page: f.page, left: 0, top: 0, width: 1, height: 0.012 }, tone: "flagged" }));
    return out;
  }, [shown, merged, flags]);

  function select(key: string, page?: number) {
    setActive(key);
    const m = marks.find((x) => x.key === key);
    const { sid, fid } = parseKey(key);
    const f = shown.find((s) => s.section === sid)?.rows.flatMap((r) => r.fields).find((x) => x.id === fid);
    setFocusPage(page ?? m?.box.page ?? f?.page ?? null);
    inputs.current[key]?.focus({ preventScroll: true });
  }

  // A box drawn (or a phrase clicked) with a field selected: that field's box, its words its quote,
  // and its value read from those words the way the field is written (a date as YYYY-MM-DD, ...).
  function draw(box: FieldBox) {
    if (!active || locked || active.startsWith("page:")) return;
    const { sid, fid, k } = parseKey(active);
    const def = defs.find((x) => x.id === sid)?.fields.find((f) => f.key === k);
    if (!def) return;
    const text = wordsIn(words, box);
    const boxes = { [fid]: box };
    if (text) edit(sid, { values: { [fid]: valueFrom(def, text) }, quotes: { [fid]: { text, page: box.page } }, boxes });
    else edit(sid, { boxes });
    setDrawNote(text ? `Set from the page: “${text.slice(0, 160)}”. Edit it if the words need tidying.` : "No words were read inside that box; type the value if it is wrong.");
  }

  async function save(decision: "save" | "approve" | "reject" | "reopen", reject?: { reason: string; note: string }) {
    setBusy(true); setResult(null);
    try {
      const r = await postJson<{ ok: boolean; decisions: Decisions; job: Job; rejection?: { id: string; agent?: unknown } | null }>("/decide", {
        id, sections: edits, pages: pageEdits, decision, note: reject ? reject.note : note, ...(reject ? { reason: reject.reason } : {}), expect: saved.history.length });
      if (decision === "reject") {
        setRejecting(false);
        // The agent drafts the follow-up in the background; the panel shows it when it is ready.
        await loadRej();
        if (r.rejection?.agent) void postJson("/rejection/draft", { id: r.rejection.id }).catch(() => {}).finally(() => void loadRej());
      }
      if (decision === "reopen") void loadRej();
      setData((d) => d && { ...d, decisions: r.decisions, job: r.job });
      setEdits({}); setPageEdits({}); setNote("");
      setResult({ ok: true, text: decision === "approve" ? "Approved. The abstract is final; download it below."
        : decision === "reject" ? "Rejected. It now waits for the person who handles that reason." : decision === "reopen" ? "Reopened for changes." : "Saved. The read is kept beside every change." });
      onChanged();
    } catch (e) {
      setResult({ ok: false, text: (e as Error).message.replace(/^\/decide failed \(HTTP \d+\): /, "").replace(/^\{"[^"]*":\s*"?|"?\}$/g, "") });
    } finally { setBusy(false); }
  }

  async function saveCheck() {
    setBusy(true); setResult(null);
    try {
      const r = await postJson<{ ok: boolean; check: CheckSummary }>("/check", { id, sections: edits });
      const wrong = r.check.fields - r.check.right;
      setResult({ ok: true, text: `Check saved: ${r.check.right} of ${r.check.fields} values read right${wrong ? `, ${wrong} corrected` : ""}. Nothing was approved or changed.` });
      setEdits({});
      if (toCheck === null) setChecking(false);
      await onChecked?.();
    } catch (e) {
      setResult({ ok: false, text: (e as Error).message.replace(/^\/check failed \(HTTP \d+\): /, "").replace(/^\{"[^"]*":\s*"?|"?\}$/g, "") });
    } finally { setBusy(false); }
  }

  function saveAs(blob: Blob, suffix: string) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = (data?.job.file_name ?? "contract").replace(/\.pdf$/i, "") + suffix;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  const stateLine = decided === "approved" ? "Approved" : decided === "rejected" ? "Rejected" : `Draft: ${openSections.length + flags.length} item(s) still to check`;
  const download = async () => saveAs(await buildDocx(shown, { fileName: data?.job.file_name ?? "", docType, state: stateLine }), " - lease abstract.docx");
  const downloadTango = () => saveAs(buildTangoCsv(shown), " - Tango fields.csv");
  const downloadJson = () => {
    const last = [...(data?.decisions.history ?? [])].reverse().find((h) => h.action === "approve" || h.action === "reject");
    const doc = contractJson(data!.job, shown, { state: decided ?? null, by: decided ? last?.by : undefined, at: decided ? last?.at : undefined }, docType);
    saveAs(new Blob([JSON.stringify(doc, null, 2)], { type: "application/json" }), " - fields.json");
  };

  if (error) return <main className="detail"><button className="link" onClick={onBack}>← Back to the queue</button><div className="banner error">{error}</div></main>;
  if (!data) return <main className="detail"><button className="link" onClick={onBack}>← Back to the queue</button><div className="empty">Opening the contract…</div></main>;
  const { job } = data;
  if (!review) return (
    <main className="detail">
      <button className="link" onClick={onBack}>← Back to the queue</button>
      <div className="empty">{job.status === "processing" ? `Still reading ${job.page_count} pages.` : job.message || "The review did not finish."}</div>
      {job.status !== "processing" && <div className="decide">{result && <div className={`banner ${result.ok ? "ok" : "error"}`}>{result.text}</div>}{fileActions}</div>}
    </main>
  );

  const toDo = openSections.length + flags.length;
  const step = decided ? null
    : flags.length ? `Look at the ${flags.length === 1 ? "flagged page" : `${flags.length} flagged pages`}: if it holds a term the abstract is missing, fill it in from the page; then mark the page looked at.`
    : openSections.length ? `Check ${openSections.length === 1 ? "the section" : `the ${openSections.length} sections`} marked to check against the page: correct what is wrong, then mark it correct.`
    : "Every section passed its checks or was checked by a person. Read the abstract, then approve.";
  const blocks = abstractBlocks(shown);
  const found = shown.filter((s) => s.rows.some((r) => !r.removed && r.fields.some((f) => !f.empty))).length;

  return (
    <main className="detail">
      <div className="detail-head">
        <button className="link" onClick={onBack}>← Back to the queue</button>
        <div>
          <p className="eyebrow">{docType || "Contract"} · {review.page_count} pages</p>
          <h1>{job.file_name}</h1>
          <p className="muted">
            {found} of {shown.length} sections found
            {review.started_at && review.finished_at ? ` · read in ${Math.max(1, Math.round((Date.parse(review.finished_at) - Date.parse(review.started_at)) / 1000))}s` : ""}
          </p>
        </div>
        <div className="head-right">
          <span className={`state ${decided ?? (toDo ? "pending" : "auto_approved")}`}>
            {decided === "approved" ? "Approved" : decided === "rejected" ? "Rejected" : toDo ? `${toDo} to check` : "Ready to approve"}</span>
          {fileActions}
        </div>
      </div>

      <div className="split">
        <section className="pdf" aria-label="Contract as received">
          <div className="pdf-bar">
            <span className="muted small">{job.file_name} · {review.page_count} pages</span>
            <label className="small toggle"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Show where every value was read</label>
            <Help title="Reading the page against the abstract">
              <p>Each value in the abstract is outlined on the page it was read from. Click a value on the right to jump to it on the page.</p>
              <p>To correct a value, select its field, then click the words on the page or drag a box around them. The value is replaced with what is printed there.</p>
              <p>Outline colours: amber is a value worked out rather than printed, red failed a check, green was corrected or confirmed by a person.</p>
            </Help>
          </div>
          {!locked && (
            <p className={`draw-hint small ${active ? "on" : ""}`}>
              {active && !active.startsWith("page:")
                ? <>Click the words for <strong>{labelOf(active, shown)}</strong> on the page (hold Alt / Option for one word), or drag a box around them. Esc to stop.</>
                : "Select a field, then click its value on the page, or drag a box around it."}
            </p>
          )}
          {drawNote && <p className="muted small">{drawNote}</p>}
          <div className="pdf-scroll">
            <PartsDoc parts={job.parts} load={load} marks={marks} active={active} showAll={showAll} words={words}
              onPick={(k) => select(k)} focusPage={focusPage} scrollTo={scrollTo}
              onDraw={active && !active.startsWith("page:") && !locked ? draw : undefined} />
          </div>
        </section>

        <section className="facts" aria-label="What was read">
          {!checking && flags.length > 0 && (
            <div className="issues">
              {flags.map((f) => (
                <div key={f.page} className="issue red">
                  <strong>Page {f.page}.</strong> {f.reason}
                  <div className="issue-actions">
                    <button type="button" className="link small" onClick={() => showPage(f.page)}>Show the page</button>
                    {!locked && <button type="button" className="link small" onClick={() => setPageEdits((x) => ({ ...x, [String(f.page)]: "checked" }))}>Looked at: nothing missing</button>}
                  </div>
                </div>
              ))}
            </div>
          )}
          {!checking && step && <p className="next-step"><strong>What to do:</strong> {step}</p>}

          {shown.map((s) => <SectionGroup key={s.section} s={s} e={merged.sections[s.section] ?? {}} active={active} locked={locked}
            inputs={inputs} select={select} edit={(e) => edit(s.section, e)} showPage={showPage}
            undo={() => setEdits(({ [s.section]: _, ...rest }) => rest)} unsaved={!!edits[s.section]} />)}

          <details className="group">
            <summary><h3>Lease abstract</h3><span className="muted small">{found} section{found === 1 ? "" : "s"} with values</span></summary>
            <div className="paper">
              {blocks.map((b, i) => (
                <div key={i} className="abstract-block">
                  <p><b>{b.title}</b></p>
                  {b.lines.filter((l) => l.value || !l.label).map((l, j) => (
                    <p key={j}>{l.label && <>{l.label}: </>}{l.value}{l.page ? <span className="muted small"> (p. {l.page}{l.status && l.status !== "found on page" ? `, ${l.status}` : ""})</span> : null}</p>
                  ))}
                </div>
              ))}
            </div>
            <div className="actions">
              <button className="ghost" onClick={() => void download()}>Download Word abstract</button>
              <button className="ghost" onClick={downloadTango}>Download Tango fields (CSV)</button>
              <button className="ghost" onClick={downloadJson}>Download fields (JSON)</button>
              {!decided && toDo > 0 && <span className="muted small">Draft: {toDo} item{toDo === 1 ? "" : "s"} still to check.</span>}
            </div>
            <p className="muted small">The Tango file has one line per field under its Tango tab and field name, with the page it was read from and how it was checked. The JSON file holds the same fields for loading into other systems; an approved contract's JSON is also kept with it for them to fetch.</p>
          </details>

          <details className="group">
            <summary><h3>Every page</h3><span className="muted small">{review.page_count}</span></summary>
            <div className="table-wrap">
              <table className="queue">
                <thead><tr><th className="num">Page</th><th>Heading</th><th>Read for</th></tr></thead>
                <tbody>
                  {review.page_index.map((p) => {
                    const flag = flags.find((f) => f.page === p.n);
                    return (
                      <tr key={p.n} onClick={() => showPage(p.n)}>
                        <td className="num">{p.n}</td>
                        <td>{p.heading ?? ""}</td>
                        <td>{flag ? <span className="why red">To check</span> : p.sections.map((x) => sectionLabel[x] ?? x).join(", ") || "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </details>

          {saved.history.length > 0 && (
            <details className="group">
              <summary><h3>History</h3><span className="muted small">{saved.history.length}</span></summary>
              <ul className="history">
                {saved.history.map((h, i) => <li key={i}><strong>{h.action}</strong> by {h.by === me ? "you" : h.by} · {new Date(h.at).toLocaleString()} · {h.summary}{h.note ? ` — “${h.note}”` : ""}</li>)}
              </ul>
            </details>
          )}

          {checking ? (
          <div className="decide check">
            <h3>Check the read{toCheck !== null ? <span className="muted small"> · {toCheck} left to check after this one</span> : null}</h3>
            <p className="muted small">Every value is shown as the pipeline read it, whatever has been decided. Correct what the page says differently
              (clear a value the page does not state), leave what is right, then save. This measures accuracy (Metrics); it changes nothing on the contract.</p>
            {result && <div className={`banner ${result.ok ? "ok" : "error"}`}>{result.text}</div>}
            <div className="actions">
              {mayReview && <button className="primary" disabled={busy} onClick={() => void saveCheck()}>{busy ? "Saving…" : toCheck !== null ? "Save and next" : "Save check"}</button>}
              <button className="ghost" disabled={busy} onClick={() => { setChecking(false); setEdits({}); setResult(null); }}>Stop checking</button>
            </div>
          </div>
          ) : <>
          <div className="decide">
            <h3>{decided ? "Change the decision" : "Decide"}</h3>
            {dirty && <p className="muted small">Unsaved changes on {Object.keys(edits).length} section{Object.keys(edits).length === 1 ? "" : "s"}
              {Object.keys(pageEdits).length ? ` and ${Object.keys(pageEdits).length} flagged page${Object.keys(pageEdits).length === 1 ? "" : "s"}` : ""}; the read is kept beside each one.</p>}
            {!decided && !rejecting && <label className="field">
              <span className="field-label">Note</span>
              <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional — what you checked" />
            </label>}
            {decided === "rejected" && job.rejection && (() => {
              const r = rej?.rejections.find((x) => x.id === job.rejection!.id);
              return r ? <RejectionPanel view={rej} rejection={r} onChanged={() => { void loadRej(); onChanged(); }} /> : null;
            })()}
            {rejecting && !decided && <RejectForm view={rej} busy={busy} onCancel={() => setRejecting(false)} onReject={(reason, n) => void save("reject", { reason, note: n })} />}
            {result && <div className={`banner ${result.ok ? "ok" : "error"}`}>{result.text}</div>}
            <div className="actions">
              {decided ? (
                mayApprove && <button className="ghost" disabled={busy} onClick={() => void save("reopen")}>Reopen for changes</button>
              ) : <>
                {dirty && <button type="button" className="ghost" disabled={busy} onClick={() => { setEdits({}); setPageEdits({}); setDrawNote(null); }}>↺ Undo all changes</button>}
                {dirty && mayReview && <button className={mayApprove ? "ghost" : "primary"} disabled={busy} onClick={() => void save("save")}>{busy ? "Saving…" : "Save changes"}</button>}
                {mayApprove && <>
                  <button className="primary" disabled={busy || toDo > 0 || secondBlock} title={toDo ? `${toDo} item(s) still to check` : secondBlock ? "A second person approves" : undefined}
                    onClick={() => void save("approve")}>{busy ? "Recording…" : "Approve the abstract"}</button>
                  {!rejecting && <button className="ghost" disabled={busy} onClick={() => setRejecting(true)}>Reject…</button>}
                </>}
              </>}
            </div>
            {!decided && toDo > 0 && mayApprove && <p className="muted small">Approve unlocks when every section is checked and every flagged page is looked at.</p>}
            {!decided && secondBlock && toDo === 0 && <p className="muted small">{dirty ? "Save your changes; then someone who did not correct this contract approves it." : "You corrected this contract, so a second person approves it."}</p>}
            {!decided && !mayApprove && mayReview && <p className="muted small">An approver approves or rejects this contract once you have saved your checks.</p>}
            {!mayReview && <p className="muted small">You can read this contract but not change it.</p>}
          </div>
          {mayReview && (
            <div className="decide check">
              {checked && <p className="small checked-line">Read checked by {checked.checked_by === me ? "you" : checked.checked_by} on {new Date(checked.checked_at).toLocaleDateString()}:{" "}
                {checked.right} of {checked.fields} values right.</p>}
              <button className="ghost" disabled={busy || dirty} title={dirty ? "Save or undo your changes first" : undefined}
                onClick={() => { setChecking(true); setEdits({}); setPageEdits({}); setResult(null); }}>{checked ? "Check the read again" : "Check the read"}</button>
              <span className="muted small"> Compare every value with the page, to measure accuracy. Changes nothing on the contract.</span>
            </div>
          )}
          </>}
        </section>
      </div>
    </main>
  );
}

function labelOf(key: string, shown: Shown[]): string {
  const { sid, fid, row } = parseKey(key);
  const s = shown.find((x) => x.section === sid);
  const f = s?.rows.flatMap((r) => r.fields).find((x) => x.id === fid);
  return s && f ? `${s.label}${s.repeat ? ` ${row + 1}` : ""}: ${f.def.label}` : key;
}

function FieldInput({ f, value, disabled, inputRef, onFocus, onChange }: {
  f: ShownField; value: string; disabled: boolean; inputRef: (el: HTMLInputElement | HTMLTextAreaElement | null) => void;
  onFocus: () => void; onChange: (v: string) => void;
}) {
  const d = f.def;
  if (d.kind === "clause" || (d.kind === "text" && value.length > 70)) {
    return <textarea value={value} rows={Math.min(12, Math.max(2, Math.ceil(value.length / 70)))} disabled={disabled} ref={inputRef} onFocus={onFocus} onChange={(e) => onChange(e.target.value)} />;
  }
  const list = d.kind === "enum" ? d.options : d.kind === "yesno" ? ["Yes", "No"] : undefined;
  return <>
    <input value={value} disabled={disabled} ref={inputRef} onFocus={onFocus} onChange={(e) => onChange(e.target.value)}
      list={list ? `opts-${d.key}` : undefined} placeholder={d.kind === "date" ? "YYYY-MM-DD" : d.kind === "money" ? "0.00" : ""} />
    {list && <datalist id={`opts-${d.key}`}>{list.map((o) => <option key={o} value={o} />)}</datalist>}
  </>;
}

function SectionGroup({ s, e, active, locked, inputs, select, edit, undo, unsaved, showPage }: {
  s: Shown; e: SectionEdit; active: string | null; locked: boolean;
  inputs: React.MutableRefObject<Record<string, HTMLInputElement | HTMLTextAreaElement | null>>;
  select: (k: string, page?: number) => void; edit: (e: SectionEdit) => void; undo: () => void; unsaved: boolean; showPage: (n: number) => void;
}) {
  // Every section starts closed so the page is not overwhelming; its header says whether it needs checking.
  const [open, setOpen] = useState(false);
  useEffect(() => { if (active?.startsWith(`${s.section}:`)) setOpen(true); }, [active]);
  const [showEmpty, setShowEmpty] = useState(false);
  const state = s.confirmed ? "confirmed" : s.open ? "to check" : !s.pages.length ? "not in document" : "checked";
  const liveRows = s.rows.filter((r) => !r.removed);
  const filled = liveRows.reduce((n, r) => n + r.fields.filter((f) => !f.empty).length, 0);

  const fieldRow = (f: ShownField) => {
    const key = `${s.section}:${f.id}`;
    const flagged = !f.ok && !s.confirmed;
    if (f.empty && !showEmpty && f.was === undefined && active !== key) return null;
    return (
      <label key={key} className={`field ${flagged ? "flagged" : ""} ${s.confirmed ? "confirmed" : ""} ${active === key ? "active" : ""}`}>
        <span className="field-label">{f.def.label}
          {f.was !== undefined && <span className="conf human">corrected</span>}
          {e.boxes?.[f.id] && <span className="conf human">marked on the page</span>}
          {flagged && <span className="conf flag">{f.why}</span>}
          {!flagged && f.inferred && !f.empty && <span className="conf lowc">{f.why || "inferred"}</span>}
          {!f.empty && f.page && <button type="button" className="link small" onClick={(ev) => { ev.preventDefault(); select(key, f.page!); showPage(f.page!); }}>p. {f.page}</button>}
        </span>
        <FieldInput f={f} value={f.value} disabled={locked} inputRef={(el) => { inputs.current[key] = el; }}
          onFocus={() => select(key)} onChange={(v) => edit({ values: { [f.id]: v } })} />
        {f.was !== undefined && <small className="muted">was “{f.was || "empty"}”</small>}
        {!f.empty && f.quote && f.def.kind !== "clause" && f.quote !== f.value && <small className="muted quote">“{f.quote.length > 220 ? f.quote.slice(0, 220) + "…" : f.quote}”</small>}
      </label>
    );
  };

  return (
    <details className={`group ${s.open ? "flagged" : ""}`} open={open} onToggle={(ev) => setOpen((ev.currentTarget as HTMLDetailsElement).open)}>
      <summary onClick={() => s.pages[0] && setTimeout(() => showPage(s.pages[0]), 0)}>
        <h3>{s.label}</h3>
        <span className={`conf ${state === "to check" ? "flag" : state === "not in document" ? "none" : "human"}`}>{state}</span>
        <span className="muted small">{s.pages.length ? `page${s.pages.length > 1 ? "s" : ""} ${s.pages.join(", ")}` : "no pages"} · {filled} value{filled === 1 ? "" : "s"}</span>
        {unsaved && <span className="conf lowc">unsaved</span>}
      </summary>
      {s.source === "cues" && <p className="muted small">The pages were found by their wording, not sorted by the model: check nothing is missing.</p>}
      {s.note && <p className="muted small"><b>Note from the read:</b> {s.note}</p>}
      {s.repeat && liveRows.length === 0 && <p className="muted small">None in this document.</p>}
      {s.rows.map((r) => (
        <div key={r.index} className={s.repeat ? `row-block ${r.removed ? "removed" : ""}` : undefined}>
          {s.repeat && (
            <p className="row-head small"><b>{s.label} {r.index + 1}</b>{r.added && <span className="conf human">added</span>}
              {!locked && (r.removed
                ? <button type="button" className="link small" onClick={() => edit({ removed_rows: (e.removed_rows ?? []).filter((x) => x !== r.index) })}>Put it back</button>
                : <button type="button" className="link small" onClick={() => edit({ removed_rows: [...(e.removed_rows ?? []), r.index] })}>Take out</button>)}
            </p>
          )}
          {!r.removed && r.fields.map(fieldRow)}
        </div>
      ))}
      <div className="actions">
        <button type="button" className="link small" onClick={() => setShowEmpty((x) => !x)}>{showEmpty ? "Hide empty fields" : "Show empty fields"}</button>
        {s.repeat && !locked && <button type="button" className="link small" onClick={() => { edit({ rows: s.rows.length + 1 }); setShowEmpty(true); }}>+ Add {s.section === "rent" ? "a rent period" : "an option"}</button>}
      </div>
      <ul className="checklist">
        {s.liveChecks.map((c) => <li key={c.key} className={c.ok ? "ok" : "bad"}><span>{c.ok ? "✓" : "!"}</span> <b>{c.label}.</b> <span className="muted">{c.detail}</span></li>)}
      </ul>
      {!locked && (s.open || s.confirmed || unsaved) && (
        <div className="actions">
          {!s.confirmed
            ? <button type="button" className="ghost" onClick={() => edit({ confirmed: true })} title="I checked this section against the page and it is right as it stands">✓ Correct as it stands</button>
            : <button type="button" className="ghost" onClick={() => edit({ confirmed: false })}>Undo: not checked yet</button>}
          {unsaved && <button type="button" className="link small undo" onClick={undo}>↺ Undo changes to this section</button>}
        </div>
      )}
    </details>
  );
}
