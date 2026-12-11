import { defineFunction } from "@trayai/helix-sdk";
import { z } from "zod";
import { APP_USERS, requireCan } from "../../../lib/access";
import { ID_RE, STORE_BUSY, StoreBusy, readFile } from "../../../lib/jobs";
import { store } from "../../../lib/store";

/** Only people holding one of the app's Helix roles (APP_USERS in lib/access.ts). */
export const access = APP_USERS;

// The page words of a review (every word with its box, for outlining and picking values), in
// slices of about 400 KB: a long record's words would not fit in one response. Slice 0 says how
// many slices there are.
export const input = z.object({ id: z.string().regex(ID_RE), slice: z.coerce.number().int().min(0).max(999).default(0) });

const BUDGET = 400 * 1024;

export default defineFunction<typeof input>(async (ctx) => {
  await requireCan(ctx, "view");
  // Asked for only once the contract's review has loaded, so the file is there: a read that
  // fails is "try again" (503), not "no review".
  let got: { data: Buffer } | null = null;
  try { got = await readFile(store(ctx), `reviews/${ctx.input.id}.json`, { expected: true }); }
  catch (e) {
    if (!(e instanceof StoreBusy)) throw e;
    ctx.log.warn("Page words not read in time", { id: ctx.input.id, error: e.message });
    ctx.error(503, STORE_BUSY);
  }
  const pages: Array<{ n: number; w: unknown[] }> = JSON.parse(got!.data.toString("utf8")).words?.pages ?? [];
  const slices: Array<typeof pages> = [[]];
  let size = 0;
  for (const p of pages) {
    const n = JSON.stringify(p).length;
    if (size + n > BUDGET && slices[slices.length - 1].length) { slices.push([]); size = 0; }
    slices[slices.length - 1].push(p);
    size += n;
  }
  if (ctx.input.slice >= slices.length) ctx.error(404, "No such slice.");
  return { v: 1, pages: slices[ctx.input.slice], slice: ctx.input.slice, slices: slices.length };
});
