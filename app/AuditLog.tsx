import { useEffect, useState } from "react";
import { getJson } from "./api";
import type { AuditEvent } from "@project/lib/events";

// The audit log, for admins: every decision, refusal, upload, re-read, delete, check and settings
// save, newest first, and whether the events shown hang together (each one carries the hash of the
// one before it). Downloadable as CSV.

const ACTIONS: Record<string, string> = {
  upload: "Uploaded", retry: "Read again", delete: "Deleted", check: "Checked the read", refused: "Refused",
  "decide.save": "Saved changes", "decide.approve": "Approved", "decide.reject": "Rejected", "decide.reopen": "Reopened",
  "policy.save": "Saved the approval policy", "fields.save": "Saved the fields",
};
const csvCell = (v: unknown) => { const s = String(v ?? ""); const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; return `"${safe.replace(/"/g, '""')}"`; };

export default function AuditLog({ names, files }: { names: Record<string, string>; files: Record<string, string> }) {
  const [days, setDays] = useState(30);
  const [state, setState] = useState<{ events?: AuditEvent[]; chain?: { ok: boolean; problems: string[] }; error?: string }>({});
  useEffect(() => {
    setState({});
    getJson<{ events: AuditEvent[]; chain: { ok: boolean; problems: string[] } }>(`/events?days=${days}`)
      .then((r) => setState(r)).catch((e) => setState({ error: (e as Error).message }));
  }, [days]);
  const who = (id: string) => names[id] || id;
  const what = (t: string) => files[t] ? files[t] : t;

  function download() {
    const rows = [["When", "Who", "Action", "On", "Allowed", "Detail", "Hash", "Previous hash"],
      ...(state.events ?? []).map((e) => [e.at, who(e.by), ACTIONS[e.action] ?? e.action, what(e.target), e.ok ? "yes" : "no", e.detail, e.hash, e.prev])];
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([rows.map((r) => r.map(csvCell).join(",")).join("\r\n")], { type: "text/csv" }));
    a.download = `audit log - last ${days} days.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  return (
    <section className="panel wide">
      <div className="panel-head">
        <div>
          <h2>Audit log</h2>
          <p className="muted small">Every upload, decision, check, delete, settings save and refused request. Each event is written once and never edited,
            and carries the hash of the one before it, so a removed or altered event shows here.</p>
        </div>
        <div className="actions">
          <select aria-label="Period" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            <option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option><option value={365}>Last year</option>
          </select>
          <button className="ghost" disabled={!state.events?.length} onClick={download}>Download CSV</button>
        </div>
      </div>
      {state.error ? <p className="muted">{state.error}</p>
        : !state.events ? <p className="muted">Loading…</p>
        : <>
          {state.chain && !state.chain.ok && <div className="banner error" role="alert"><strong>The log does not hang together.</strong> {state.chain.problems.slice(0, 3).join(" ")}</div>}
          {state.chain?.ok && state.events.length > 0 && <p className="muted small">✓ The {state.events.length} events shown hang together.</p>}
          {!state.events.length ? <p className="muted">Nothing recorded in this period.</p> : (
            <div className="table-wrap">
              <table className="queue">
                <thead><tr><th>When</th><th>Who</th><th>What</th><th>On</th><th>Detail</th></tr></thead>
                <tbody>
                  {state.events.slice(0, 300).map((e) => (
                    <tr key={e.hash}>
                      <td className="muted">{new Date(e.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</td>
                      <td>{who(e.by)}</td>
                      <td>{e.ok ? ACTIONS[e.action] ?? e.action : <span className="why red">{ACTIONS[e.action] ? `${ACTIONS[e.action]}: refused` : "Refused"}</span>}</td>
                      <td>{what(e.target)}</td>
                      <td className="muted small">{e.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {state.events.length > 300 && <p className="muted small">Showing the newest 300; the CSV has all {state.events.length}.</p>}
            </div>
          )}
        </>}
    </section>
  );
}
