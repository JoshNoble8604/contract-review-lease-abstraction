import { defineFunction } from "@trayai/helix-sdk";
import { APP_USERS, requireCan } from "../lib/access";
import { helixRoster } from "../lib/helixRoster";

export const access = APP_USERS;

// Who can use this app and with which Helix role (Access Control on the Helix project), for the
// Approval policy page. Read through the Tray API credential (trayapi). When every workspace
// member may open the app, only people added by name or given a role are listed.
export default defineFunction(async (ctx) => {
  await requireCan(ctx, "view");
  return helixRoster(ctx as any);
});
