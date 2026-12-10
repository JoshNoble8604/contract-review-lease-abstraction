// Who can open this app at all. Signing in to the app is granted by Helix app access, separate
// from the roles on Admin controls: someone given a role here still needs app access to open it.
// Tray's API for it (/private/v1/helix/projects/{id}/access) needs a Tray API token, held as a
// Helix authentication under the alias APP_ACCESS_ALIAS; the token never reaches this code.
// Until that authentication exists the screen links to the Helix console instead.

export const APP_ACCESS_ALIAS = "trayapi";
const API = "https://api.tray.io/private/v1/helix/projects";

export type AppAccess = {
  available: boolean;
  reason?: string;
  all_workspace_members?: boolean;
  all_organization_users?: boolean;
  users?: Array<{ id: string; name: string }>;
  console_url: string;
};

export function consoleUrl(config: any): string {
  return `https://app.helix.tray.ai/workspaces/${config?.workspaceId ?? ""}/projects/${config?.helixProjectId ?? ""}/access-control`;
}

function body(res: any): any {
  if (typeof res?.body === "string") { try { return JSON.parse(res.body); } catch { return { message: res.body.slice(0, 200) }; } }
  return res?.body;
}

function client(ctx: any) {
  const project = String(ctx.config?.helixProjectId ?? "");
  if (!/^[0-9a-f-]{36}$/.test(project)) throw new Error("helixProjectId is not configured.");
  return { project, http: ctx.http.authed(APP_ACCESS_ALIAS) };
}

export async function readAccess(ctx: any): Promise<AppAccess> {
  const url = consoleUrl(ctx.config);
  let c;
  try { c = client(ctx); } catch (e: any) { return { available: false, reason: String(e.message), console_url: url }; }
  try {
    const res = await c.http.get(`${API}/${c.project}/access`, { timeout: 20_000 });
    if (res.status < 200 || res.status >= 300) {
      return { available: false, reason: `Tray answered HTTP ${res.status}${body(res)?.message ? `: ${body(res).message}` : ""}`, console_url: url };
    }
    const b = body(res) ?? {};
    return {
      available: true,
      all_workspace_members: !!b.mode?.allWorkspaceMembers,
      all_organization_users: !!b.mode?.allOrganizationUsers,
      users: (b.entries ?? []).map((e: any) => ({ id: String(e.user?.id ?? ""), name: String(e.user?.name ?? "") })).filter((u: any) => u.id),
      console_url: url,
    };
  } catch (e: any) {
    // Most often: no authentication under the alias yet.
    return { available: false, reason: String(e?.message ?? e).slice(0, 200), console_url: url };
  }
}

export async function grantAccess(ctx: any, ids: string[]): Promise<void> {
  const c = client(ctx);
  for (let i = 0; i < ids.length; i += 50) {
    const res = await c.http.post(`${API}/${c.project}/access`, { body: { userIds: ids.slice(i, i + 50) }, headers: { "content-type": "application/json" }, timeout: 20_000 });
    if (res.status < 200 || res.status >= 300) throw new Error(`Tray refused the access change (HTTP ${res.status})${body(res)?.message ? `: ${body(res).message}` : ""}`);
  }
}

export async function revokeAccess(ctx: any, id: string): Promise<void> {
  const c = client(ctx);
  // No content-type on this call: Tray answers 500 to an empty JSON body.
  const res = await c.http.delete(`${API}/${c.project}/access/${encodeURIComponent(id)}`, { timeout: 20_000 });
  if (res.status !== 204 && (res.status < 200 || res.status >= 300)) throw new Error(`Tray refused the access change (HTTP ${res.status})`);
}
