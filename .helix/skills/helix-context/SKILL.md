# Helix — Project Context

Platform overview for AI agents working in Helix projects. Covers architecture, routing, SDK context, authentication, configuration, and development workflow.

**Read when**: first time in a Helix project, need to understand architecture, deciding where to put files, or need `ctx.*` API reference.

---

## What is Helix

Platform for building TypeScript apps with AI agents. Convention over configuration — file path equals URL, method suffix equals HTTP verb. LLMs understand TypeScript/Zod far better than visual drag-and-drop abstractions.

**Two packages**:
- `@trayai/helix-cli` — CLI (scaffold, dev server, MCP server)
- `@trayai/helix-sdk` — Runtime (`defineFunction`, `defineSchedule`, `defineConfig`, `getContext`)

---

## Architecture

```
Developer Machine
  helix CLI (dev server, MCP server)
  functions/ (TypeScript, file-based routing)
    |
    v
  Nitro Dev Server (localhost:3000) [local]
    |
    v
Tray.ai Platform
  Auth Proxy (credential injection, never exposes secrets)
  Observability (structured logging, execution timelines)
```

Local dev: Nitro handles routing. Auth calls go to the Tray API for `config.region`.

**Frontend (optional)**: When `app/` exists, Vite runs in middleware mode behind Nitro. Same port, same origin. See `helix-frontend` skill for details.

---

## Project Structure

```
my-project/
├── helix.config.ts              # Project config (IDs, auth aliases, custom config)
├── package.json                # @trayai/helix-sdk, @trayai/helix-cli, zod, typescript
├── tsconfig.json               # @project/* alias recommended
├── .nvmrc                      # Pins Node 24.19.0
├── .gitignore
├── .mcp.json                   # MCP server config (auto-discovered by agents)
├── app/                        # Optional: Vite + React SPA (created by --with-app)
│   ├── index.html              # Vite entry point
│   ├── main.tsx                # React root
│   ├── App.tsx                 # Root component
│   ├── App.css                 # Plain CSS styles (no framework bundled)
│   ├── vite.config.ts          # @project alias config
│   ├── tsconfig.json           # Path aliases for type imports
│   └── public/favicon.svg      # Default favicon
├── functions/                  # Serverless functions — file.method.ts routing
│   ├── health.get.ts                          → GET /health
│   ├── api/v1/users.get.ts                    → GET /api/v1/users
│   ├── api/v1/users.post.ts                   → POST /api/v1/users
│   ├── api/v1/users/[userId]/index.get.ts     → GET /api/v1/users/:userId
│   ├── webhooks/stripe.post.ts                → POST /webhooks/stripe
│   ├── _shared/salesforce.ts                  # Shared utilities (not routable)
│   ├── _scheduled/                            # Scheduled (cron) functions — defineSchedule
│   ├── _agents/                               # (beta) AI agents — one defineAgent file per agent
│   │   └── support-agent.ts                   # (beta) loaded by helix dev; chat with `helix agent chat support-agent`
│   ├── _tools/                                # (beta) Tools agents can call — defineTool, imported by agents
│   │   └── lookup_order.ts
│   ├── _queues/                               # Reserved — full-platform only, not implemented yet
│   └── _middleware.ts                         # Reserved name — full-platform only, not implemented yet
├── CLAUDE.md                                  # AI agent context
├── .helix/                                     # CLI-managed
│   ├── hooks/                                 # Context injection hooks
│   └── skills/                                # AI agent skills (this file)
├── .claude/
│   ├── settings.json                          # Hooks config (additive, project-level)
│   └── skills -> ../.helix/skills             # Symlink for auto-discovery
└── .cursor/
    └── mcp.json                                # MCP server config for Cursor
```

**Underscore prefix = not routable**: any `_`-prefixed file or directory (e.g. `_shared/`, `_agents/`, `_tools/`, `_middleware.ts`)

**Agents and tools are currently in beta and may be subject to change — make sure the user knows this** before you create anything under `_agents/` or `_tools/`. See "Agents & tools (beta)" below.

---

## File-System Routing

| Suffix | HTTP Method |
|--------|------------|
| `.get.ts` | GET |
| `.post.ts` | POST |
| `.put.ts` | PUT |
| `.patch.ts` | PATCH |
| `.delete.ts` | DELETE |
| `.ts` (no suffix) | Catch-all (any method) |

- `[paramName]` in file/folder names → dynamic route segments
- 405 auto-returned for undefined methods on existing paths

---

## CLI Commands

Install: `npm install -g @trayai/helix-cli`

| Command | Description |
|---------|-------------|
| `helix init` | Scaffold new project. `--with-app` adds Vite+React SPA in `app/` |
| `helix init --project-id <uuid>` | Scaffold with projectId pre-written to helix.config.ts |
| `helix init --workspace-id <uuid>` | Scaffold with workspaceId pre-written to helix.config.ts |
| `helix dev` | Start Nitro dev server. |
| `helix auth connect [service]` | Interactively discover a workspace authentication and connect it (TTY picker) |
| `helix auth connect --new [service]` | Create an authentication in the browser first, then wire it in (`--no-open` prints the link) |
| `helix auth add <alias> <uuid>` | Add auth alias to helix.config.ts (validates format) |
| `helix auth list` | List configured auth aliases |
| `helix mcp` | Start MCP server (stdio transport) |
| `helix project set <uuid>` | Write projectId into helix.config.ts; add `--force` to overwrite |
| `helix workspace set <uuid>` | Write workspaceId into helix.config.ts; add `--force` to overwrite |
| `helix deploy` | Bundle and deploy. Provisions the project on first run; uploads on every run. `--name <name>` sets the name when auto-provisioning |
| `helix deployment get <deploymentId>` | Get one deployment (status and build errors). Pass the Deployment ID from `helix deploy` |
| `helix deploy --wait` | Deploy and block until the rollout finishes: exit 0 on `ready`, exit 1 with the build errors printed on `error` or after the timeout (`--wait-interval`, `--wait-timeout` in seconds) |
| `helix deployment wait <deploymentId>` | The same wait for a deployment that was already started (`--interval`, `--timeout`) |
| `helix logs` | List recent executions (the logs) of the **deployed** project, newest first. `--errors`, `--search <text>`, `--since 1h`/`--until`, `--limit <n>`, `--cursor <c>` for the next page, `--json`. Needs `projectId` + `workspaceId` in config |
| `helix logs get <executionId>` | One execution in full — request, operations, `ctx.log` lines, error + stack preview (`--json`). Agent-loop fallbacks: MCP `tray_list_executions` / `tray_get_execution` |
| `helix ci init` | Generate the CI pipeline that deploys this project (GitHub Actions). Interactive; off a TTY pass `--provider github --strategy manual-production\|production-on-merge\|staging-on-merge` (`--force` overwrites existing files). Refuses when a target config lacks `projectId`/`workspaceId` — relay its message |
| `helix agent list` | **(beta)** List the agents the running `helix dev` server loaded from `functions/_agents/` (`--url` for a non-default dev server) |
| `helix agent chat <name>` | **(beta)** Interactive terminal chat with an agent through the running dev server; `needsApproval` tool calls prompt inline. `--user <id>` for user-scoped agents, `--session <id>` to continue a session. Needs a TTY — relay the command to the user rather than running it in an agent loop |

**`helix init`, `helix dev`, and `helix deploy` require you to be logged in.** Without a session they print `requires you to be logged in` and exit 1. Logging in is a browser flow that needs a terminal, so you cannot complete it in an agent loop — relay the message, ask the user to run `helix login`, then retry. Same when the session has expired.

Every command that reads or writes project config (`dev`, `deploy`, the `deployment` commands, the `auth` commands, `project set`, the `workspace` commands, `mcp`) also accepts `--config <path>` to run against a config file other than `./helix.config.ts` (`HELIX_CONFIG` env var has the same effect; the flag wins). See "Multiple environments" under Configuration below.

### After `helix deploy` succeeds

On success, `helix deploy` prints a summary block (Project ID, Deployment ID, Workspace ID, Project URL, Dashboard URL). **Always relay this block to the user verbatim** — do not summarise or drop lines. The Project URL and Dashboard URL in particular must be passed through unchanged so they render as clickable links.

Upload success is **not** build success — deploy returns immediately with status `deploying` while the platform builds asynchronously. **Prefer `helix deploy --wait`**: it blocks until the build finishes and exits 1 with the errors printed if it fails, so there is nothing to poll. If you ran a plain `helix deploy`, copy the printed **Deployment ID** and run `helix deployment wait <deploymentId>`, or poll by hand:

1. Prefer CLI: `helix deployment get <deploymentId>`. In an agent loop without a terminal, call `tray_get_deployment_status` with the same id.
2. While status is `deploying`, wait briefly and check again with the **same** deploymentId.
3. On `error`: relay every string in `errors` to the user verbatim. Do **not** claim the deploy succeeded; do **not** treat Project URL as live; skip success-path `tray_set_project_meta`.
4. On `ready`: share Project URL / Dashboard as usual, then follow the project title & description guidance below.
5. There is no list/latest lookup — always use the Deployment ID from deploy output.

### Project title & description

A project can carry a **title** (short human label) and a **description**, stored
on the platform — never in `helix.config.ts`. You generate them; the CLI has no LLM.

The **description** is a short, plain-language summary of what the project is and
who it's for — one or two sentences, the way you'd describe it to a colleague who
won't read the code. Say what it does, **not how it's built**: no endpoint paths,
HTTP methods, file/function counts, or framework names. Good: _"A friendly demo app
that greets visitors in a different language each time and lets them keep a simple
to-do list."_ Not: _"One function serves a UI with a greeting (POST /api/greet) and
a todo CRUD endpoint (GET/POST/PATCH/DELETE)."_

Set them with the `tray_set_project_meta` MCP tool (requires a provisioned project,
so `helix deploy` first):

```
tray_set_project_meta { "title": "...", "description": "..." }
```

Call it once after the first deploy with both fields. On later deploys, send
**`description` only** (omit `title`) and call it again **only when the change
alters what the project does** (new/removed endpoints, changed behaviour, new
integrations); **skip cosmetic changes** (formatting, comments, behaviour-preserving
renames). Set the title once on the first deploy and never send it again — doing so
would clobber a stable label.

---

## SDK Context (`ctx`)

Every function receives `ctx`. For shared code in `_shared/`, use `getContext()` from `@trayai/helix-sdk` (AsyncLocalStorage).

### POC (available now)

| Property | Description |
|----------|-------------|
| `ctx.input` | Validated merged input (path params + query + body) |
| `ctx.method` | HTTP method string |
| `ctx.path` | Request path |
| `ctx.headers` | Request headers |
| `ctx.request` | Raw H3Event — use `ctx.headers`/`ctx.input` instead for most cases |
| `ctx.executionId` | UUID per request — use for correlation and tracing |
| `ctx.http` | ky HTTP client (unauthenticated) |
| `ctx.http.authed(alias)` | Authenticated HTTP via credential broker forward proxy |
| `ctx.log` | Structured logger: `info`, `warn`, `error`, `debug` |
| `ctx.config` | Key-value config from `helix.config.ts` |
| `ctx.status(code)` | Set response status code |
| `ctx.error(code, msg)` | Throw HTTP error |
| `ctx.state` | Scratch state bag (`Record<string, any>`) — reserved for future middleware to populate (see "Middleware" below); nothing does today, so read/write it yourself within a handler |
| `ctx.kv()` | Project-scoped key-value store. **Dev:** in-memory (`helix dev`), resets on server restart. **Deploy:** platform KV (requires `helix project set`). Methods: `getItem`, `setItem`, `removeItem`, `hasItem`. |
| `ctx.files()` | Project-scoped file storage. **Dev:** local filesystem (`.helix/files/`), persists across restarts. **Deploy:** platform file storage (requires `helix project set`). Methods: `put`, `get`, `head`, `delete`, `deleteMany`, `list`, `getUploadUrl`, `getDownloadUrl`. |
| `ctx.identity` | Minimal user identity (`{ user: { id } }`, or `null` when no user is known). Only the user ID is available today — Lambda: invocation payload; dev: `x-tray-user-id` header |
| `ctx.ai(alias)` | AI client (generateText, streamText, embed, …) — requires an `aiProviders` entry in `helix.config.ts` for the alias |
| `ctx.agent(name)` | **(beta)** Agent client (`generate`, `stream`, `session`, `sessions`; agents defined in `functions/_agents/`). In beta and may change — see "Agents & tools (beta)" |

`getContext()` via AsyncLocalStorage for shared code that can't receive `ctx` as parameter.

### Full platform (not built yet)

| Property | Description |
|----------|-------------|
| `ctx.queue('name')` | Queue client (publish, publishBatch) — not on `TrayContext` today |

### Key-value store (`ctx.kv()`)

In dev, data is in-memory and does not survive `helix dev` restarts. In deployed Lambda, data persists via the platform KV service (project must be provisioned with `helix project set`).

`getItem()` returns `null` for both missing keys and keys whose value is JSON `null` — use `hasItem(key)` to tell them apart.

```typescript
await ctx.kv().setItem('session:abc', { userId: '123' });
const data = await ctx.kv().getItem<{ userId: string }>('session:abc');
await ctx.kv().removeItem('session:abc');
const exists = await ctx.kv().hasItem('session:abc');
```

### File storage (`ctx.files()`)

In dev, files live on disk under `.helix/files/` and persist across `helix dev` restarts. In deployed Lambda, files are stored via the platform file-storage service (project must be provisioned with `helix project set`).

```typescript
const file = await ctx.files().put('reports/2025-03.pdf', pdfBuffer, { contentType: 'application/pdf' });
const result = await ctx.files().get('reports/2025-03.pdf'); // null if missing
const meta = await ctx.files().head('reports/2025-03.pdf'); // metadata only, null if missing
const { files } = await ctx.files().list('reports/'); // immediate children only, no recursive scan
await ctx.files().delete('reports/2025-03.pdf');
const { deleted } = await ctx.files().deleteMany('reports/'); // clears the whole prefix
```

Known gaps vs. a plain S3-style API — see spec 09:
- `list()`/`deleteMany()` resolve a prefix to one folder and act on its contents only — not a recursive substring-prefix scan.
- `getUploadUrl()` in production returns a `multipart/form-data` POST endpoint (file part named `fileUploadContentInput`), not a plain PUT-body URL like S3.

### Agents & tools (beta)

> **Agents and tools are currently in beta and may be subject to change. Please ensure the user knows this** before you create, change, or build on an agent or tool. The `defineAgent` / `defineTool` APIs, the `ctx.agent()` client, the `_agents/` + `_tools/` layout, and the `helix agent` commands may all change in a future release without a major version bump.

**Layout**

| Path | Contents |
|------|----------|
| `functions/_agents/<name>.ts` | One file per agent, default-exporting `defineAgent({...})`. `helix dev` loads every file under `_agents/` (recursively) at startup and lists them in its startup output under `Agents (beta)`. A file that does not default-export `defineAgent` is skipped with a warning. Adding/removing an agent file needs a dev-server restart; edits to an existing file hot-reload |
| `functions/_tools/<tool_name>.ts` | One file per tool, default-exporting `defineTool({...})`. Tools are plain modules — an agent imports the ones it uses and lists them in `tools: [...]`. Do not put tools under `_agents/` (the loader would warn about them) |

**Tool** (`defineTool`): `name` (snake_case), `description`, zod `input`, optional `needsApproval` (boolean or `(input) => boolean`), and a `handler(ctx)` that receives the caller's full `ctx` plus the validated `ctx.input`. A tool is also callable in-process (`await lookupOrder({ orderId })`) from any function.

```typescript
// functions/_tools/lookup_order.ts
import { z } from 'zod';
import { defineTool } from '@trayai/helix-sdk';

export default defineTool({
  name: 'lookup_order',
  description: 'Fetch an order by id',
  input: z.object({ orderId: z.string() }),
  needsApproval: false, // true (or a predicate) pauses the agent for a human yes/no before running
  handler: async (ctx) => ctx.http.authed('shop').get(`orders/${ctx.input.orderId}`).json(),
});
```

**Agent** (`defineAgent`): `name` (kebab-case, required), `description`, `model`, `auth` (an `aiProviders` alias from `helix.config.ts` — the same one `ctx.ai(alias)` uses), exactly one of `instructions` / `instructionsFile` (path relative to the agent file), optional `tools`, `agents` (names of other agents it may delegate to), `fallbacks`, `memory` (`maxSessionMessages`: how many recent messages the model is sent each turn, default 200 — it does not limit what is stored; `ttl`: optional idle retention in seconds, omit it and sessions are kept; `scope: 'user' | 'project'`), `limits` (`maxIterations`, `maxToolCalls`).

```typescript
// functions/_agents/support-agent.ts
import { defineAgent } from '@trayai/helix-sdk';
import lookupOrder from '../_tools/lookup_order';

export default defineAgent({
  name: 'support-agent',
  description: 'Answers order questions',
  model: 'claude-sonnet-4-5',
  auth: 'anthropic',
  instructions: 'You are a support agent. Use lookup_order before answering.',
  tools: [lookupOrder],
});
```

**Calling an agent** from a function or schedule:

```typescript
const agent = ctx.agent('support-agent');
const result = await agent.generate({ prompt: ctx.input.question, sessionId: ctx.input.sessionId });
// result.text, result.sessionId, result.status ('completed' | 'awaiting-approval'), result.pendingApprovals?
```

**Tool approval.** A `needsApproval` tool pauses the run: `generate()` returns `status: 'awaiting-approval'` and `pendingApprovals` (`{ id, toolName, input }` per waiting tool call). The run continues only once **every** pending approval has a decision, approved or denied, and those decisions are sent **together** in one `generate({ sessionId, approvals })` call with no `prompt`/`messages`. A partial set, or approvals mixed with new input, throws.

Decisions rarely arrive together. A person clicks Approve or Deny per tool call, possibly minutes apart, so **do not resume on the first click**. Record each decision as it arrives, then check it against what the session still has waiting, and resume only when nothing is left undecided. The session is the source of truth for what is pending: `agent.session(sessionId).pendingApprovals()` (the id field is `approvalId` there, `id` on the `generate()` result).

```typescript
// functions/api/v1/approve.post.ts — called once per decision (one click = one call)
import { z } from 'zod';
import { defineFunction } from '@trayai/helix-sdk';

export const input = z.object({
  sessionId: z.string(),
  approvalId: z.string(),
  approved: z.boolean(),
});

export default defineFunction<typeof input>(async (ctx) => {
  const { sessionId, approvalId, approved } = ctx.input;
  const agent = ctx.agent('support-agent');
  const key = (id: string) => `approval:${sessionId}:${id}`;

  // 1. Record this decision. One key per decision, so two clicks cannot overwrite each other.
  await ctx.kv().setItem(key(approvalId), approved);

  // 2. Ask the session what is still waiting, and line up the decisions recorded so far.
  const pending = await agent.session(sessionId).pendingApprovals();
  const decisions = await Promise.all(
    pending.map(async (p) => ({
      id: p.approvalId,
      approved: await ctx.kv().getItem<boolean>(key(p.approvalId)),
    })),
  );

  // 3. Anything undecided? Stay paused and tell the UI what is left.
  const remaining = decisions.filter((d) => d.approved === null).map((d) => d.id);
  if (remaining.length > 0) return { status: 'awaiting-approval', remaining };

  // 4. Every pending approval is decided: resume, approvals on their own.
  const resumed = await agent.generate({
    sessionId,
    approvals: decisions.map((d) => ({ id: d.id, approved: d.approved === true })),
  });
  await Promise.all(decisions.map((d) => ctx.kv().removeItem(key(d.id))));

  // The model may ask for more approvals after these; the UI handles that the same way.
  return { status: resumed.status, text: resumed.text, pendingApprovals: resumed.pendingApprovals ?? [] };
});
```

- `agent.stream({...})` returns the AI SDK stream result (async — history loads first). `agent.session(id).messages()` returns the whole stored conversation (use it to show a user their past chats), `.page({ limit, cursor, order })` reads a long one a page at a time (`order: 'desc'` starts at the latest message; pass each page's `nextCursor` back), and `.clear()` permanently deletes the conversation — call it for "delete this chat", or at the end of an automated run whose history is not needed afterwards; `agent.sessions()` lists the calling user's sessions for `memory.scope: 'user'` agents.
- **Deployed functions must import the agent module** (e.g. `import '../_agents/support-agent'`) so it registers before `ctx.agent(name)` runs — only `helix dev` auto-loads `_agents/` today. An unknown name throws `Unknown agent "<name>"`.
- Sessions are in-memory under `helix dev` (reset on restart). Deployed sessions persist on the platform by default; `agentSessions` in `helix.config.ts` selects a backend.
- **Try it locally**: `helix dev`, then `helix agent list` / `helix agent chat support-agent` (both beta; chat needs a TTY — relay it to the user).

---

## Configuration (`helix.config.ts`)

```typescript
import { defineConfig } from '@trayai/helix-sdk';

export default defineConfig({
  name: 'my-project',
  authentications: {
    notion: 'uuid',
    salesforce_prod: 'uuid',
  },
  config: {
    apiBaseUrl: process.env.API_BASE_URL ?? 'https://api.example.com',
  },
});
```

- Auth aliases = human-readable names → credential UUIDs. Credentials live on Tray servers, never in code.
- **Manage auth via CLI**: `helix auth add <alias> <uuid>` / `helix auth list`. Do not hand-edit auth entries in helix.config.ts — UUIDs are opaque and easily corrupted.
- Config values are strings (env var compatible).
- Different environments use different **config files**, not env-switching inside one file — see "Multiple environments" below.

### Multiple environments — one config file per target

A config file describes exactly one target (one workspace, one project, one set of aliases and config values). Projects with several targets keep one config file per target and select one per command with `--config`:

```
helix.config.ts               ← default; the target you develop against
helix.production.config.ts    ← another target, named explicitly
```

```bash
helix dev                                          # uses helix.config.ts
helix deploy --config helix.production.config.ts   # deploys the production target
helix auth add stripe <uuid> --config helix.production.config.ts   # writes to that file
```

- Precedence: `--config` flag → `HELIX_CONFIG` env var (useful in CI) → `./helix.config.ts`.
- Writes (`project set`, `workspace set`, `auth add`, first-deploy provisioning) land in the selected file.
- A bare command only ever touches the default file — reaching another target always means naming it explicitly. There is no persisted "current environment" state.
- Share common values between config files with ordinary TypeScript imports (e.g. a `helix.shared.ts` both files spread from); per-target differences (a different credential UUID for the same alias) live in each file.

### LoadedTrayConfig — discriminated union

`loadConfig()` returns `LoadedTrayConfig` with a `kind` discriminant. Always narrow before reading `projectId`.

```typescript
import { loadConfig } from '@trayai/helix-sdk';

const config = await loadConfig();

if (config.kind === 'provisioned') {
  // config.projectId is narrowed to string
  console.log('Project:', config.projectId);
} else {
  // config.kind === 'unprovisioned' — projectId not yet set
  // run: helix project set <uuid>  OR let helix deploy provision one
}

// config.region is always available (default: 'us1')
```

Accessing `config.projectId` without narrowing is a TypeScript compile error.

### requireWorkspaceId

```typescript
import { loadConfig, requireWorkspaceId } from '@trayai/helix-sdk';

const config = await loadConfig();
const workspaceId = requireWorkspaceId(config); // throws WorkspaceIdRequiredError if absent
```

Use in any command that cannot proceed without a workspaceId.

### Hot reload

```typescript
import { ConfigService } from '@trayai/helix-sdk';

ConfigService.subscribe((config) => {
  // called whenever helix.config.ts changes on disk — no restart needed
});
```

### Setting IDs — use CLI verbs, not hand-editing

```bash
helix project set <uuid>           # write projectId (refuses to overwrite without --force)
helix project set <uuid> --force   # overwrite existing projectId
helix workspace set <uuid>         # write workspaceId
helix workspace set <uuid> --force # overwrite existing workspaceId
```

### MCP tools (when `helix mcp` is running)

**Prefer CLI over MCP tools.** Always try `helix project set` / `helix workspace set` first. The MCP tools `tray_set_project_id` / `tray_set_workspace_id` are fallbacks for when the MCP server is reachable but the CLI is not (rare). If the CLI works, never call the MCP tool.

| Tool | Equivalent CLI |
|------|----------------|
| `tray_set_project_id` | `helix project set <uuid>` |
| `tray_set_workspace_id` | `helix workspace set <uuid>` |

Prefer CLI when a terminal is available. Use MCP tools when running inside an agent loop.

---

## Authentication & HTTP

**Core principle**: Credentials NEVER touch function code. The Tray
credential broker forward proxy injects credentials server-side via its
auth template.

See the **helix-auth** skill for the `ctx.http.authed('alias')` API surface.

---

## Function Patterns

### HTTP Function with Validation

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

### Input Validation

- `export const input = z.object({...})` — runtime validates merged input (path + query + body)
- Generic: `defineFunction<typeof input>()` infers `ctx.input` type from schema

### Shared Code

`_shared/` directory for importable utilities. Use `getContext()` to access `ctx` without passing it as parameter.

### Middleware (full platform, not implemented yet)

`_middleware.ts` is a **reserved name** — the underscore prefix already excludes it from routing today, but nothing executes it as middleware yet. When built, the intended pattern is `(ctx, next)` at any directory level, nesting root → nested → handler:

```typescript
// functions/api/v1/_middleware.ts — NOT YET FUNCTIONAL, do not rely on this running
export default async (ctx, next) => {
  const apiKey = ctx.headers['x-api-key'];
  if (!apiKey) throw ctx.error(401, 'API key required');
  ctx.state.apiKey = apiKey;
  await next();
};
```

Don't create one expecting it to run — do the equivalent check inline in each handler, or in a `_shared/` helper each handler calls explicitly.

---

## Observability (`ctx.log`)

```typescript
ctx.log.info('Processing request', { userId: ctx.input.userId });
ctx.log.warn('Rate limit approaching', { remaining: 5 });
ctx.log.error('External API failed', { status: 503 });
ctx.log.debug('Query params', { params: ctx.input });
```

`console.log` captured best-effort. Use `ctx.log` for reliable structured logging.

---

## Development Workflow

1. `helix init my-project` — scaffold with config, skills, MCP
2. `cd my-project && npm install`
3. `helix dev` — dev server at localhost:3000
4. Create/edit files in `functions/` — routes update automatically
5. Test: `curl localhost:3000/your-route`

---

## MCP Server

`helix mcp` starts an MCP stdio server (auto-registered in `.mcp.json`). Available tools:

| Tool | Description |
|------|-------------|
| `tray_get_project_context` | Full project metadata |
| `tray_create_function` | Create handlers with boilerplate |
| `tray_add_authentication` | Add auth alias to helix.config.ts (maps alias → credential UUID) |
| `tray_list_authentications` | List auth aliases already saved in the local `helix.config.ts` (local config only — does NOT reach Tray servers) |
| `tray_list_workspace_authentications` | Discover authentications that exist in the Tray workspace, optionally filtered by service. Read-only fetch from Tray; returns candidate UUIDs to wire in via `tray_add_authentication` |
| `tray_create_authentication_link` | Return a link to the create-authentication page in the Helix dashboard so the developer can create a new credential in the browser. Read-only/stateless (no token, no network); call on a direct request or after the developer confirms following an empty discovery result, then re-discover to wire it in |
| `tray_test_endpoint` | Test endpoint with mock data |
| `tray_get_documentation` | Retrieve SDK documentation |
| `tray_set_project_id` | Write projectId to helix.config.ts (agent-driven `helix project set`) |
| `tray_set_workspace_id` | Write workspaceId to helix.config.ts (agent-driven `helix workspace set`) |
| `tray_set_project_meta` | Set the project's title/description on the Helix Platform (you generate them; requires a provisioned project) |
| `tray_get_deployment_status` | Check one deployment by the Deployment ID from `helix deploy` until `ready` or `error`; on failure relay `errors` |

Resources: `tray://project-context`, `tray://functions/{name}`.

---

## Common Mistakes

- Putting credentials in code/config — always use `ctx.http.authed(alias)`, never raw tokens
- Forgetting `export default` on `defineFunction` — file won't route
- Creating files in `_shared/` expecting them to be routable — underscore prefix = not routable
- Using `console.log` for important logs — use `ctx.log` for structured, execution-scoped logging
- Storing non-JSON-serializable values in `ctx.kv()` — values must stringify cleanly (no circular references)
- Using keys longer than 1024 UTF-8 bytes or values larger than 250 KB in `ctx.kv()`
- Treating `getItem(key) === null` as “key absent” when you may store JSON `null` — use `hasItem(key)` instead
- Relying on `FileMetadata.etag` from `ctx.files()` to be a real content hash in production — it's synthesized from size + lastModified there, unlike dev's real sha1
- Expecting `ctx.files().list()` to recursively match a substring prefix like S3 — it only lists the immediate contents of the folder the prefix resolves to
- POSTing raw bytes to a production `getUploadUrl()` result expecting S3 PUT semantics — it's a `multipart/form-data` endpoint requiring the file part named `fileUploadContentInput`
- Building on agents or tools without telling the user they are **beta** and may change — always say so first
- Putting `defineTool` files under `functions/_agents/` — the agent loader warns and skips them; tools go in `functions/_tools/` and are imported by the agent
- Calling `ctx.agent(name)` in a deployed function without importing the agent module — only `helix dev` auto-loads `_agents/`
