import { baseUrl, exchangeCode, refreshTokens, type TokenResult } from "@/lib/mcp/oauth";

export async function POST(req: Request) {
  const f = new URLSearchParams(await req.text());
  const v = (k: string) => f.get(k) ?? undefined;
  const base = baseUrl(req.headers);
  const grant = v("grant_type");
  const r: TokenResult =
    grant === "authorization_code"
      ? await exchangeCode({ code: v("code"), verifier: v("code_verifier"), clientId: v("client_id"), redirectUri: v("redirect_uri"), resource: v("resource") }, base)
      : grant === "refresh_token"
        ? await refreshTokens({ refresh: v("refresh_token"), clientId: v("client_id"), resource: v("resource") }, base)
        : { ok: false, error: "unsupported_grant_type", message: "Use authorization_code or refresh_token" };
  const headers = { "Cache-Control": "no-store", Pragma: "no-cache" };
  return r.ok ? Response.json(r.body, { headers }) : Response.json({ error: r.error, error_description: r.message }, { status: 400, headers });
}
