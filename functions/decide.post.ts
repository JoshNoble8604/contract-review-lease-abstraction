import { defineFunction } from "@trayai/helix-sdk";
import { audit, refuse } from "../lib/events";
import { z } from "zod";
import { APP_USERS, requireCan } from "../lib/access";
import { correctors } from "../lib/policy";
import { ID_RE, StoreBusy, hasDecisions, jobKey, readFile, saveJob, type Job } from "../lib/jobs";
import { applyDecisions, emptyDecisions, openFlags, type Decisions, type SectionEdit, docTypeOf, mergeEdit } from "../lib/abstract";
import { SECTION_ID_RE } from "../lib/schema";
import { schemaVersion } from "../lib/schemaStore";
import { store } from "../lib/store";
import { contractJson, contractJsonPath } from "../lib/export";
import { edit } from "../lib/editInput";
import { reviewStats } from "../lib/checks";
import { MIN_NOTE, REJECT_CODES, factsFrom, ownerFor, reasonOf, type Rejection } from "../lib/rejections";
import { putRejection, readRejections, rejectionPath } from "../lib/rejectionStore";

/** Only people holding one of the app's Helix roles (APP_USERS in lib/access.ts). */
export const access = APP_USERS;

// A reviewer's decision on a contract: their changes to sections (values corrected, words picked or
// boxed on the page, rent periods or options added or taken out, sections confirmed), what they
// made of each flagged page, and optionally approve, reject or reopen. The read is never
// overwritten: changes are kept beside it in decisions/<id>.json, with every save in the history
// (who, when, what).

export const input = z.object({
  id: z.string().regex(ID_RE),
  sections: z.record(z.string().regex(SECTION_ID_RE), edit).default({}),
  pages: z.record(z.string().regex(/^\d{1,5}$/), z.enum(["checked"])).default({}),
  decision: z.enum(["save", "approve", "reject", "reopen"]).default("save"),
  note: z.string().max(1000).default(""),
  /** Required to reject: why, from the list in lib/rejections.ts. */
  reason: z.enum(REJECT_CODES).optional(),
  /** How many saves the reviewer's screen had seen; a save made by someone else since is refused. */
  expect: z.number().int().min(0),
});

export default defineFunction<typeof input>(async (ctx) => {
  const { id, decision, note } = ctx.input;
  // Saving corrections is a reviewer's; approving, rejecting and reopening an approver's.
  const { user, policy } = await requireCan(ctx, decision === "save" ? "review" : "approve");
  const no = (status: number, message: string) => refuse(ctx, { by: user, action: `decide.${decision}`, target: id }, status, message);
  const kv = ctx.kv();
  const files = store(ctx);
  const job = (await kv.getItem(jobKey(id))) as Job | null;
  if (!job) ctx.error(404, "No review with that id.");
  if (job!.status !== "ready") await no(409, "This contract has no finished review to decide on.");
  // Both files are read with patience: a slow store is "try again" (503), and decisions known to
  // exist are never taken as empty.
  let rf: { data: Buffer } | null = null, df: { data: Buffer } | null = null;
  try {
    rf = await readFile(files, `reviews/${id}.json`, { expected: true });
    df = await readFile(files, `decisions/${id}.json`, { expected: hasDecisions(job!) });
  } catch (e) {
    if (!(e instanceof StoreBusy)) throw e;
    ctx.log.warn("Contract not read in time for a decision", { id, error: e.message });
    ctx.error(503, "Your changes were not saved: the file store is slow just now. Try again in a moment.");
  }
  const review = JSON.parse(rf!.data.toString("utf8"));

  const d: Decisions = df ? JSON.parse(df.data.toString("utf8")) : emptyDecisions();
  if (d.history.length !== ctx.input.expect) {
    await no(409, `Someone else saved changes to this contract since you opened it (${d.history.length - ctx.input.expect} save(s)). Reload to see them.`);
  }
  if (d.state && decision !== "reopen") await no(409, `This contract is already ${d.state}. Reopen it to change it.`);
  // A rejection is a hard stop that someone has to act on: it needs a reason and a note saying what is wrong.
  if (decision === "reject") {
    if (!ctx.input.reason) await no(400, "Choose why the contract is rejected.");
    if (note.trim().length < MIN_NOTE) await no(400, `Say what is wrong in the note (at least ${MIN_NOTE} characters): the person who handles it acts on it.`);
  }

  // The sections the contract was read with; a change to any other is refused.
  const schema = await schemaVersion(ctx, job!.schema_version);
  const unknown = Object.keys(ctx.input.sections).filter((sid) => !schema.sections.some((s) => s.id === sid));
  if (unknown.length) await no(400, `This contract has no section ${unknown.join(", ")}.`);

  // Merge: a value, quote or box sent replaces the reviewer's earlier one for that field.
  const changed: string[] = [];
  for (const [sid, e] of Object.entries(ctx.input.sections) as [string, SectionEdit][]) {
    d.sections[sid] = mergeEdit(d.sections[sid], e);
    changed.push(sid);
  }
  Object.assign(d.pages, ctx.input.pages);

  const by = user || "unknown";
  if (decision === "approve" && policy.policy.second_person) {
    if (changed.length || Object.keys(ctx.input.pages).length) {
      await no(409, "A second person must approve: save your changes, and someone who did not correct this contract approves it.");
    }
    if (correctors(d.history).includes(by)) {
      await no(409, "A second person must approve: you saved corrections on this contract, so someone else approves it.");
    }
  }
  const at = new Date().toISOString();
  if (decision === "approve") d.state = "approved";
  if (decision === "reject") d.state = "rejected";
  if (decision === "reopen") d.state = null;

  const shown = applyDecisions(review, d, schema.sections);
  const flagsOpen = openFlags(review, d).length;
  const sectionsOpen = shown.filter((s) => s.open).length;
  if (decision === "approve" && (sectionsOpen || flagsOpen)) {
    await no(409, `${sectionsOpen + flagsOpen} item(s) still need checking: confirm or correct each section and deal with each flagged page first.`);
  }
  const summary = [
    changed.length && `changed ${changed.map((x) => shown.find((s) => s.section === x)?.label ?? x).join(", ")}`,
    Object.keys(ctx.input.pages).length && `marked ${Object.keys(ctx.input.pages).length} flagged page${Object.keys(ctx.input.pages).length === 1 ? "" : "s"}`,
    decision !== "save" && `${decision === "reopen" ? "reopened" : decision + "d"} the contract`,
  ].filter(Boolean).join(", ") || "saved";
  const reason = decision === "reject" ? reasonOf(ctx.input.reason!) : null;
  d.history.push({ action: decision, by, at, summary: reason ? `${summary} (${reason.label})` : summary, ...(note ? { note } : {}) });
  // An approved contract's JSON, for downstream systems: written before the decision, so an
  // approval never stands without it. Reopening takes it away until the contract is approved again.
  if (decision === "approve") {
    const doc = contractJson({ ...job!, id }, shown, { state: "approved", by, at }, docTypeOf(review, shown));
    try { await files.put(contractJsonPath(id), JSON.stringify(doc, null, 2), { contentType: "application/json" }); }
    catch (e: any) {
      ctx.log.error("Contract JSON not written; approval not saved", { id, error: String(e?.message ?? e) });
      ctx.error(503, "Not approved: the contract's JSON could not be saved just now. Try again in a moment.");
    }
  }
  if (decision === "reopen") await files.delete(contractJsonPath(id)).catch(() => undefined);
  await files.put(`decisions/${id}.json`, JSON.stringify(d), { contentType: "application/json" });

  // The rejection: its own file, the log every rejection is kept in, and the job (for the queue).
  let rejection: Rejection | null = null;
  if (reason) {
    const owner = ownerFor(reason.code, policy.policy.reject_owners);
    rejection = { id: `${id}-${Date.parse(at).toString(36)}`, job_id: id, file_name: job!.file_name, doc_type: docTypeOf(review, shown) || undefined,
      code: reason.code, note: note.trim(), by, at, owner, owner_role: reason.owner_role, status: "open",
      agent: reason.agent ? { status: "none" } : undefined, facts: factsFrom(shown) };
    try { await files.put(rejectionPath(rejection.id), JSON.stringify(rejection), { contentType: "application/json" }); }
    catch (e: any) { ctx.log.error("Rejection file not written", { id, error: String(e?.message ?? e) }); }
    await putRejection(kv, rejection);
    ctx.log.info("Contract rejected", { id, reason: reason.code, extraction: reason.extraction, owner: owner || `any ${reason.owner_role}` });
  }
  // Reopening withdraws the open rejection: the decision it asked for is no longer in force.
  if (decision === "reopen" && job!.rejection?.status === "open") {
    const old = (await readRejections(kv)).find((r) => r.id === job!.rejection!.id);
    if (old) await putRejection(kv, { ...old, status: "withdrawn", resolved_by: by, resolved_at: at, resolution: note.trim() || "Reopened" });
  }
  const before = structuredClone(job!);
  Object.assign(job!, {
    decided: d.state, decided_by: d.state ? by : undefined, decided_at: d.state ? at : undefined,
    open: sectionsOpen + flagsOpen, open_sections: sectionsOpen, open_pages: flagsOpen,
    doc_type: docTypeOf(review, shown) || undefined, saves: d.history.length, stats: reviewStats(shown),
    json_saved: d.state === "approved" ? decision === "approve" || job!.json_saved : undefined,
  });
  if (rejection) job!.rejection = { id: rejection.id, code: rejection.code, status: "open", owner: rejection.owner, owner_role: rejection.owner_role };
  else if (decision === "reopen" && job!.rejection?.status === "open") job!.rejection = { ...job!.rejection, status: "withdrawn" };
  const saved = await saveJob(kv, before, job!);
  ctx.log.info("Contract decision", { id, decision, by, changed: changed.length });
  await audit(ctx, { by, action: `decide.${decision}`, target: id, detail: summary + (note ? ` · ${note}` : "") });
  return { ok: true, job: saved, decisions: d, rejection };
});
