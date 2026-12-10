import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import type { FileSystemClient, ProjectFileSystem } from "@trayai/helix-sdk";
import { getFile } from "../../lib/jobs";

/** The app's own files (reviews, decisions, test cases, policy versions, assistant sessions, upload
 *  chunks), kept in the project's file system, ctx.fs().
 *
 *  Same shape as the part of ctx.files() the app used, so a call site only swaps ctx.files() for
 *  store(ctx). Reads fall back to ctx.files() for cases stored before the move, so they keep
 *  opening; deletes clear both, so a deleted file cannot come back through that fallback.
 *
 *  The record PDFs (contracts/…) stay in ctx.files(): the pipeline is handed a download link to each
 *  part, and the file system has no links. */
export interface Store {
  get(path: string): Promise<{ data: Buffer } | null>;
  put(path: string, data: string | Buffer | Uint8Array, opts?: { contentType?: string }): Promise<void>;
  delete(path: string): Promise<void>;
  deleteMany(prefix: string): Promise<void>;
  /** Names in a folder of the file system ([] when it is not mounted or the folder is not there). */
  names(dir: string): Promise<string[]>;
}

/** The file system is not there to use: on the first deploy that adds ctx.fs() the platform switches it
 *  on but does not mount it until the next deploy (seen 2026-12-08), and every call answers
 *  FS_NOT_MOUNTED. Until then the store carries on with ctx.files(), as before the move. */
const unmounted = (e: any) => e?.code === "FS_NOT_MOUNTED" || e?.code === "FS_NOT_AVAILABLE";

export function store(ctx: { fs(): ProjectFileSystem; files(): FileSystemClient }): Store {
  const legacy = ctx.files();
  let fs: ProjectFileSystem | null;
  try { fs = ctx.fs(); } catch (e: any) { if (!unmounted(e)) throw e; fs = null; }
  return {
    async get(path) {
      if (fs) {
        try {
          return { data: await fs.readFile(path) };
        } catch (e: any) {
          if (unmounted(e)) fs = null;
          else if (e?.code !== "ENOENT") throw e;
        }
      }
      return getFile(legacy, path);
    },
    // written under a temporary name and renamed, so a reader at the same moment never sees half a file
    async put(path, data, opts) {
      if (fs) {
        try {
          await fs.mkdir(dirname(path), { recursive: true });
          const tmp = `${path}.${randomUUID()}.tmp`;
          await fs.writeFile(tmp, data);
          await fs.rename(tmp, path);
          return;
        } catch (e: any) {
          if (!unmounted(e)) throw e;
          fs = null;
        }
      }
      await legacy.put(path, data as any, opts);
    },
    async delete(path) {
      if (fs) await fs.rm(path, { force: true }).catch((e: any) => { if (!unmounted(e)) throw e; fs = null; });
      await legacy.delete(path).catch(() => undefined);
    },
    async deleteMany(prefix) {
      if (fs) await fs.rm(prefix, { recursive: true, force: true }).catch((e: any) => { if (!unmounted(e)) throw e; fs = null; });
      await legacy.deleteMany(prefix).catch(() => undefined);
    },
    async names(dir) {
      if (!fs) return [];
      try { return ((await fs.readdir(dir)) as unknown[]).map(String); }
      catch (e: any) { if (unmounted(e)) fs = null; return []; }
    },
  };
}
