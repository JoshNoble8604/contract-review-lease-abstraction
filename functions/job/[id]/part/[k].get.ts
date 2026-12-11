import { defineFunction } from "@trayai/helix-sdk";
import { z } from "zod";
import { APP_USERS, requireCan } from "../../../../lib/access";
import { ID_RE, getFile } from "../../../../lib/jobs";

/** Only people holding one of the app's Helix roles (APP_USERS in lib/access.ts). */
export const access = APP_USERS;

// One part of the contract (at most 20 pages), for the viewer, in slices of 512 KB: a part of
// scanned pages can run past what one response may carry once base64-encoded (the platform
// refuses bodies much over 1 MB). The viewer asks for slice 0, learns how many there are, and
// joins them.
export const input = z.object({
  id: z.string().regex(ID_RE),
  k: z.coerce.number().int().min(1).max(999),
  slice: z.coerce.number().int().min(0).max(999).default(0),
});

const SLICE = 512 * 1024;

export default defineFunction<typeof input>(async (ctx) => {
  await requireCan(ctx, "view");
  const got = await getFile(ctx.files(), `contracts/${ctx.input.id}/part-${String(ctx.input.k).padStart(3, "0")}.pdf`);
  if (!got) ctx.error(404, "No such part.");
  const slices = Math.max(1, Math.ceil(got!.data.length / SLICE));
  if (ctx.input.slice >= slices) ctx.error(404, "No such slice.");
  const start = ctx.input.slice * SLICE;
  return { content_base64: got!.data.subarray(start, start + SLICE).toString("base64"), slice: ctx.input.slice, slices, bytes: got!.data.length };
});
