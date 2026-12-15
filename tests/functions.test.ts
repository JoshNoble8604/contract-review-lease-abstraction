import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeFs } from "./fake-fs";

// The app's functions, run against an in-memory platform: the SDK's wrappers are replaced by the
// raw handlers, and ctx is a fake with KV, files, config, identity and CON-API. These check what
// the server enforces (who may do what) and what it does when a store or Tray fails.

vi.mock("@trayai/helix-sdk", () => ({ defineFunction: (h: any) => h, defineSchedule: (c: any) => c }));

const { default: jobsGet } = await import("../functions/jobs.get");
const { default: meGet } = await import("../functions/me.get");
const { default: policyGet } = await import("../functions/policy.get");
const { default: policyPost } = await import("../functions/policy.post");
const { default: decidePost } = await import("../functions/decide.post");
const { default: deletePost } = await import("../functions/job/[id]/delete.post");
const { default: retryPost } = await import("../functions/job/[id]/retry.post");
const { default: collect } = await import("../functions/_scheduled/collect");
const { default: membersGet } = await import("../functions/members.get");
const { default: prefsGet } = await import("../functions/prefs.get");
const { default: prefsPost } = await import("../functions/prefs.post");
const { default: jobGet } = await import("../functions/job/[id].get");
const { default: wordsGet } = await import("../functions/job/[id]/words.get");
const { default: rejectionsGet } = await import("../functions/rejections.get");
const { default: resolvePost } = await import("../functions/rejection/resolve.post");
const { default: draftPost } = await import("../functions/rejection/draft.post");
const { readFile, StoreBusy } = await import("../lib/jobs");
const { default: abstractGet } = await import("../functions/job/[id]/abstract.get");

class HttpError extends Error { constructor(public status: number, message: string) { super(message); } }

type World = {
  kv: Map<string, unknown>; files: Map<string, Buffer>; calls: any[]; logs: Array<[string, string, any]>;
  failKv?: "get" | "set" | "policySet"; failTray?: boolean;
  /** Who holds which Helix role, as Tray's API answers; undefined = no trayapi authentication. */
  roster?: Record<string, string[]>;
};
let world: World;

const ADMIN = "boss-1"; // named in the project settings
/** The Helix roles each test person holds (Access Control on the Helix project). */
const ROLES: Record<string, string[]> = { ann: ["admin"], abe: ["approver"], amy: ["approver"], rae: ["reviewer"], fae: ["fields_editor"] };
function ctx(user: string, input: any = {}): any {
  const w = world;
  return {
    input, executionId: "exec-0000000001", identity: user ? { user: { id: user, name: user, roles: ROLES[user] ?? [] } } : null,
    config: { admins: ADMIN, contractsApiUrl: "https://example.test/fin", helixProjectId: "00000000-0000-4000-8000-0000000000aa", workspaceId: "ws" },
    log: { info: (m: string, d?: any) => w.logs.push(["info", m, d]), warn: (m: string, d?: any) => w.logs.push(["warn", m, d]),
      error: (m: string, d?: any) => w.logs.push(["error", m, d]), debug: () => {} },
    error: (status: number, message: string) => { throw new HttpError(status, message); },
    status: () => {},
    kv: () => ({
      getItem: async (k: string) => { if (w.failKv === "get") throw new Error("kv down"); return structuredClone(w.kv.get(k) ?? null); },
      setItem: async (k: string, v: unknown) => {
        if (w.failKv === "set" || (w.failKv === "policySet" && k === "policy")) throw new Error("kv down");
        w.kv.set(k, structuredClone(v));
      },
      removeItem: async (k: string) => { w.kv.delete(k); },
    }),
    fs: () => fakeFs(w.files),
    files: () => ({
      get: async (p: string) => { if (!w.files.has(p)) throw new Error("Files platform error: 404"); return { data: w.files.get(p)! }; },
      put: async (p: string, d: any) => { w.files.set(p, Buffer.from(d)); },
      delete: async (p: string) => { w.files.delete(p); },
      deleteMany: async (prefix: string) => { [...w.files.keys()].filter((k) => k.startsWith(prefix)).forEach((k) => w.files.delete(k)); return {}; },
      getDownloadUrl: async (p: string) => ({ url: `https://files.test/${p}` }),
    }),
    http: {
      authed: (alias: string) => alias === "trayapi" ? (() => {
        if (!w.roster) throw new Error("Unknown authentication alias trayapi");
        return {
          get: async (u: string) => u.endsWith("/role-assignments")
            ? { status: 200, body: { assignments: Object.entries(w.roster!).flatMap(([id, roles]) => roles.map((roleId) => ({ user: { id, name: id.toUpperCase() }, roleId }))) } }
            : { status: 200, body: { mode: { allWorkspaceMembers: true }, entries: [] } },
        };
      })() : ({ post: async (_url: string, opts: any) => {
        w.calls.push(opts.body);
        if (w.failTray) return { status: 502, body: { message: "Tray is down" } };
        if (opts.body.action === "contract_rejected") return { status: 200, body: { ok: true, subject: "Signed copy of the lease", body: "Dear landlord, please send the signed copy.", to_hint: "Landlord" } };
        return { status: 200, body: { ok: true, message: "Forgotten", record: { pending: true } } };
      } }),
      get: () => ({ text: async () => "" }),
    },
  };
}
async function call(fn: any, c: any): Promise<{ status: number; body?: any; message?: string }> {
  try { return { status: 200, body: await fn(c) }; }
  catch (e: any) { if (e instanceof HttpError) return { status: e.status, message: e.message }; throw e; }
}
const policy = (p: any, version = 1) => ({ version, policy: { admins: ["ann"], approvers: ["abe"], reviewers: ["rae"], second_person: false, retention_days: 0, names: {}, ...p },
  saved_by: "ann", saved_at: "2026-12-01T00:00:00Z", note: "", changes: [] });

const ID = "20261201000000-abcdef0123";
const section = {
  id: "parties", section: "parties", label: "Document and parties", repeat: false, pages: [1], source: "sorted", note: "", status: "ready",
  rows: [{ document_type: { value: "Amendment", quote: "FIRST AMENDMENT TO LEASE", page: 1, ok: true, why: "" } }],
  checks: [{ key: "fields", ok: true, label: "", detail: "" }],
};
function readyCase(extra: any = {}) {
  world.kv.set(`job:${ID}`, { id: ID, file_name: "Lease.pdf", created_at: "2026-12-01T00:00:00Z", created_by: "rae", page_count: 2,
    parts: [{ index: 1, first_page: 1, page_count: 2 }], status: "ready", message: "", finished_at: "2026-12-01T00:01:00Z", sections: 1, held: 1, ...extra });
  world.kv.set("jobs", [ID]);
  world.files.set(`reviews/${ID}.json`, Buffer.from(JSON.stringify({ sections: [section], doc_type: "Amendment", flags: [{ page: 2, reason: "?" }], page_index: [] })));
  world.files.set(`contracts/${ID}/part-001.pdf`, Buffer.from("%PDF"));
}

beforeEach(() => { world = { kv: new Map(), files: new Map(), calls: [], logs: [] }; });

describe("who may see contracts", () => {
  it("people holding a Helix role, and the settings admins; nobody without a role; nobody signed out", async () => {
    expect((await call(jobsGet, ctx("stranger"))).status).toBe(403);
    expect((await call(jobsGet, ctx(ADMIN))).status).toBe(200);
    expect((await call(jobsGet, ctx("rae"))).status).toBe(200);
    expect((await call(jobsGet, ctx("fae"))).status).toBe(200);
    expect((await call(jobsGet, ctx(""))).status).toBe(403);
    world.kv.set("policy", policy({}));
    expect((await call(jobsGet, ctx("stranger"))).status).toBe(403);
    expect((await call(jobsGet, ctx("rae"))).status).toBe(200);
    const me = (await call(meGet, ctx("stranger"))).body;
    expect([me.can.view, me.roles]).toEqual([false, []]);
    expect((await call(meGet, ctx("abe"))).body).toMatchObject({ roles: ["approver"], role: "approver", can: { approve: true, delete: false, fields: false } });
  });

  it("every contract route carries the platform's role rule; /me and /health do not", async () => {
    const { readdirSync, statSync } = await import("node:fs");
    const { join } = await import("node:path");
    const root = join(__dirname, "../functions");
    const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? (f.startsWith("_") ? [] : walk(p)) : [p]; });
    for (const f of walk(root).filter((p) => p.endsWith(".ts"))) {
      const mod: any = await import(f);
      const open = /\/(me|health)\.get\.ts$/.test(f);
      expect(mod.access, f).toEqual(open ? undefined : { allowRoles: ["reviewer", "approver", "fields_editor", "admin"] });
    }
  });

  it("a store that cannot be read is 'try again' (503), not a lockout or an open door", async () => {
    world.failKv = "get";
    const r = await call(jobsGet, ctx("rae"));
    expect(r.status).toBe(503);
    expect(r.message).toMatch(/try again/i);
    expect((await call(meGet, ctx("rae"))).status).toBe(503);
  });

  it("a corrupted record locks everyone but the settings admins", async () => {
    world.kv.set("policy", { version: 3, policy: { second_person: "maybe" } });
    expect((await call(jobsGet, ctx("ann"))).status).toBe(403);
    expect((await call(jobsGet, ctx(ADMIN))).status).toBe(200);
    const me = (await call(meGet, ctx("ann"))).body;
    expect(me.policy_ok).toBe(false);
    expect(me.can.view).toBe(false);
  });
});

describe("saving the approval policy", () => {
  const body = (p: any = {}, expect_version = 0) => ({ policy: { second_person: true, retention_days: 0, names: {}, ...p }, expect_version, note: "first" });

  it("only admins save; a version is kept with what changed", async () => {
    expect((await call(policyPost, ctx("rae", body()))).status).toBe(403);
    expect((await call(policyPost, ctx("abe", body()))).status).toBe(403);
    const r = await call(policyPost, ctx(ADMIN, body()));
    expect(r.status).toBe(200);
    expect((world.kv.get("policy") as any).version).toBe(1);
    expect(world.files.has("policy/v1.json")).toBe(true);
    expect((world.kv.get("policy_history") as any[])[0].changes).toContain("a second person must approve");
    const seen = (await call(policyGet, ctx("ann"))).body;
    expect(seen.history).toHaveLength(1);
    expect(seen.you.can_edit).toBe(true);
  });

  it("refuses a stale page and a save that changes nothing", async () => {
    await call(policyPost, ctx(ADMIN, body()));
    expect((await call(policyPost, ctx("ann", body({}, 0)))).status).toBe(409);
    expect((await call(policyPost, ctx("ann", body({}, 1)))).message).toMatch(/Nothing has changed/);
    expect((await call(policyPost, ctx("ann", body({ second_person: false }, 1)))).status).toBe(200);
  });

  it("a rejection reason goes only to someone holding Approver or Admin in Helix, named from Helix", async () => {
    world.roster = { ann: ["admin"], abe: ["approver"], rae: ["reviewer"] };
    const r = await call(policyPost, ctx("ann", body({ reject_owners: { unsigned: "abe", wrong_property: "rae", read_wrong: "ann" } })));
    expect(r.status).toBe(200);
    const saved = (world.kv.get("policy") as any).policy;
    expect(saved.reject_owners).toEqual({ unsigned: "abe", read_wrong: "ann" });
    expect(saved.names).toEqual({ abe: "ABE", ann: "ANN" });
  });

  it("a failed write changes nothing and says so; a failed history copy does not undo the save", async () => {
    world.failKv = "policySet";
    expect((await call(policyPost, ctx(ADMIN, body()))).status).toBe(503);
    expect(world.kv.has("policy")).toBe(false);
    world.failKv = undefined;
    world.files.set = (() => { throw new Error("files down"); }) as any;
    expect((await call(policyPost, ctx(ADMIN, body()))).status).toBe(200);
    expect(world.logs.some(([lvl, m]) => lvl === "error" && /version file/.test(m))).toBe(true);
  });

  it("a reviewer reads the policy and where roles are given, not its history", async () => {
    world.kv.set("policy", policy({}));
    const v = (await call(policyGet, ctx("rae"))).body;
    expect(v.history).toEqual([]);
    expect(v.you).toMatchObject({ id: "rae", roles: ["reviewer"], role: "reviewer", can_edit: false });
    expect(v.console_url).toContain("/access-control");
    expect(v.roles_note).toMatch(/Access Control/);
  });

  it("a policy saved before roles moved to Helix still reads; its old role lists are ignored", async () => {
    world.kv.set("policy", policy({ admins: ["rae"], approvers: [], reviewers: "*" }));
    expect((await call(jobsGet, ctx("stranger"))).status).toBe(403);
    expect((await call(policyPost, ctx("rae", body({}, 1)))).status).toBe(403);
    expect((world.kv.get("policy") as any).version).toBe(1);
    const v = (await call(policyGet, ctx("ann"))).body;
    expect(v.policy).toEqual({ second_person: false, retention_days: 0, names: {} });
  });
});

describe("deciding a contract", () => {
  it("reviewers correct; approvers approve; nothing is approved while items are open", async () => {
    world.kv.set("policy", policy({}));
    readyCase();
    expect((await call(decidePost, ctx("rae", { id: ID, sections: {}, pages: {}, decision: "approve", note: "", expect: 0 }))).status).toBe(403);
    expect((await call(decidePost, ctx("abe", { id: ID, sections: {}, pages: {}, decision: "approve", note: "", expect: 0 }))).status).toBe(409);
    expect((await call(decidePost, ctx("rae", { id: ID, sections: {}, pages: { "2": "checked" }, decision: "save", note: "", expect: 0 }))).status).toBe(200);
    const r = await call(decidePost, ctx("abe", { id: ID, sections: {}, pages: {}, decision: "approve", note: "", expect: 1 }));
    expect(r.status).toBe(200);
    expect(r.body.job.decided).toBe("approved");
    expect(r.body.job.decided_at).toBeTruthy();
    expect((await call(decidePost, ctx("rae", { id: ID, sections: {}, pages: {}, decision: "reopen", note: "", expect: 2 }))).status).toBe(403);
  });

  it("second person: whoever corrected cannot approve", async () => {
    world.kv.set("policy", policy({ second_person: true }));
    readyCase();
    expect((await call(decidePost, ctx("abe", { id: ID, sections: {}, pages: { "2": "checked" }, decision: "approve", note: "", expect: 0 }))).message).toMatch(/second person/);
    await call(decidePost, ctx("abe", { id: ID, sections: {}, pages: { "2": "checked" }, decision: "save", note: "", expect: 0 }));
    expect((await call(decidePost, ctx("abe", { id: ID, sections: {}, pages: {}, decision: "approve", note: "", expect: 1 }))).message).toMatch(/second person/);
    expect((await call(decidePost, ctx("ann", { id: ID, sections: {}, pages: {}, decision: "approve", note: "", expect: 1 }))).status).toBe(200);
  });

  it("reading a rejected file again is an approver's call", async () => {
    world.kv.set("policy", policy({}));
    readyCase({ decided: "rejected" });
    expect((await call(retryPost, ctx("rae", { id: ID }))).status).toBe(403);
  });
});

describe("an approved contract's JSON", () => {
  const approve = async () => {
    await call(decidePost, ctx("rae", { id: ID, sections: {}, pages: { "2": "checked" }, decision: "save", note: "", expect: 0 }));
    return call(decidePost, ctx("abe", { id: ID, sections: {}, pages: {}, decision: "approve", note: "", expect: 1 }));
  };
  it("is saved on approval with every field, fetched by anyone with a role, and taken away on reopen", async () => {
    world.kv.set("policy", policy({}));
    readyCase();
    expect((await call(abstractGet, ctx("rae", { id: ID }))).status).toBe(409);
    expect((await approve()).status).toBe(200);
    const r = await call(abstractGet, ctx("rae", { id: ID }));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ format: "contract-review/contract", version: 1,
      contract: { id: ID, file_name: "Lease.pdf" }, decision: { status: "approved", by: "abe" } });
    expect(r.body.data.parties.document_type).toBe("Amendment");
    expect(r.body.fields.find((f: any) => f.key === "document_type")).toMatchObject({ section: "parties", row: null, value: "Amendment", page: 1 });
    expect((await call(decidePost, ctx("abe", { id: ID, sections: {}, pages: {}, decision: "reopen", note: "", expect: 2 }))).status).toBe(200);
    expect(world.files.has(`abstracts/${ID}.json`)).toBe(false);
    expect((await call(abstractGet, ctx("rae", { id: ID }))).status).toBe(409);
  });
  it("an approval whose JSON cannot be written is not saved", async () => {
    world.kv.set("policy", policy({}));
    readyCase();
    await call(decidePost, ctx("rae", { id: ID, sections: {}, pages: { "2": "checked" }, decision: "save", note: "", expect: 0 }));
    const put = world.files.set.bind(world.files);
    world.files.set = ((k: string, v: Buffer) => { if (k.startsWith("abstracts/")) throw new Error("store down"); return put(k, v); }) as any;
    const r = await call(decidePost, ctx("abe", { id: ID, sections: {}, pages: {}, decision: "approve", note: "", expect: 1 }));
    world.files.set = put as any;
    expect(r.status).toBe(503);
    expect((world.kv.get(`job:${ID}`) as any).decided).toBeFalsy();
  });
  it("a contract approved before JSON was kept says how to make one", async () => {
    world.kv.set("policy", policy({}));
    readyCase({ decided: "approved" });
    expect((await call(abstractGet, ctx("rae", { id: ID }))).message).toMatch(/Reopen and approve/);
  });
});

describe("deleting a contract", () => {
  it("admins only; everything goes, Tray is told; a Tray failure is logged, not fatal", async () => {
    world.kv.set("policy", policy({}));
    readyCase();
    expect((await call(deletePost, ctx("abe", { id: ID, confirm: true }))).status).toBe(403);
    world.failTray = true;
    expect((await call(deletePost, ctx("ann", { id: ID, confirm: true }))).status).toBe(200);
    expect([...world.files.keys()].filter((k) => k.includes(ID))).toEqual([]);
    expect(world.kv.has(`job:${ID}`)).toBe(false);
    expect(world.kv.get("jobs")).toEqual([]);
    expect(world.calls.at(-1)).toMatchObject({ action: "contract_forget", job_ids: [ID] });
    expect(world.logs.some(([, m]) => /not forgotten/.test(m))).toBe(true);
  });
});

describe("the every-minute job", () => {
  it("a contract that fails to collect does not stop the others", async () => {
    world.kv.set("jobs", ["a-000001", "b-000002"]);
    world.kv.set("job:a-000001", { id: "a-000001", status: "processing", parts: [], created_at: new Date().toISOString(), started_at: new Date().toISOString() });
    world.kv.set("job:b-000002", { id: "b-000002", status: "processing", parts: [], created_at: new Date().toISOString(), started_at: new Date().toISOString() });
    let n = 0;
    const c = ctx("");
    const files = c.files();
    c.files = () => ({ ...files, get: async (p: string) => { if (n++ === 0) throw new Error("boom"); return files.get(p); } });
    await collect.handler(c);
    expect(world.logs.some(([lvl, m]) => lvl === "error" && /not collected/.test(m))).toBe(true);
    expect((world.kv.get("job:b-000002") as any).checked_at).toBeTruthy();
  });

  it("retention: deletes decided files past the period, dates undated decisions from now, ignores the rest", async () => {
    world.kv.set("policy", policy({ retention_days: 30 }));
    const old = new Date(Date.now() - 40 * 86_400_000).toISOString();
    const recent = new Date(Date.now() - 5 * 86_400_000).toISOString();
    const base = { status: "ready", parts: [], created_at: old, finished_at: old };
    world.kv.set("jobs", ["due-0001", "new-0002", "open-0003", "undated-04"]);
    world.kv.set("job:due-0001", { ...base, id: "due-0001", decided: "approved", decided_at: old });
    world.kv.set("job:new-0002", { ...base, id: "new-0002", decided: "rejected", decided_at: recent });
    world.kv.set("job:open-0003", { ...base, id: "open-0003" });
    world.kv.set("job:undated-04", { ...base, id: "undated-04", decided: "approved" });
    await collect.handler(ctx(""));
    expect(world.kv.has("job:due-0001")).toBe(false);
    expect(world.kv.has("job:new-0002")).toBe(true);
    expect(world.kv.has("job:open-0003")).toBe(true);
    expect((world.kv.get("job:undated-04") as any).decided_at).toBeTruthy();
    // Checked at most hourly.
    world.kv.set("job:new-0002", { ...base, id: "new-0002", decided: "rejected", decided_at: old });
    await collect.handler(ctx(""));
    expect(world.kv.has("job:new-0002")).toBe(true);
  });

  it("retention deletes nothing when the controls are broken", async () => {
    world.kv.set("policy", { version: 2, policy: { second_person: "maybe", retention_days: 1 } });
    const old = new Date(Date.now() - 40 * 86_400_000).toISOString();
    world.kv.set("jobs", ["due-0001"]);
    world.kv.set("job:due-0001", { id: "due-0001", status: "ready", parts: [], created_at: old, decided: "approved", decided_at: old });
    await collect.handler(ctx(""));
    expect(world.kv.has("job:due-0001")).toBe(true);
  });
});

describe("who holds which role", () => {
  it("without the trayapi authentication: says so rather than failing", async () => {
    const r = (await call(membersGet, ctx("rae"))).body;
    expect(r.ok).toBe(false);
    expect(r.members).toEqual([]);
  });

  it("lists everyone holding a role, with their roles, from Helix", async () => {
    world.roster = { ann: ["admin"], abe: ["approver", "fields_editor"] };
    const r = (await call(membersGet, ctx("rae"))).body;
    expect(r.ok).toBe(true);
    expect(r.members).toEqual([{ id: "ann", name: "ANN", roles: ["admin"] }, { id: "abe", name: "ABE", roles: ["approver", "fields_editor"] }]);
    expect((await call(membersGet, ctx("stranger"))).status).toBe(403);
  });
});

describe("a person's preferences", () => {
  it("the tour setting is kept per person, and only known keys", async () => {
    expect((await call(prefsGet, ctx("rae"))).body).toEqual({ ok: true, prefs: {} });
    expect((await call(prefsPost, ctx("rae", { tour: "off" }))).body.prefs).toEqual({ tour: "off" });
    expect((await call(prefsGet, ctx("rae"))).body.prefs).toEqual({ tour: "off" });
    expect((await call(prefsGet, ctx("abe"))).body.prefs).toEqual({});
  });
});

describe("a store timeout on one contract", () => {
  beforeEach(() => { world.kv.set("policy", policy({})); });
  it("leaves the queue and the every-minute job working for the rest", async () => {
    world.kv.set("jobs", ["slow-0001", "fine-0002"]);
    world.kv.set("job:fine-0002", { id: "fine-0002", status: "ready", parts: [], created_at: "2026-12-01T00:00:00Z" });
    const c = ctx("rae");
    const kv = c.kv();
    c.kv = () => ({ ...kv, getItem: async (k: string) => { if (k === "job:slow-0001") throw new Error("Request timed out"); return kv.getItem(k); } });
    const r = await call(jobsGet, c);
    expect(r.status).toBe(200);
    expect(r.body.jobs.map((j: any) => j.id)).toEqual(["fine-0002"]);
    expect(r.body.unread).toBe(1);
    await expect(collect.handler(c)).resolves.toBeUndefined();
  });
});

describe("a slow file store", () => {
  beforeEach(() => { world.kv.set("policy", policy({})); });
  /** The app store answers "not found" for the first `misses` reads of `path`: ctx.fs() misses
   *  it, and so does the old ctx.files() store it falls back to. */
  function flaky(c: any, path: string, misses: number) {
    const pfs = c.fs(), files = c.files();
    let n = 0;
    c.fs = () => ({ ...pfs, readFile: async (p: string, ...rest: any[]) => {
      if (p === path && n++ < misses) throw Object.assign(new Error(`ENOENT: ${p}`), { code: "ENOENT" });
      return pfs.readFile(p, ...rest);
    } });
    c.files = () => ({ ...files, get: async (p: string) => {
      if (p === path) throw new Error("Files platform error: 404 File not found");
      return files.get(p);
    } });
    return () => n;
  }

  it("a review that is slow to appear is tried again, not shown as an empty contract", async () => {
    readyCase();
    const c = ctx("rae", { id: ID });
    const reads = flaky(c, `reviews/${ID}.json`, 2);
    const r = await call(jobGet, c);
    expect(r.status).toBe(200);
    expect(r.body.review.sections).toHaveLength(1);
    expect(reads()).toBe(3);
  });

  it("a review that cannot be read is 'try again' (503), never review: null", async () => {
    readyCase();
    const c = ctx("rae", { id: ID });
    flaky(c, `reviews/${ID}.json`, 99);
    const r = await call(jobGet, c);
    expect(r.status).toBe(503);
    expect(r.message).toMatch(/try again/i);
    const w = await call(wordsGet, Object.assign(ctx("rae", { id: ID, slice: 0 }), { fs: c.fs, files: c.files }));
    expect(w.status).toBe(503);
  });

  it("saved decisions are never taken as empty; a contract nobody has saved opens at once", async () => {
    readyCase();
    const fresh = ctx("rae", { id: ID });
    const freshReads = flaky(fresh, `decisions/${ID}.json`, 99);
    const r0 = await call(jobGet, fresh);
    expect(r0.status).toBe(200);
    expect(r0.body.decisions.history).toEqual([]);
    expect(freshReads()).toBe(1);

    const saved = await call(decidePost, ctx("rae", { id: ID, decision: "save", sections: { parties: { confirmed: true } }, pages: {}, expect: 0 }));
    expect(saved.status).toBe(200);
    expect((world.kv.get(`job:${ID}`) as any).saves).toBe(1);

    const c = ctx("rae", { id: ID });
    flaky(c, `decisions/${ID}.json`, 99);
    expect((await call(jobGet, c)).status).toBe(503);
    const d = ctx("rae", { id: ID, decision: "save", sections: {}, pages: {}, expect: 1 });
    d.fs = c.fs;
    d.files = c.files;
    const r = await call(decidePost, d);
    expect(r.status).toBe(503);
    expect(r.message).toMatch(/not saved/i);
  });

  it("a read that hangs gives up and tries again", async () => {
    let n = 0;
    const files = { get: (p: string) => (n++ === 0 ? new Promise<never>(() => {}) : Promise.resolve({ data: Buffer.from(p) })) };
    const got = await readFile(files, "reviews/x.json", { expected: true, timeoutMs: 20, waitMs: 1 });
    expect(got!.data.toString()).toBe("reviews/x.json");
    const stuck = { get: () => new Promise<never>(() => {}) };
    await expect(readFile(stuck, "reviews/x.json", { expected: false, timeoutMs: 20, waitMs: 1 })).rejects.toBeInstanceOf(StoreBusy);
  });
});

describe("checking a read, the fields page and the audit log", async () => {
  const { default: checkPost } = await import("../functions/check.post");
  const { default: checksGet } = await import("../functions/checks.get");
  const { default: schemaPost } = await import("../functions/schema.post");
  const { default: schemaGet } = await import("../functions/schema.get");
  const { default: eventsGet } = await import("../functions/events.get");
  beforeEach(() => { world.kv.set("policy", policy({})); });
  const events = () => [...world.files.keys()].filter((k) => k.startsWith("events/")).map((k) => JSON.parse(world.files.get(k)!.toString()));

  it("a check records labels against the read and changes nothing on the contract", async () => {
    readyCase();
    const r = await call(checkPost, ctx("rae", { id: ID, sections: { parties: { values: { "0.document_type": "Lease" } } } }));
    expect(r.status).toBe(200);
    expect(r.body.check).toMatchObject({ fields: 1, right: 0, wrong: ["parties.document_type"] });
    expect(world.files.has(`decisions/${ID}.json`)).toBe(false);
    expect((world.kv.get(`job:${ID}`) as any).decided).toBeUndefined();
    const list = await call(checksGet, ctx("rae"));
    expect(list.body.checks).toHaveLength(1);
    expect(events().some((e) => e.action === "check" && e.by === "rae")).toBe(true);
  });

  it("an unchanged check scores the read right", async () => {
    readyCase();
    const r = await call(checkPost, ctx("rae", { id: ID, sections: {} }));
    expect(r.body.check).toMatchObject({ fields: 1, right: 1, wrong: [] });
  });

  it("only reviewers check; a refusal is in the audit log", async () => {
    readyCase();
    expect((await call(checkPost, ctx("stranger", { id: ID, sections: {} }))).status).toBe(403);
    expect(events().some((e) => e.action === "refused" && e.by === "stranger" && e.ok === false)).toBe(true);
  });

  it("fields: built-in fields keep their rules; only fields editors and admins save; a field a rule needs cannot be hidden", async () => {
    const hide = await call(schemaPost, ctx("ann", { settings: { fields: { "term.expiration_date": { hidden: true } }, custom: [], sections: [] }, expect_version: 0, note: "" }));
    expect(hide.status).toBe(400);
    expect(hide.message).toMatch(/cannot be hidden/);
    expect((await call(schemaPost, ctx("rae", { settings: { fields: {}, custom: [], sections: [] }, expect_version: 0, note: "" }))).status).toBe(403);
    expect((await call(schemaPost, ctx("abe", { settings: { fields: {}, custom: [], sections: [] }, expect_version: 0, note: "" }))).status).toBe(403);
    expect((await call(schemaGet, ctx("fae"))).body.you.can_edit).toBe(true);
    const ok = await call(schemaPost, ctx("fae", { settings: {
      fields: { "term.commencement_date": { label: "Start", guide: "Often in the Schedule" } },
      sections: [{ label: "Permitted use", about: "states what the premises may be used for" }],
      custom: [{ label: "Use", section: "permitted_use", type: "clause", required: false, guide: "" }],
    }, expect_version: 0, note: "first" }));
    expect(ok.status).toBe(200);
    const v = (await call(schemaGet, ctx("rae"))).body;
    expect(v.version).toBe(1);
    expect(v.settings.custom[0]).toMatchObject({ key: "use", section: "permitted_use" });
    const term = v.sections.find((s: any) => s.id === "term");
    const start = term.fields.find((f: any) => f.key === "commencement_date");
    expect(start.label).toBe("Start");
    expect(start.hint).toMatch(/Often in the Schedule/);
    expect(term.fields.find((f: any) => f.key === "expiration_date").derived).toBeTruthy();
    expect(v.sections.at(-1)).toMatchObject({ id: "permitted_use", fields: [{ key: "use", kind: "clause" }] });
    expect(events().some((e) => e.action === "fields.save" && e.ok)).toBe(true);
    expect(events().some((e) => e.action === "fields.save" && !e.ok)).toBe(true);
  });

  it("saved fields that fail their check: every new contract is held, and the page says so", async () => {
    world.kv.set("schema:current", { version: 3, settings: { fields: { "nope.x": { label: "?" } }, custom: [], sections: [] }, sections: [], saved_by: "ann", saved_at: "x", note: "", changes: [] });
    const v = (await call(schemaGet, ctx("rae"))).body;
    expect(v.ok).toBe(false);
    expect(v.problem).toMatch(/no built-in field/);
    expect(v.version).toBe(3);
    // An admin repairs it by saving, even with nothing changed.
    const fix = await call(schemaPost, ctx("ann", { settings: { fields: {}, custom: [], sections: [] }, expect_version: 3, note: "" }));
    expect(fix.status).toBe(200);
    expect((await call(schemaGet, ctx("rae"))).body.ok).toBe(true);
  });

  it("the audit log is for admins, newest first, and hangs together", async () => {
    readyCase();
    await call(checkPost, ctx("rae", { id: ID, sections: {} }));
    await call(decidePost, ctx("rae", { id: ID, decision: "save", sections: { parties: { confirmed: true } }, pages: {}, expect: 0 }));
    expect((await call(eventsGet, ctx("rae", { days: 30 }))).status).toBe(403);
    const r = await call(eventsGet, ctx("ann", { days: 30 }));
    expect(r.status).toBe(200);
    expect(r.body.events.map((e: any) => e.action)).toEqual(expect.arrayContaining(["check", "decide.save"]));
    expect(r.body.chain.ok).toBe(true);
    // Alter one: the chain says so.
    const k = [...world.files.keys()].find((x) => x.startsWith("events/"))!;
    const e = JSON.parse(world.files.get(k)!.toString()); e.detail = "changed"; world.files.set(k, Buffer.from(JSON.stringify(e)));
    expect((await call(eventsGet, ctx("ann", { days: 30 }))).body.chain.ok).toBe(false);
  });

  it("a save keeps what reviewers corrected on the job, for Metrics", async () => {
    readyCase();
    await call(decidePost, ctx("rae", { id: ID, decision: "save", sections: { parties: { values: { "0.document_type": "Lease" } } }, pages: {}, expect: 0 }));
    expect((world.kv.get(`job:${ID}`) as any).stats).toMatchObject({ fields: 1, corrected: 1, corrected_keys: ["parties.document_type"] });
  });
});

describe("rejecting a contract", () => {
  const reject = (user: string, extra: any = {}) => call(decidePost, ctx(user, { id: ID, sections: {}, pages: {}, decision: "reject", note: "Unsigned draft, no dates.", reason: "unsigned", expect: 0, ...extra }));

  it("needs a reason and a note that says something", async () => {
    world.kv.set("policy", policy({}));
    readyCase();
    expect((await reject("abe", { reason: undefined })).message).toMatch(/Choose why/);
    expect((await reject("abe", { note: "bad" })).message).toMatch(/at least 10/);
    expect((await reject("rae")).status).toBe(403);
    expect(world.kv.get("rejections")).toBeUndefined();
  });

  it("is logged, goes to the person named for the reason, and shows in the queue", async () => {
    world.kv.set("policy", policy({ reject_owners: { unsigned: "abe" } }));
    readyCase();
    const r = await reject("ann");
    expect(r.status).toBe(200);
    const log = world.kv.get("rejections") as any[];
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ job_id: ID, code: "unsigned", owner: "abe", status: "open", by: "ann", note: "Unsigned draft, no dates." });
    expect(world.files.has(`rejections/${log[0].id}.json`)).toBe(true);
    expect((world.kv.get(`job:${ID}`) as any).rejection).toMatchObject({ code: "unsigned", status: "open", owner: "abe" });
    const listed = await call(rejectionsGet, ctx("abe"));
    expect(listed.body.rejections[0].you_resolve).toBe(true);
    expect((await call(rejectionsGet, ctx("rae"))).body.rejections[0].you_resolve).toBe(false);
  });

  it("only its handler or an admin resolves it, with what was done", async () => {
    world.kv.set("policy", policy({ approvers: ["abe", "amy"], reject_owners: { unsigned: "abe" } }));
    readyCase();
    await reject("ann");
    const id = (world.kv.get("rejections") as any[])[0].id;
    expect((await call(resolvePost, ctx("amy", { id, resolution: "Signed copy uploaded." }))).status).toBe(403);
    expect((await call(resolvePost, ctx("abe", { id, resolution: "done" }))).message).toMatch(/at least 10/);
    expect((await call(resolvePost, ctx("abe", { id, resolution: "Signed copy received and uploaded." }))).status).toBe(200);
    expect((world.kv.get("rejections") as any[])[0]).toMatchObject({ status: "resolved", resolved_by: "abe" });
    expect((world.kv.get(`job:${ID}`) as any).rejection.status).toBe("resolved");
    expect((await call(resolvePost, ctx("ann", { id, resolution: "Signed copy received and uploaded." }))).status).toBe(409);
  });

  it("with no one named, any approver handles it; an admin's reason only an admin", async () => {
    world.kv.set("policy", policy({}));
    readyCase();
    await reject("ann", { reason: "read_wrong", note: "Rent periods read from the wrong schedule." });
    const id = (world.kv.get("rejections") as any[])[0].id;
    expect((await call(resolvePost, ctx("abe", { id, resolution: "Logged for the reading fix." }))).status).toBe(403);
    expect((await call(resolvePost, ctx("ann", { id, resolution: "Logged for the reading fix." }))).status).toBe(200);
  });

  it("reopening withdraws the open rejection", async () => {
    world.kv.set("policy", policy({}));
    readyCase();
    await reject("ann");
    expect((await call(decidePost, ctx("ann", { id: ID, sections: {}, pages: {}, decision: "reopen", note: "", expect: 1 }))).status).toBe(200);
    expect((world.kv.get("rejections") as any[])[0].status).toBe("withdrawn");
    expect((world.kv.get(`job:${ID}`) as any).rejection.status).toBe("withdrawn");
  });

  it("the agent's draft is asked of Tray and kept on the rejection; a failure is kept too", async () => {
    world.kv.set("policy", policy({}));
    readyCase();
    await reject("ann");
    const id = (world.kv.get("rejections") as any[])[0].id;
    const r = await call(draftPost, ctx("abe", { id }));
    expect(r.body.ok).toBe(true);
    expect(world.calls.at(-1)).toMatchObject({ action: "contract_rejected", reason: "unsigned", task: "request_executed_copy", note: "Unsigned draft, no dates." });
    expect((world.kv.get("rejections") as any[])[0].agent).toMatchObject({ status: "drafted", subject: "Signed copy of the lease" });
    world.failTray = true;
    const f = await call(draftPost, ctx("abe", { id }));
    expect(f.body.ok).toBe(false);
    expect((world.kv.get("rejections") as any[])[0].agent.status).toBe("failed");
  });

  it("an owner who is no longer an approver or admin is dropped when the policy is saved", async () => {
    const { normalise } = await import("../lib/policy");
    const p = normalise({ second_person: false, retention_days: 0, names: {}, reject_owners: { unsigned: "rae", read_wrong: "ann" } }, new Set(["ann"]));
    expect(p.reject_owners).toEqual({ read_wrong: "ann" });
  });
});

describe("the rejection log as CSV", () => {
  it("quotes cells that could run as a formula", async () => {
    const { rejectionsCsv } = await import("../lib/rejections");
    const csv = rejectionsCsv([{ id: "x", job_id: "j", file_name: "=HYPERLINK(1)", code: "read_wrong", note: "a, b", by: "u", at: "t", owner: "", owner_role: "admin", status: "open" }]);
    expect(csv).toContain("'=HYPERLINK(1)");
    expect(csv).toContain('"a, b"');
    expect(csv.split("\n")[1]).toContain(",yes,");
  });
});
