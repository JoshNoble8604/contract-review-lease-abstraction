import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getJson, postJson, SignInError } from "./api";
import Detail from "./Detail";
import Admin from "./Admin";
import Fields, { loadFields, type FieldsView } from "./Fields";
import Metrics from "./Metrics";
import type { CheckSummary } from "@project/lib/checks";
import type { Job } from "@project/lib/jobs";
import { BUCKETS, bucketOf, whyLine, type Bucket } from "@project/lib/abstract";
import Help from "./Help";
import { loadRejections, type RejectionsView } from "./Rejection";
import Tour, { markShownThisVisit, setTourOff, shownThisVisit, tourOff } from "./Tour";
import { BarChart3, Compass, Undo2, Inbox, ListChecks, Moon, PanelLeft, RefreshCw, ShieldCheck, Sun, Upload, UserRound } from "lucide-react";

// Contract Review. The queue leads with the contracts that
// need a person and why; everything the pipeline settled on its own is one click away but quiet.

type Tab = Bucket | "all" | "to_check" | "to_resolve";
type Page = "queue" | "metrics" | "fields" | "policy";
/** Who is signed in, their Helix roles, and what those let them do (from /me; every function checks again). */
export type Me = { user_id: string; name: string; roles: string[]; role: string; settings_admin: boolean; second_person: boolean; policy_ok: boolean; policy_problem: string;
  can: { view: boolean; review: boolean; approve: boolean; fields: boolean; delete: boolean; admin: boolean } };
// Each slice travels base64 in a JSON body; the platform refuses bodies much over 1 MB.
const SLICE = 512 * 1024;

function when(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "—" : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
/** How long a file has been reading, as 0:42. */
function elapsed(iso: string): string {
  const s = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
const idFromHash = () => (location.hash.match(/^#case\/([\w-]+)$/) ?? [])[1] ?? null;

/**
 * Someone who can open the app but holds none of its Helix roles: every other route refuses them
 * (APP_USERS in lib/access.ts), so say why and how to get one instead.
 */
export default function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [meError, setMeError] = useState("");
  useEffect(() => { void getJson<Me>("/me").then(setMe).catch((e) => setMeError((e as Error).message)); }, []);
  if (meError) return <main className="no-role"><h1>Contract review</h1><p role="alert">{meError}</p></main>;
  if (!me) return <main className="no-role"><p className="muted">Loading…</p></main>;
  // The platform refuses every other route to someone holding no role, even an admin named in the
  // project settings, so the roles decide whether the app opens at all.
  if (!me.roles.length) {
    return (
      <main className="no-role">
        <h1>Contract review</h1>
        <p>{me.name ? `${me.name}, you` : "You"} don't have a role in this app yet.</p>
        {me.settings_admin && <p>You are named as an admin in the project settings, but the platform only lets in people holding
          one of the app's roles: give yourself <strong>Admin</strong> on the Access Control tab.</p>}
        <p>An admin gives you one on the app's <strong>Access Control</strong> tab in Helix: Reviewer, Approver, Fields editor or Admin.
          It applies as soon as they save it; then reload this page.</p>
        <p className="muted small">Your user id, if they ask for it: <code>{me.user_id || "unknown"}</code></p>
      </main>
    );
  }
  return <Workspace first={me} />;
}

function Workspace({ first }: { first: Me }) {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme ?? "dark");
  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("contracts_theme", next); } catch { /* storage blocked */ }
    setTheme(next);
  }
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<Tab>("needs_review");
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState<string | null>(idFromHash());
  const [upload, setUpload] = useState<{ name: string; done: number; total: number } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  // The ⋯ menu on a row (also opened by right-clicking the row).
  const [menu, setMenu] = useState<{ job: Job; x: number; y: number } | null>(null);
  const [me, setMe] = useState<Me | null>(first);
  const [page, setPage] = useState<Page>("queue");
  const showAdmin = page === "policy";
  // The sidebar: open on a wide screen, remembered; on a narrow one it slides over the page.
  const narrow = () => window.matchMedia("(max-width: 900px)").matches;
  const [navOpen, setNavOpen] = useState(() => {
    if (narrow()) return false;
    try { return localStorage.getItem("contracts_nav") !== "closed"; } catch { return true; }
  });
  function toggleNav() {
    const next = !navOpen;
    setNavOpen(next);
    if (!narrow()) { try { localStorage.setItem("contracts_nav", next ? "open" : "closed"); } catch { /* storage blocked */ } }
  }
  const go = (p: Page) => { open(null); setPage(p); if (narrow()) setNavOpen(false); };
  // The guided tour: once per visit on the queue, once the contracts are in (it points at a row).
  const [tour, setTour] = useState(false);
  // Whether the tour opens by itself follows the person (saved per user), with this browser as a fallback.
  const [tourPref, setTourPref] = useState<"on" | "off">(() => (tourOff() ? "off" : "on"));
  useEffect(() => {
    void getJson<{ ok: boolean; prefs: { tour?: "on" | "off" } }>("/prefs")
      .then((r) => { const t = r.ok && r.prefs.tour ? r.prefs.tour : (tourOff() ? "off" : "on"); setTourPref(t); setTourOff(t === "off"); })
      .catch(() => {});
  }, []);
  const closeTour = (off: boolean) => {
    markShownThisVisit(); setTourOff(off); setTour(false);
    if ((off ? "off" : "on") !== tourPref) { setTourPref(off ? "off" : "on"); void postJson("/prefs", { tour: off ? "off" : "on" }).catch(() => { /* kept in this browser regardless */ }); }
  };
  const openTour = () => { go("queue"); setMenu(null); window.setTimeout(() => setTour(true), 150); };
  const [checks, setChecks] = useState<Map<string, CheckSummary>>(new Map());
  const loadChecks = useCallback(() => getJson<{ checks: CheckSummary[] }>("/checks").then((r) => setChecks(new Map(r.checks.map((c) => [c.job_id, c])))).catch(() => {}), []);
  const [fieldsView, setFieldsView] = useState<FieldsView | null>(null);
  // Rejections, for the "Rejections to resolve" view: the open ones this person handles.
  const [rejView, setRejView] = useState<RejectionsView | null>(null);
  const loadMe = useCallback(() => getJson<Me>("/me").then(setMe).catch(() => {}), []);
  useEffect(() => { void loadMe(); }, [loadMe]);

  const open = (id: string | null) => { history.replaceState(null, "", id ? `#case/${id}` : location.pathname); setOpenId(id); if (id) setPage("queue"); };
  useEffect(() => {
    const on = () => setOpenId(idFromHash());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);

  // quiet: a background refresh, which leaves the Refresh button alone.
  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const r = await getJson<{ jobs: Job[]; unread?: number }>("/jobs");
      setJobs(r.jobs);
      setError(r.unread ? `${r.unread} contract${r.unread === 1 ? "" : "s"} could not be loaded just now; refresh to try again.` : null);
    } catch (e) {
      setError(e instanceof SignInError ? e.message : `Could not load contracts: ${(e as Error).message}`);
    } finally {
      if (!quiet) setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (me?.can.view) void loadRejections().then(setRejView).catch(() => {}); }, [me, jobs]);
  const mine = useMemo(() => new Set((rejView?.rejections ?? []).filter((r) => r.you_resolve).map((r) => r.id)), [rejView]);
  useEffect(() => { if (me?.can.view) { void loadChecks(); void loadFields().then((r) => r.view && setFieldsView(r.view)); } }, [me, loadChecks]);
  // While anything is being read, the list refreshes itself from the app's own records; the
  // scheduled collector brings results in from Tray, so a refresh costs no Tray run.
  useEffect(() => {
    if (openId || !jobs?.some((j) => j.status === "processing")) return;
    const t = setTimeout(() => void load(true), 5000);
    return () => clearTimeout(t);
  }, [jobs, openId, load]);

  async function send(file: File) {
    setNotice(null); setError(null);
    if (!/\.pdf$/i.test(file.name)) { setError("Choose a PDF file."); return; }
    if (me && !me.can.review) { setError("Only reviewers, approvers and admins may upload contracts."); return; }
    // The server's limit (functions/start.post.ts MAX_BYTES): refused here before minutes of uploading.
    if (file.size > 100 * 1024 * 1024) { setError("The PDF is larger than 100 MB: split it into smaller files and upload each."); return; }
    const total = Math.max(1, Math.ceil(file.size / SLICE));
    setUpload({ name: file.name, done: 0, total });
    try {
      let uploadId: string | undefined;
      for (let i = 0; i < total; i++) {
        const bytes = new Uint8Array(await file.slice(i * SLICE, (i + 1) * SLICE).arrayBuffer());
        const r = await postJson<{ upload_id: string }>("/upload", { upload_id: uploadId, index: i, chunk_base64: toBase64(bytes) });
        uploadId = r.upload_id;
        setUpload({ name: file.name, done: i + 1, total });
      }
      const job = await postJson<Job>("/start", { upload_id: uploadId, slices: total, file_name: file.name });
      setNotice(`${file.name}: ${job.page_count} pages are being read. It moves to Needs review or Ready to approve when done, about a minute for every 20 pages, and you can close this page meanwhile.`);
      setTab("processing");
      open(null);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUpload(null);
    }
  }
  const sendRef = useRef(send);
  sendRef.current = send;

  // A PDF dropped anywhere is uploaded, on every screen.
  useEffect(() => {
    const over = (e: DragEvent) => { if (e.dataTransfer?.types.includes("Files")) { e.preventDefault(); setDragging(true); } };
    const leave = (e: DragEvent) => { if (!e.relatedTarget) setDragging(false); };
    const drop = (e: DragEvent) => { e.preventDefault(); setDragging(false); const f = e.dataTransfer?.files?.[0]; if (f) void sendRef.current(f); };
    window.addEventListener("dragover", over); window.addEventListener("dragleave", leave); window.addEventListener("drop", drop);
    return () => { window.removeEventListener("dragover", over); window.removeEventListener("dragleave", leave); window.removeEventListener("drop", drop); };
  }, []);

  const [, tick] = useState(0);
  useEffect(() => {
    if (!jobs?.some((j) => j.status === "processing")) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [jobs]);
  const all = jobs ?? [];
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: all.length };
    all.forEach((j) => { const b = bucketOf(j); c[b] = (c[b] ?? 0) + 1; });
    return c;
  }, [all]);
  // To check: finished reads nobody has checked against the page yet.
  const uncheckedRead = (j: Job) => j.status === "ready" && !checks.has(j.id);
  const toResolve = (j: Job) => j.rejection?.status === "open" && mine.has(j.rejection.id);
  const rows = useMemo(() => all.filter((j) => (tab === "all" || (tab === "to_check" ? uncheckedRead(j) : tab === "to_resolve" ? toResolve(j) : bucketOf(j) === tab))
    && (!q || j.file_name.toLowerCase().includes(q.toLowerCase()))), [all, tab, q, checks, mine]);
  const done = all.filter((j) => j.status === "ready");
  const pagesRead = done.reduce((n, j) => n + j.page_count, 0);
  const leases = done.filter((j) => j.doc_type === "Lease").length;
  // Opens by itself once per visit, on the queue with contracts listed, unless turned off.
  useEffect(() => {
    if (me?.can.view && jobs && page === "queue" && !openId && rows.length > 0 && tourPref === "on" && !shownThisVisit()) setTour(true);
  }, [me, jobs, page, openId, rows.length, tourPref]);

  return (
    <div className={`app${navOpen ? "" : " nav-collapsed"}`}>
      <aside className="sidebar" aria-label="Pages">
        <button className="side-brand" onClick={() => go("queue")} title="Contract review">
          <span className="mark">CR</span>
          <span className="side-text"><strong>Contract review</strong><span className="eyebrow">Lease abstraction</span></span>
        </button>
        <div data-tour="nav">
        <nav className="side-group" aria-label="Contracts">
          <span className="side-label eyebrow">Contracts</span>
          <SideItem icon={<Inbox />} label="Queue" active={page === "queue"} onClick={() => go("queue")} badge={counts.needs_review || undefined}
            badgeTitle={`${counts.needs_review} need checking`} />
          {all.filter(toResolve).length > 0 && <SideItem icon={<Undo2 />} label="Rejections to resolve" active={page === "queue" && tab === "to_resolve"}
            onClick={() => { go("queue"); setTab("to_resolve"); }} badge={all.filter(toResolve).length} badgeTitle="Rejected contracts waiting on you" />}
          <SideItem icon={<BarChart3 />} label="Metrics" active={page === "metrics"} onClick={() => go("metrics")} />
        </nav>
        <nav className="side-group" aria-label="Settings" data-tour="nav-settings">
          <span className="side-label eyebrow">Settings</span>
          <SideItem icon={<ListChecks />} label="Fields" active={page === "fields"} onClick={() => go("fields")} />
          <SideItem icon={<ShieldCheck />} label="Approval policy" active={showAdmin} onClick={() => go("policy")} />
        </nav>
        </div>
        {me && (
          <div className="side-foot" data-tour="account">
            <button className="side-you" onClick={() => go("policy")}
              title={`Signed in as ${me.name || me.user_id || "unknown"}. Roles are given on the app's Access Control tab in Helix.`}>
              <span className="side-avatar"><UserRound /></span>
              <span className="side-text">
                <span>{me.name || "You"}</span>
                <span className="eyebrow">{me.settings_admin && !me.roles.includes("admin") ? "Admin · settings" : me.roles.length ? me.roles.map((r) => ROLE_NAME[r] ?? r).join(", ") : "No role"}</span>
              </span>
            </button>
          </div>
        )}
      </aside>
      <div className="nav-scrim" onClick={() => setNavOpen(false)} aria-hidden="true" />
      <div className="main-col">
      <header className="topbar">
        <button className="icon-btn" onClick={toggleNav} aria-label={navOpen ? "Hide the sidebar" : "Show the sidebar"} aria-expanded={navOpen}><PanelLeft /></button>
        <span className="rule hide-sm" />
        <span className="eyebrow hide-sm">Read <span className="slash">/</span> Checked <span className="slash">/</span> Approved</span>
        <div className="top-actions">
          {me?.can.review !== false && <button className="primary" data-tour="upload" disabled={!!upload} onClick={() => fileInput.current?.click()}><Upload size={15} />Upload a contract</button>}
          <input ref={fileInput} type="file" accept="application/pdf" hidden
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void send(f); }} />
          <button className="ghost" data-tour="tour-button" onClick={openTour} title="A short walkthrough of this screen"><Compass size={15} />Tour</button>
          <button className="icon-btn" onClick={() => { void load(); void loadChecks(); }} disabled={loading} aria-label="Refresh" title={loading ? "Loading…" : "Refresh"}><RefreshCw /></button>
          <button className="icon-btn" onClick={toggleTheme} aria-label={theme === "dark" ? "Use light theme" : "Use dark theme"}>{theme === "dark" ? <Sun /> : <Moon />}</button>
        </div>
      </header>
      <div className="content">

      {dragging && <div className="drop-overlay" aria-hidden="true"><div>Drop the PDF to upload it for review</div></div>}
      {upload && (
        <div className="banner info" role="status">
          <span className="spinner" aria-hidden="true" />Uploading {upload.name}: {upload.done} of {upload.total} piece{upload.total === 1 ? "" : "s"}
          {upload.done === upload.total ? ", starting the review…" : "…"}
        </div>
      )}
      {notice && <div className="banner info" role="status">{notice}</div>}
      {error && !(me && !me.can.view) && <div className="banner error" role="alert">{error}</div>}

      {me && !me.policy_ok && !showAdmin && (
        <div className="banner error" role="alert">
          The app is locked: the approval policy failed its check ({me.policy_problem}).{" "}
          <button className="link" onClick={() => { open(null); go("policy"); }}>Open the approval policy</button>
        </div>
      )}
      {me && me.policy_ok && !me.can.view && !showAdmin && (
        <div className="banner info" role="status">
          You are not on this app's list of people. <button className="link" onClick={() => go("policy")}>Open the approval policy</button> to copy your user id and send it to an admin.
        </div>
      )}

      {menu && <RowMenu me={me} menu={menu} onClose={() => setMenu(null)} onOpen={(id) => { setMenu(null); open(id); }}
        onDone={(text) => { setMenu(null); setNotice(text); void load(); }} onError={(text) => { setMenu(null); setError(text); }} />}

      {fieldsView && !fieldsView.ok && page !== "fields" && (
        <div className="banner error" role="alert">
          Every new contract is held for review: the field settings failed their check ({fieldsView.problem}){" "}
          <button className="link" onClick={() => { open(null); go("fields"); }}>Open the fields</button>
        </div>
      )}

      {showAdmin ? (
        <Admin jobs={all} onBack={() => setPage("queue")} onChanged={() => { void loadMe(); void load(); }} />
      ) : page === "fields" ? (
        <Fields onBack={() => setPage("queue")} onChanged={setFieldsView} />
      ) : page === "metrics" ? (
        <Metrics jobs={all} checks={checks} onBack={() => setPage("queue")} />
      ) : openId ? (
        <Detail key={openId} me={me} id={openId} onBack={() => { open(null); void load(); }} onChanged={() => void load()}
          checked={checks.get(openId) ?? null}
          toCheck={tab === "to_check" ? rows.filter((j) => j.id !== openId && uncheckedRead(j)).length : null}
          onChecked={async () => {
            await loadChecks();
            // Working through the To check tab: straight on to the next read nobody has checked.
            if (tab === "to_check") {
              const next = rows.find((j) => j.id !== openId && uncheckedRead(j));
              open(next ? next.id : null);
            }
          }} />
      ) : (
        <main>
          <div className="page-head">
            <span className="eyebrow">Contracts</span>
            <h1>Queue <Help title="How the queue works" tour="help">
              <p>Every PDF uploaded here is read page by page and sorted into the lease's sections: parties, premises, term, rent, renewal options and the rest. Each value read is checked against the page it came from. Then the contract is either:</p>
              <ul>
                <li><strong>ready to approve</strong>: every section passed its checks; or</li>
                <li><strong>held for a person</strong>, with the reason in the Why column: a section whose values did not pass, or a page that may hold terms no section read.</li>
              </ul>
              <p>Open a contract to see the page beside the abstract. Correct anything that was misread, mark the flagged pages looked at, then approve or reject.</p>
              <p>Who may review, approve and change the settings is set on the Approval policy page.</p>
            </Help></h1>
            <p>What needs a person comes first, with the reason. Every lease the pipeline settled on its own is under Approved and Everything.</p>
          </div>
          <section className="tiles" aria-label="Summary" data-tour="tiles">
            <Tile value={counts.needs_review ?? 0} label="Contracts need checking" tone={counts.needs_review ? "amber" : undefined} onClick={() => setTab("needs_review")} />
            <Tile value={counts.ready ?? 0} label="Ready to approve" onClick={() => setTab("ready")} />
            <Tile value={counts.processing ?? 0} label="Being read now" spin={!!counts.processing} onClick={() => setTab("processing")} />
            <Tile value={counts.failed ?? 0} label="Failed or stalled" tone={counts.failed ? "red" : undefined} onClick={() => setTab("failed")} />
            <Tile value={leases} label="Leases abstracted" onClick={() => setTab("all")} />
            <Tile value={`${done.filter((j) => checks.has(j.id)).length} of ${done.length}`} label="Checked by a person" onClick={() => setTab("to_check")} />
          </section>

          <div className="toolbar">
            <div className="filter-line" data-tour="filters">
              <select className="view-pick" aria-label="Which contracts" value={tab} onChange={(e) => setTab(e.target.value as Tab)}>
                {BUCKETS.map((t) => <option key={t.key} value={t.key}>{t.label} ({counts[t.key] ?? 0})</option>)}
                <option value="to_check">To check ({done.filter((j) => !checks.has(j.id)).length})</option>
                {mine.size > 0 && <option value="to_resolve">Rejections to resolve ({all.filter(toResolve).length})</option>}
              </select>
              <input className="search" placeholder="Search by file name" aria-label="Search" value={q} onChange={(e) => setQ(e.target.value)} />
              <Help title="The views">
                <ul className="help-defs">
                  <li><strong>Needs review</strong>: a section to check against the page, or a page that may hold terms the abstract is missing.</li>
                  <li><strong>Ready to approve</strong>: every section passed its checks or was checked by a person. An approver approves.</li>
                  <li><strong>In progress</strong>: being read now. A long lease takes a few minutes.</li>
                  <li><strong>Approved</strong> and <strong>Rejected</strong>: decided by a person, with the reason.</li>
                  <li><strong>Failed</strong>: the read stopped or stalled. Read it again from the ⋯ menu.</li>
                  <li><strong>Everything</strong>: every contract on file.</li>
                  <li><strong>Rejections to resolve</strong>: rejected contracts waiting on you, as the person who handles that reason. Open one to see the agent's draft and close it with what was done.</li>
                  <li><strong>To check</strong>: finished reads nobody has compared with the page yet. Checking a read is how the metrics know how accurate the reading is.</li>
                </ul>
              </Help>
            </div>
          </div>

          {rows.length === 0 ? (
            <div className="empty">{!jobs ? "Loading contracts…" : all.length === 0 ? "No contracts yet. Upload a PDF, or drop one anywhere on this page."
              : tab === "needs_review" ? "Nothing is waiting for a person." : tab === "ready" ? "Nothing is waiting for approval."
              : tab === "to_check" ? "Every read has been checked by a person." : "No contracts here."}</div>
          ) : (
            <div className="table-wrap">
              <table className="queue">
                <thead><tr><th>Contract</th><th className="num">Pages</th><th>Document</th><th>Why</th><th>Received</th><th aria-label="Actions" /></tr></thead>
                <tbody>
                  {rows.map((j, n) => {
                    const why = whyLine(j as any);
                    const can = j.status !== "processing";
                    return (
                      <tr key={j.id} onClick={() => can && open(j.id)} tabIndex={0} data-tour={n === 0 ? "queue-row" : undefined}
                        onContextMenu={(e) => { e.preventDefault(); setMenu({ job: j, x: e.clientX, y: e.clientY }); }}
                        onKeyDown={(e) => { if (e.key === "Enter" && can) open(j.id); }}>
                        <td><strong>{j.file_name}</strong></td>
                        <td className="num">{j.page_count}</td>
                        <td>{j.status === "ready" ? j.doc_type || "—" : "—"}</td>
                        <td>{j.status === "processing"
                          ? <span className="why working"><span className="spinner" aria-hidden="true" />Reading {j.page_count} pages · {elapsed(j.created_at)}</span>
                          : <span className={`why ${why.tone}`}>{why.text}</span>}</td>
                        <td className="muted">{when(j.created_at)}</td>
                        <td className="row-menu-cell">
                          <button type="button" className="row-menu-btn" data-tour={n === 0 ? "row-menu" : undefined} aria-label={`Actions for ${j.file_name}`} title="Actions"
                            onClick={(e) => { e.stopPropagation(); const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ job: j, x: r.right, y: r.bottom }); }}>⋯</button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </main>
      )}
      </div>
      </div>
      {tour && <Tour role={me?.role ?? ""} settingsAdmin={!!me?.settings_admin} fieldsEditor={!!me?.roles.includes("fields_editor")} onClose={closeTour} />}
    </div>
  );
}

const ROLE_NAME: Record<string, string> = { admin: "Admin", approver: "Approver", reviewer: "Reviewer", fields_editor: "Fields editor" };

function SideItem({ icon, label, active, onClick, badge, badgeTitle }: {
  icon: React.ReactNode; label: string; active: boolean; onClick: () => void; badge?: number; badgeTitle?: string;
}) {
  return (
    <button className={`side-item${active ? " active" : ""}`} onClick={onClick} aria-current={active ? "page" : undefined} title={label}>
      {icon}<span className="side-text">{label}</span>
      {badge ? <span className="side-badge" title={badgeTitle}>{badge}</span> : null}
    </button>
  );
}

function Tile({ value, label, tone, spin, onClick }: { value: number | string; label: string; tone?: "amber" | "red"; spin?: boolean; onClick?: () => void }) {
  const body = (<><span className={`tile-value ${tone ?? ""}`}>{value}{spin && <span className="spinner big" aria-label="Working" />}</span><span className="tile-label">{label}</span></>);
  return onClick ? <button className="tile" onClick={onClick}>{body}</button> : <div className="tile">{body}</div>;
}

/** The ⋯ menu for one contract: a small overlay at the button (or where the row was right-clicked). */
function RowMenu({ me, menu, onClose, onOpen, onDone, onError }: {
  me: Me | null; menu: { job: Job; x: number; y: number }; onClose: () => void; onOpen: (id: string) => void;
  onDone: (text: string) => void; onError: (text: string) => void;
}) {
  const { job } = menu;
  const ref = useRef<HTMLDivElement>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const away = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    const t = setTimeout(() => { window.addEventListener("mousedown", away); window.addEventListener("contextmenu", away); }, 0);
    window.addEventListener("keydown", esc);
    window.addEventListener("scroll", onClose, true);
    return () => { clearTimeout(t); window.removeEventListener("mousedown", away); window.removeEventListener("contextmenu", away);
      window.removeEventListener("keydown", esc); window.removeEventListener("scroll", onClose, true); };
  }, []);
  const reading = job.status === "processing";
  const approved = job.decided === "approved";
  async function again() {
    setBusy(true);
    try { await postJson(`/job/${job.id}/retry`, { id: job.id }); onDone(`${job.file_name} is being read again. The previous review is kept.`); }
    catch (e) { onError((e as Error).message); }
  }
  async function del() {
    if (!confirm) { setConfirm(true); return; }
    setBusy(true);
    try { await postJson(`/job/${job.id}/delete`, { id: job.id, confirm: true }); onDone(`${job.file_name} was deleted.`); }
    catch (e) { onError((e as Error).message); }
  }
  // Kept on screen: opens leftwards from the button, and above it near the bottom of the window.
  const style = { left: Math.max(8, Math.min(menu.x - 220, window.innerWidth - 228)), top: Math.min(menu.y + 4, window.innerHeight - 170) };
  return (
    <div ref={ref} className="row-menu" role="menu" style={style} onClick={(e) => e.stopPropagation()}>
      <p className="row-menu-title">{job.file_name}</p>
      <button role="menuitem" disabled={busy || reading} onClick={() => onOpen(job.id)}>Open</button>
      {me?.can.review !== false && (
        <button role="menuitem" disabled={busy || reading || approved || (!!job.decided && me?.can.approve === false)}
          title={approved ? "Reopen it first" : reading ? "Being read now" : job.decided && me?.can.approve === false ? "Only approvers may read a rejected file again" : undefined}
          onClick={() => void again()}>Read it again</button>
      )}
      {me?.can.delete !== false && <>
        <hr />
        <button role="menuitem" className={confirm ? "danger" : ""} disabled={busy || reading} title={reading ? "Being read now" : undefined}
          onClick={() => void del()}>{busy && confirm ? "Deleting…" : confirm ? "Click again to delete permanently" : "Delete"}</button>
      </>}
    </div>
  );
}
