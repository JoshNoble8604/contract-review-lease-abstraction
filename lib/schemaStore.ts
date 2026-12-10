import { BUILT_IN, SCHEMA_KEY, readRecord, recordProblem, schemaPath, type SchemaRecord } from "./schema";
import { store } from "./store";

// Reading the sections in force, and the version a contract was read with. A version is never
// edited, so one read is kept for the life of the function.

const seen = new Map<number, SchemaRecord>();

/** The version in force: the last one an admin saved, or the built-in list. A saved record that
 *  cannot be read or no longer passes its check is logged and the built-in list is used. */
export async function currentSchema(ctx: any): Promise<SchemaRecord> {
  let raw: unknown = null;
  try { raw = await ctx.kv().getItem(SCHEMA_KEY); }
  catch (e: any) { ctx.log.error("Sections and fields could not be read", { error: String(e?.message ?? e) }); throw e; }
  if (raw == null) return BUILT_IN;
  const rec = readRecord(raw);
  if (!rec) {
    // Fail closed: contracts are still read (with the built-in list), but every section is held for a
    // person until an admin saves the fields again. The saved version number is kept so they can.
    const problem = recordProblem(raw) || "the saved fields could not be read";
    ctx.log.error("Saved fields fail their check; every new contract is held for review", { problem });
    return { ...BUILT_IN, version: Number((raw as any)?.version) || 0, problem };
  }
  seen.set(rec.version, rec);
  return rec;
}

/** The version a contract was read with (0 or none: the built-in list). A version whose file is
 *  missing falls back to the one in force, so a contract can always be shown. */
export async function schemaVersion(ctx: any, version: number | undefined): Promise<SchemaRecord> {
  if (!version) return BUILT_IN;
  const hit = seen.get(version);
  if (hit) return hit;
  try {
    const f = await store(ctx).get(schemaPath(version));
    const rec = f ? readRecord(JSON.parse(f.data.toString("utf8"))) : null;
    if (rec) { seen.set(version, rec); return rec; }
  } catch (e: any) { ctx.log.warn("Sections and fields version not read", { version, error: String(e?.message ?? e) }); }
  const cur = await currentSchema(ctx);
  if (cur.version === version) return cur;
  ctx.log.warn("Sections and fields version missing; showing the one in force", { version, in_force: cur.version });
  return cur;
}
