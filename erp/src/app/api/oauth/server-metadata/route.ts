import { baseUrl, SCOPE } from "@/lib/mcp/oauth";

export const dynamic = "force-dynamic";

/** /.well-known/oauth-authorization-server (RFC 8414). */
export function GET(req: Request) {
  const base = baseUrl(req.headers);
  return Response.json({
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/api/oauth/token`,
    registration_endpoint: `${base}/api/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: [SCOPE],
    authorization_response_iss_parameter_supported: true,
  });
}
