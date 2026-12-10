# Helix — Frontend (app/)

SPA frontend conventions for Helix projects with `app/` directory. Covers file organization, type sharing, data fetching, and Vite configuration.

**Read when**: creating or editing frontend components, fetching data from functions, importing types, or configuring Vite.

---

## When app/ Exists

Projects scaffolded with `helix init --with-app` include an `app/` directory with a Vite + React SPA. The dev server serves both functions and the SPA on the same port — no CORS, no proxy config.

```
my-project/
├── functions/          # Backend — file-system routed
│   ├── health.get.ts
│   └── api/v1/users.get.ts
├── app/                # Frontend — Vite + React SPA
│   ├── index.html      # Vite entry point (links the default favicon)
│   ├── main.tsx        # React root render
│   ├── App.tsx         # Root component
│   ├── App.css         # Plain CSS styles (no framework bundled — bring your own)
│   ├── vite.config.ts  # Vite config with @project alias
│   ├── tsconfig.json   # TS config with @project paths
│   └── public/
│       └── favicon.svg # Default favicon
├── helix.config.ts
└── package.json
```

---

## Type Sharing (Functions -> App)

Import **types only** from function files using the `@project/*` path alias. Never import runtime code from functions.

### Pattern

```typescript
// functions/api/v1/users.get.ts
import { z } from 'zod';
import { defineFunction } from '@trayai/helix-sdk';

export const output = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string().email(),
});

export default defineFunction(async (ctx) => {
  return { id: 'usr_1', name: 'Alice', email: 'alice@example.com' };
});
```

```typescript
// app/pages/Users.tsx
import type { z } from 'zod';
import type { output } from '@project/functions/api/v1/users.get';

type User = z.infer<typeof output>;

// Now User = { id: string; name: string; email: string }
```

### Rules

- **`import type` only** — never `import` (runtime imports from function files will fail in the browser)
- Export Zod schemas as named exports (`export const output = z.object(...)`)
- Use `z.infer<typeof schema>` to derive TypeScript types
- The `@project/*` alias maps to the project root (`../*` from `app/`)

---

## Data Fetching

Same origin, same port. No base URL, no CORS headers, no auth headers needed for function calls.

### Pattern

```typescript
// Simple fetch — same origin
const res = await fetch('/api/v1/users');
const users: User[] = await res.json();

// With error handling
async function fetchUsers(): Promise<User[]> {
  const res = await fetch('/api/v1/users');
  if (!res.ok) throw new Error(`${res.status}: ${res.statusText}`);
  return res.json();
}
```

### Rules

- Use relative paths: `/health`, `/api/v1/users` — never `http://localhost:3000/...`
- Function routes take priority over SPA routes — if `/api/v1/users.get.ts` exists, `fetch('/api/v1/users')` hits the function
- POST/PUT/PATCH: set `Content-Type: application/json` and `JSON.stringify` the body
- No auth headers for same-origin function calls — auth is handled server-side via `ctx.http.authed()`

---

## Component Organization

### Small Projects (< 10 components)

Flat in `app/`:

```
app/
├── App.tsx
├── UserList.tsx
├── UserForm.tsx
└── Dashboard.tsx
```

### Larger Projects

Split into `pages/` and `components/`:

```
app/
├── App.tsx
├── pages/
│   ├── Dashboard.tsx
│   └── Users.tsx
└── components/
    ├── UserList.tsx
    └── UserForm.tsx
```

---

## Vite Configuration

`app/vite.config.ts` — the `@project` alias must match `tsconfig.json` paths:

```typescript
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@project': path.resolve(__dirname, '..'),
    },
  },
});
```

Do not modify the `@project` alias or add `server` config — the dev server handles port and middleware mode.

---

## Route Priority

When both a function route and an SPA route could match:

1. Function routes (file-system routing in `functions/`)
2. Static assets in `app/` (images, CSS, JS bundles)
3. Vite HMR/module requests (`/@vite/`, `/@fs/`, etc.)
4. SPA fallback (`index.html` for client-side routing)

If you create `functions/dashboard.get.ts`, requests to `/dashboard` hit the function, not the SPA. Avoid naming conflicts between function routes and SPA client-side routes.

---

## Common Mistakes

| Mistake | Fix |
|---------|-----|
| `import { output } from '@project/functions/...'` | Use `import type` — runtime imports fail in browser |
| `fetch('http://localhost:3000/api/...')` | Use relative path: `fetch('/api/...')` |
| Adding CORS headers to functions | Same origin — no CORS needed |
| Adding `server.port` in `vite.config.ts` | Dev server manages Vite in middleware mode |
| `import { defineFunction } from '@trayai/helix-sdk'` in app/ | SDK is server-only — never import in frontend code |
| Creating `app/api/` directory | API routes go in `functions/`, not `app/` |
| Hardcoding auth tokens in fetch headers | Auth is server-side via `ctx.http.authed()` — frontend just calls endpoints |
