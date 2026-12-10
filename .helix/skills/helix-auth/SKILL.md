# Helix — Authentication & HTTP

**Status**: Available

## Purpose

Covers HTTP requests and the auth alias configuration. The authed HTTP
surface (`ctx.http.authed(alias)`) routes through the Tray credential
broker via a forward-proxy model: the SDK sends literal request values
plus the auth alias's credential UUID to the broker, which injects
credentials and forwards to the upstream. Credentials never reach
function code.

## When to Use

- Making HTTP requests to third-party APIs
- Configuring auth aliases in `helix.config.ts`
- Testing a credential or probing an API before writing a handler (see
  "Testing Credentials WITHOUT the Dev Server" below)

## CLI Commands (Use These — Do NOT Hand-Edit helix.config.ts)

**CRITICAL**: Always use the CLI to manage auth aliases. Never manually edit `helix.config.ts` — hand-editing risks corrupting UUIDs.

| Command | Description |
|---------|-------------|
| `helix workspace select [name]` | **Interactive**: discover the Tray workspaces you can access, pick one, and write it as `workspaceId` — the terminal equivalent of the `tray_list_workspaces` chat flow below |
| `helix workspace create <name>` | Create a workspace when none exists (or the developer wants a new one), then `helix workspace set <id>` with the id it prints. Needs no terminal, so you can run it directly — ask the developer for a name first, and never create one unprompted when they already have a workspace |
| `helix auth connect [service]` | **Interactive**: discover the workspace's authentications (optionally filtered by service), pick one, confirm an alias, and write it — the terminal equivalent of the chat flow below |
| `helix auth connect --new [service]` | **Interactive**: none exists yet? Open the dashboard to create one, wait, then discover and wire it in — one command (`--no-open` prints the link instead) |
| `helix auth add <alias> <uuid>` | Add an auth alias when you already know the credential UUID (validates alias + UUID format) |
| `helix auth list` | List all configured auth aliases |

```bash
helix auth connect github        # pick from the GitHub auths in your workspace
helix auth connect --new github  # create one in the browser first, then wire it in
helix auth add salesforce_prod 1a0fbf5c-2c9e-4aa1-ada3-ccbba65019ab
helix auth list
```

All of these accept `--config <path>` to read/write a config file other than the default
`./helix.config.ts` — used by projects that keep one config file per environment target
(e.g. `helix auth add stripe <uuid> --config helix.production.config.ts` wires the alias
into the production target's file, mapping the same alias name to a different credential
UUID per target). Without the flag (or the `HELIX_CONFIG` env var), only the default file
is ever touched.

`helix auth connect` needs a terminal (it shows an arrow-key picker), so it is a
**self-serve** path for the developer. When you (the agent) need to wire an auth
from chat, use the MCP discovery flow below instead — or tell the developer to
run `helix auth connect <service>` themselves.

### Auth Configuration (Read-Only Reference)

The CLI writes to `helix.config.ts`. The result looks like:

```typescript
// helix.config.ts — managed by CLI, do not hand-edit
authentications: {
  salesforce_prod: '1a0fbf5c-2c9e-4aa1-ada3-ccbba65019ab',
  jira_prod:       '7b2e4f91-3d1a-4c8b-9e5f-1234567890ab',
},
```

## Setting the Workspace (Prerequisite — Agent Flow)

A `workspaceId` in `helix.config.ts` is a hard prerequisite for `helix deploy`
and for connecting an authentication. When it is missing (a tool reports
"No workspaceId in helix.config.ts", or `tray_get_project_context` shows none),
do **NOT** ask the developer to hand-copy a UUID from the dashboard. Discover the
workspaces they can access and let them pick — entirely in chat:

1. **Discover** — call `tray_list_workspaces({})` (optionally `{ name: "acme" }`
   to filter, case- and separator-insensitive). It returns `workspaces` — each
   candidate with `id` (the workspace UUID), `name`, `type`, `role` (the viewer's
   role), and `current` — plus `currentWorkspaceId` and `truncated`.
2. **Present** — show the candidates (name · type · role) and let the developer
   pick. With more than 4, print a numbered list in chat and ask for the number
   rather than using a 4-option picker; always list every candidate.
3. **Write** — call `tray_set_workspace_id({ id })` with the chosen candidate's
   **`id`** (it is written verbatim as `workspaceId`, no translation). The
   previously-blocked deploy / auth action can then proceed.

**Changing an existing workspace (reselection).** `tray_list_workspaces` flags
the active workspace `current: true` and echoes `currentWorkspaceId`. To switch,
call `tray_set_workspace_id({ id, force: true })` — without `force` it refuses to
overwrite and returns an "already set" error. If the developer's pick equals
`currentWorkspaceId`, it is already set: do not re-write it.

**No workspaces / not logged in.** If `tray_list_workspaces` returns an empty
list, the developer has no workspace to build in — never fabricate an id. Ask
what to call one, then run `helix workspace create <name>` and
`tray_set_workspace_id` with the id it prints. Only offer this when the list is
genuinely empty; when they already have workspaces, help them pick one instead.
If it returns a "run `helix login`" error, ask them to log in first (the MCP
tool cannot prompt over stdio).

> Self-serve terminal path: the developer can run `helix workspace select`
> instead, which shows an arrow-key picker and writes the same `workspaceId`.

## Discovering & Wiring Workspace Authentications (Agent Flow)

When the developer asks to use a service credential (e.g. "post an issue to
GitHub", "use our Salesforce auth"), do **not** ask them to hand-copy a UUID.
Discover the real authentications in their Tray workspace and wire the chosen
one in. This runs entirely in chat (no terminal picker) using two MCP tools.

**Prerequisite**: the project needs a `workspaceId` and a logged-in token. If
the `workspaceId` is missing, run the **Setting the Workspace** flow above
(`tray_list_workspaces` → `tray_set_workspace_id`) before discovering auths; if
the token is missing, guide the developer to `helix login` first.

1. **Discover** — call `tray_list_workspace_authentications({ service: "github" })`.
   It fetches the workspace's authentications from Tray, filtered to that
   service, and returns candidates with `id` (the credential UUID), `name`,
   `service`, `creator`, `created`, and `scopes`. Omit `service` to list all.
2. **Present** — let the developer pick, showing enough detail on each
   candidate (name, service, creator, created date, scopes) to disambiguate.
   **Choose how to present based on the count:**
   - **4 or fewer candidates** — use a multiple-choice question picker (one
     option per candidate) so they can click.
   - **More than 4 candidates** — do **NOT** use the picker: it only shows 4
     options and would silently drop the rest. Instead print the **full
     numbered list in chat** (`1.`, `2.`, … one line per candidate) and ask the
     developer to **reply with the number** of the one to use. Always list
     **every** matching authentication — never truncate the candidate set.
   A workspace often has several authentications for one service.
3. **Propose an alias** — derive a friendly alias from the service (`github`).
   If that alias is already in `helix.config.ts`, disambiguate (`github_2`).
   Confirm the alias with the developer before writing.
4. **Wire it in** — call `tray_add_authentication({ alias, uuid })` using the
   chosen candidate's **`id`** as the `uuid`. That id is broker-compatible, so
   `ctx.http.authed(alias)` resolves it at runtime with no translation.

### Creating a new authentication (none exists, or on request)

When the developer needs an authentication that isn't in the workspace yet, hand
them a link to the create-authentication page in the Helix dashboard with
`tray_create_authentication_link({ service })`. The developer creates the auth
in the browser (the dashboard owns the OAuth popup, login, and cookies — none of
that can happen from here), then you loop back through the discover-then-wire
flow above to persist it. **Never fabricate an alias or invent a UUID.**

> Self-serve terminal path: in a terminal the developer can run
> `helix auth connect --new [service]` to do this create-then-wire in one
> command — it opens the same dashboard page, waits, then discovers and wires the
> new auth. The MCP tool is the chat-side, link-only half of the same flow.

There are **two triggers** for the create-link tool:

- **Empty discovery result** — when `tray_list_workspace_authentications` returns
  no candidates for the service, tell the developer plainly that none exists and
  **ask whether to create one** (e.g. "You don't have a `<service>`
  authentication yet — shall I set one up?"). Call
  `tray_create_authentication_link({ service })` **only after they confirm**. Do
  **not** call it automatically on an empty result, and do not treat the empty
  listing as carrying a link — `tray_list_workspace_authentications` only reports
  what exists.
- **Direct request** — when the developer simply asks to create or add an
  authentication ("create a new Stripe auth", "add another GitHub login"), the
  explicit ask **is** the confirmation: call
  `tray_create_authentication_link({ service })` straight away, even if auths for
  that service already exist. No extra "shall I?" round-trip.

In both cases:

1. Present the returned `url` as the **full, bare `https://…` URL on its own
   line** — visible and selectable. A short label line above it is fine, but the
   raw URL itself must be shown. Do **not** hide it behind Markdown link text like
   `[open here](<url>)` (in a terminal without OSC-8 hyperlink support that leaves
   nothing to click *or* copy), and **never** wrap it in backticks or a code
   fence (renders as non-clickable monospace). Include the `instructions` so they
   know to complete any OAuth popup. Note: opening on click is ultimately a
   terminal/client capability — most auto-linkify a bare URL (cmd-click on macOS,
   ctrl-click on Linux/VS Code) — so keeping the raw URL visible guarantees the
   developer can always copy it even when click isn't supported.
2. **Wait for the developer to say they're done.** There is **no automatic
   completion signal** — the browser does not notify you. Do not poll or guess.
3. Once they confirm, **loop back to step 1 of the discover-then-wire flow**:
   re-run `tray_list_workspace_authentications({ service })` (the new auth now
   appears — its `id` is the same UUID), propose and confirm an alias, then call
   `tray_add_authentication({ alias, uuid })`. If the developer abandoned the
   OAuth popup, discovery surfaces nothing (only completed auths are returned) —
   don't wire anything; offer the link again.

**Truncated results?** If the response includes `truncated: true`, the workspace
has more authentications than the safety cap, so the list is partial. The
`service` filter is applied after the cap, so narrowing it will not surface the
missing entries — if the authentication you need is not listed, ask the developer
to find it in the Tray dashboard.

> `tray_list_workspace_authentications` discovers auths that exist on Tray;
> `tray_list_authentications` only lists aliases already saved in the local
> `helix.config.ts`. They are different tools — use discovery to find a
> credential, then `tray_add_authentication` to persist the pick.

## Signed S3 URLs (`s3Sign` — AWS/S3 auths only)

For an AWS/S3 authentication, the authed client can mint a **presigned S3 URL**
— a time-limited URL used against S3 directly, with no credentials attached:

```typescript
const aws = ctx.http.authed('aws-s3');
const download = await aws.s3Sign(
  'https://my-bucket.s3.eu-west-1.amazonaws.com/reports/summary.pdf',
); // { url, method, expiresAt } — GET, 15 min by default
const upload = await aws.s3Sign(
  'https://my-bucket.s3.eu-west-1.amazonaws.com/incoming/video.mp4',
  { method: 'PUT', expiresIn: 3600 },
);
```

- `url` must be the full `https:` object URL — path-style
  (`https://s3.<region>.amazonaws.com/<bucket>/<key>`) or virtual-hosted
  (`https://<bucket>.s3.<region>.amazonaws.com/<key>`).
- `method`: `GET` (default) / `PUT` / `POST` / `DELETE` / `HEAD`; the URL only
  works with the method it was signed for. `expiresIn` seconds, default 900,
  max 604800 (one week).
- Transfers with the signed URL bypass the 16 MB authed-call body cap — signed
  `PUT` URLs are the way to move large objects.
- Non-AWS authentications are rejected. Treat the returned URL like a secret
  until it expires.

To mint one **without a dev server**, use the `tray_s3_sign` MCP tool (same
`authentication` alias-or-UUID argument as `tray_call_credential_broker`, plus
`url`, optional `method`/`expiresIn`). Result:
`{ "kind": "signed", "signed": { "url", "method", "expiresAt" } }` or
`{ "kind": "brokerError", ... }`.

## APIs Without a Dedicated Service (Generic Authentication)

If the developer's API is **not** one of the services offered when creating an authentication
(the service picker in the dashboard, or `tray_list_authentication_templates`), do not tell them
it is unsupported. Any API that authenticates with a token, an API key or a username and password
works through one of three generic services. Pick the one that matches, have the developer
create it, and wire the alias as usual. The function code is identical to any other alias:
`ctx.http.authed(alias)`. Never build `Authorization` headers yourself.

| The API expects… | Generic service |
|------------------|-----------------|
| `Authorization: Bearer <token>` | **HTTP Bearer Token** |
| Username and password (or API token as the password) | **HTTP Basic Authentication** |
| A token or key in a named header or in the query string | **Custom Token Authentication** |

To create it:
- **In a terminal**: the developer runs `helix auth connect --new`, chooses the generic service in
  the dashboard, and the CLI writes the alias when it finds the new authentication.
- **From chat / an agent loop** (no terminal, so the CLI only prints the link): call
  `tray_create_authentication_link`, ask the developer to create it in the browser, then use
  `tray_list_workspace_authentications` and `tray_add_authentication` to wire the alias.

**Custom Token Authentication** form: Token; Location = `header` (the default) or `query`;
Location Value = the header name (e.g. `X-Api-Key`) or query parameter (e.g. `api_key`); Pin to
domain (optional, recommended: the only domain the credential may be sent to, e.g.
`api.vendor.com`).

**Not covered**: OAuth 1.0a, request signatures (HMAC), AWS Signature v4, OAuth 2.0 sign-in with
token refresh (use the service's own entry if listed), and digest auth. Tell the developer it is
not supported yet.

**Debugging**: an upstream `401` usually means the authentication was created with the wrong
values or Location. Re-check the token, Location and Location Value with the developer, or call
the API's cheapest read endpoint with `tray_call_credential_broker` to see its error. Do not point
a real credential at a third-party echo service to inspect it: the real secret would be sent
there.

## Unauthenticated HTTP

```typescript
// Direct request — no broker, still logged
const weather = await ctx.http
  .get('https://api.open-meteo.com/v1/forecast', {
    searchParams: { latitude: 51.5, longitude: -0.1 },
  })
  .json();
```

## Testing Credentials WITHOUT the Dev Server

**Use the `tray_call_credential_broker` MCP tool to test a credential and a
request payload directly.** It calls the Tray credential broker over the same
forward-proxy path `ctx.http.authed()` uses at runtime — using *your local Tray
login* (`helix login`) — but needs **no running dev server and no throwaway
endpoint**.

Reach for this whenever you would otherwise be tempted to scaffold a temporary
function and run `helix dev` just to see what an API returns. Prefer it for:

- Confirming a credential actually authenticates before wiring it into a handler
- Discovering an upstream API's request/response shape dynamically
- Iterating on headers, query params, and body payloads quickly

```
tray_call_credential_broker {
  "authentication": "notion",                       // alias from helix.config.ts, or a raw UUID
  "method": "POST",
  "url": "https://api.notion.com/v1/databases/abc/query",
  "body": { "filter": { "property": "Status", "equals": "Done" } }
}
```

The result is one of:

- `{ "kind": "upstream", "upstream": { "status", "headers", "body" } }` — the
  broker authenticated and forwarded to the API; inspect the real response.
- `{ "kind": "brokerError", "brokerStatus", "body" }` — the broker rejected the
  call before reaching the API (not logged in / expired login, unknown
  authentication, or a malformed request). Fix the cause and retry.

Rules:

- **Never** set an `Authorization` header or put API keys in `headers`/`body` —
  the broker injects the real credentials server-side. Send only the literal,
  non-secret parts of the request.
- `url` must be **https**. `body` must be a JSON **object**.
- The call runs against the project's current `env` (`helix.config.ts`). If you
  get a "not logged in" error, run `helix login`.

This is the preferred way to validate auth and explore APIs. Only start
`helix dev` when you actually need to exercise a function end-to-end.

## Common Mistakes

- **Hand-editing `helix.config.ts` auth entries** — use `helix auth add` / `helix auth list`. Hand-editing corrupts UUIDs.
- **Hardcoding credentials** — never put API keys or tokens in code.
- **Building auth headers manually** — the broker handles all signing strategies. Don't add `Authorization` headers yourself.
- **Spinning up `helix dev` just to test auth** — use `tray_call_credential_broker` to hit the broker directly; no server or scaffold endpoint needed.
