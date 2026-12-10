import Help from "./Help";
import { useMemo, useState } from "react";
import type { Job } from "@project/lib/jobs";
import type { CheckSummary } from "@project/lib/checks";
import { SECTIONS } from "@project/lib/fields";
import { inWindow, metrics, scoreChecks, type Window } from "@project/lib/metrics";
import { countByReason, reasonOf, rejectionsCsv } from "@project/lib/rejections";
import { loadRejections, type RejectionsView } from "./Rejection";
import { useEffect } from "react";

// How the pipeline is doing. Worked out in the browser
// from the contracts in the queue and the checks people saved (lib/metrics.ts).

const p = (v: number | null, digits = 0) => (v === null ? "—" : `${(v * 100).toFixed(digits)}%`);
const shortWeek = (w: string) => {
  const d = new Date(`${w}T00:00:00Z`);
  return isNaN(d.getTime()) ? w : d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
};
const hours = (h: number | null) => (h === null ? "—" : h < 1 ? `${Math.round(h * 60)} min` : h < 48 ? `${h.toFixed(1)} h` : `${(h / 24).toFixed(1)} days`);

/** "<section>.<key>" in words, from the built-in list (a field of an admin's own keeps its stored name). */
function label(k: string): string {
  const [sid, key] = k.split(".");
  const s = SECTIONS.find((x) => x.id === sid);
  const f = s?.fields.find((x) => x.key === key);
  return `${s?.label ?? sid} › ${f?.label ?? key}`;
}

function Bar({ value, tone }: { value: number | null; tone?: "ok" | "warn" }) {
  if (value === null) return <span className="muted">—</span>;
  return (
    <span className="bar" title={p(value, 1)}>
      <span className={`bar-fill ${tone ?? ""}`} style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }} />
      <span className="bar-text">{p(value)}</span>
    </span>
  );
}

export default function Metrics({ jobs, checks, onBack }: { jobs: Job[]; checks: Map<string, CheckSummary>; onBack: () => void }) {
  const [win, setWin] = useState<Window>("90");
  const scoped = useMemo(() => inWindow(jobs, win), [jobs, win]);
  const m = useMemo(() => metrics(scoped, checks), [scoped, checks]);
  const sc = useMemo(() => scoreChecks(scoped, checks), [scoped, checks]);
  const maxReason = m.reasons[0]?.count ?? 1;
  // Rejections: why, and the notes on reads too wrong to correct (what improves the reading).
  const [rej, setRej] = useState<RejectionsView | null>(null);
  useEffect(() => { void loadRejections().then(setRej).catch(() => {}); }, []);
  const rejIn = useMemo(() => {
    const days = win === "all" ? Infinity : Number(win);
    return (rej?.rejections ?? []).filter((r) => (Date.now() - Date.parse(r.at)) / 864e5 <= days);
  }, [rej, win]);
  const byReason = useMemo(() => countByReason(rejIn), [rejIn]);
  const readNotes = rejIn.filter((r) => reasonOf(r.code).extraction);
  function downloadRejections() {
    const blob = new Blob([rejectionsCsv(rej?.rejections ?? [], rej?.names)], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `rejections-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  return (
    <main className="metrics">
      <div className="metrics-head">
        <h1>How the pipeline is doing <Help title="Metrics">
          <p>How many contracts went through with no correction, why the rest were held, and how accurate the reading is.</p>
          <p>Accuracy comes from <strong>reads checked by a person</strong>: someone compared each value read with the page. The more contracts are checked (the To check view), the more these figures can be trusted.</p>
        </Help></h1>
        <nav className="tabs" aria-label="Period">
          {([["30", "Last 30 days"], ["90", "Last 90 days"], ["all", "Everything"]] as Array<[Window, string]>).map(([k, l]) => (
            <button key={k} className={win === k ? "active" : ""} onClick={() => setWin(k)}>{l}</button>
          ))}
        </nav>
        <p className="muted small">By the day each contract was uploaded. {m.docs} contract{m.docs === 1 ? "" : "s"} read in this period,
          {" "}{m.pages} page{m.pages === 1 ? "" : "s"}; {m.merlinPages} OCR page{m.merlinPages === 1 ? "" : "s"} used (saved readings reused cost none).</p>
      </div>

      <section className="tiles" aria-label="Headline">
        <div className="tile"><span className="tile-value">{p(m.stp)}</span>
          <span className="tile-label">Nothing held: {m.straight} of {m.docs} read with every section confirmed on the page</span></div>
        <div className="tile"><span className="tile-value">{p(m.accuracy, 1)}</span>
          <span className="tile-label">Values right as read, on the {m.reviewed} contract{m.reviewed === 1 ? "" : "s"} a person saved</span></div>
        <div className="tile"><span className="tile-value">{p(m.correctedRate, 1)}</span>
          <span className="tile-label">Values corrected: {m.corrected} of {m.fieldsReviewed}; {m.docsCorrected} contract{m.docsCorrected === 1 ? "" : "s"} had one or more</span></div>
        <div className="tile"><span className="tile-value">{hours(m.medianHoursToDecision)}</span>
          <span className="tile-label">Median from upload to a decision · {m.waiting} waiting now · {m.failed} failed</span></div>
      </section>

      <section className="panel">
        <h2>Reads checked by a person</h2>
        <p className="muted small">The only accuracy that covers reads nothing held: someone compared every value with the page
          (the To check tab). {sc.contracts} of {m.docs} checked so far.</p>
        <section className="tiles" aria-label="Checked reads">
          <div className="tile"><span className="tile-value">{p(sc.fields ? sc.right / sc.fields : null, 1)}</span>
            <span className="tile-label">Values read right: {sc.right} of {sc.fields}, on {sc.contracts} checked contract{sc.contracts === 1 ? "" : "s"}</span></div>
          <div className="tile"><span className="tile-value">{p(sc.autoFields ? sc.autoRight / sc.autoFields : null, 1)}</span>
            <span className="tile-label">On reads nothing held: {sc.autoRight} of {sc.autoFields} values, {sc.autoContracts} contract{sc.autoContracts === 1 ? "" : "s"}</span></div>
        </section>
        {sc.wrongBy.length > 0 && (
          <table className="queue"><thead><tr><th>Field read wrong</th><th className="num">Contracts</th></tr></thead>
            <tbody>{sc.wrongBy.map(([k, n]) => <tr key={k}><td>{label(k)}</td><td className="num">{n}</td></tr>)}</tbody></table>
        )}
      </section>

      {m.reviewed < 20 && (
        <p className="next-step">Accuracy and corrections are measured only where a person saved or checked a contract, so they are
          worth little until more are reviewed ({m.reviewed} so far).</p>
      )}

      <section className="panel">
        <h2>Week by week</h2>
        <div className="table-wrap">
          <table className="queue">
            <thead><tr><th>Week of</th><th className="num">Contracts</th><th>Nothing held</th><th className="num">Reviewed</th><th>Values right as read</th><th className="num">Checked</th></tr></thead>
            <tbody>
              {m.weeks.map((w) => (
                <tr key={w.week}>
                  <td>{shortWeek(w.week)}</td>
                  <td className="num">{w.docs}</td>
                  <td><Bar value={w.stp} tone="ok" /></td>
                  <td className="num">{w.reviewed}</td>
                  <td>{w.fields ? <Bar value={w.accuracy} tone="ok" /> : <span className="muted">none reviewed</span>}</td>
                  <td className="num">{w.checked || ""}</td>
                </tr>
              ))}
              {!m.weeks.length && <tr><td colSpan={6} className="muted">No contracts read in this period.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <div className="metrics-grid">
        <section className="panel">
          <h2>Why contracts were held</h2>
          <p className="muted small">{m.held} held for a person as read; a contract can be held for more than one reason. Contracts read before this was recorded are left out.</p>
          <ul className="reasons">
            {m.reasons.map((r) => (
              <li key={r.reason}>
                <span>{r.reason}</span>
                <span className="bar"><span className="bar-fill warn" style={{ width: `${(r.count / maxReason) * 100}%` }} /><span className="bar-text">{r.count}</span></span>
              </li>
            ))}
            {!m.reasons.length && <li className="muted">Nothing was held.</li>}
          </ul>
        </section>

        <section className="panel">
          <h2>By document type</h2>
          <table className="queue">
            <thead><tr><th>Type</th><th className="num">Contracts</th><th>Nothing held</th><th className="num">Values corrected</th></tr></thead>
            <tbody>
              {m.types.map((t) => (
                <tr key={t.type}><td>{t.type}</td><td className="num">{t.docs}</td><td><Bar value={t.stp} tone="ok" /></td><td className="num">{t.corrected || ""}</td></tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>

      <section className="panel">
        <h2>Fields people corrected</h2>
        {m.fields.length ? (
          <div className="table-wrap">
            <table className="queue">
              <thead><tr><th>Field</th><th className="num">Contracts corrected</th><th>Of those reviewed</th></tr></thead>
              <tbody>
                {m.fields.map((f) => (
                  <tr key={f.field}><td>{label(f.field)}</td><td className="num">{f.corrected}</td><td><Bar value={f.rate} tone="warn" /></td></tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="muted">No field has been corrected yet.</p>}
      </section>

      <section className="panel">
        <div className="panel-head-line">
          <h2>Why contracts were rejected <Help title="Rejections">
            <p>Every rejection has a reason and a note, and stays open until the person who handles that reason resolves it.</p>
            <p><strong>The read is too wrong to correct</strong> is the reason that says the reading itself failed: those notes are listed below and are what the reading is improved from. The download has every rejection, with its note and how it was resolved.</p>
          </Help></h2>
          <button className="ghost small" disabled={!rej?.rejections.length} onClick={downloadRejections}>Download the log (CSV)</button>
        </div>
        {byReason.length ? (
          <div className="table-wrap">
            <table className="queue">
              <thead><tr><th>Reason</th><th className="num">Rejected</th><th className="num">Still open</th></tr></thead>
              <tbody>{byReason.map((r) => <tr key={r.code}><td>{r.label}</td><td className="num">{r.n}</td><td className="num">{r.open || "—"}</td></tr>)}</tbody>
            </table>
          </div>
        ) : <p className="muted">No contract was rejected in this period.</p>}
        {readNotes.length > 0 && <>
          <h3>Notes on reads too wrong to correct</h3>
          <ul className="history">{readNotes.map((r) => <li key={r.id}><strong>{r.file_name}</strong> · {r.note}</li>)}</ul>
        </>}
      </section>
    </main>
  );
}
