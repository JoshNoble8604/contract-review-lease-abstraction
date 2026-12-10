# Contract review: read this first

This repo is the Contract Review app (Helix) and the source of every Tray step in the project
"Contracts - Lease Abstraction". Start with `RUNBOOK.md`; setting up is in `SETUP.md`.

- Steps: `tray/*.js` and `tray/*.txt`, plain JS / prompt text pasted verbatim into Tray
  (`tray/manifest.tsv` says which step). Change a step, add a test in `tests/pipeline.test.ts`,
  run `npx vitest run`, then `node tools/update-kit.mjs`.
- Fields: `lib/fields.ts` is the one list. After changing it, or `tray/CON-EXTRACT.check-step.js`,
  run `node tools/sync.mjs` (the tests fail until you do).
- Never write `{$.` in a tray/*.js file, even in a comment: Tray fills it in and the step fails.
- Customer documents (leases) are confidential: never commit one, log one, or put one in a test.
  Tests use invented leases.

# contract-review — Helix Project

## What is Helix

Helix is a TypeScript-first platform for building integration backends. You write functions,
Tray handles authentication, databases, queues, deployment, and scaling. Functions are file-routed
TypeScript handlers that receive a context object (`ctx`) with access to all platform services.

## Project Structure

```
contract-review/
├── helix.config.ts          # Project config — auth aliases, config values
├── package.json
├── tsconfig.json
├── .nvmrc                  # Pins Node 24.19.0
├── .gitignore
├── .mcp.json               # MCP server config (agents auto-discover this)
├── functions/              # File-routed handlers — each file = one endpoint
│   ├── health.get.ts       # GET /health
│   ├── _shared/            # Shared utilities (not routable)
│   ├── _scheduled/         # Scheduled (cron) functions — defineSchedule
│   ├── _agents/            # (beta) AI agents — one defineAgent file per agent
│   ├── _tools/             # (beta) Tools agents can call — defineTool
│   ├── _queues/            # Reserved for queue consumer handlers (not yet implemented)
│   └── _middleware.ts      # Reserved name, any directory level (not yet implemented)
├── .helix/
│   ├── hooks/              # Claude Code hook scripts
│   └── skills/             # AI agent skills (domain guides)
├── .claude/
│   ├── settings.json       # Hooks config (additive, project-level)
│   └── skills -> ../.helix/skills  # Symlink for auto-discovery
└── .cursor/
    └── mcp.json            # MCP server config for Cursor
```

## CLI Commands

| Command | Description |
|---------|-------------|
| `helix init <name>` | Scaffold a new project |
| `helix init <name> --project-id <uuid>` | Scaffold with projectId pre-written to helix.config.ts |
| `helix init <name> --workspace-id <uuid>` | Scaffold with workspaceId pre-written to helix.config.ts |
| `helix dev` | Start local dev server (Nitro + MCP) |
| `helix deploy` | Upload project source for remote build and deploy; auto-provisions the project on first run |
| `helix deploy --wait` | Same, but block until the rollout finishes (exit 0 on ready, 1 with the build errors on failure) |
| `helix deployment wait <deploymentId>` | Wait for an already-started deployment the same way |
| `helix logs` | List recent executions of the **deployed** project, newest first: `--errors`, `--search <text>`, `--since 1h` / `--until`, `--limit <n>`, `--cursor`, `--json`. Reads the platform, not `helix dev` |
| `helix logs get <executionId>` | One execution in full: request, operations, `ctx.log` lines and the error with a stack preview (`--json`) |
| `helix ci init` | Generate the CI pipeline (GitHub Actions) that deploys this project; interactive, or `--provider github --strategy <id>` off a TTY |
| `helix project set <projectId-uuid>` | Write projectId into helix.config.ts (safe — use CLI, not hand-edit) |
| `helix project set <projectId-uuid> --force` | Overwrite an already-set projectId |
| `helix workspace set <workspaceId-uuid>` | Write workspaceId into helix.config.ts |
| `helix workspace set <workspaceId-uuid> --force` | Overwrite an already-set workspaceId |
| `helix agent list` | **(beta)** List the agents the running `helix dev` server loaded from `functions/_agents/` |
| `helix agent chat <name>` | **(beta)** Terminal chat with an agent through the running dev server; `--user <id>` for user-scoped agents, `--session <id>` to continue a session |

**`helix init`, `helix dev`, and `helix deploy` require you to be logged in.** Without a session
they print `requires you to be logged in` and exit 1. Logging in is a browser flow that needs a
terminal, so you cannot complete it in an agent loop — relay the message and ask the user to run
`helix login`, then retry.

Every command that reads or writes project config (`dev`, `deploy`, the `deployment` commands, the
`auth` commands, `project set`, the `workspace` commands, `mcp`) also accepts
`--config <path>` to run against a config file other than `./helix.config.ts` — see
"Multiple environments" below.

## Config & Project ID

### LoadedTrayConfig — discriminated union

`loadConfig()` returns a `LoadedTrayConfig` with a `kind` discriminant. Always narrow before reading `projectId`.

```typescript
import { loadConfig } from "@trayai/helix-sdk";

const config = await loadConfig();

if (config.kind === "provisioned") {
  // config.projectId is narrowed to string here
  console.log("Project:", config.projectId);
} else {
  // config.kind === "unprovisioned" — no projectId yet
  // helix deploy will provision one, or run: helix project set <uuid>
}

// config.region is always available (default: "us1")
console.log("Region:", config.region);
```

**Never** access `config.projectId` without narrowing — TypeScript rejects the access at compile time when `kind` is not checked.

### requireWorkspaceId

`requireWorkspaceId(config)` returns the workspaceId string or throws `WorkspaceIdRequiredError` when it is absent. Use in any command or handler that cannot proceed without a workspace (e.g. deploy-style operations).

```typescript
import { loadConfig, requireWorkspaceId } from "@trayai/helix-sdk";

const config = await loadConfig();
const workspaceId = requireWorkspaceId(config); // throws if missing
```

### Setting IDs — prefer CLI over hand-editing

```bash
# Set project ID (refuses to overwrite without --force)
helix project set abc-123-def-456

# Overwrite existing project ID
helix project set new-uuid --force

# Set workspace ID
helix workspace set ws-uuid-xyz

```

**Important**: hand-editing `helix.config.ts` for IDs works but risks formatting drift. Use the CLI verbs above — they do in-place regex replacement and leave all other fields untouched.

### Missing ID — tri-part warning shape

When a projectId or workspaceId is required but absent, surface the problem in three parts:

1. **Consequence** — what fails without the ID ("deploy will skip this workspace").
2. **Self-serve CLI fix** — `helix project set <uuid>` or `helix workspace set <uuid>`.
3. **Agent-driven MCP fix** — call `tray_set_project_id` or `tray_set_workspace_id` (see MCP tools below).

Example warning message:
```
projectId is not set — only 'helix deploy' will provision one automatically.
  CLI fix : helix project set <uuid>
  MCP tool: tray_set_project_id { "projectId": "<uuid>" }
```

### Multiple environments — one config file per target

A config file describes exactly **one** target: one workspace, one project, one set of
auth aliases and config values. There is no environment switching inside the file.
Projects with several targets keep one config file per target and pick one with the
CLI's `--config` flag:

```
helix.config.ts               ← default; the target you develop against
helix.production.config.ts    ← another target, named explicitly
```

```bash
helix dev                                          # uses helix.config.ts
helix deploy --config helix.production.config.ts   # deploys the production target
```

- Resolution precedence: `--config <path>` flag → `HELIX_CONFIG` env var (useful in CI —
  every step hits the same target) → `./helix.config.ts`.
- **Writes follow the flag**: `helix project set --config <file>`, `helix auth add --config <file>`,
  and first-deploy provisioning all land in the selected file, never the default one.
- A bare `helix dev` or `helix deploy` only ever touches the default file — reaching any
  other target always means naming it. Never persist a "current environment" anywhere.
- Config files are ordinary TypeScript modules: put values shared by every target in a
  module (e.g. `helix.shared.ts`) and spread them into each config file. Each file stays
  complete and self-describing — reviewing a change to a target means reviewing one file.
- Values that differ per target (auth alias UUIDs, config values) simply differ between
  the files — same alias name, different credential UUID per target.

### Hot reload

`ConfigService` watches `helix.config.ts` for disk edits and notifies subscribers without restarting the process. Subscribe from long-running processes (dev server, MCP server):

```typescript
import { ConfigService } from "@trayai/helix-sdk";

ConfigService.subscribe((config) => {
  console.log("config reloaded — kind:", config.kind);
});
```

### MCP tools (when `helix mcp` is running)

**Prefer CLI over MCP tools.** Always try `helix project set` / `helix workspace set` first. The MCP tools `tray_set_project_id` / `tray_set_workspace_id` are fallbacks for when the MCP server is reachable but the CLI is not (rare). If the CLI works, never call the MCP tool.

When the MCP server is active, agents can read and mutate config via tools — no terminal required:

| MCP Tool | Description |
|----------|-------------|
| `tray_set_project_id` | Write projectId to helix.config.ts (equivalent to `helix project set`) |
| `tray_set_workspace_id` | Write workspaceId to helix.config.ts (equivalent to `helix workspace set`) |
| `tray_set_project_meta` | Set the project's title/description on the platform (see "Project Title & Description" below) |
| `tray_get_deployment_status` | Check one deployment by ID from `helix deploy` (prefer `helix deployment get <deploymentId>` when a terminal is available) |
| `tray_list_executions` | List/search the deployed project's executions — its logs (equivalent to `helix logs`; `search`, `since`, `until`, `errorsOnly`, `limit`, `cursor`) |
| `tray_get_execution` | One execution with its operation tree and `ctx.log` lines (equivalent to `helix logs get <executionId>`) |

If the CLI is reachable from a terminal, prefer CLI — it gives the user a visible record of the change. Use MCP tools when running inside an agent loop with no interactive shell.

## Project Title & Description

A Helix project can carry a short **title** (human label) and a **description**.
These live on the Helix Platform — **not** in `helix.config.ts`. You (the agent)
generate them; the CLI has no LLM and never generates or edits them.

The **description** is a short, plain-language summary of what the project is and
who it's for — one or two sentences, the way you'd describe it to a colleague who
won't read the code. Say what it does, **not how it's built**: no endpoint paths,
HTTP methods, file or function counts, framework or library names, or other
implementation detail.

- ✅ _"A friendly demo app that greets visitors in a different language each time and lets them keep a simple to-do list."_
- ❌ _"A hello-world web app. One function serves a single-page UI with a greeting (POST /api/greet) and an in-memory todo list backed by a /api/todos CRUD endpoint (GET/POST/PATCH/DELETE)."_

Set them with the `tray_set_project_meta` MCP tool. It requires a provisioned
project (a `projectId` in config), so run `helix deploy` first if the project has
not been created yet. Provide `title`, `description`, or both.

```
tray_set_project_meta {
  "title": "Stripe Webhook Router",
  "description": "Routes incoming Stripe payment events to the right billing and notification workflows."
}
```

When to call it:

- **First deploy** — after `helix deploy` provisions the project, generate a title
  and description and call `tray_set_project_meta` once.
- **Later changes** — regenerate the **description only** and call the tool with
  just `description` (omit `title`) **when the change alters what the project
  does**: new or removed endpoints, changed behaviour, new integrations. **Skip it
  for cosmetic changes** — formatting, comments, or behaviour-preserving renames
  don't warrant a new description.
- **Title stays put** — set the title once on the first deploy and never send
  `title` again; regenerating it on later deploys would clobber a stable (possibly
  hand-edited) label.

Never write title/description into `helix.config.ts` — the platform is the source
of truth, and the tool is the only supported way to set them.

## File-System Routing

File path determines URL. File suffix determines HTTP method.

| File | Method | URL |
|------|--------|-----|
| `functions/api/v1/users.get.ts` | GET | `/api/v1/users` |
| `functions/api/v1/users.post.ts` | POST | `/api/v1/users` |
| `functions/api/v1/users/[userId].get.ts` | GET | `/api/v1/users/:userId` |
| `functions/api/v1/users/[userId].put.ts` | PUT | `/api/v1/users/:userId` |
| `functions/api/v1/users/[userId].delete.ts` | DELETE | `/api/v1/users/:userId` |
| `functions/webhooks/stripe.post.ts` | POST | `/webhooks/stripe` |

**Suffixes**: `.get.ts`, `.post.ts`, `.put.ts`, `.patch.ts`, `.delete.ts`, `.ts` (catch-all)
**Dynamic routes**: `[paramName]` in file/folder names → `:paramName` in URL
**Not routable**: any file/directory prefixed with `_` (e.g. `_shared/`, `_scheduled/`, `_agents/`, `_tools/`, `_queues/`, `_middleware.ts`)

## Function Pattern

```typescript
import { z } from 'zod';
import { defineFunction } from '@trayai/helix-sdk';

export const input = z.object({
  name: z.string().min(1),
  email: z.string().email(),
});

export default defineFunction<typeof input>(async (ctx) => {
  ctx.log.info('Creating user', { email: ctx.input.email });
  ctx.status(201);
  return { name: ctx.input.name, email: ctx.input.email };
});
```

## Scheduled Functions

`functions/_scheduled/` is a special namespace: every module file in it is treated as a schedule definition and must default-export `defineSchedule({ cron, timezone?, concurrent?, handler })`. Never create normal HTTP functions (`defineFunction`, method-suffixed files) there — they will not route, and the deploy build expects a schedule definition:

```typescript
// functions/_scheduled/daily-report.ts
import { defineSchedule } from '@trayai/helix-sdk';

export default defineSchedule({
  cron: '0 6 * * *',           // 5-field standard cron
  timezone: 'Europe/London',   // IANA name; defaults to UTC
  concurrent: true,            // allow overlapping runs instead of skipping; defaults to false
  handler: async (ctx) => {
    ctx.log.info('Running daily report', { firedAt: ctx.trigger.firedAt });
  },
});
```

- **cron** is a 5-field expression (minute hour day-of-month month day-of-week). Don't constrain both day-of-month AND day-of-week in one expression — the build rejects it.
- **timezone** must be an IANA name (`"Europe/London"`); offset forms (`"+05:00"`) are rejected. Omit for UTC.
- **concurrent** defaults to `false` (a fire is skipped outright when the previous run for that schedule is still in flight). Set `true` to allow overlapping runs instead.
- The handler receives a `ScheduleContext`: the core surface (`ctx.http`, `ctx.http.authed()`, `ctx.kv()`, `ctx.files()`, `ctx.log`, `ctx.config`, `ctx.state`, `ctx.executionId`) plus `ctx.trigger` (`{ type: 'schedule', scheduledAt: Date, firedAt: Date, isManual: boolean }`). There is no request and no user: `ctx.input`, `ctx.headers`, `ctx.status()`, `ctx.error()`, `ctx.identity` etc. do not exist.
- Return nothing; throwing fails the run.
- Schedules fire **on the deployed platform only** — `helix dev` does not fire them locally; `helix deploy` registers them.
- A fire is skipped by default when the previous run is still in flight — set `concurrent: true` to allow overlapping runs instead, and write handlers to tolerate concurrency if you do.
- `_`-prefixed files/directories below `_scheduled/` are helpers, not schedules.
- `getContext()` works inside schedule handlers; shared code can detect a scheduled run with `if (ctx.trigger)`.
- **Limits** (same runtime as HTTP functions): 180-second handler time limit — a run past it is killed and fails; delivery is at-least-once — a failed run is retried once roughly five minutes later, then dropped, so make handlers idempotent; highest frequency is once per minute. Split work that can't finish in 180 seconds across runs (persist progress in `ctx.kv()`). Full details in the helix-function skill.

## Agents & Tools (beta)

> **Beta — tell the user.** Agents and tools are currently in beta and may be subject to change. Before you create an agent or a tool, make sure the user knows this: the `defineAgent` / `defineTool` APIs, the `ctx.agent()` client, the folder layout, and the `helix agent` commands may change in a future release without a major version bump.

- **`functions/_agents/<name>.ts`** — one file per agent, default-exporting `defineAgent({...})`. `helix dev` loads every file under `_agents/` (recursively) at startup and lists them under `Agents (beta)`; a file that does not default-export `defineAgent` is skipped with a warning. Adding or removing an agent file needs a dev-server restart; edits to an existing file hot-reload.
- **`functions/_tools/<tool_name>.ts`** — one file per tool, default-exporting `defineTool({...})`. Tools are plain modules: an agent imports the ones it uses and lists them in `tools: [...]`. Keep tools out of `_agents/` (the loader would warn about them).
- An agent needs a model `auth` alias: an `aiProviders` entry in `helix.config.ts` (the same one `ctx.ai(alias)` uses).

```typescript
// functions/_tools/lookup_order.ts
import { z } from 'zod';
import { defineTool } from '@trayai/helix-sdk';

export default defineTool({
  name: 'lookup_order',                       // snake_case
  description: 'Fetch an order by id',
  input: z.object({ orderId: z.string() }),
  needsApproval: false,                       // true, or (input) => boolean, pauses the agent for a human yes/no
  handler: async (ctx) => {
    return ctx.http.authed('shop').get(`orders/${ctx.input.orderId}`).json();
  },
});
```

```typescript
// functions/_agents/support-agent.ts
import { defineAgent } from '@trayai/helix-sdk';
import lookupOrder from '../_tools/lookup_order';

export default defineAgent({
  name: 'support-agent',                      // kebab-case, required
  description: 'Answers order questions',
  model: 'claude-sonnet-4-5',
  auth: 'anthropic',                          // aiProviders alias in helix.config.ts
  instructions: 'You are a support agent. Use lookup_order before answering.',
  tools: [lookupOrder],
});
```

- **Call from a function**: `const result = await ctx.agent('support-agent').generate({ prompt, sessionId? })` → `{ text, sessionId, status, pendingApprovals? }`. `status: 'awaiting-approval'` means a `needsApproval` tool paused the run. It continues only once **every** pending approval has a decision (approved or denied), sent together as `generate({ sessionId, approvals: [{ id, approved }, …] })` with no `prompt`/`messages`; a partial set throws. Decisions usually arrive one at a time (a user clicking per tool call), so record each one and resume only when `agent.session(sessionId).pendingApprovals()` has none left undecided — the `helix-context` skill has the full pattern.
- **Deployed functions must import the agent module** (e.g. `import '../_agents/support-agent'`) so it registers — only `helix dev` auto-loads `_agents/` today.
- **Try it locally**: `helix dev`, then `helix agent list` / `helix agent chat support-agent` (both beta).

## SDK Context (`ctx`)

Every function handler receives `ctx`. For shared code, use `getContext()` from the SDK.

| Property | Description | POC |
|----------|-------------|-----|
| `ctx.input` | Validated input (body + path params + query merged) | Yes |
| `ctx.method` | HTTP method string | Yes |
| `ctx.headers` | Request headers (`Record<string, string | undefined>`) | Yes |
| `ctx.path` | Request path | Yes |
| `ctx.status(code)` | Set response status code | Yes |
| `ctx.error(status, msg)` | Throw HTTP error | Yes |
| `ctx.config` | Project config values from `helix.config.ts` | Yes |
| `ctx.log` | Structured logger (info, warn, error, debug) | Yes |
| `ctx.http` | HTTP client (ky instance) | Yes |
| `ctx.http.authed(alias)` | Authenticated HTTP via credential broker forward proxy | Yes |
| `ctx.http.authed(alias).s3Sign(url, opts?)` | Presigned S3 URL for an AWS/S3 auth (GET default; PUT for uploads; bypasses the 16 MB cap) | Yes |
| `ctx.executionId` | UUID per request — use for correlation/tracing | Yes |
| `ctx.request` | Raw H3Event — use `ctx.headers`/`ctx.input` instead for most cases | Yes |
| `ctx.kv()` | Project-scoped key-value store (`getItem`/`setItem`/`removeItem`/`hasItem`) | Yes |
| `ctx.files()` | Project-scoped file storage (`put`/`get`/`head`/`list`/`delete`/`deleteMany`/upload & download URLs) | Yes |
| `ctx.identity` | Minimal user identity (`{ user: { id } }`, or `null` when no user is known). Only the user ID is available today — Lambda: invocation payload; dev: `x-tray-user-id` header | Yes |
| `ctx.state` | Scratch state bag (`Record<string, any>`) — reserved for future middleware to populate; nothing does today, so read/write it yourself within a handler | Yes |
| `ctx.queue('name')` | Queue client (publish, publishBatch) | Full |
| `ctx.ai(alias)` | AI client (generateText, streamText, embed, …) — requires an `aiProviders` entry in `helix.config.ts` for the alias | Yes |
| `ctx.agent(name)` | **(beta)** Agent client (generate, stream, session; agents defined in `functions/_agents/`) — see "Agents & Tools (beta)"; the API may change | Beta |

**Yes** = available in POC. **Beta** = available, but in beta and may change — tell the user. **Full** = full platform only (not in POC).

## Key Conventions

- **One file = one handler**. Use method suffix to scope HTTP method.
- **`defineFunction`** wraps every HTTP handler; **`defineSchedule`** wraps every scheduled (cron) handler under `_scheduled/`. `defineAppTrigger` (Tray-managed app trigger webhooks) is **full-platform only, not yet available** — don't use it.
- **Input validation**: Export `const input = z.object(...)` as a named export. The runtime validates before your handler runs.
- **Output validation**: Export `const output = z.object(...)` to validate responses.
- **`_shared/`** for utilities. Import with `getContext()` to access `ctx` without passing it.
- **`_scheduled/`** is a special namespace for cron-triggered functions only — every module file there must default-export `defineSchedule`, never `defineFunction` (see "Scheduled Functions"). **`_queues/`** is reserved for queue consumer handlers — **full-platform only, not yet available**.
- **`_agents/`** and **`_tools/`** hold `defineAgent` / `defineTool` modules — **beta, may change; tell the user before building on them** (see "Agents & Tools (beta)").
- **`_middleware.ts`** (any directory level, `(ctx, next)` pattern, nests root → nested → handler) is a reserved, **full-platform-only** convention — the name is excluded from routing today, but nothing executes it yet. Don't rely on it running.
- **Auth is broker-forwarded**: `ctx.http.authed('alias')` routes through the Tray credential broker. The SDK sends literal request values plus the auth alias's credential UUID; the broker injects credentials and forwards upstream. Credentials never reach your code.

## Development Workflow

1. `helix dev` — starts local server with hot-reload
2. Create/edit function files — routes update automatically
3. Test an endpoint with `curl` or the MCP `tray_test_endpoint` tool (needs `helix dev` running)
4. Test a credential / upstream API with the MCP `tray_call_credential_broker` tool —
   no dev server needed (see "Testing Authenticated Requests" below). For AWS/S3 auths,
   mint a presigned S3 URL with the MCP `tray_s3_sign` tool the same way.
5. `helix deploy` — uploads to Helix Platform (returns immediately with status `deploying`)
6. Poll build completion with `helix deployment get <deploymentId>` (or MCP `tray_get_deployment_status`)
   using the Deployment ID from deploy output until `ready` or `error`. On `error`, relay
   every string in `errors` to the user.
7. On the first successful deploy (and after behaviour-changing edits), set the project
   title/description with `tray_set_project_meta` (see "Project Title & Description")
8. When something misbehaves **after deploy**, read the deployed logs: `helix logs --errors --since 1h`
   to find the failing execution, then `helix logs get <executionId>` for its `ctx.log` lines and
   error (MCP: `tray_list_executions` / `tray_get_execution`). `helix dev` output never reaches the
   platform, and platform logs never reach the terminal — pick the one that matches where it ran.

## Testing Authenticated Requests (credential broker)

To test a credential, probe a third-party API, or discover its request/response
shape, **use the `tray_call_credential_broker` MCP tool** instead of scaffolding a
throwaway endpoint and starting `helix dev`.

It calls the Tray credential broker over the same forward-proxy path
`ctx.http.authed()` uses at runtime, authenticated with your **local Tray login**
(`helix login`) — no dev server, no temporary function.

```
tray_call_credential_broker {
  "authentication": "salesforce_prod",              // alias from helix.config.ts, or a raw UUID
  "method": "GET",
  "url": "https://your-instance.salesforce.com/services/data/v59.0/sobjects/Account"
}
```

- Returns `{ "kind": "upstream", "upstream": { status, headers, body } }` on a
  forwarded call, or `{ "kind": "brokerError", brokerStatus, body }` when the
  broker rejects it (not logged in, unknown auth, malformed request).
- The broker injects credentials server-side — **never** send `Authorization`
  headers or API keys. `url` must be https; `body` must be a JSON object.
- Runs against the project's current `region`. On "not logged in", run
  `helix login`.

**Prefer this over `helix dev` for any auth/API exploration.** Only start the dev
server when you need to exercise a function end-to-end.

## POC Scope

This project uses the Helix POC. Available now:
- File-system routing, `defineFunction`, input/output validation
- Scheduled (cron) functions via `defineSchedule` in `functions/_scheduled/`
- `ctx.http` / `ctx.http.authed()` for HTTP requests, `ctx.kv()`, `ctx.files()`
- `ctx.ai(alias)` for AI provider calls (generateText, streamText, embed, …), config via `aiProviders`
- **(beta)** AI agents and tools: `defineAgent` in `functions/_agents/`, `defineTool` in `functions/_tools/`, `ctx.agent(name)`, `helix agent list|chat` — in beta and may change; tell the user
- `ctx.log` structured logging, `ctx.config` project config
- Local dev server (`helix dev`), MCP server, `helix deploy`

Coming in full platform: `ctx.queue()`, app triggers,
`_middleware.ts` execution, and a managed database model (named DBs + Drizzle ORM + `helix db push`).

## Skills

Detailed patterns for each domain are in `.helix/skills/`. Read these when working on:
- **helix-context** — project overview and metadata
- **helix-function** — creating and modifying endpoints
- **helix-auth** — authenticated HTTP and identity
- **helix-frontend** — Vite + React SPA conventions (when `app/` exists)
- **helix-debug** — troubleshooting and logging
