import { defineFunction } from "@trayai/helix-sdk";
import { requireCan } from "../lib/access";
import { can } from "../lib/policy";
import { BUILT_IN, SCHEMA_HISTORY_KEY, type SchemaHistoryEntry } from "../lib/schema";
import { currentSchema } from "../lib/schemaStore";

// The sections and fields in force (Admin controls › Sections and fields), the built-in list to
// start again from, and every saved version. Anyone who may open contracts may see them; only an
// admin may change them (schema.post.ts).
export default defineFunction(async (ctx) => {
  const { user, policy } = await requireCan(ctx, "view");
  const cur = await currentSchema(ctx);
  const history = ((await ctx.kv().getItem(SCHEMA_HISTORY_KEY).catch(() => null)) as SchemaHistoryEntry[] | null) ?? [];
  return { ...cur, built_in: BUILT_IN.sections, history: [...history].reverse(), can_edit: can(policy, user, "admin", ctx.config) };
});
