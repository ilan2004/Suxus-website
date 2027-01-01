import "server-only";
import crypto from "node:crypto";
import { and, eq, gt, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { displayNameOf, type Session } from "@/lib/auth";
import { can, roleFromAccess, type Role } from "@/lib/permissions";

/**
 * Sign-in for AI apps (OAuth 2.1 with PKCE, as Claude and ChatGPT expect from an MCP server). A person signs in to the
 * ERP with their own name and PIN and presses Allow; the app then gets a one-hour access token, renewed with a refresh
 * token that changes every time. Every call is checked against the staff row, like the session cookie is.
 */

export const SCOPE = "erp.read";
const CODE_MINUTES = 5;
export const ACCESS_SECONDS = 60 * 60;
/** an app not used for this long must be connected again */
const REFRESH_DAYS = 90;
/** two copies of the same app may refresh at the same moment: the token just replaced still works this long */
const REFRESH_GRACE_MS = 60_000;

const T = schema.mcpConnections;

/* ───────────── small helpers ───────────── */

function key(purpose: string) {
  const s = process.env.ERP_SECRET;
  if (!s && process.env.NODE_ENV === "production") throw new Error("ERP_SECRET is not set");
  // a key of its own per purpose: a session cookie can never pass as an access token, or the other way round
  return crypto.createHmac("sha256", s || "suxus-dev-secret-change-me").update(`mcp:${purpose}`).digest();
}
const hash = (v: string) => crypto.createHash("sha256").update(v).digest("hex");
const random = () => crypto.randomBytes(32).toString("base64url");

function seal(purpose: string, data: unknown) {
  const body = Buffer.from(JSON.stringify(data)).toString("base64url");
  return `${body}.${crypto.createHmac("sha256", key(purpose)).update(body).digest("base64url")}`;
}
function unseal<D>(purpose: string, token: string): D | null {
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra !== undefined) return null;
  const want = crypto.createHmac("sha256", key(purpose)).update(body).digest();
  const got = Buffer.from(sig, "base64url");
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  try {
    return JSON.parse(Buffer.from(body, "base64url").toString()) as D;
  } catch {
    return null;
  }
}

/** The address the request came to (Vercel sets the forwarded host itself). */
export function baseUrl(h: Headers) {
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost";
  return `${/^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? "http" : "https"}://${host}`;
}
export const mcpUrl = (base: string) => `${base}/api/mcp`;

/* ───────────── which apps may connect ───────────── */

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The app behind a return address — null when it is not one we allow. Only Claude, ChatGPT and apps running on the
 * person's own computer (Claude Code, Cursor …) may receive a sign-in, so a made-up "Claude" link cannot collect one.
 */
export function appFor(redirectUri: string): "Claude" | "ChatGPT" | "computer" | null {
  let u: URL;
  try {
    u = new URL(redirectUri);
  } catch {
    return null;
  }
  if (u.username || u.password || u.hash) return null;
  if (u.protocol === "http:" && LOOPBACK.has(u.hostname)) return "computer";
  if (u.protocol !== "https:" || u.port) return null;
  if ((u.hostname === "claude.ai" || u.hostname === "claude.com") && u.pathname === "/api/mcp/auth_callback") return "Claude";
  if (u.hostname === "chatgpt.com" && (u.pathname === "/connector_platform_oauth_redirect" || /^\/connector\/oauth\/[\w-]+$/.test(u.pathname))) return "ChatGPT";
  return null;
}

type Client = { n: string; r: string[] };

/** Registers an app: nothing is stored — the client id itself carries the (signed) name and return addresses. */
export function registerClient(name: unknown, redirectUris: string[]) {
  const n = (typeof name === "string" ? name : "").replace(/[^\p{L}\p{M}\p{N} ._()\-]/gu, "").trim().slice(0, 40) || "AI app";
  return { name: n, clientId: seal("client", { n, r: redirectUris } satisfies Client) };
}

/** A computer app opens a different port each time (RFC 8252): the port is not compared for those. */
function sameRedirect(registered: string, asked: string) {
  if (registered === asked) return true;
  if (appFor(registered) !== "computer" || appFor(asked) !== "computer") return false;
  const [a, b] = [new URL(registered), new URL(asked)];
  return a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search;
}

export type AuthorizeParams = { client_id?: string; redirect_uri?: string; response_type?: string; code_challenge?: string; code_challenge_method?: string; state?: string; scope?: string; resource?: string };
export type AuthorizeCheck =
  | { ok: true; appName: string; onComputer: boolean; host: string; clientId: string; redirectUri: string; codeChallenge: string; state?: string }
  /** backTo null = the return address itself is not trusted: show the problem here, never redirect */
  | { ok: false; message: string; backTo: string | null };

export function checkAuthorize(p: AuthorizeParams, base: string): AuthorizeCheck {
  const client = p.client_id ? unseal<Client>("client", p.client_id) : null;
  if (!client) return { ok: false, message: "This app is not registered. Remove the connector in the app and add it again.", backTo: null };
  const uri = p.redirect_uri ?? (client.r.length === 1 ? client.r[0] : "");
  const app = appFor(uri);
  if (!app || !client.r.some((r) => sameRedirect(r, uri))) return { ok: false, message: "The app's return address is not allowed.", backTo: null };
  const bad = (error: string, message: string): AuthorizeCheck => ({ ok: false, message, backTo: returnUrl(uri, base, { error, error_description: message, state: p.state }) });
  if (p.response_type !== "code") return bad("unsupported_response_type", "response_type must be code");
  if (p.code_challenge_method !== "S256" || !/^[\w-]{43}$/.test(p.code_challenge ?? "")) return bad("invalid_request", "PKCE with S256 is required");
  if (p.resource && !isOurResource(p.resource, base)) return bad("invalid_target", "Unknown resource");
  return { ok: true, appName: app === "computer" ? client.n : app, onComputer: app === "computer", host: new URL(uri).hostname, clientId: p.client_id!, redirectUri: uri, codeChallenge: p.code_challenge!, state: p.state };
}

const isOurResource = (r: string, base: string) => [base, mcpUrl(base)].includes(r.replace(/\/$/, ""));

/** Back to the app, always naming us as the issuer (RFC 9207 — ChatGPT checks it). */
export function returnUrl(redirectUri: string, base: string, params: Record<string, string | undefined>) {
  const u = new URL(redirectUri);
  for (const [k, v] of Object.entries({ ...params, iss: base })) if (v !== undefined) u.searchParams.set(k, v);
  return u.toString();
}

/* ───────────── codes and tokens ───────────── */

/** The person pressed Allow: a one-time code for the app. */
export async function createConnection(user: Session, c: Extract<AuthorizeCheck, { ok: true }>) {
  const db = await getDb();
  // sign-ins that were started and never finished
  await db.delete(T).where(and(isNull(T.refreshHash), lt(T.createdAt, new Date(Date.now() - 86_400_000))));
  const code = random();
  const [row] = await db
    .insert(T)
    .values({ staffId: user.id, sessionVersion: user.v, appName: c.appName, clientId: c.clientId, redirectUri: c.redirectUri, codeChallenge: c.codeChallenge, codeHash: hash(code), codeExpiresAt: new Date(Date.now() + CODE_MINUTES * 60_000) })
    .returning({ id: T.id });
  return { id: row.id, code };
}

export type TokenResult = { ok: true; body: { access_token: string; token_type: "Bearer"; expires_in: number; refresh_token: string; scope: string } } | { ok: false; error: string; message: string };
const refuse = (message: string, error = "invalid_grant"): TokenResult => ({ ok: false, error, message });

const revoke = async (id: number) => (await getDb()).update(T).set({ revokedAt: new Date() }).where(eq(T.id, id));

function tokens(id: number, refresh: string): TokenResult {
  return { ok: true, body: { access_token: seal("access", { c: id, e: Date.now() + ACCESS_SECONDS * 1000 }), token_type: "Bearer", expires_in: ACCESS_SECONDS, refresh_token: refresh, scope: SCOPE } };
}
const freshRefresh = (refresh: string) => ({ refreshHash: hash(refresh), refreshedAt: new Date(), refreshExpiresAt: new Date(Date.now() + REFRESH_DAYS * 86_400_000) });

export async function exchangeCode(p: { code?: string; verifier?: string; clientId?: string; redirectUri?: string; resource?: string }, base: string): Promise<TokenResult> {
  if (!p.code || !p.verifier) return refuse("code and code_verifier are required", "invalid_request");
  if (p.resource && !isOurResource(p.resource, base)) return refuse("Unknown resource", "invalid_target");
  const db = await getDb();
  // claimed in one step, so the same code can never be used twice
  const [row] = await db
    .update(T)
    .set({ codeHash: null })
    .where(and(eq(T.codeHash, hash(p.code)), gt(T.codeExpiresAt, new Date()), isNull(T.revokedAt)))
    .returning();
  if (!row) return refuse("The code is wrong, used or too old");
  const pkce = crypto.createHash("sha256").update(p.verifier).digest("base64url") === row.codeChallenge;
  if (!pkce || p.clientId !== row.clientId || (p.redirectUri !== undefined && p.redirectUri !== row.redirectUri) || !(await holderOf(row))) {
    await revoke(row.id);
    return refuse("The code does not belong to this app");
  }
  const refresh = random();
  await db.update(T).set(freshRefresh(refresh)).where(eq(T.id, row.id));
  return tokens(row.id, refresh);
}

export async function refreshTokens(p: { refresh?: string; clientId?: string; resource?: string }, base: string): Promise<TokenResult> {
  if (!p.refresh) return refuse("refresh_token is required", "invalid_request");
  if (p.resource && !isOurResource(p.resource, base)) return refuse("Unknown resource", "invalid_target");
  const db = await getDb();
  const old = hash(p.refresh);
  const live = and(isNull(T.revokedAt), gt(T.refreshExpiresAt, new Date()));
  const [cur] = await db.select().from(T).where(and(sql`(${T.refreshHash} = ${old} or ${T.prevRefreshHash} = ${old})`, live));
  if (!cur) return refuse("The connection has ended — connect again");
  // public clients send their client_id with every refresh
  if (p.clientId !== cur.clientId) return refuse("The token belongs to another app");
  if (!(await holderOf(cur))) return (await revoke(cur.id), refuse("This user's sign-in has changed — connect again"));
  // The next token is worked out from the old one, so two copies of an app refreshing together get the SAME new token
  const next = crypto.createHmac("sha256", key("refresh")).update(p.refresh).digest("base64url");
  if (cur.refreshHash === old) await db.update(T).set({ ...freshRefresh(next), prevRefreshHash: old }).where(and(eq(T.id, cur.id), eq(T.refreshHash, old), isNull(T.revokedAt)));
  else if (Date.now() - (cur.refreshedAt?.getTime() ?? 0) > REFRESH_GRACE_MS) {
    // a token that was replaced a while ago turns up again: somebody has a copy, so the connection is ended
    await revoke(cur.id);
    return refuse("This token was already used — connect again");
  }
  return tokens(cur.id, next);
}

/** The connection's user as they are now — null when removed, inactive, or their PIN / role changed since. */
async function holderOf(row: { staffId: number; sessionVersion: number }): Promise<{ id: number; name: string; role: Role } | null> {
  const db = await getDb();
  const S = schema.staff;
  const [u] = await db.select({ id: S.id, name: S.name, displayName: S.displayName, access: S.access, status: S.status, v: S.sessionVersion }).from(S).where(eq(S.id, row.staffId));
  const role = roleFromAccess(u?.access);
  return u && role && u.status === "Active" && u.v === row.sessionVersion ? { id: u.id, name: displayNameOf(u), role } : null;
}

export type McpUser = { id: number; name: string; role: Role; connectionId: number; appName: string; clientId: string; /** may prepare entry drafts: switched on by the owner for this connection */ canDraft: boolean };

/** Who an access token speaks for, checked against the database on every call. */
export async function userOfToken(token: string): Promise<McpUser | null> {
  const t = unseal<{ c: number; e: number }>("access", token);
  if (!t || typeof t.c !== "number" || typeof t.e !== "number" || t.e < Date.now()) return null;
  const db = await getDb();
  const [row] = await db.select().from(T).where(and(eq(T.id, t.c), isNull(T.revokedAt), isNotNull(T.refreshHash)));
  const user = row && (await holderOf(row));
  if (!user) return null;
  if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000) await db.update(T).set({ lastUsedAt: new Date() }).where(eq(T.id, row.id));
  return { ...user, connectionId: row.id, appName: row.appName, clientId: row.clientId, canDraft: row.canDraft && can(user.role, "money") };
}
