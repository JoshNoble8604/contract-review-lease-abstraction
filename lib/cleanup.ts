import { jobKey } from "./jobs";

// Uploads that never became a contract: slices sent but /start never called (a closed tab), or a
// /start that was killed part-way (a file too large for memory) and left its parts behind.
// Upload ids begin with the time they were made (newId), so age is read from the name.

export const STALE_UPLOAD_MS = 24 * 60 * 60_000;

/** The time an id was made, from its YYYYMMDDHHMMSS prefix; NaN when it has none. */
export function idTime(id: string): number {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})-/.exec(id);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : NaN;
}

export const staleUploads = (ids: string[], now = Date.now()) =>
  ids.filter((id) => { const t = idTime(id); return !isNaN(t) && now - t > STALE_UPLOAD_MS; });

type Ctx = { kv(): { getItem(k: string): Promise<unknown> }; files(): { deleteMany(p: string): Promise<unknown> }; log: { info(m: string, d?: object): void } };
type AppStore = { names(dir: string): Promise<string[]>; deleteMany(p: string): Promise<void> };

/** Delete stale uploads, and any parts a killed start left for one that has no job record. */
export async function cleanUploads(ctx: Ctx, app: AppStore, now = Date.now()): Promise<number> {
  const stale = staleUploads(await app.names("uploads"), now).slice(0, 50);
  for (const id of stale) {
    await app.deleteMany(`uploads/${id}`);
    if (!(await ctx.kv().getItem(jobKey(id)))) await ctx.files().deleteMany(`contracts/${id}`).catch(() => undefined);
  }
  if (stale.length) ctx.log.info("Stale uploads removed", { count: stale.length });
  return stale.length;
}
