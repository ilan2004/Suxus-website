import { z } from "zod";
import { appFor, registerClient, SCOPE } from "@/lib/mcp/oauth";

const Body = z.object({ client_name: z.unknown().optional(), redirect_uris: z.array(z.string().max(300)).min(1).max(5) });
const NO_STORE = { "Cache-Control": "no-store" };

/** Dynamic client registration (RFC 7591). Gives no access by itself: a person must still sign in and press Allow. */
export async function POST(req: Request) {
  const text = await req.text();
  let raw: unknown = null;
  try {
    raw = text.length <= 10_000 ? JSON.parse(text) : null;
  } catch {}
  const b = Body.safeParse(raw);
  if (!b.success) return Response.json({ error: "invalid_client_metadata", error_description: "redirect_uris is required" }, { status: 400, headers: NO_STORE });
  if (!b.data.redirect_uris.every((u) => appFor(u)))
    return Response.json({ error: "invalid_redirect_uri", error_description: "Only Claude, ChatGPT and apps on your own computer can connect" }, { status: 400, headers: NO_STORE });
  const { name, clientId } = registerClient(b.data.client_name, b.data.redirect_uris);
  return Response.json(
    { client_id: clientId, client_id_issued_at: Math.floor(Date.now() / 1000), client_name: name, redirect_uris: b.data.redirect_uris, grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none", scope: SCOPE },
    { status: 201, headers: NO_STORE },
  );
}
