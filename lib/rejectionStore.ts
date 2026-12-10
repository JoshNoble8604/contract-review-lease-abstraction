import { MAX_KEPT, REJECTIONS_KEY, type Rejection } from "./rejections";

type KV = { getItem: (k: string) => Promise<unknown>; setItem: (k: string, v: unknown) => Promise<void> };

/** The log, newest first. */
export async function readRejections(kv: KV): Promise<Rejection[]> {
  const v = await kv.getItem(REJECTIONS_KEY).catch(() => null);
  return Array.isArray(v) ? (v as Rejection[]) : [];
}

/**
 * Change one rejection in the log (or add it), keeping the newest MAX_KEPT. KV has no
 * compare-and-set: the change is read back, and made once more if another write landed at the
 * same moment. Each rejection's own file (rejections/<id>.json) is the record either way.
 */
export async function putRejection(kv: KV, r: Rejection): Promise<void> {
  for (let i = 0; i < 2; i++) {
    const list = (await readRejections(kv)).filter((x) => x.id !== r.id);
    list.unshift(r);
    list.sort((a, b) => b.at.localeCompare(a.at));
    await kv.setItem(REJECTIONS_KEY, list.slice(0, MAX_KEPT));
    const back = (await readRejections(kv)).find((x) => x.id === r.id);
    if (back && JSON.stringify(back) === JSON.stringify(r)) return;
  }
}

export const rejectionPath = (id: string) => `rejections/${id}.json`;
