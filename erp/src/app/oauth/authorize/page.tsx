import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Check, ShieldCheck, X } from "lucide-react";
import { getSession } from "@/lib/auth";
import { ROLE_LABEL } from "@/lib/permissions";
import { baseUrl, checkAuthorize, type AuthorizeParams } from "@/lib/mcp/oauth";
import { LoginLogo } from "@/components/app/logo";
import { Button } from "@/components/ui/button";
import { decide, useAnotherLogin as anotherLogin } from "./actions";

export const metadata = { title: "Connect an AI app" };
export const dynamic = "force-dynamic";

const KEYS = ["client_id", "redirect_uri", "response_type", "code_challenge", "code_challenge_method", "state", "scope", "resource"] as const;

/** Claude / ChatGPT sends the person here: they see which app asks, as whom, and press Allow. */
export default async function AuthorizePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const p: AuthorizeParams = {};
  for (const k of KEYS) if (typeof sp[k] === "string") p[k] = sp[k];
  const c = checkAuthorize(p, baseUrl(await headers()));
  if (!c.ok && c.backTo) redirect(c.backTo);
  if (!c.ok)
    return (
      <Frame>
        <h1 className="font-display text-2xl font-semibold">Cannot connect</h1>
        <p className="mt-2 text-sm text-muted-foreground">{c.message}</p>
      </Frame>
    );
  const user = await getSession();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/oauth/authorize?${new URLSearchParams(p as Record<string, string>)}`)}`);

  return (
    <Frame>
      <h1 className="font-display text-2xl font-semibold">Allow {c.appName} to read the ERP?</h1>
      <p className="ml mt-1">{c.appName} ERP വായിക്കാൻ അനുവദിക്കട്ടെ?</p>
      <p className="mt-4 rounded-lg border bg-muted/40 p-3 text-sm" data-testid="connect-as">
        Connecting as <b>{user.fullName}</b> ({ROLE_LABEL[user.role]})
      </p>
      <ul className="mt-4 grid gap-2 text-sm">
        <li className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-success" /> It can read what you can see in the ERP{user.role === "owner" ? ", including accounts, costs and supplier balances" : ""}.</li>
        <li className="flex gap-2"><X className="mt-0.5 size-4 shrink-0 text-destructive" /> It cannot add, change or delete anything.{user.role === "owner" ? " Later you can let it prepare entries, which count only after you approve them." : ""}</li>
        <li className="flex gap-2"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-muted-foreground" /> What it reads (customer names and phone numbers too) goes to that app. You can disconnect it any time in Connect Claude / ChatGPT.</li>
      </ul>
      {c.onComputer && <p className="mt-4 rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm">This app runs on this computer and gave its own name. Allow it only if you started connecting it yourself just now.</p>}
      <div className="mt-6 grid grid-cols-2 gap-3">
        <form action={decide.bind(null, p, false)}><Button type="submit" variant="outline" size="lg" className="w-full">Don&apos;t allow</Button></form>
        <form action={decide.bind(null, p, true)}><Button type="submit" size="lg" className="w-full">Allow · അനുവദിക്കുക</Button></form>
      </div>
      <p className="mt-4 text-center text-xs text-muted-foreground">You will go back to {c.host}</p>
      <form action={anotherLogin.bind(null, p)} className="mt-2 text-center"><button type="submit" className="text-xs underline">Not {user.name}? Use another login</button></form>
    </Frame>
  );
}

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh items-center justify-center p-6">
      <div className="w-full max-w-md rounded-2xl border bg-card p-6">
        <LoginLogo className="mb-5 h-20 w-auto" />
        {children}
      </div>
    </div>
  );
}
