// The store lives under functions/ so the platform sees its ctx.fs() call and mounts the file
// system: a call only in lib/ was not enough (2026-12-08).
export * from "../functions/_shared/store";
