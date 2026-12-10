// A stand-in for ctx.fs() over the same in-memory map the tests use for ctx.files(), so a test can
// seed or inspect a file by path whichever store wrote it. Missing files raise ENOENT like Node.
export function fakeFs(files: Map<string, Buffer>) {
  const missing = (p: string) => Object.assign(new Error(`ENOENT: no such file or directory, open '${p}'`), { code: "ENOENT" });
  return {
    root: "/project",
    resolve: (...s: string[]) => ["/project", ...s].join("/"),
    readFile: async (p: string) => { if (!files.has(p)) throw missing(p); return files.get(p)!; },
    writeFile: async (p: string, d: any) => { files.set(p, Buffer.from(d)); },
    mkdir: async () => undefined,
    rename: async (a: string, b: string) => { if (!files.has(a)) throw missing(a); files.set(b, files.get(a)!); files.delete(a); },
    readdir: async (d: string) => {
      const names = new Set<string>();
      for (const k of files.keys()) if (k.startsWith(d + "/")) names.add(k.slice(d.length + 1).split("/")[0]);
      if (!names.size) throw missing(d);
      return [...names];
    },
    rm: async (p: string) => { for (const k of [...files.keys()]) if (k === p || k.startsWith(p + "/")) files.delete(k); },
  } as any;
}
