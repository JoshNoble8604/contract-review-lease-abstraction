import { useState } from "react";
import { getJson, postJson } from "./api";
import Help from "./Help";
import type { Rejection, RejectReason } from "@project/lib/rejections";

export type RejectionsView = {
  rejections: Array<Rejection & { you_resolve: boolean }>;
  reasons: RejectReason[];
  owners: Record<string, string>;
  names: Record<string, string>;
};
export const loadRejections = () => getJson<RejectionsView>("/rejections");

const errText = (e: unknown) => (e as Error).message.replace(/^\/[\w/]+ failed \(HTTP \d+\): /, "").replace(/^\{"[^"]*":\s*"?|"?\}$/g, "");
const when = (iso?: string) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "");

/** Who handles a reason, in words. */
export function ownerText(v: RejectionsView | null, code: string, owner?: string, role?: string): string {
  const reason = v?.reasons.find((r) => r.code === code);
  const id = owner ?? v?.owners[code] ?? "";
  if (id) return v?.names[id] || `${id.slice(0, 8)}…`;
  return `any ${role ?? reason?.owner_role ?? "approver"}`;
}

/** Reject: a reason from the list and a note are required; the form says who it goes to and what happens next. */
export function RejectForm({ view, busy, onReject, onCancel }: {
  view: RejectionsView | null; busy: boolean; onReject: (reason: string, note: string) => void; onCancel: () => void;
}) {
  const [code, setCode] = useState("");
  const [note, setNote] = useState("");
  const reason = view?.reasons.find((r) => r.code === code);
  const ready = !!reason && note.trim().length >= 10;
  return (
    <div className="reject-form">
      <h3>Reject the contract <Help title="Rejecting a contract">
        <p>Reject when the document cannot be abstracted as it is, not when values are wrong: correct those instead.</p>
        <p>Every rejection needs a reason and a note. It goes to the person who handles that reason (set on the Approval policy page; otherwise any approver), stays open until they resolve it, and the Tray agent drafts the follow-up the reason calls for, such as asking the landlord for the signed copy. Nothing is sent without a person.</p>
        <p>Every rejection is kept in a log on the Metrics page. "The read is too wrong to correct" notes are used to improve the reading.</p>
      </Help></h3>
      <label className="field">
        <span className="field-label">Why</span>
        <select value={code} onChange={(e) => setCode(e.target.value)} disabled={!view}>
          <option value="">{view ? "Choose a reason…" : "Loading the reasons…"}</option>
          {view?.reasons.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}
        </select>
      </label>
      {reason && (
        <p className="muted small reject-about">{reason.about} <br />
          <strong>Goes to:</strong> {ownerText(view, reason.code)}. <strong>Next:</strong> {reason.next}
          {reason.agent ? " The agent drafts the follow-up." : ""}</p>
      )}
      <label className="field">
        <span className="field-label">What is wrong (required)</span>
        <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000}
          placeholder={reason?.code === "read_wrong" ? "What the read got wrong: which sections, and how. This is what improves the reading." : "What you found, so the person who handles it can act without opening the file."} />
      </label>
      <div className="actions">
        <button className="ghost" onClick={onCancel} disabled={busy}>Cancel</button>
        <button className="primary danger" disabled={busy || !ready} onClick={() => onReject(code, note)}
          title={!reason ? "Choose a reason" : !ready ? "Say what is wrong (at least 10 characters)" : undefined}>{busy ? "Rejecting…" : "Reject"}</button>
      </div>
    </div>
  );
}

/** A rejected contract: why, who handles it, the agent's draft, and closing it with what was done. */
export function RejectionPanel({ view, rejection, onChanged }: {
  view: RejectionsView | null; rejection: Rejection & { you_resolve?: boolean }; onChanged: () => void;
}) {
  const reason = view?.reasons.find((r) => r.code === rejection.code);
  const [busy, setBusy] = useState<"" | "draft" | "resolve">("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [resolution, setResolution] = useState("");
  const name = (id?: string) => (id ? view?.names[id] || `${id.slice(0, 8)}…` : "");
  async function draft() {
    setBusy("draft"); setMsg(null);
    try { const r = await postJson<{ ok: boolean; message: string }>("/rejection/draft", { id: rejection.id }); setMsg({ ok: r.ok, text: r.message }); onChanged(); }
    catch (e) { setMsg({ ok: false, text: errText(e) }); }
    finally { setBusy(""); }
  }
  async function resolve() {
    setBusy("resolve"); setMsg(null);
    try { await postJson("/rejection/resolve", { id: rejection.id, resolution }); setResolution(""); onChanged(); }
    catch (e) { setMsg({ ok: false, text: errText(e) }); }
    finally { setBusy(""); }
  }
  const a = rejection.agent;
  return (
    <div className={`rejection ${rejection.status}`}>
      <div className="rejection-head">
        <h3>Rejected: {reason?.label ?? rejection.code}</h3>
        <span className={`state ${rejection.status === "open" ? "pending" : "approved"}`}>{rejection.status === "open" ? "To resolve" : rejection.status === "resolved" ? "Resolved" : "Withdrawn"}</span>
      </div>
      <p className="rejection-note">“{rejection.note}”</p>
      <p className="muted small">{name(rejection.by)} · {when(rejection.at)} · handled by {ownerText(view, rejection.code, rejection.owner, rejection.owner_role)}</p>
      {rejection.status === "open" && reason && <p className="small"><strong>Next:</strong> {reason.next}</p>}
      {rejection.status !== "open" && rejection.resolution && (
        <p className="small"><strong>{rejection.status === "resolved" ? "Resolved" : "Withdrawn"}:</strong> {rejection.resolution} <span className="muted">· {name(rejection.resolved_by)} · {when(rejection.resolved_at)}</span></p>
      )}

      {reason?.agent && (
        <div className="agent-draft">
          <div className="agent-head"><span className="eyebrow">Drafted by the Tray agent</span>
            {rejection.status === "open" && rejection.you_resolve !== false && (
              <button className="ghost small" disabled={!!busy} onClick={() => void draft()}>{busy === "draft" ? "Drafting…" : a?.status === "drafted" ? "Draft again" : "Draft the follow-up"}</button>
            )}
          </div>
          {a?.status === "drafted" ? <>
            {a.to_hint && <p className="small"><strong>To:</strong> {a.to_hint}</p>}
            <p className="small"><strong>Subject:</strong> {a.subject}</p>
            <pre className="draft-body">{a.body}</pre>
            <button className="link" onClick={() => void navigator.clipboard.writeText(`Subject: ${a.subject}\n\n${a.body}`).then(() => setMsg({ ok: true, text: "Copied. Send it from your own email; nothing is sent from here." }))}>Copy the draft</button>
          </> : a?.status === "failed" ? <p className="small bad-text">The agent could not draft it: {a.error}</p>
            : <p className="muted small">No draft yet.</p>}
        </div>
      )}

      {rejection.status === "open" && (rejection.you_resolve ? (
        <div className="resolve">
          <label className="field">
            <span className="field-label">What was done (required to resolve)</span>
            <textarea rows={2} value={resolution} onChange={(e) => setResolution(e.target.value)} maxLength={1000}
              placeholder="e.g. Signed copy received from the landlord and uploaded as a new contract." />
          </label>
          <div className="actions"><button className="primary" disabled={!!busy || resolution.trim().length < 10} onClick={() => void resolve()}>{busy === "resolve" ? "Saving…" : "Mark resolved"}</button></div>
        </div>
      ) : <p className="muted small">Waiting on {ownerText(view, rejection.code, rejection.owner, rejection.owner_role)} to resolve it.</p>)}
      {msg && <div className={`banner ${msg.ok ? "ok" : "error"}`}>{msg.text}</div>}
    </div>
  );
}
