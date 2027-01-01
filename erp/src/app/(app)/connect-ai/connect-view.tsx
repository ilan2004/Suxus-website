"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Copy, Unplug } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { disconnectApp, setDrafting } from "@/lib/actions/mcp";

type Row = { id: number; canDraft: boolean | null; app: string; who: string; createdAt: string; lastUsedAt: string | null };
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" });

export function ConnectView({ url, rows, everyone }: { url: string; rows: Row[]; /** the Owner sees every user's connections */ everyone: boolean }) {
  const router = useRouter();
  const [busy, start] = React.useTransition();
  const copy = (text: string) => navigator.clipboard.writeText(text).then(() => toast.success("Copied"), () => toast.error("Could not copy — select the text instead"));
  const code = `claude mcp add --transport http suxus-erp ${url}`;

  return (
    <div className="grid max-w-3xl gap-4">
      <Box title="Address" ml="വിലാസം">
        <CopyLine text={url} onCopy={copy} />
      </Box>
      <Box title="Claude (web, computer, phone)">
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          <li>On claude.ai open Settings → Connectors → Add custom connector.</li>
          <li>Name: SUXUS ERP. Paste the address above and add it, then press Connect.</li>
          <li>Sign in here with your name and PIN, and press Allow.</li>
        </ol>
        <p className="mt-2 text-sm text-muted-foreground">Added once, it also works in Claude on your computer and phone.</p>
      </Box>
      <Box title="ChatGPT">
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          <li>On chatgpt.com open Settings, turn on Developer mode, and create a new app / connector.</li>
          <li>Paste the address above and choose OAuth for sign-in.</li>
          <li>Sign in here with your name and PIN, and press Allow.</li>
        </ol>
        <p className="mt-2 text-sm text-muted-foreground">ChatGPT offers this only on some plans, and moves the menu from time to time.</p>
      </Box>
      <Box title="Claude Code">
        <CopyLine text={code} onCopy={copy} />
        <p className="mt-2 text-sm text-muted-foreground">Then type /mcp in Claude Code and sign in.</p>
      </Box>
      <Box title={everyone ? "Connected now (everyone)" : "Connected now"} ml="ഇപ്പോൾ ബന്ധിപ്പിച്ചവ">
        {rows.length === 0 && <p className="text-sm text-muted-foreground">Nothing is connected.</p>}
        <ul className="grid gap-2">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-3 rounded-lg border p-3 text-sm" data-testid="connection">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{r.app} · {r.who}</p>
                <p className="text-xs text-muted-foreground">Connected {when(r.createdAt)}{r.lastUsedAt ? ` · last used ${when(r.lastUsedAt)}` : " · not used yet"}</p>
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() =>
                  start(async () => {
                    const res = await disconnectApp(r.id);
                    if (res.ok) toast.success(`${r.app} disconnected`);
                    else toast.error(res.error);
                    router.refresh();
                  })
                }
              >
                <Unplug /> Disconnect
              </Button>
              {r.canDraft !== null && (
                <label className="flex w-full items-center gap-3 border-t pt-3">
                  <Switch
                    checked={r.canDraft}
                    disabled={busy}
                    data-testid="drafting"
                    onCheckedChange={(on) =>
                      start(async () => {
                        const res = await setDrafting(r.id, on);
                        if (res.ok) toast.success(on ? "It can now prepare drafts" : "It can only read now");
                        else toast.error(res.error);
                        router.refresh();
                      })
                    }
                  />
                  <span className="min-w-0 flex-1">
                    Can prepare entry drafts · <span className="font-ml">draft തയ്യാറാക്കാം</span>
                    <span className="block text-xs text-muted-foreground">Nothing counts until you press Approve in Entries to approve. After switching on, reconnect or open a new chat so the app sees it.</span>
                  </span>
                </label>
              )}
            </li>
          ))}
        </ul>
      </Box>
    </div>
  );
}

function Box({ title, ml, children }: { title: string; ml?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border bg-card p-5">
      <h2 className="mb-3 font-medium">{title} {ml && <span className="ml">{ml}</span>}</h2>
      {children}
    </section>
  );
}

function CopyLine({ text, onCopy }: { text: string; onCopy: (t: string) => void }) {
  return (
    <div className="flex items-center gap-2">
      <code className="min-w-0 flex-1 rounded-md border bg-muted/40 px-3 py-2 text-sm break-all">{text}</code>
      <Button type="button" variant="outline" size="sm" onClick={() => onCopy(text)}><Copy /> Copy</Button>
    </div>
  );
}
