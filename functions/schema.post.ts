import { defineFunction } from "@trayai/helix-sdk";
import { z } from "zod";
import { requireCan } from "../lib/access";
import { LIMITS, SCHEMA_HISTORY_KEY, SCHEMA_KEY, normaliseSchema, schemaChanges, schemaPath, type SchemaHistoryEntry, type SchemaRecord } from "../lib/schema";
import { currentSchema } from "../lib/schemaStore";
import { store } from "../lib/store";

// Save a new version of the sections and fields. Admins only. Every contract read from then on
// (including one read again) is read with it; a contract already read keeps the version it was
// read with until it is read again. Each version is written once to schema/v<n>.json, before it is
// put in force, and never edited.

export const input = z.object({
  sections: z.array(z.any()).max(LIMITS.sections),
  /** The version the admin was looking at; refused if someone saved since. */
  expect_version: z.number().int().min(0),
  note: z.string().max(200).default(""),
});

export default defineFunction<typeof input>(async (ctx) => {
  const { user } = await requireCan(ctx, "admin");
  const current = await currentSchema(ctx);
  if (current.version !== ctx.input.expect_version) {
    ctx.error(409, `Someone saved a new version (${current.version}) since you opened this page. Reload to see it.`);
  }
  const { sections, problems } = normaliseSchema(ctx.input.sections);
  if (problems.length) ctx.error(400, problems.slice(0, 12).join(" ") + (problems.length > 12 ? ` (and ${problems.length - 12} more)` : ""));
  const changes = schemaChanges(current.sections, sections);
  if (!changes.length) ctx.error(400, "Nothing has changed.");
  const record: SchemaRecord = { version: current.version + 1, sections, saved_by: user, saved_at: new Date().toISOString(), note: ctx.input.note.trim(), changes };
  try { await store(ctx).put(schemaPath(record.version), JSON.stringify(record), { contentType: "application/json" }); }
  catch (e: any) { ctx.log.error("Sections and fields version file not written", { error: String(e?.message ?? e) }); ctx.error(503, "The sections could not be saved just now. Nothing changed; try again."); }
  const kv = ctx.kv();
  try { await kv.setItem(SCHEMA_KEY, record); }
  catch (e: any) { ctx.log.error("Sections and fields not saved", { error: String(e?.message ?? e) }); ctx.error(503, "The sections could not be saved just now. Nothing changed; try again."); }
  // Two admins saving at once: KV has no compare-and-set, so read it back and tell the loser.
  const back = (await kv.getItem(SCHEMA_KEY).catch(() => null)) as SchemaRecord | null;
  if (!back || back.saved_at !== record.saved_at || back.saved_by !== record.saved_by) {
    ctx.log.warn("Sections and fields save overtaken", { version: record.version, by: user });
    ctx.error(409, "Someone else saved the sections at the same moment. Reload to see what is in force, then make your change again.");
  }
  try {
    const history = ((await kv.getItem(SCHEMA_HISTORY_KEY)) as SchemaHistoryEntry[] | null) ?? [];
    const { sections: _s, ...entry } = record;
    history.push(entry);
    await kv.setItem(SCHEMA_HISTORY_KEY, history.slice(-200));
  } catch (e: any) { ctx.log.error("Sections history not updated", { version: record.version, error: String(e?.message ?? e) }); }
  ctx.log.info("Sections and fields saved", { version: record.version, by: user, changes });
  return { ok: true, version: record.version, message: `Saved as version ${record.version}. Contracts read from now on use it; read a contract again to apply it there (that uses no OCR pages).` };
});
