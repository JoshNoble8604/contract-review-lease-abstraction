// The one door to the Tray pipeline: CON-API, an API Management operation in Tray
// (POST /contracts-api). Three actions: contract (start reading a contract), contract_status (CON-P's
// result link, or pending) and contract_forget (delete CON-P's result links).
//
// THE TOKEN IS NOT HERE. The API Management client token lives in a Tray authentication (HTTP
// Bearer Token) under the alias `contractsapi`, added by the platform per request. Nothing in this
// repository, its config or its logs holds the value.

export type BrokerResult = { status: number; body?: unknown };

export type TrayApiContext = {
  config?: Record<string, unknown>;
  http: { authed(alias: string): { post(url: string, opts: Record<string, unknown>): Promise<BrokerResult> } };
};

export const CONTRACTS_API_ALIAS = "contractsapi";

/** Call CON-API. Throws with its own message on a refusal. */
export async function callContractsApi<T>(ctx: TrayApiContext, body: Record<string, unknown>, timeout = 60_000): Promise<T> {
  const url = String(ctx.config?.contractsApiUrl ?? "");
  if (!url) throw new Error("contractsApiUrl is not configured.");
  const res = await ctx.http.authed(CONTRACTS_API_ALIAS).post(url, {
    body,
    headers: { "content-type": "application/json" },
    timeout,
  });
  const data = (typeof res.body === "string" ? safeJson(res.body) : res.body) as any;
  if (res.status < 200 || res.status >= 300) {
    throw new Error(data?.message ? `Tray: ${data.message}` : `Tray returned HTTP ${res.status}`);
  }
  return data as T;
}

function safeJson(s: string): unknown {
  try { return JSON.parse(s); } catch { return { message: s.slice(0, 200) }; }
}
