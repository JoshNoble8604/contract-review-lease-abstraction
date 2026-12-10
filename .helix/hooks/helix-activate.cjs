#!/usr/bin/env node
// helix-activate — SessionStart hook for Helix projects
//
// Injects full Helix context into Claude Code sessions.
// Outputs nothing if not inside a Helix project (no helix.config.ts).

const fs = require('fs');
const path = require('path');

/* Detect Helix project — silent exit if absent */
if (!fs.existsSync(path.join(process.cwd(), 'helix.config.ts'))) {
  process.exit(0);
}

const context = `HELIX PROJECT — Read CLAUDE.md for full reference.

Routing: functions/{path}.{method}.ts -> HTTP {METHOD} /{path}
Suffixes: .get.ts .post.ts .put.ts .patch.ts .delete.ts (no suffix=catch-all)
Dynamic: [paramName] -> ctx.input.paramName
Not routed: any _-prefixed file or directory (e.g. _shared/, _scheduled/, _queues/, _middleware.ts)

Pattern:
  import { defineFunction } from '@trayai/helix-sdk';
  import { z } from 'zod';
  export const input = z.object({ name: z.string() });
  export default defineFunction<typeof input>(async (ctx) => {
    return { created: true, name: ctx.input.name };
  });
defineFunction wraps HTTP handlers. defineAppTrigger (webhooks) is full-platform only,
not yet available — don't use it.

Scheduled (cron) functions: functions/_scheduled/ is a special namespace — every module file
  there must default-export defineSchedule, never defineFunction / HTTP handlers.
  defineSchedule({ cron: '0 6 * * *', timezone: 'Europe/London', handler: async (ctx) => {...} })
  cron is 5-field; timezone is an IANA name (default UTC). Handler ctx has the core surface
  (http, http.authed, kv(), files(), log, config, state) + trigger { scheduledAt, firedAt, isManual }
  but NO request fields (no input/headers/status/error/identity). Schedules fire on the
  deployed platform only — helix dev does not fire them locally.

ctx (available): input, method, path, headers, executionId, status(code), error(code,msg),
  http, http.authed(alias), kv(), files(), log.info/warn/error/debug, config, state, request, identity
ctx (not yet built): queue(name), ai(model)

Response: return obj (200), ctx.status(201), ctx.error(404,'msg'), return null/undefined (204), return Response (passthrough)

CLI: helix dev | helix auth add <alias> <uuid> | helix auth list | helix deploy
Auth: Use 'helix auth add/list' to manage auth aliases. NEVER hand-edit helix.config.ts auth entries — UUIDs corrupt easily.
Skills: .helix/skills/helix-{domain}/SKILL.md`;

// Detect app/ for frontend context
const hasApp = fs.existsSync(path.join(process.cwd(), 'app', 'index.html'));
const frontendContext = hasApp ? `

Frontend (app/): Vite + React SPA on same port as functions.
  Type sharing: import type { output } from '@project/functions/...' (type-only, never runtime)
  Data fetch: fetch('/api/...') — same origin, no CORS, no auth headers
  Components: app/*.tsx (flat) or app/pages/ + app/components/ (larger projects)
  Route priority: functions > static > Vite HMR > SPA fallback (index.html)
  See .helix/skills/helix-frontend/SKILL.md for full conventions.` : '';

try {
  const output = {
    hookSpecificOutput: {
      hookEventName: 'SessionStart',
      additionalContext: context + frontendContext
    }
  };
  process.stdout.write(JSON.stringify(output));
} catch (e) {
  // Silent fail — hook errors must not block Claude Code session
}
