import { defineFunction } from "@trayai/helix-sdk";
import { APP_USERS, requireCan } from "../lib/access";

/** Only people holding one of the app's Helix roles (APP_USERS in lib/access.ts). */
export const access = APP_USERS;

// Whether the project's file system (ctx.fs()) is mounted, for admins. The call here, in a
// function's own file, is also what has the platform mount it (2026-12-08: a call reached only
// through helpers left it unmounted).
export default defineFunction(async (ctx) => {
  await requireCan(ctx, "admin");
  try {
    const fs = ctx.fs();
    await fs.readdir(".");
    return { mounted: true };
  } catch (e: any) {
    return { mounted: false, code: e?.code ?? null };
  }
});
