import { defineFunction } from "@trayai/helix-sdk";
import { z } from "zod";
import { APP_USERS, requireCan } from "../lib/access";
import { ID_RE, getFile, newId } from "../lib/jobs";
import { store } from "../lib/store";

/** Only people holding one of the app's Helix roles (APP_USERS in lib/access.ts). */
export const access = APP_USERS;

// One slice of a contract PDF. Long contracts (hundreds of pages of scans) are far over what one
// request may carry (the platform refuses bodies much over 1 MB), so the browser sends the file
// in slices of 512 KB and start.post.ts joins them. The first slice gets an upload id and records
// who started the upload; later slices, and the start, must come from the same person.

export const input = z.object({
  upload_id: z.string().regex(ID_RE).optional(),
  index: z.number().int().min(0).max(999),
  chunk_base64: z.string().min(1).max(800_000),
});

export const uploader = (ctx: any) => String(ctx.identity?.user?.id ?? "");

export default defineFunction<typeof input>(async (ctx) => {
  await requireCan(ctx, "review");
  const files = store(ctx);
  const me = uploader(ctx);
  let id = ctx.input.upload_id;
  if (!id) {
    if (ctx.input.index !== 0) ctx.error(400, "An upload starts with its first slice.");
    id = newId(ctx.executionId);
    await files.put(`uploads/${id}/owner`, me, { contentType: "text/plain" });
  } else {
    const owner = await getFile(files, `uploads/${id}/owner`);
    if (!owner) ctx.error(404, "No upload with that id; start the upload again.");
    if (owner!.data.toString("utf8") !== me) ctx.error(403, "That upload was started by someone else.");
  }
  const bytes = Buffer.from(ctx.input.chunk_base64, "base64");
  await files.put(`uploads/${id}/${String(ctx.input.index).padStart(4, "0")}`, bytes, { contentType: "application/octet-stream" });
  return { upload_id: id, index: ctx.input.index, bytes: bytes.length };
});
