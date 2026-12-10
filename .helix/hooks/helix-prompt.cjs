#!/usr/bin/env node
// helix-prompt — UserPromptSubmit hook for Helix projects
//
// Re-injects condensed Helix conventions on every prompt.
// Self-sufficient: contains enough to produce correct code even if
// CLAUDE.md and SessionStart context have been compressed away.
// Outputs nothing if not inside a Helix project (no helix.config.ts).

const fs = require('fs');
const path = require('path');

// Consume stdin to prevent broken pipe — UserPromptSubmit hooks receive
// { prompt: "..." } but we only need the trigger, not the content.
let input = '';
process.stdin.on('data', chunk => { input += chunk; });
process.stdin.on('end', () => {
  /* Detect Helix project — silent exit if absent */
  if (!fs.existsSync(path.join(process.cwd(), 'helix.config.ts'))) {
    process.exit(0);
  }

  const hasApp = fs.existsSync(path.join(process.cwd(), 'app', 'index.html'));
  const frontendLine = hasApp ? '\nFrontend: app/ uses Vite+React. import type from @project/functions/*, fetch same-origin.' : '';

  const reminder = `HELIX — functions/{path}.{method}.ts routing. defineFunction + z.object input.
ctx available: input, method, path, headers, executionId, http, http.authed(alias), kv(), files(), log, config, status(), error(), state, request, identity
ctx not yet built: queue(), ai()
CLI: helix dev | helix auth add/list | helix deploy
Auth config: use 'helix auth add <alias> <uuid>' — never hand-edit helix.config.ts auth entries.${frontendLine}`;

  try {
    const output = {
      hookSpecificOutput: {
        hookEventName: 'UserPromptSubmit',
        additionalContext: reminder
      }
    };
    process.stdout.write(JSON.stringify(output));
  } catch (e) {
    // Silent fail — hook errors must not block Claude Code session
  }
});
