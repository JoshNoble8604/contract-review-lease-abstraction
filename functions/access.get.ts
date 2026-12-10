import { defineFunction } from "@trayai/helix-sdk";
import { requireCan } from "../lib/access";
import { readAccess } from "../lib/appAccess";

// Who can open the app (Helix app access), for Admin controls. Admins only.
export default defineFunction(async (ctx) => {
  await requireCan(ctx, "admin");
  return readAccess(ctx);
});
