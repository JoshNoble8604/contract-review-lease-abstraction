import { describe, expect, it } from "vitest";
import { store } from "../lib/store";
import { fakeFs } from "./fake-fs";

// ctx.fs() and ctx.files() kept apart, to see which one each call reaches.
function world() {
  const fsFiles = new Map<string, Buffer>(), legacy = new Map<string, Buffer>();
  const ctx = {
    fs: () => fakeFs(fsFiles),
    files: () => ({
      get: async (p: string) => { if (!legacy.has(p)) throw new Error("Files platform error: 404 File not found"); return { data: legacy.get(p)! }; },
      delete: async (p: string) => { legacy.delete(p); },
      deleteMany: async (prefix: string) => { for (const k of [...legacy.keys()]) if (k.startsWith(prefix)) legacy.delete(k); return {}; },
    }),
  } as any;
  return { s: store(ctx), fsFiles, legacy };
}

describe("app file store (ctx.fs, falling back to ctx.files)", () => {
  it("writes to the file system only, leaving no temporary file", async () => {
    const { s, fsFiles, legacy } = world();
    await s.put("reviews/a.json", "{}");
    expect([...fsFiles.keys()]).toEqual(["reviews/a.json"]);
    expect(legacy.size).toBe(0);
  });
  it("reads the file system first, then a case stored before the move, else null", async () => {
    const { s, fsFiles, legacy } = world();
    legacy.set("reviews/old.json", Buffer.from("old"));
    legacy.set("reviews/both.json", Buffer.from("stale"));
    fsFiles.set("reviews/both.json", Buffer.from("new"));
    expect((await s.get("reviews/old.json"))!.data.toString()).toBe("old");
    expect((await s.get("reviews/both.json"))!.data.toString()).toBe("new");
    expect(await s.get("reviews/none.json")).toBeNull();
  });
  it("deletes from both, so an old copy cannot come back through the fallback", async () => {
    const { s, fsFiles, legacy } = world();
    legacy.set("reviews/x.json", Buffer.from("old"));
    fsFiles.set("reviews/x.json", Buffer.from("new"));
    await s.delete("reviews/x.json");
    expect(await s.get("reviews/x.json")).toBeNull();
    legacy.set("tests/x/answer.json", Buffer.from("a"));
    fsFiles.set("tests/x/score-1.json", Buffer.from("b"));
    await s.deleteMany("tests/x");
    expect(fsFiles.size + legacy.size).toBe(0);
  });
});

describe("app file store before the file system is mounted", () => {
  it("carries on with ctx.files() when every ctx.fs() call answers FS_NOT_MOUNTED", async () => {
    const legacy = new Map<string, Buffer>();
    const no = () => { throw Object.assign(new Error("not mounted"), { code: "FS_NOT_MOUNTED" }); };
    const s = store({
      fs: () => ({ readFile: async () => no(), writeFile: async () => no(), mkdir: async () => no(), rename: async () => no(), rm: async () => no() }),
      files: () => ({
        get: async (p: string) => { if (!legacy.has(p)) throw new Error("Files platform error: 404 File not found"); return { data: legacy.get(p)! }; },
        put: async (p: string, d: any) => { legacy.set(p, Buffer.from(d)); },
        delete: async (p: string) => { legacy.delete(p); },
        deleteMany: async (prefix: string) => { for (const k of [...legacy.keys()]) if (k.startsWith(prefix)) legacy.delete(k); return {}; },
      }),
    } as any);
    await s.put("reviews/a.json", "{}");
    expect((await s.get("reviews/a.json"))!.data.toString()).toBe("{}");
    await s.delete("reviews/a.json");
    expect(await s.get("reviews/a.json")).toBeNull();
    await s.put("tests/x/answer.json", "a");
    await s.deleteMany("tests/x");
    expect(legacy.size).toBe(0);
  });
});
