import { defineFunction } from "@trayai/helix-sdk";
import { z } from "zod";
import { APP_USERS, requireCan } from "../../lib/access";
import { audit } from "../../lib/events";
import { reasonOf, type AgentDraft } from "../../lib/rejections";
import { putRejection, readRejections, rejectionPath } from "../../lib/rejectionStore";
import { store } from "../../lib/store";
import { callContractsApi } from "../../lib/trayapi";

/** Only people holding one of the app's Helix roles (APP_USERS in lib/access.ts). */
export const access = APP_USERS;

// Ask the Tray agent (CON-API contract_rejected → CON-REJECT) to draft the follow-up a rejection
// calls for: the request for the signed copy, the missing pages, the version in force, and so on.
// The draft is kept on the rejection for the person who handles it; nothing is sent from here.
export const input = z.object({ id: z.string().regex(/^[\w-]{6,90}$/) });

export default defineFunction<typeof input>(async (ctx) => {
  const { user } = await requireCan(ctx, "approve");
  const kv = ctx.kv();
  const r = (await readRejections(kv)).find((x) => x.id === ctx.input.id);
  if (!r) ctx.error(404, "No rejection with that id.");
  const reason = reasonOf(r!.code);
  if (!reason.agent) return { ok: true, rejection: r, message: "Nothing to draft for this reason." };
  let agent: AgentDraft;
  try {
    const res = await callContractsApi<{ ok?: boolean; subject?: string; body?: string; to_hint?: string; message?: string }>(ctx, {
      action: "contract_rejected", rejection_id: r!.id, job_id: r!.job_id, file_name: r!.file_name, doc_type: r!.doc_type ?? "",
      reason: r!.code, reason_label: reason.label, next: reason.next, task: reason.agent, note: r!.note, facts: r!.facts ?? {},
    }, 90_000);
    agent = res?.ok && res.body
      ? { status: "drafted", at: new Date().toISOString(), subject: String(res.subject ?? "").slice(0, 200), body: String(res.body).slice(0, 6000), to_hint: String(res.to_hint ?? "").slice(0, 200) }
      : { status: "failed", at: new Date().toISOString(), error: String(res?.message ?? "The agent returned no draft.").slice(0, 300) };
  } catch (e: any) {
    agent = { status: "failed", at: new Date().toISOString(), error: String(e?.message ?? e).slice(0, 300) };
  }
  const next = { ...r!, agent };
  await putRejection(kv, next);
  try { await store(ctx).put(rejectionPath(next.id), JSON.stringify(next), { contentType: "application/json" }); } catch { /* the log holds it */ }
  await audit(ctx, { by: user, action: "rejection.draft", target: r!.job_id, ok: agent.status === "drafted", detail: agent.status === "drafted" ? reason.label : agent.error ?? "" });
  if (agent.status !== "drafted") ctx.log.warn("Rejection draft failed", { id: r!.id, error: agent.error });
  return { ok: agent.status === "drafted", rejection: next, message: agent.status === "drafted" ? "Drafted." : `The agent could not draft it: ${agent.error}` };
});
