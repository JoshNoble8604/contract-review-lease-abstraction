# Helix — Debugging & Troubleshooting

**Status**: Available in POC

## Purpose

Guides debugging techniques for Helix projects. Covers common error patterns,
structured logging, log inspection, endpoint testing, and troubleshooting strategies.

## When to Use

- A function is returning unexpected errors
- Routes are not matching as expected
- Need to inspect logs or execution traces — locally (`helix dev` terminal) or on the platform (`helix logs`)
- Something works in `helix dev` but fails after `helix deploy`
- Testing endpoints locally
- Diagnosing authentication or connection issues
- Asked "why isn't this working?"

## Common Error Patterns

### Function Not Found (404)

**Symptom**: Request returns 404 even though the file exists.

**Causes**:
1. Wrong file location — file must be inside `functions/` directory
2. Missing method suffix — `users.ts` handles ALL methods, `users.get.ts` handles GET only
3. Underscore prefix — any `_`-prefixed file or directory (e.g. `_shared/`, `_scheduled/`, `_queues/`, `_middleware.ts`) is not routable
4. Case mismatch — file system routing is case-sensitive on Linux

**Fix**: `helix dev` prints the full route table on startup — check the file location, method suffix, and underscore prefix against it.

### Wrong HTTP Method (405)

**Symptom**: Request returns 405 Method Not Allowed.

**Cause**: The route exists but not for the requested method. For example, only `users.get.ts`
exists but a POST request was sent.

**Fix**: Create the missing method file (e.g., `users.post.ts`) or use a catch-all handler (`.ts`).

### Input Validation Failed (400)

**Symptom**: Request returns 400 with Zod validation errors.

**Causes**:
1. Request body doesn't match the `export const input` schema
2. Path params not included in the input schema (e.g., `[userId]` in filename but no `userId` in Zod schema)
3. Query params arriving as strings — use `z.coerce.number()` for numeric params

**Fix**: Check the Zod schema matches what the client sends. Path params, query params, and body are merged.

### Auth Proxy Error (502)

**Symptom**: `ctx.http.authed('alias')` returns 502 or connection error.

**Causes**:
1. Auth alias not in `helix.config.ts` — throws immediately with available aliases listed
2. Credential record expired or invalid — check Tray dashboard
3. Target API is down

**Fix**: Check alias exists in `helix.config.ts`, verify credentials in Tray dashboard.

**Isolate it with `tray_call_credential_broker`**: call the broker directly with
the same alias and a minimal request — no dev server needed. A
`{ "kind": "upstream", ... }` result means the credential is good and the
problem is in your handler; a `{ "kind": "brokerError", ... }` result points at
the credential, login, or request itself. See the helix-auth skill.

### Type Errors

**Symptom**: TypeScript compilation errors in function files.

**Causes**:
1. Missing `@trayai/helix-sdk` import
2. Incorrect generic on `defineFunction` — must match `typeof input` exactly

## Structured Logging

```typescript
import { defineFunction } from '@trayai/helix-sdk';

export default defineFunction(async (ctx) => {
  ctx.log.info('Processing request', { path: ctx.path, method: ctx.method });
  ctx.log.debug('Input received', { input: ctx.input });
  ctx.log.warn('Deprecated endpoint called', { endpoint: ctx.path });
  ctx.log.error('Operation failed', { error: err.message, stack: err.stack });

  // Structured fields are searchable in the Tray dashboard
  return { ok: true };
});
```

Log levels: `debug`, `info`, `warn`, `error`. In local dev, logs print to terminal with color.

## Log Inspection

Two places, depending on where the code ran:

- **Local (`helix dev`)** — `ctx.log` output prints to the terminal running `helix dev`; each
  line is tagged with the `executionId` so you can correlate a request across log lines. There
  is no command to read these; look at the terminal (or ask the user to paste it).
- **Deployed (the platform)** — `helix logs` reads the deployed project's executions. Each
  execution is one invocation of a function. Find the one you care about, then open it:

```bash
helix logs --errors --since 1h              # failed executions in the last hour
helix logs --search "POST /api/reports"     # every call to one route (last 7 days by default)
helix logs --search <traceId>               # a request you have a trace id for
helix logs get <executionId>                # the full picture: request, operations, ctx.log lines, error
helix logs get <executionId> --json         # the same as JSON, when you need to inspect payloads
```

`helix logs get` shows the operation tree: the inbound request, outbound API calls (with the
auth alias used), database and credential operations, every `ctx.log` line with its structured
fields, and the error with a short stack preview. `--search` matches the route, status, actor,
trace ID and error text of an execution — not the text of individual log lines, so to find a log
message, narrow by route/time/`--errors` and read the execution. Paging: `--limit <n>` and the
`--cursor` printed under a page. Needs `projectId` and `workspaceId` in the config file (deploy
first); `--config <path>` targets another environment's project.

Platform logs never reach the terminal and `helix dev` output never reaches the platform — pick
the one that matches where the request ran.

## Testing Endpoints

### With curl

```bash
# GET request
curl http://localhost:3000/api/v1/users

# POST with JSON body
curl -X POST http://localhost:3000/api/v1/users \
  -H "Content-Type: application/json" \
  -d '{"name": "Alice", "email": "alice@example.com"}'

# PUT with path param
curl -X PUT http://localhost:3000/api/v1/users/abc-123 \
  -H "Content-Type: application/json" \
  -d '{"name": "Alice Updated"}'

# DELETE
curl -X DELETE http://localhost:3000/api/v1/users/abc-123
```

### With MCP Tools

If Claude Code or another agent is connected via MCP (`helix mcp`):

```
tray_test_endpoint: POST /api/v1/users with body { name: "Alice", email: "alice@example.com" }
  → hits the running dev server (start it with `helix dev` first)

tray_call_credential_broker: POST https://api.notion.com/v1/pages with authentication "notion"
  → hits the credential broker directly; NO dev server required. Use this to test
    auth and upstream APIs without scaffolding an endpoint. See the helix-auth skill.

tray_list_executions: { errorsOnly: true, since: "1h" }
  → the deployed project's recent failed executions (same as `helix logs --errors --since 1h`);
    pass `nextCursor` back as `cursor` for older ones.

tray_get_execution: { executionId: "<from the list>" }
  → one execution's operations and ctx.log lines (same as `helix logs get <executionId>`).
    Prefer the CLI when a terminal is available.
```

## Debugging Techniques

### 1. Check the Route Table First

`helix dev` prints every registered route and its file on startup. If your route isn't listed,
the file is either in the wrong location, has the wrong suffix, or is in an underscore-prefixed
directory.

### 2. Inspect Full Request

```typescript
export default defineFunction(async (ctx) => {
  ctx.log.info('Full request info', {
    method: ctx.method,
    path: ctx.path,
    headers: ctx.headers,
    input: ctx.input,
  });
  return { debug: true };
});
```

## Common Mistakes

- **Not reading error messages** — Tray errors include the fix. Auth alias errors list available aliases. Validation errors show which field failed.
- **Skipping the `helix dev` route table** — always check it when a 404 occurs.
- **Console.log instead of ctx.log** — `console.log` works but `ctx.log` is structured, tagged with execution ID, and shows up as a log line in `helix logs get` and the dashboard.
- **Looking for deployed logs in the dev terminal (or vice versa)** — after `helix deploy`, the evidence is in `helix logs`, not in `helix dev` output.
- **Skipping a smoke deploy** — verify the project deploys successfully (`helix deploy`) before iterating on complex changes.
- **Ignoring 405 errors** — a 405 means the route exists but the method doesn't. Create the missing method file.
- **Wrong target in a multi-config project** — if `ctx.config` values or auth aliases look wrong (or a write landed in an unexpected file), check which config file the command used: a `--config <path>` flag or a `HELIX_CONFIG` env var (common in CI) overrides the default `./helix.config.ts`. A missing-override error prints the resolved path it looked for.
