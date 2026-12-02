"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Copy, MessageCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { noteAskedOnWhatsApp, notePoSent, setSupplierPhone } from "@/lib/actions/procurement";
import { formatPhone, PHONE_HELP, waMeLink } from "@/lib/phone";

/**
 * Send a ready message to the supplier on WhatsApp: the text is shown (and can be changed), the button opens the
 * supplier's WhatsApp chat with it — the person presses Send there. No number yet: type it here and it is saved on
 * the supplier for next time.
 */
export function SupplierWhatsApp({
  kind,
  id,
  supplierId,
  supplierName,
  phone,
  text,
  title,
  ml,
}: {
  kind: "ask" | "po";
  id: number;
  supplierId: number | null;
  supplierName: string;
  phone: string | null;
  text: string;
  title: string;
  ml: string;
}) {
  const router = useRouter();
  const [msg, setMsg] = React.useState(text);
  const [num, setNum] = React.useState("");
  const [editNum, setEditNum] = React.useState(false);
  const [pending, start] = React.useTransition();
  React.useEffect(() => setMsg(text), [text]);

  const saved = phone && !editNum ? phone : null;
  const typed = num.trim();
  const link = saved ? waMeLink(saved, msg) : typed ? waMeLink(typed, msg) : null;

  const saveNumber = () =>
    start(async () => {
      if (!supplierId) return;
      const r = await setSupplierPhone({ supplierId, phone: typed });
      if (!r.ok) return void toast.error(r.error);
      toast.success(`Saved — ${supplierName}'s WhatsApp number`);
      setNum("");
      setEditNum(false);
      router.refresh();
    });
  const opened = () => {
    void (kind === "ask" ? noteAskedOnWhatsApp(id) : notePoSent(id)).then(() => router.refresh());
  };

  return (
    <section className="grid gap-2 rounded-xl border bg-card p-4 text-sm" data-testid={`wa-${kind}`}>
      <h2 className="font-semibold">
        {title} <span className="ml">{ml}</span>
      </h2>
      <textarea
        value={msg}
        onChange={(e) => setMsg(e.target.value)}
        rows={Math.min(14, msg.split("\n").length + 1)}
        className="w-full rounded-md border bg-background p-2 font-mono text-xs leading-relaxed"
        aria-label="Message to the supplier"
        data-testid="wa-text"
      />
      {saved ? (
        <p className="text-xs text-muted-foreground" data-testid="wa-number">
          To {supplierName} · {formatPhone(saved)}{" "}
          <button type="button" className="underline" onClick={() => setEditNum(true)}>
            change number
          </button>
        </p>
      ) : (
        <div className="grid gap-1.5 rounded-md border border-warning/50 bg-warning/5 p-2" data-testid="wa-no-number">
          <p className="text-xs">
            {phone ? "New WhatsApp number" : <><b>No WhatsApp number for {supplierName}</b> <span className="ml">നമ്പർ ചേർക്കുക</span></>}
          </p>
          <input
            value={num}
            onChange={(e) => setNum(e.target.value)}
            inputMode="tel"
            placeholder="e.g. 98470 12345"
            className="h-10 rounded-md border bg-background px-2"
            aria-label="Supplier WhatsApp number"
            data-testid="wa-phone"
          />
          {typed && !waMeLink(typed) && <p className="text-xs text-destructive">{PHONE_HELP}</p>}
          {supplierId ? (
            <Button type="button" variant="outline" disabled={pending || !typed || !waMeLink(typed)} onClick={saveNumber} data-testid="wa-save-phone">
              Save number for {supplierName}
            </Button>
          ) : (
            <p className="text-xs text-muted-foreground">Not linked to a supplier in Suppliers — the number is used for this message only.</p>
          )}
          {editNum && (
            <button type="button" className="justify-self-start text-xs underline" onClick={() => (setEditNum(false), setNum(""))}>
              keep {formatPhone(phone)}
            </button>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {link ? (
          <a
            href={link}
            target="_blank"
            rel="noopener"
            onClick={opened}
            className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-md bg-[#1f9d55] px-3 font-medium text-white hover:bg-[#188a49]"
            data-testid="wa-open"
          >
            <MessageCircle className="size-4" /> Open WhatsApp
          </a>
        ) : (
          <Button type="button" disabled className="flex-1">
            <MessageCircle /> Open WhatsApp
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          onClick={() => navigator.clipboard.writeText(msg).then(() => toast.success("Message copied"), () => toast.error("Could not copy"))}
          aria-label="Copy message"
        >
          <Copy />
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">Opens the chat with this message ready — check it and press Send in WhatsApp.</p>
    </section>
  );
}
