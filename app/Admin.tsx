import { REJECT_REASONS } from "@project/lib/rejections";
import Help from "./Help";
import { useEffect, useMemo, useState } from "react";
import { getJson, postJson } from "./api";
import type { Job } from "@project/lib/jobs";
import { ROLE_TEXT, type PolicyDoc, type Role } from "@project/lib/policy";
import type { AppAccess } from "@project/lib/appAccess";
import AuditLog from "./AuditLog";

// Approval policy: who may open, correct, approve and delete contracts, whether a second person
// must approve, and how long decided contracts are kept.
// Every saved version is kept and never edited; this page only edits a draft and sends it, and the
// server decides whether it may be saved. What a lease abstract holds is on the Fields page.

type HistoryEntry = { version: number; saved_by: string; saved_at: string; note: string; changes: string[] };
type View = {
  ok: boolean; problem: string; source: "saved" | "settings"; version: number; policy: PolicyDoc;
  saved_by: string; saved_at: string; history: HistoryEntry[]; settings_admins: string[];
  you: { id: string; role: Role | ""; settings_admin: boolean; can_edit: boolean };
};
type Person = { id: string; name: string; role: Role };

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

function when(iso: string): string {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "" : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
function peopleOf(p: PolicyDoc): Person[] {
  const name = (id: string) => p.names?.[id] ?? "";
  return [
    ...p.admins.map((id) => ({ id, name: name(id), role: "admin" as Role })),
    ...p.approvers.map((id) => ({ id, name: name(id), role: "approver" as Role })),
    ...(Array.isArray(p.reviewers) ? p.reviewers.map((id) => ({ id, name: name(id), role: "reviewer" as Role })) : []),
  ];
}

export default function Admin({ jobs, onBack, onChanged }: { jobs: Job[]; onBack: () => void; onChanged: () => void }) {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState("");
  const [people, setPeople] = useState<Person[]>([]);
  const [anyone, setAnyone] = useState(true);
  const [second, setSecond] = useState(false);
  const [keep, setKeep] = useState(true);
  const [days, setDays] = useState(90);
  // Who handles each rejection reason (reason → user id); a reason not named goes to its role.
  const [owners, setOwners] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [add, setAdd] = useState<Person>({ id: "", name: "", role: "reviewer" });
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  // Who can open the app at all (Helix app access); admins only.
  const [access, setAccess] = useState<AppAccess | null>(null);
  const [accessBusy, setAccessBusy] = useState(false);

  function show(v: View) {
    setView(v);
    setPeople(peopleOf(v.policy));
    setAnyone(v.policy.reviewers === "*");
    setSecond(v.policy.second_person);
    setKeep(!v.policy.retention_days);
    setDays(v.policy.retention_days || 90);
    setOwners(v.policy.reject_owners ?? {});
  }
  async function refresh() {
    try {
      const v = await getJson<View>("/policy");
      show(v); setError("");
      if (v.you.can_edit) getJson<AppAccess>("/access").then(setAccess).catch(() => setAccess(null));
    } catch (e) { setError((e as Error).message); }
  }
  async function changeAccess(grant: string[], revoke: string[]) {
    setAccessBusy(true); setResult(null);
    try {
      setAccess(await postJson<AppAccess>("/access", { grant, revoke }));
      setResult({ ok: true, text: grant.length ? `App access given to ${grant.length} ${grant.length === 1 ? "person" : "people"}.` : "App access taken away." });
    } catch (e) { setResult({ ok: false, text: (e as Error).message }); }
    finally { setAccessBusy(false); }
  }
  useEffect(() => { void refresh(); }, []);

  // People seen uploading or deciding contracts, to add without copying ids from elsewhere.
  const seen = useMemo(() => {
    const ids = new Set<string>();
    jobs.forEach((j) => [j.created_by, j.decided_by].forEach((x) => { if (x && ID_RE.test(x)) ids.add(x); }));
    people.forEach((p) => ids.delete(p.id));
    return [...ids];
  }, [jobs, people]);

  const editable = !!view?.you.can_edit;
  const nameOf = (id: string) => people.find((p) => p.id === id)?.name || view?.policy.names?.[id] || "";
  const label = (id: string) => id === "retention" ? "the retention rule"
    : (nameOf(id) ? `${nameOf(id)} (${id.slice(0, 8)}…)` : `${id.slice(0, 8)}…`) + (id === view?.you.id ? " (you)" : "");
  const draft: PolicyDoc = {
    admins: people.filter((p) => p.role === "admin").map((p) => p.id),
    approvers: people.filter((p) => p.role === "approver").map((p) => p.id),
    reviewers: anyone ? "*" : people.filter((p) => p.role === "reviewer").map((p) => p.id),
    second_person: second,
    retention_days: keep ? 0 : Math.max(1, Math.min(3650, Math.trunc(days) || 1)),
    names: Object.fromEntries(people.filter((p) => p.name.trim()).map((p) => [p.id, p.name.trim()])),
    // Only to someone who is still an approver or admin in this draft.
    reject_owners: Object.fromEntries(Object.entries(owners).filter(([, id]) => people.some((p) => p.id === id && (p.role === "approver" || p.role === "admin")))),
  };
  // What saving a retention period would delete at the next hourly check.
  const dueNow = keep ? 0 : jobs.filter((j) => j.decided && j.decided_at && Date.parse(j.decided_at) + draft.retention_days * 86_400_000 <= Date.now()).length;
  const openAll = !!access?.available && (access.all_workspace_members || access.all_organization_users);
  const hasAccess = (id: string) => openAll || !!access?.users?.some((u) => u.id === id);
  const savedIds = view ? peopleOf(view.policy).map((p) => p.id) : [];
  const missing = access?.available && !openAll ? savedIds.filter((id) => !hasAccess(id)) : [];
  const unlisted = access?.available && view?.policy.reviewers !== "*" ? (access.users ?? []).filter((u) => !savedIds.includes(u.id) && !view?.settings_admins.includes(u.id)) : [];
  const noAdmin = draft.admins.length === 0;
  const dropsSelf = !!view && !view.you.settings_admin && !draft.admins.includes(view.you.id);
  const approversCount = draft.admins.length + draft.approvers.length;

  function addPerson() {
    const id = add.id.trim();
    if (!ID_RE.test(id)) { setResult({ ok: false, text: "That is not a user id (letters, digits, - and _)." }); return; }
    setPeople((list) => [...list.filter((p) => p.id !== id), { ...add, id, name: add.name.trim() }]);
    setAdd({ id: "", name: "", role: "reviewer" });
    setResult(null);
  }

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

  const roleName = (r: Role | "") => r ? r[0].toUpperCase() + r.slice(1) : "Not listed";
  const showAccess = !!access?.available;

  return (
    <main className="policy">
      <div className="policy-head">
        <div className="policy-title">
          <h1>Approval policy <Help title="Approval policy">
            <p>Who may use the app and what each person may do.</p>
            <ul>
              <li><strong>Reviewer</strong>: opens contracts, uploads, corrects and saves the abstract, and reads a file again.</li>
              <li><strong>Approver</strong>: everything a reviewer does, and approves, rejects or reopens.</li>
              <li><strong>Admin</strong>: everything, and deletes contracts and changes these settings.</li>
            </ul>
            <p>Every change is saved as a new version with who made it and why. The audit log at the bottom records every decision and settings change.</p>
          </Help></h1>
          {view && <span className={`chip ${view.you.role || "none"}`}>You: {roleName(view.you.role)}{view.you.settings_admin ? " · settings admin" : ""}</span>}
        </div>
        {view && (
          <p className="muted small">
            {view.source === "settings"
              ? "Nothing saved here yet: admins come from the project settings and nobody else has access until an admin names reviewers and approvers here."
              : `Version ${view.version}${view.saved_by ? `, saved by ${label(view.saved_by)}` : ""}${view.saved_at ? ` on ${when(view.saved_at)}` : ""}.`}
          </p>
        )}
      </div>

      {error && <div className="banner error" role="alert">{error}</div>}
      {view && !view.ok && (
        <div className="banner error" role="alert">
          <strong>The app is locked.</strong> The saved controls failed their check ({view.problem}), so only admins named in the project
          settings may do anything. {view.you.settings_admin ? "Review the people below and save to unlock it." : "Ask one of them to save the controls again."}
        </div>
      )}
      {result && <div className={`banner ${result.ok ? "ok" : "error"}`} role="status">{result.text}</div>}

      {view && (
        <>
          <section className="panel">
            <div className="panel-head">
              <div>
                <h2>People</h2>
                <p className="muted small">Who may review, approve and administer contracts.</p>
              </div>
              <div className="you-id small">
                <span className="muted">Your user id</span> <code>{view.you.id || "unknown"}</code>
                {view.you.id && <button className="link" onClick={() => void navigator.clipboard?.writeText(view.you.id)}>Copy</button>}
              </div>
            </div>

            {!editable && !people.length ? <p className="muted">Only admins see who is listed. Someone who is not listed sends their user id to an admin.</p> : (
              <table className="people">
                <thead>
                  <tr><th>Name</th><th>User id</th><th>Role</th>{showAccess && <th>App access</th>}{editable && <th aria-label="Actions" />}</tr>
                </thead>
                <tbody>
                  {people.map((p, i) => (
                    <tr key={p.id}>
                      <td>{editable
                        ? <input aria-label={`Name for ${p.id}`} value={p.name} maxLength={80} placeholder="Name"
                            onChange={(e) => setPeople((l) => l.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                        : p.name || <span className="muted">—</span>}</td>
                      <td className="nowrap"><code title={p.id}>{p.id.slice(0, 8)}…</code>{p.id === view.you.id && <span className="muted"> (you)</span>}
                        {view.settings_admins.includes(p.id) && <span className="chip tiny">settings</span>}</td>
                      <td>{editable
                        ? <select aria-label={`Role for ${p.id}`} value={p.role}
                            onChange={(e) => setPeople((l) => l.map((x, j) => (j === i ? { ...x, role: e.target.value as Role } : x)))}>
                            <option value="admin">Admin</option><option value="approver">Approver</option><option value="reviewer">Reviewer</option>
                          </select>
                        : <span className={`chip ${p.role}`}>{roleName(p.role)}</span>}</td>
                      {showAccess && <td className="nowrap">{hasAccess(p.id) ? <span className="status yes">Yes</span> : savedIds.includes(p.id)
                        ? <><span className="status no">No</span> <button className="link" disabled={accessBusy} onClick={() => void changeAccess([p.id], [])}>Give access</button></>
                        : <span className="muted small">After saving</span>}</td>}
                      {editable && <td className="row-act"><button className="link danger" onClick={() => setPeople((l) => l.filter((_, j) => j !== i))}>Remove</button></td>}
                    </tr>
                  ))}
                  {!people.length && <tr><td colSpan={5} className="muted">Nobody is listed yet.</td></tr>}
                </tbody>
                {editable && (
                  <tfoot>
                    <tr className="add-row">
                      <td><input aria-label="Name" placeholder="Name" value={add.name} maxLength={80} onChange={(e) => setAdd({ ...add, name: e.target.value })} /></td>
                      <td>
                        <input aria-label="User id" placeholder="User id" value={add.id} list="seen-ids"
                          onChange={(e) => setAdd({ ...add, id: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") addPerson(); }} />
                        <datalist id="seen-ids">{seen.map((id) => <option key={id} value={id}>Seen uploading or deciding contracts</option>)}</datalist>
                      </td>
                      <td>
                        <select aria-label="Role" value={add.role} onChange={(e) => setAdd({ ...add, role: e.target.value as Role })}>
                          <option value="reviewer">Reviewer</option><option value="approver">Approver</option><option value="admin">Admin</option>
                        </select>
                      </td>
                      {showAccess && <td />}
                      <td className="row-act"><button className="ghost" onClick={addPerson} disabled={!add.id.trim()}>Add person</button></td>
                    </tr>
                  </tfoot>
                )}
              </table>
            )}

            <dl className="roles">
              {(Object.keys(ROLE_TEXT) as Role[]).map((r) => {
                const [name, text] = ROLE_TEXT[r].split(/:\s*/, 2);
                return <div key={r}><dt><span className={`chip ${r}`}>{name}</span></dt><dd className="muted small">{text ? text[0].toUpperCase() + text.slice(1) : ""}</dd></div>;
              })}
            </dl>
            {editable && view.settings_admins.length > 0 && (
              <p className="muted small">Always admins, from the project settings: {view.settings_admins.map(label).join(", ")}.</p>
            )}

            {editable && (
              <div className="subsection">
                <h3>Opening the app</h3>
                {!access ? <p className="muted small">Checking who can open the app…</p>
                  : !access.available ? (
                    <p className="muted small">A role here does not let someone open the app: they also need app access, given in the{" "}
                      <a href={access.console_url} target="_blank" rel="noreferrer">Helix console</a>. To manage it from this page, add a Tray API
                      token as the app's <code>trayapi</code> authentication (see the README).</p>
                  ) : openAll ? (
                    <p className="muted small">Everyone in the {access.all_organization_users ? "organization" : "workspace"} can open the app; the roles above decide what they may do.
                      {" "}<a href={access.console_url} target="_blank" rel="noreferrer">Change in the Helix console</a>.</p>
                  ) : <>
                    {missing.length > 0 && (
                      <div className="notice">
                        <span>{missing.length} listed {missing.length === 1 ? "person cannot" : "people cannot"} open the app yet.</span>
                        <button className="ghost" disabled={accessBusy} onClick={() => void changeAccess(missing, [])}>Give them access</button>
                      </div>
                    )}
                    {unlisted.length > 0 && (
                      <div className="notice column">
                        <span>Can open the app but have no role, so they see nothing:</span>
                        <ul className="plain">{unlisted.map((u) => (
                          <li key={u.id}><span>{u.name || u.id.slice(0, 8) + "…"}{u.id === view.you.id ? " (you)" : ""}</span>
                            {u.id !== view.you.id && <button className="link danger" disabled={accessBusy} onClick={() => void changeAccess([], [u.id])}>Take away access</button>}</li>
                        ))}</ul>
                      </div>
                    )}
                    {!missing.length && !unlisted.length && <p className="muted small">Everyone listed can open the app.</p>}
                  </>}
              </div>
            )}
          </section>

          <div className="policy-grid">
            <section className="panel">
              <h2>Rules</h2>
              <label className="option">
                <input type="checkbox" checked={anyone} disabled={!editable} onChange={(e) => setAnyone(e.target.checked)} />
                <span><strong>Anyone signed in may review</strong><span className="muted small">Open, upload and correct contracts. Off: only the people listed.</span></span>
              </label>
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
              <p className="muted small">Deleted means everywhere: the PDF, the review, every decision and Tray's copy. Checked every hour. contracts waiting for a decision are never deleted by this rule.</p>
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
                        {people.filter((p) => p.role === "admin" || (p.role === "approver" && r.owner_role === "approver")).map((p) => (
                          <option key={p.id} value={p.id}>{p.name || `${p.id.slice(0, 8)}…`} ({p.role})</option>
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
              {noAdmin && <span className="muted small">Keep at least one admin.</span>}
              {dropsSelf && <span className="muted small">You cannot take away your own admin role.</span>}
              <button className="primary" onClick={() => void save()} disabled={saving || noAdmin || dropsSelf}>{saving ? "Saving…" : "Save new version"}</button>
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
