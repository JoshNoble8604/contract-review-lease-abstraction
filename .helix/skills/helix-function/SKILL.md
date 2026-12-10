# Helix — Functions & Routing

## File-System Routing

Every `.ts` file in `functions/` becomes a route. File path = URL. File suffix = HTTP method.

### Method Suffixes

| Suffix | HTTP Method |
|--------|-------------|
| `.get.ts` | GET |
| `.post.ts` | POST |
| `.put.ts` | PUT |
| `.patch.ts` | PATCH |
| `.delete.ts` | DELETE |
| `.ts` (no suffix) | ALL (catch-all) |

### Dynamic Routes

`[paramName]` in file/folder names = dynamic URL segments. Merged into `ctx.input`.

### Routing Examples

| File Path | Method | URL |
|-----------|--------|-----|
| `functions/health.get.ts` | GET | `/health` |
| `functions/api/v1/users.get.ts` | GET | `/api/v1/users` |
| `functions/api/v1/users.post.ts` | POST | `/api/v1/users` |
| `functions/api/v1/users/[userId]/index.get.ts` | GET | `/api/v1/users/:userId` |
| `functions/api/v1/users/[userId].put.ts` | PUT | `/api/v1/users/:userId` |
| `functions/api/v1/users/[userId].delete.ts` | DELETE | `/api/v1/users/:userId` |
| `functions/webhooks/stripe.post.ts` | POST | `/webhooks/stripe` |
| `functions/webhooks/stripe.ts` | ALL | `/webhooks/stripe` |

### Special Directories (Underscore Prefix)

| Path | Purpose | Routable |
|------|---------|----------|
| `_shared/` | Importable utilities | No |
| `_scheduled/` | Special namespace: scheduled (cron) functions only — `defineSchedule`, never `defineFunction`; see below | No |
| `_queues/` | Reserved for queue consumer handlers — full platform only, not implemented yet | No |
| `_middleware.ts` | Reserved name for pre-route middleware — full platform only, not implemented yet | No |

### Route Priority

Static segments > dynamic segments > static files. Undefined methods return **405** automatically.

---

## `defineFunction`

### Minimal

```typescript
// functions/health.get.ts → GET /health
import { defineFunction } from '@trayai/helix-sdk';

export default defineFunction(async (ctx) => {
  return { status: 'ok', timestamp: Date.now() };
});
```

### With Input Validation

```typescript
// functions/api/v1/users.post.ts → POST /api/v1/users
import { z } from 'zod';
import { defineFunction } from '@trayai/helix-sdk';

// Named export — runtime validates BEFORE handler runs (400 on failure)
export const input = z.object({
  name:  z.string().min(1),
  email: z.string().email(),
  role:  z.enum(['admin', 'member', 'viewer']).default('member'),
});

// Generic infers ctx.input type from schema
export default defineFunction<typeof input>(async (ctx) => {
  // ctx.input is typed: { name: string, email: string, role: 'admin' | 'member' | 'viewer' }
  ctx.log.info('Creating user', { email: ctx.input.email });
  ctx.status(201);
  return { id: 'usr_123', ...ctx.input };
});
```

### Dynamic Route with Path Params

```typescript
// functions/api/v1/users/[userId].get.ts → GET /api/v1/users/:userId
import { z } from 'zod';
import { defineFunction } from '@trayai/helix-sdk';

export const input = z.object({
  userId: z.string().uuid(),           // ← from [userId] path param
});

export default defineFunction<typeof input>(async (ctx) => {
  const { userId } = ctx.input;
  const user = await ctx.http.authed('notion')
    .get(`https://api.notion.com/v1/pages/${userId}`)
    .json();
  return user;
});
```

---

## Input Validation

Runtime merges three sources before Zod validation:

```
Path params   →  { userId: "abc-123" }
Query params  →  { page: "2", limit: "10" }
Request body  →  { name: "Alice", email: "alice@example.com" }
                  ─────────────────────────────────────────
Merged input  →  { userId: "abc-123", page: "2", limit: "10", name: "Alice", ... }
```

Zod validates merged object — **400** on failure, handler never runs. `ctx.input` is fully typed from schema.

**Coercion**: Query params arrive as strings. Use `z.coerce.number()` for numeric query params.

---

## `defineFunction` Signatures

Two signatures are supported:

```typescript
// Legacy positional — input schema only
export default defineFunction<typeof input>(handler, inputSchema);

// Options bag (preferred) — input + output validation
export default defineFunction<typeof input, typeof output>(handler, { input: inputSchema, output: outputSchema });
```

The options bag supports output validation:

```typescript
import { z } from 'zod';
import { defineFunction } from '@trayai/helix-sdk';

export const input = z.object({ id: z.string() });
export const output = z.object({ name: z.string(), email: z.string() });

export default defineFunction<typeof input, typeof output>(async (ctx) => {
  return { name: 'Alice', email: 'alice@example.com' };
}, { input, output });
```

If the handler return value fails output validation, the SDK returns **500** with an error log (never exposes field details to the client).

---

## `defineSchedule` (scheduled / cron functions)

`functions/_scheduled/` is a special namespace: every module file in it is a schedule definition and must default-export `defineSchedule`. Never place normal HTTP functions (`defineFunction`, method-suffixed files) there — they will not route, and the deploy build expects a schedule definition. Schedules run on a cron schedule instead of an HTTP route:

```typescript
// functions/_scheduled/daily-report.ts
import { defineSchedule } from '@trayai/helix-sdk';

export default defineSchedule({
  cron: '0 6 * * *',           // 5-field standard cron (minute hour day-of-month month day-of-week)
  timezone: 'Europe/London',   // IANA timezone name; defaults to UTC
  concurrent: true,            // allow overlapping runs instead of skipping; defaults to false
  handler: async (ctx) => {
    const result = await ctx.http.authed('slack').post('https://slack.com/api/chat.postMessage', {
      body: { channel: 'C123', text: 'Daily report ready' },
    });
    ctx.log.info('Daily report run', {
      ok: result.body.ok,
      scheduledAt: ctx.trigger.scheduledAt,
      firedAt: ctx.trigger.firedAt,
    });
  },
});
```

Rules and behavior:

- **cron**: 5-field standard expressions only. An expression that constrains **both** day-of-month and day-of-week is rejected at build time — leave one of them `*`.
- **timezone**: IANA names only (`"Europe/London"`, `"America/New_York"`). Offset forms (`"+05:00"`) are rejected. Omit for UTC.
- **Handler context** (`ScheduleContext`): the core surface — `ctx.http`, `ctx.http.authed()`, `ctx.kv()`, `ctx.files()`, `ctx.log`, `ctx.config`, `ctx.state`, `ctx.executionId`, `ctx.deploymentId`, `ctx.traceId` — plus `ctx.trigger`:
  - `ctx.trigger.type` — always `'schedule'`
  - `ctx.trigger.scheduledAt` — when the cron said it should fire (`Date`)
  - `ctx.trigger.firedAt` — when it actually executed (`Date`)
  - `ctx.trigger.isManual` — `true` for manually triggered runs
- **No request, no user**: `ctx.input`, `ctx.method`, `ctx.path`, `ctx.headers`, `ctx.status()`, `ctx.error()`, `ctx.request`, `ctx.identity` do not exist on a schedule context.
- **Return nothing** — there is no response. Throwing fails the run.
- **Deployed only**: schedules fire on the deployed platform. `helix dev` does not fire them locally; `helix deploy` registers them from the files present at deploy time.
- **Concurrency**: a fire is skipped by default when the previous run for that schedule is still in flight — set `concurrent: true` in the config to allow overlapping runs instead, and make handlers safe to run concurrently if you do.
- **Helpers**: `_`-prefixed files/directories below `_scheduled/` (e.g. `_scheduled/_lib/`) are not treated as schedules.
- `getContext()` works inside schedule handlers; shared code can detect a scheduled run with `if (ctx.trigger)`.

### Schedule Limits

Schedules run in the same deployed runtime as HTTP functions and share its execution limits:

| Limit | Value |
|---|---|
| Handler time limit | 180 seconds — a run still going at the limit is killed and counts as failed |
| Memory | Managed by the platform; not configurable |
| Highest frequency | Once per minute (5-field cron has minute granularity) |

- **Delivery is at-least-once**: a failed run — thrown error, timed-out handler, or infrastructure failure — is retried once roughly five minutes later, then dropped. Write handlers to be **idempotent**: a retry re-runs the whole handler with the same `ctx.trigger.scheduledAt`, so guard side effects that must happen at most once (e.g. key the work on `scheduledAt` in `ctx.kv()`).
- **Firing precision**: fires are scheduled for the exact cron minute, but execution can start late under load or on a cold start. When lateness matters, compare `ctx.trigger.scheduledAt` (intended) with `ctx.trigger.firedAt` (actual).
- **Long work doesn't fit**: anything that can't reliably finish inside 180 seconds needs to be split across runs (persist progress in `ctx.kv()` and continue on the next fire) rather than done in one handler.

---

## `ctx.callFunctionAsync` (async function calls)

Queues a fire-and-forget call to another route in the same project, which runs as a brand-new,
independent execution. Use this to kick off work without making the caller wait for it (e.g. an
enrichment step a webhook shouldn't block on) or to hand off to a fresh execution instead of
running everything in one long-lived handler.

```typescript
// functions/leads/webhook.post.ts → POST /leads/webhook
import { defineFunction } from '@trayai/helix-sdk';

export default defineFunction(async (ctx) => {
  await ctx.callFunctionAsync('leads/enrich', { leadId: ctx.input.leadId });
  return { received: true }; // returns immediately; enrichment runs separately
});
```

The target is an ordinary route — no special export or file location required:

```typescript
// functions/leads/enrich.post.ts → POST /leads/enrich
import { defineFunction } from '@trayai/helix-sdk';

export default defineFunction(async (ctx) => {
  ctx.log.info('Enriching lead', { leadId: ctx.input.leadId, calledBy: ctx.parentExecutionId });
  // ...
});
```

Rules and behavior:

- **Fire-and-forget only**: `callFunctionAsync(functionPath, input?)` resolves once the call is
  *accepted*, not once the target runs. There is no way to get the target's result, status, or
  execution id back — treat this as "start work elsewhere," not as a function call with a return
  value.
- **The target is any `defineFunction` route** in the same project (including the caller's own
  route) — it reads `ctx.input` from the `input` argument, exactly like a normal request body.
- **`ctx.parentExecutionId`** on the target's context is the calling execution's id, or `null` if
  the current execution wasn't started this way.
- **Chaining is capped at two hops**: a normal (HTTP or scheduled) execution can call once; the
  execution it starts can call once more; a third hop is refused. Design for at most one re-chain.
- **The target must accept `POST`** — the call always dispatches as a `POST` request, regardless
  of the caller's own method. A route that only has a `.get.ts` (or similarly method-restricted)
  handler cannot be a target.
- **Delivery is at-least-once, with no idempotency key**: a transient failure can cause the target
  to run again for the same call. Write target handlers to be safe to run more than once for the
  same input — same idempotency concern as scheduled functions.
- **A mistyped target path can fail silently.** The path isn't validated against your project's
  real routes when the call is made. If it matches nothing and your project has no catch-all
  route, the call is dropped without an error the caller ever sees. If your project *does* have a
  catch-all route, a typo'd path is silently absorbed by it instead. Double-check the target path.
- **Deployed semantics differ from `helix dev`**: locally there is no separate execution — the
  call fires directly at the target route on the same dev server and returns immediately. A
  target crash or unreachable dev server never fails the caller either way, but
  `ctx.parentExecutionId` is always `null` in dev (there's no real calling execution to report).

| Limit | Value |
|---|---|
| Max `functionPath` length | 1024 characters |
| Chain depth | 2 hops |
| Delivery | At-least-once — write target handlers idempotently |
| Target HTTP method | Must accept `POST` |

---

## Response Patterns

| Pattern | Status | Use |
|---------|--------|-----|
| `return { ... }` | 200 | Default JSON |
| `ctx.status(201); return { ... }` | 201 | Created |
| `return null` or `return undefined` | 204 | No content (auto) |
| `return new Response(body, init)` | passthrough | Raw Response — SDK returns as-is |
| `throw ctx.error(400, 'Bad request')` | 400 | Client error |
| `throw ctx.error(404, 'Not found')` | 404 | Not found |

### Error Response Bodies

`ctx.error(code, message)` throws and produces:
```json
{ "error": "Not found", "statusCode": 404 }
```

Input validation failure (400) produces:
```json
{ "error": "Input validation failed", "statusCode": 400, "fields": ["email", "name"] }
```

---

## Shared Code

`_shared/` directories are not routable — purely importable.

```typescript
// functions/_shared/notion.ts
import { getContext } from '@trayai/helix-sdk';

export async function queryNotion(endpoint: string): Promise<unknown> {
  const { http } = getContext();  // AsyncLocalStorage — works without ctx parameter
  return http.authed('notion')
    .get(`https://api.notion.com/v1/${endpoint}`)
    .json();
}
```

`getContext()` retrieves current execution's `ctx` via AsyncLocalStorage. Use in shared code that can't receive `ctx` as parameter.

**Warning**: `getContext()` throws if called outside a `defineFunction` handler (e.g., at module top-level or in code not invoked from a request). It only works inside handler execution and any async code called from it.

**Testing shared code**: Use `runWithContext` from `@trayai/helix-sdk/testing` to provide a mock context:

```typescript
import { runWithContext } from '@trayai/helix-sdk/testing';
import { queryNotion } from '../_shared/notion.js';

const result = await runWithContext({ /* mock ctx fields */ }, () => queryNotion('pages'));
```

## Middleware (full platform, not implemented yet)

`_middleware.ts` is a **reserved name** — excluded from routing today like any other `_`-prefixed
path, but nothing executes it as middleware yet. The intended pattern, once built, is
`(ctx, next)` at any directory level, nesting root → nested → handler:

```typescript
// functions/api/v1/_middleware.ts — NOT YET FUNCTIONAL, do not rely on this running
export default async (ctx, next) => {
  const apiKey = ctx.headers['x-api-key'];
  if (!apiKey) throw ctx.error(401, 'API key required');

  ctx.state.apiKey = apiKey;
  await next();
};
```

Don't create one expecting it to run. For cross-cutting checks today, call a `_shared/` helper
explicitly from each handler instead.

---

## Complete Examples

### POST with Validation + Authenticated HTTP

```typescript
// functions/api/v1/pages.post.ts → POST /api/v1/pages
import { z } from 'zod';
import { defineFunction } from '@trayai/helix-sdk';

export const input = z.object({
  title: z.string().min(1),
  parentId: z.string(),
});

export default defineFunction<typeof input>(async (ctx) => {
  const page = await ctx.http.authed('notion')
    .post('https://api.notion.com/v1/pages', {
      json: {
        parent: { page_id: ctx.input.parentId },
        properties: {
          title: { title: [{ text: { content: ctx.input.title } }] },
        },
      },
    }).json();

  ctx.log.info('Created Notion page', { pageId: page.id });
  ctx.status(201);
  return page;
});
```

### GET with Query Params + Coercion

```typescript
// functions/api/v1/search.get.ts → GET /api/v1/search?q=term&limit=10
import { z } from 'zod';
import { defineFunction } from '@trayai/helix-sdk';

export const input = z.object({
  q: z.string().min(1),
  limit: z.coerce.number().default(10),
});

export default defineFunction<typeof input>(async (ctx) => {
  const results = await ctx.http.authed('notion')
    .post('https://api.notion.com/v1/search', {
      json: {
        query: ctx.input.q,
        page_size: ctx.input.limit,
      },
    }).json();
  return results;
});
```

### Webhook Handler

```typescript
// functions/webhooks/stripe.post.ts → POST /webhooks/stripe
import { z } from 'zod';
import { defineFunction } from '@trayai/helix-sdk';

export const input = z.object({
  type: z.string(),
  data: z.object({ object: z.record(z.unknown()) }),
});

export default defineFunction<typeof input>(async (ctx) => {
  ctx.log.info('Stripe webhook received', { type: ctx.input.type });

  switch (ctx.input.type) {
    case 'payment_intent.succeeded':
      ctx.log.info('Payment succeeded', { data: ctx.input.data.object });
      break;
    case 'payment_intent.failed':
      ctx.log.warn('Payment failed', { data: ctx.input.data.object });
      break;
  }

  return { received: true };
});
```

---

## Common Mistakes

| Mistake | Fix |
|---------|-----|
| `users.ts` for GET-only endpoint | `.ts` = catch-all. Use `users.get.ts` |
| Missing method suffix | Same — accidental catch-all. Always use `.get.ts`, `.post.ts`, etc. |
| `export default async (event) => ...` | Bypasses SDK. Use `defineFunction(async (ctx) => ...)` |
| `import { ctx } from '...'` | `ctx` is per-request, not importable. Use handler param or `getContext()` |
| `userId.get.ts` for dynamic route | Square brackets required: `[userId].get.ts` |
| `export const input` without `z.object` | Must be Zod schema: `z.object({...})` |
| Path param not in Zod schema | Dynamic segment must be field in `input` schema |
| Query params without coercion | Strings by default. Use `z.coerce.number()` for numbers |
| `ctx` in shared code | Use `getContext()` from SDK in `_shared/` code |
| HTTP handler in `_shared/` | Underscore prefix = not routable. Move to non-underscore path |
| Hardcoded credentials | Never. Use `ctx.http.authed('alias')` for all authenticated requests |
| Awaiting a result from `ctx.callFunctionAsync` | It resolves to `void` once queued. Fire-and-forget only — no return value ever arrives |
| GET-only route as a `callFunctionAsync` target | The call always POSTs. Add a `.post.ts` (or unsuffixed) handler to the target |
| Chaining `callFunctionAsync` more than once | Only 2 hops are allowed; a third call is refused |
