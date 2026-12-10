// Calls to this app's own functions. The app sits behind Tray sign-in: a call that bounces to
// the authorize endpoint is the first hit of a fresh session, so it reloads once to complete
// the handshake, and only reports a problem if it bounces again.

const REAUTH_KEY = "contracts_reauth_attempted";

export class SignInError extends Error {}
/** A refusal or failure from one of the app's functions, with the reason it gave. */
export class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }

/** The reason a function gave (ctx.error's message), not the raw response body. */
function messageOf(text: string): string {
  try {
    const j = JSON.parse(text);
    const m = j?.message ?? j?.statusMessage ?? j?.data?.message ?? j?.error;
    if (typeof m === "string" && m.trim()) return m.trim().slice(0, 400);
  } catch { /* not JSON */ }
  return /^\s*</.test(text) ? "" : text.trim().slice(0, 200);
}

async function request<T>(path: string, init: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { credentials: "include", cache: "no-store", redirect: "manual", ...init,
      headers: { accept: "application/json", ...(init.headers ?? {}) } });
  } catch {
    throw new SignInError("Couldn't reach the app. Refresh, and check you're signed in to Tray.");
  }
  if (res.type === "opaqueredirect" || res.status === 0 || res.status === 302) {
    if (!sessionStorage.getItem(REAUTH_KEY)) {
      sessionStorage.setItem(REAUTH_KEY, "1");
      window.location.reload();
      await new Promise(() => {});
    }
    throw new SignInError("Your Tray session isn't authorised for this app. Sign in and retry.");
  }
  sessionStorage.removeItem(REAUTH_KEY);
  const text = await res.text();
  if (!res.ok) throw new ApiError(res.status, messageOf(text) || `${path} failed (HTTP ${res.status})`);
  if (!(res.headers.get("content-type") ?? "").includes("application/json")) {
    throw new SignInError("Tray returned a sign-in page — you're signed out.");
  }
  return JSON.parse(text) as T;
}

/** A read. One that comes back "try again" (503: the file store was slow) is tried once more
 *  after a moment before the error is shown; reads change nothing, so repeating one is safe. */
export async function getJson<T>(path: string): Promise<T> {
  try { return await request<T>(path, { method: "GET" }); }
  catch (e) {
    if (!(e instanceof ApiError) || e.status !== 503) throw e;
    await new Promise((r) => setTimeout(r, 1500));
    return request<T>(path, { method: "GET" });
  }
}
export const postJson = <T,>(path: string, body: unknown) =>
  request<T>(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
