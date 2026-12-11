import { REJECT_REASONS } from "@project/lib/rejections";
import Help from "./Help";
import { useEffect, useState } from "react";
import { getJson, postJson } from "./api";
import type { Job } from "@project/lib/jobs";
import { APP_ROLES, ROLE_NAME, ROLE_TEXT, type AppRole, type PolicyDoc, type Role } from "@project/lib/policy";
import AuditLog from "./AuditLog";

// Approval policy: whether a second person must approve, how long decided contracts are kept, and
// who handles each rejection reason. Who holds which role is NOT edited here: roles are given on
// the app's Access Control tab in Helix, and this page lists them (/members).
// Every saved version is kept and never edited; this page only edits a draft and sends it, and the
// server decides whether it may be saved. What a lease abstract holds is on the Fields page.

type HistoryEntry = { version: number; saved_by: string; saved_at: string; note: string; changes: string[] };
type View = {
  ok: boolean; problem: string; source: "saved" | "settings"; version: number; policy: PolicyDoc;
  saved_by: string; saved_at: string; history: HistoryEntry[]; settings_admins: string[];
  you: { id: string; roles: AppRole[]; role: Role | ""; settings_admin: boolean; can_edit: boolean };
  roles_note: string; console_url: string;
};
type Member = { id: string; name: string; roles: string[] };
type Roster = { ok: boolean; message: string; all_workspace_members: boolean; members: Member[] };

function when(iso: string): string {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "" : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
const rolesText = (roles: string[]) => APP_ROLES.filter((r) => roles.includes(r)).map((r) => ROLE_NAME[r]).join(", ");

export default function Admin({ jobs, onBack, onChanged }: { jobs: Job[]; onBack: () => void; onChanged: () => void }) {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState("");
  const [second, setSecond] = useState(false);
  const [keep, setKeep] = useState(true);
  const [days, setDays] = useState(90);
  // Who handles each rejection reason (reason → user id); a reason not named goes to its role.
  const [owners, setOwners] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  // Who holds which role, from the Helix project's Access Control tab.
  const [roster, setRoster] = useState<Roster | null>(null);

  function show(v: View) {
    setView(v);
    setSecond(v.policy.second_person);
    setKeep(!v.policy.retention_days);
    setDays(v.policy.retention_days || 90);
    setOwners(v.policy.reject_owners ?? {});
  }
  async function refresh() {
    try {
      const v = await getJson<View>("/policy");
      show(v); setError("");
      getJson<Roster>("/members").then(setRoster).catch((e) => setRoster({ ok: false, message: (e as Error).message, all_workspace_members: false, members: [] }));
    } catch (e) { setError((e as Error).message); }
  }
  useEffect(() => { void refresh(); }, []);

  const editable = !!view?.you.can_edit;
  const members = (roster?.members ?? []).filter((m) => m.roles.some((r) => (APP_ROLES as readonly string[]).includes(r)));
  const nameOf = (id: string) => members.find((m) => m.id === id)?.name || view?.policy.names?.[id] || "";
  const label = (id: string) => id === "retention" ? "the retention rule"
    : (nameOf(id) ? `${nameOf(id)} (${id.slice(0, 8)}…)` : `${id.slice(0, 8)}…`) + (id === view?.you.id ? " (you)" : "");
  const handles = (m: Member, role: string) => m.roles.includes("admin") || (role === "approver" && m.roles.includes("approver"));
  const draft: PolicyDoc = {
    second_person: second,
    retention_days: keep ? 0 : Math.max(1, Math.min(3650, Math.trunc(days) || 1)),
    names: Object.fromEntries(Object.values(owners).map((id) => [id, nameOf(id)]).filter(([, n]) => n)),
    reject_owners: owners,
  };
  // What saving a retention period would delete at the next hourly check.
  const dueNow = keep ? 0 : jobs.filter((j) => j.decided && j.decided_at && Date.parse(j.decided_at) + draft.retention_days * 86_400_000 <= Date.now()).length;
  const approversCount = members.filter((m) => m.roles.includes("approver") || m.roles.includes("admin")).length;

  async function save() {
    if (!view) return;
    setSaving(true); setResult(null);
    try {
      const r = await postJson<{ ok: boolean; message: string }>("/policy", { policy: draft, expect_version: view.version, note });
      setResult({ ok: r.ok, text: r.message || "Saved." });
      setNote("");
      await refresh();
      onChanged();
    } catch (e) {
      setResult({ ok: false, text: (e as Error).message.replace(/^\/policy failed \(HTTP \d+\): /, "").replace(/^\{"[^"]*":\s*"?|"?\}$/g, "") });
    } finally { setSaving(false); }
  }

  const youText = view ? (view.you.settings_admin ? "Admin · settings admin" : view.you.roles.length ? rolesText(view.you.roles) : "No role") : "";

  return (
    <main className="policy">
      <div className="policy-head">
        <div className="policy-title">
          <h1>Approval policy <Help title="Approval policy">
            <p>The rules for approving contracts, how long decided contracts are kept, and who handles each rejection reason.</p>
            <p>Who may do what comes from the role each person holds, given on this app's <strong>Access Control</strong> tab in Helix:</p>
            <ul>
              <li><strong>Reviewer</strong>: opens contracts, uploads, corrects and saves the abstract, and reads a file again.</li>
              <li><strong>Approver</strong>: everything a reviewer does, and approves, rejects, reopens and resolves rejections.</li>
              <li><strong>Fields editor</strong>: changes the sections and fields on the Fields page.</li>
              <li><strong>Admin</strong>: everything, and deletes contracts and changes this policy.</li>
            </ul>
            <p>Every change to the policy is saved as a new version with who made it and why. The audit log at the bottom records every decision and settings change.</p>
          </Help></h1>
          {view && <span className={`chip ${view.you.role || "none"}`}>You: {youText}</span>}
        </div>
        {view && (
          <p className="muted small">
            {view.source === "settings"
              ? "Nothing saved here yet: the defaults are in force (one person may correct and approve; contracts are kept)."
              : `Version ${view.version}${view.saved_by ? `, saved by ${label(view.saved_by)}` : ""}${view.saved_at ? ` on ${when(view.saved_at)}` : ""}.`}
          </p>
        )}
      </div>

      {error && <div className="banner error" role="alert">{error}</div>}
      {view && !view.ok && (
        <div className="banner error" role="alert">
          <strong>The app is locked.</strong> The saved policy failed its check ({view.problem}), so only admins named in the project
          settings may do anything. {view.you.settings_admin ? "Review the policy below and save to unlock it." : "Ask one of them to save the policy again."}
        </div>
      )}
      {result && <div className={`banner ${result.ok ? "ok" : "error"}`} role="status">{result.text}</div>}

      {view && (
        <>
          <section className="panel">
            <div className="panel-head">
              <div>
                <h2>People and roles</h2>
                <p className="muted small">{view.roles_note}{" "}
                  <a href={view.console_url} target="_blank" rel="noreferrer">Open Access Control in Helix</a>.</p>
              </div>
              <div className="you-id small">
                <span className="muted">Your user id</span> <code>{view.you.id || "unknown"}</code>
                {view.you.id && <button className="link" onClick={() => void navigator.clipboard?.writeText(view.you.id)}>Copy</button>}
              </div>
            </div>

            <table className="people">
              <thead><tr><th>Name</th><th>User id</th><th>Role</th></tr></thead>
              <tbody>
                {members.map((m) => (
                  <tr key={m.id}>
                    <td>{m.name || <span className="muted">—</span>}</td>
                    <td className="nowrap"><code title={m.id}>{m.id.slice(0, 8)}…</code>{m.id === view.you.id && <span className="muted"> (you)</span>}
                      {view.settings_admins.includes(m.id) && <span className="chip tiny">settings</span>}</td>
                    <td>{APP_ROLES.filter((r) => m.roles.includes(r)).map((r) => <span key={r} className={`chip ${r}`}>{ROLE_NAME[r]}</span>)}</td>
                  </tr>
                ))}
                {!members.length && <tr><td colSpan={3} className="muted">{!roster ? "Reading who holds a role…" : roster.ok ? "Nobody holds a role yet." : `Helix could not be read: ${roster.message}`}</td></tr>}
              </tbody>
            </table>
            {roster?.all_workspace_members && <p className="muted small">Everyone in the Tray workspace can open the app, but only people holding a role can use it.</p>}

            <dl className="roles">
              {APP_ROLES.map((r) => (
                <div key={r}><dt><span className={`chip ${r}`}>{ROLE_NAME[r]}</span></dt><dd className="muted small">{ROLE_TEXT[r][0].toUpperCase() + ROLE_TEXT[r].slice(1)}</dd></div>
              ))}
            </dl>
            {editable && view.settings_admins.length > 0 && (
              <p className="muted small">Always admins, from the project settings: {view.settings_admins.map(label).join(", ")}.</p>
            )}
          </section>

          <div className="policy-grid">
            <section className="panel">
              <h2>Rules</h2>
              <label className="option">
                <input type="checkbox" checked={second} disabled={!editable} onChange={(e) => setSecond(e.target.checked)} />
                <span><strong>A second person approves</strong><span className="muted small">Whoever saved corrections on a contract cannot also approve it.</span></span>
              </label>
              {second && approversCount < 2 && <p className="banner warn small">With one approver or admin, nobody can approve a contract they corrected.</p>}
            </section>

            <section className="panel">
              <h2>Keeping contracts</h2>
              <label className="option">
                <input type="radio" name="keep" checked={keep} disabled={!editable} onChange={() => setKeep(true)} />
                <span><strong>Keep until someone deletes them</strong></span>
              </label>
              <label className="option">
                <input type="radio" name="keep" checked={!keep} disabled={!editable} onChange={() => setKeep(false)} />
                <span><strong>Delete decided contracts automatically</strong>
                  <span className="inline-field small">Approved and rejected files,
                    <input type="number" min={1} max={3650} step={1} value={days} disabled={!editable || keep}
                      onChange={(e) => setDays(Number(e.target.value))} aria-label="Days" />
                    days after the decision</span></span>
              </label>
              {editable && !keep && dueNow > 0 && (
                <p className="banner error small" role="alert">Saving this deletes {dueNow} contract{dueNow === 1 ? "" : "s"} within the hour: decided more than {draft.retention_days} days ago.</p>
              )}
              <p className="muted small">Deleted means everywhere: the PDF, the review, every decision and Tray's copy. Checked every hour. Contracts waiting for a decision are never deleted by this rule.</p>
            </section>
          </div>

          <section className="panel">
            <h2>Who handles rejections</h2>
            <p className="muted small">A rejected contract goes to the person named for its reason, and waits in their "Rejections to resolve" view until they say what was done. Not named: any approver (any admin for the reasons marked admin).</p>
            <table className="people">
              <thead><tr><th>Reason</th><th>Handled by</th></tr></thead>
              <tbody>
                {REJECT_REASONS.map((r) => (
                  <tr key={r.code}>
                    <td><strong>{r.label}</strong><div className="muted small">{r.next}</div></td>
                    <td>
                      <select value={owners[r.code] ?? ""} disabled={!editable} aria-label={`Who handles: ${r.label}`}
                        onChange={(e) => setOwners((o) => { const n = { ...o }; if (e.target.value) n[r.code] = e.target.value; else delete n[r.code]; return n; })}>
                        <option value="">Any {r.owner_role}</option>
                        {members.filter((m) => handles(m, r.owner_role) || m.id === owners[r.code]).map((m) => (
                          <option key={m.id} value={m.id}>{m.name || `${m.id.slice(0, 8)}…`} ({rolesText(m.roles)})</option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          {editable && (
            <div className="save-bar">
              <input aria-label="Why" placeholder="Why are you changing this? (kept in the history)" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
              <button className="primary" onClick={() => void save()} disabled={saving}>{saving ? "Saving…" : "Save new version"}</button>
            </div>
          )}

          {editable && (
            <section className="panel">
              <h2>History</h2>
              {view.history.length ? (
                <table className="history">
                  <thead><tr><th>Version</th><th>What changed</th><th>Saved by</th><th>When</th></tr></thead>
                  <tbody>
                    {view.history.map((h) => (
                      <tr key={`${h.version}-${h.saved_at}`}>
                        <td className="nowrap"><strong>{h.version}</strong></td>
                        <td>{h.changes.length ? h.changes.join("; ") : "No change"}{h.note && <div className="muted small">“{h.note}”</div>}</td>
                        <td className="nowrap">{label(h.saved_by)}</td>
                        <td className="nowrap muted">{when(h.saved_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <p className="muted">No versions saved yet.</p>}
              <p className="muted small">Each version is kept as saved and never edited. Every save and every refused request is in the audit log below.</p>
            </section>
          )}
          {editable && <AuditLog names={view.policy.names ?? {}} files={Object.fromEntries(jobs.map((j) => [j.id, j.file_name]))} />}
        </>
      )}
    </main>
  );
}
