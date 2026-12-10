import { defineFunction } from "@trayai/helix-sdk";
import { z } from "zod";
import { requireCan } from "../lib/access";
import { correctors } from "../lib/policy";
import { ID_RE, StoreBusy, hasDecisions, jobKey, readFile, saveJob, type Job } from "../lib/jobs";
import { applyDecisions, emptyDecisions, openFlags, type Decisions, type SectionEdit, docTypeOf, mergeEdit } from "../lib/abstract";
import { SECTION_ID_RE } from "../lib/schema";
import { schemaVersion } from "../lib/schemaStore";
import { store } from "../lib/store";

// A reviewer's decision on a contract: their changes to sections (values corrected, words picked or
// boxed on the page, rent periods or options added or taken out, sections confirmed), what they
// made of each flagged page, and optionally approve, reject or reopen. The read is never
// overwritten: changes are kept beside it in decisions/<id>.json, with every save in the history
// (who, when, what).

const box = z.object({ page: z.number().int().min(1), left: z.number().min(0).max(1), top: z.number().min(0).max(1),
  width: z.number().min(0).max(1), height: z.number().min(0).max(1) });
const FIELD_ID = /^\d{1,2}\.[a-z0-9_]{1,40}$/;
const edit = z.object({
  values: z.record(z.string().regex(FIELD_ID), z.string().max(20000)).optional(),
  quotes: z.record(z.string().regex(FIELD_ID), z.object({ text: z.string().max(20000), page: z.number().int().min(1) })).optional(),
  boxes: z.record(z.string().regex(FIELD_ID), box).optional(),
  rows: z.number().int().min(0).max(40).optional(),
  removed_rows: z.array(z.number().int().min(0).max(40)).max(40).optional(),
  confirmed: z.boolean().optional(),
});

export const input = z.object({
  id: z.string().regex(ID_RE),
  sections: z.record(z.string().regex(SECTION_ID_RE), edit).default({}),
  pages: z.record(z.string().regex(/^\d{1,5}$/), z.enum(["checked"])).default({}),
  decision: z.enum(["save", "approve", "reject", "reopen"]).default("save"),
  note: z.string().max(1000).default(""),
  /** How many saves the reviewer's screen had seen; a save made by someone else since is refused. */
  expect: z.number().int().min(0),
});

export default defineFunction<typeof input>(async (ctx) => {
  const { id, decision, note } = ctx.input;
  // Saving corrections is a reviewer's; approving, rejecting and reopening an approver's.
  const { user, policy } = await requireCan(ctx, decision === "save" ? "review" : "approve");
  const kv = ctx.kv();
  const files = store(ctx);
  const job = (await kv.getItem(jobKey(id))) as Job | null;
  if (!job) ctx.error(404, "No review with that id.");
  if (job!.status !== "ready") ctx.error(409, "This contract has no finished review to decide on.");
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
    ctx.error(409, `Someone else saved changes to this contract since you opened it (${d.history.length - ctx.input.expect} save(s)). Reload to see them.`);
  }
  if (d.state && decision !== "reopen") ctx.error(409, `This contract is already ${d.state}. Reopen it to change it.`);

  // The sections the contract was read with; a change to any other is refused.
  const schema = await schemaVersion(ctx, job!.schema_version);
  const unknown = Object.keys(ctx.input.sections).filter((sid) => !schema.sections.some((s) => s.id === sid));
  if (unknown.length) ctx.error(400, `This contract has no section ${unknown.join(", ")}.`);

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
      ctx.error(409, "A second person must approve: save your changes, and someone who did not correct this contract approves it.");
    }
    if (correctors(d.history).includes(by)) {
      ctx.error(409, "A second person must approve: you saved corrections on this contract, so someone else approves it.");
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
    ctx.error(409, `${sectionsOpen + flagsOpen} item(s) still need checking: confirm or correct each section and deal with each flagged page first.`);
  }
  const summary = [
    changed.length && `changed ${changed.map((x) => shown.find((s) => s.section === x)?.label ?? x).join(", ")}`,
    Object.keys(ctx.input.pages).length && `marked ${Object.keys(ctx.input.pages).length} flagged page${Object.keys(ctx.input.pages).length === 1 ? "" : "s"}`,
    decision !== "save" && `${decision === "reopen" ? "reopened" : decision + "d"} the contract`,
  ].filter(Boolean).join(", ") || "saved";
  d.history.push({ action: decision, by, at, summary, ...(note ? { note } : {}) });
  await files.put(`decisions/${id}.json`, JSON.stringify(d), { contentType: "application/json" });

  const before = structuredClone(job!);
  Object.assign(job!, {
    decided: d.state, decided_by: d.state ? by : undefined, decided_at: d.state ? at : undefined,
    open: sectionsOpen + flagsOpen, open_sections: sectionsOpen, open_pages: flagsOpen,
    doc_type: docTypeOf(review, shown) || undefined, saves: d.history.length,
  });
  const saved = await saveJob(kv, before, job!);
  ctx.log.info("Contract decision", { id, decision, by, changed: changed.length });
  return { ok: true, job: saved, decisions: d };
});
