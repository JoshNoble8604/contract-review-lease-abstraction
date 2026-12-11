import { defineFunction } from "@trayai/helix-sdk";
import { APP_USERS, requireCan } from "../lib/access";
import { can, rolesOf } from "../lib/policy";
import { EMPTY_SETTINGS, FIELD_TYPES, MAX_CUSTOM, MAX_CUSTOM_SECTIONS, SCHEMA_HISTORY_KEY, builtinRows, type SchemaHistoryEntry } from "../lib/schema";
import { currentSchema } from "../lib/schemaStore";

/** Only people holding one of the app's Helix roles (APP_USERS in lib/access.ts). */
export const access = APP_USERS;

// The Fields page: the field settings in force, the built-in fields they change, and every saved
// version. Anyone who may open contracts may see them; only an admin may change them (schema.post.ts).
export default defineFunction(async (ctx) => {
  const { user, policy } = await requireCan(ctx, "view");
  const cur = await currentSchema(ctx);
  const history = ((await ctx.kv().getItem(SCHEMA_HISTORY_KEY).catch(() => null)) as SchemaHistoryEntry[] | null) ?? [];
  return {
    ok: !cur.problem, problem: cur.problem ?? "", version: cur.version, source: cur.version ? "saved" : "none",
    settings: cur.settings ?? EMPTY_SETTINGS, saved_by: cur.saved_by, saved_at: cur.saved_at,
    sections: cur.sections, builtins: builtinRows(), types: FIELD_TYPES, max_custom: MAX_CUSTOM, max_sections: MAX_CUSTOM_SECTIONS,
    history: [...history].reverse(), you: { id: user, can_edit: can(policy, user, "fields", ctx.config, rolesOf(ctx)) },
  };
});
