"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { audit } from "@/lib/audit";
import { endSession, getSession } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { baseUrl, checkAuthorize, createConnection, returnUrl, type AuthorizeParams } from "@/lib/mcp/oauth";

const here = (p: AuthorizeParams) => `/oauth/authorize?${new URLSearchParams(Object.entries(p).filter((e): e is [string, string] => typeof e[1] === "string"))}`;

/** Allow / Don't allow. Everything is checked again here: the form's values come from the browser. */
export async function decide(p: AuthorizeParams, allow: boolean) {
  const base = baseUrl(await headers());
  const c = checkAuthorize(p, base);
  if (!c.ok) redirect(here(p));
  if (!allow) redirect(returnUrl(c.redirectUri, base, { error: "access_denied", state: c.state }));
  const user = await getSession();
  if (!user) redirect(`/login?next=${encodeURIComponent(here(p))}`);
  const { id, code } = await createConnection(user, c);
  await audit(await getDb(), user, "create", "mcp_connection", id, `Allowed ${c.appName} to read the ERP`);
  redirect(returnUrl(c.redirectUri, base, { code, state: c.state }));
}

export async function useAnotherLogin(p: AuthorizeParams) {
  await endSession();
  redirect(`/login?next=${encodeURIComponent(here(p))}`);
}
