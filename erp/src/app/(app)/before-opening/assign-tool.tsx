"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowRightLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { changeAccount, listForAssign, type AssignKind, type AssignRow } from "@/lib/actions/opening";
import { BUSINESS_ACCOUNTS, accountLabel, accountPartner } from "@/lib/business-account";
import { addDays, cn, fmtDate, rupees } from "@/lib/utils";

const KINDS: { key: AssignKind; label: string }[] = [
  { key: "sales", label: "Fabric bills" },
  { key: "orders", label: "Stitching orders" },
  { key: "bulk", label: "Bulk orders" },
  { key: "corporate", label: "Company orders" },
  { key: "wages", label: "Tailor wages" },
  { key: "wagePayments", label: "Wage payments" },
  { key: "cash", label: "Cash entries (hand-made)" },
];

const TONE: Record<string, string> = {
  suxus: "bg-muted text-foreground",
  krishnankutty: "bg-warning/15 text-warning",
  sample: "bg-primary/10 text-primary",
};

/** Change the account of one or many entries. Payments and cash-book rows follow their entry. */
export function AssignTool({ opening, partners }: { opening: string | null; partners: string[] }) {
  const router = useRouter();
  const [kind, setKind] = useState<AssignKind>("orders");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState(opening ? addDays(opening, -1) : "");
  const [account, setAccount] = useState("");
  const [rows, setRows] = useState<AssignRow[] | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [target, setTarget] = useState("krishnankutty");
  // Orders going to a partner's own account: whose capital pays for the shop fabric in them ("" = the fabric moves too)
  const [fabricFrom, setFabricFrom] = useState(accountPartner("krishnankutty") ?? "");
  const [busy, start] = useTransition();

  const load = () =>
    start(async () => {
      const r = await listForAssign(kind, { from, to, account });
      if (!r.ok) return void toast.error(r.error);
      setRows(r.data);
      setPicked(new Set());
    });
  useEffect(load, [kind, from, to, account]);

  const all = rows ?? [];
  const allPicked = all.length > 0 && all.every((r) => picked.has(r.id));
  const pickedTotal = useMemo(() => all.filter((r) => picked.has(r.id)).reduce((s, r) => s + r.amount, 0), [all, picked]);
  const pickedFabric = useMemo(() => all.filter((r) => picked.has(r.id)).reduce((s, r) => s + r.fabric, 0), [all, picked]);
  const own = accountPartner(target);
  const askFabric = kind === "orders" && !!own && pickedFabric > 0;
  const toggle = (id: number) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const fabricNote = !fabricFrom
    ? `The fabric ${rupees(pickedFabric)} moves too: it will no longer be a SUXUS sale, though the stock is gone.`
    : fabricFrom === own
      ? `Fabric ${rupees(pickedFabric)} stays a SUXUS sale and comes off ${fabricFrom}'s capital. ${own} collects the whole bill from the customer.`
      : `Fabric ${rupees(pickedFabric)} stays a SUXUS sale and comes off ${fabricFrom}'s capital. The fabric bill is taken off the order: the customer owes ${own} only the stitching.`;

  const move = () =>
    start(async () => {
      const ids = [...picked];
      if (!window.confirm(`Move ${ids.length} ${KINDS.find((k) => k.key === kind)?.label.toLowerCase()} to ${accountLabel(target)}?${kind !== "cash" ? " Their payments and cash-book rows move with them." : ""}${askFabric ? `\n\n${fabricNote}` : ""}`)) return;
      const r = await changeAccount(kind, ids, target, askFabric && fabricFrom ? fabricFrom : null);
      if (!r.ok) return void toast.error(r.error);
      toast.success(`${r.data.changed} moved to ${accountLabel(target)}`);
      const again = await listForAssign(kind, { from, to, account });
      if (again.ok) setRows(again.data);
      setPicked(new Set());
      setFabricFrom(own ?? ""); // chosen anew for each move
      router.refresh();
    });

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          Change account <span className="ml">അക്കൗണ്ട് മാറ്റുക</span>
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          Every entry is SUXUS unless you move it. Tick one or many, choose the account and press Move. Payments of an order follow the order; automatic cash-book rows follow their bill, payment or wage.
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {KINDS.map((k) => (
            <Button key={k.key} size="sm" variant={kind === k.key ? "default" : "outline"} onClick={() => setKind(k.key)}>
              {k.label}
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-8 w-36" aria-label="From" />
          <span className="text-muted-foreground">→</span>
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-8 w-36" aria-label="To" />
          {opening && (
            <Button size="sm" variant="ghost" onClick={() => (setFrom(""), setTo(addDays(opening, -1)))}>
              Before opening
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => (setFrom(""), setTo(""))}>
            All dates
          </Button>
          <select value={account} onChange={(e) => setAccount(e.target.value)} className="h-8 rounded-md border bg-background px-2" aria-label="Show account">
            <option value="">All accounts</option>
            {BUSINESS_ACCOUNTS.map((a) => (
              <option key={a.key} value={a.key}>
                {a.label}
              </option>
            ))}
          </select>
        </div>

        <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-md border bg-card p-2 text-sm">
          <span className="font-medium">
            {picked.size} selected{picked.size > 0 && ` · ${rupees(pickedTotal)}`}
          </span>
          <span className="text-muted-foreground">Move to</span>
          <select value={target} onChange={(e) => setTarget(e.target.value)} className="h-8 rounded-md border bg-background px-2" aria-label="Move to account">
            {BUSINESS_ACCOUNTS.map((a) => (
              <option key={a.key} value={a.key}>
                {a.label}
              </option>
            ))}
          </select>
          <Button size="sm" variant="gold" onClick={move} disabled={busy || picked.size === 0}>
            <ArrowRightLeft /> Move
          </Button>
          {askFabric && (
            <div className="grid w-full gap-1 border-t pt-2" data-testid="fabric-from">
              <label className="flex flex-wrap items-center gap-2">
                <span>
                  Shop fabric in them <b>{rupees(pickedFabric)}</b> · <span className="ml">തുണിയുടെ പണം</span>
                </span>
                <select value={fabricFrom} onChange={(e) => setFabricFrom(e.target.value)} className="h-8 rounded-md border bg-background px-2" aria-label="Fabric paid from">
                  {partners.map((p) => (
                    <option key={p} value={p}>
                      From {p}&apos;s capital
                    </option>
                  ))}
                  <option value="">Fabric moves too (not a SUXUS sale)</option>
                </select>
              </label>
              <p className={cn("text-xs", fabricFrom ? "text-muted-foreground" : "text-warning")}>{fabricNote}</p>
            </div>
          )}
        </div>

        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="w-8 p-2">
                  <input type="checkbox" checked={allPicked} onChange={() => setPicked(allPicked ? new Set() : new Set(all.map((r) => r.id)))} aria-label="Select all" />
                </th>
                <th className="p-2">Date</th>
                <th className="p-2">No.</th>
                <th className="p-2">Name</th>
                <th className="p-2 text-right">Amount</th>
                <th className="p-2">Account</th>
              </tr>
            </thead>
            <tbody>
              {rows === null && (
                <tr>
                  <td colSpan={6} className="p-4 text-center text-muted-foreground">
                    Loading…
                  </td>
                </tr>
              )}
              {rows?.length === 0 && (
                <tr>
                  <td colSpan={6} className="p-4 text-center text-muted-foreground">
                    Nothing in this range.
                  </td>
                </tr>
              )}
              {all.map((r) => (
                <tr key={r.id} className={cn("cursor-pointer border-t hover:bg-accent/40", picked.has(r.id) && "bg-accent/60")} onClick={() => toggle(r.id)}>
                  <td className="p-2">
                    <input type="checkbox" checked={picked.has(r.id)} onChange={() => toggle(r.id)} onClick={(e) => e.stopPropagation()} aria-label={`Select ${r.no ?? r.id}`} />
                  </td>
                  <td className="whitespace-nowrap p-2">{fmtDate(r.date)}</td>
                  <td className="p-2">{r.no ?? "—"}</td>
                  <td className="p-2">
                    {r.name ?? "—"}
                    {r.note && <span className="block text-xs text-muted-foreground">{r.note}</span>}
                  </td>
                  <td className="p-2 text-right tabular-nums">{rupees(r.amount)}</td>
                  <td className="p-2">
                    <span className={cn("rounded px-1.5 py-0.5 text-xs font-medium", TONE[r.account])}>{accountLabel(r.account)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {all.length >= 2000 && <p className="text-xs text-warning">Showing the first 2000 — narrow the dates to see the rest.</p>}
      </CardContent>
    </Card>
  );
}
