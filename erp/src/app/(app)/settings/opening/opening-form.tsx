"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Eye, CalendarCheck, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { previewOpening, saveOpeningDate } from "@/lib/actions/opening";
import type { OpeningPreview } from "@/lib/opening";
import { fmtDate, rupees } from "@/lib/utils";

export function OpeningForm({ current, setAt, setBy }: { current: string | null; setAt: string | null; setBy: string | null }) {
  const router = useRouter();
  const [date, setDate] = useState(current ?? "");
  const [preview, setPreview] = useState<OpeningPreview | null>(null);
  const [busy, start] = useTransition();

  const show = () =>
    start(async () => {
      const r = await previewOpening(date);
      if (!r.ok) return void toast.error(r.error);
      setPreview(r.data);
    });
  const confirm = () =>
    start(async () => {
      const r = await saveOpeningDate(date);
      if (!r.ok) return void toast.error(r.error);
      toast.success(`Opening date set to ${fmtDate(date)}`);
      setPreview(null);
      router.refresh();
    });
  const clear = () =>
    start(async () => {
      if (!window.confirm("Clear the opening date? Reports go back to “This month” by default. Nothing else changes.")) return;
      const r = await saveOpeningDate(null);
      if (!r.ok) return void toast.error(r.error);
      toast.success("Opening date cleared");
      setDate("");
      setPreview(null);
      router.refresh();
    });

  return (
    <div className="max-w-3xl space-y-4">
      <Card>
        <CardContent className="space-y-3 pt-6">
          <p className="text-sm">
            {current ? (
              <>
                Opening date now: <b>{fmtDate(current)}</b>
                {setBy && <span className="text-muted-foreground"> · set by {setBy}{setAt ? ` on ${fmtDate(setAt.slice(0, 10))}` : ""}</span>}
              </>
            ) : (
              <span className="text-muted-foreground">No opening date yet — reports show “This month” by default.</span>
            )}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="date"
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                setPreview(null);
              }}
              className="h-9 w-44"
              aria-label="Opening date"
            />
            <Button variant="outline" onClick={show} disabled={!date || busy}>
              <Eye /> Preview changes <span className="ml">മാറ്റങ്ങൾ കാണുക</span>
            </Button>
            {current && (
              <Button variant="ghost" onClick={clear} disabled={busy}>
                <X /> Clear date
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">Preview first — nothing is saved until you press “Confirm opening date”.</p>
        </CardContent>
      </Card>

      {preview && <PreviewCard p={preview} busy={busy} onConfirm={confirm} same={preview.date === current} />}
    </div>
  );
}

function Row({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b py-1.5 text-sm last:border-0">
      <span>
        {label}
        {note && <span className="block text-xs text-muted-foreground">{note}</span>}
      </span>
      <span className="shrink-0 font-medium tabular-nums">{value}</span>
    </div>
  );
}

function PreviewCard({ p, busy, onConfirm, same }: { p: OpeningPreview; busy: boolean; onConfirm: () => void; same: boolean }) {
  const b = p.before;
  const cnt = (c: { count: number; total: number }) => `${c.count} · ${rupees(c.total)}`;
  return (
    <Card className="border-gold/60">
      <CardHeader>
        <CardTitle>
          Preview: opening date {fmtDate(p.date)} <span className="ml">മുൻകാഴ്ച</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <section>
          <h3 className="mb-1 font-semibold">1. Reports start on {fmtDate(p.date)}</h3>
          <p className="mb-2 text-xs text-muted-foreground">
            Summary, Dashboard and Reports open from this date. These SUXUS entries dated before it are not deleted — they move under the “Before opening” filter.
          </p>
          <Row label="Fabric bills" value={cnt(b.sales)} />
          <Row label="Stitching orders" value={cnt(b.orders)} />
          <Row label="Bulk orders" value={cnt(b.bulk)} />
          <Row label="Purchases" value={cnt(b.purchases)} note="Not this period’s expense — the unsold part is in opening stock below" />
          <Row label="Tailor wages" value={cnt(b.wages)} />
          <Row label="Cash-book entries" value={String(b.cash)} />
        </section>

        <section>
          <h3 className="mb-1 font-semibold">2. Opening balances on {fmtDate(p.date)}</h3>
          <p className="mb-2 text-xs text-muted-foreground">Not expenses of the period — they are what SUXUS starts with.</p>
          <Row label="Unsold fabric stock (at cost)" value={rupees(p.opening.stock)} note={`End of ${fmtDate(p.dayBefore)} · today ${rupees(p.opening.stockToday)}`} />
          <Row label="Setup (shop fit-out, machines …) before the date" value={cnt(p.opening.setup)} note={p.opening.setupAfter.count ? `${p.opening.setupAfter.count} more on or after the date · ${rupees(p.opening.setupAfter.total)} — still setup, not running expenses` : undefined} />
          <Row label="Opening stock / assets (Opening Stock page)" value={rupees(p.opening.assets)} />
        </section>

        <section>
          <h3 className="mb-1 font-semibold">3. Carried forward (unchanged)</h3>
          <Row label="Supplier dues on the day before" value={rupees(p.opening.supplierDues)} note={p.opening.suppliers.slice(0, 6).map((s) => `${s.name} ${rupees(s.balance)}`).join(" · ") || "none"} />
          <Row label="SUXUS customer dues from before the date" value={rupees(p.opening.customerDues)} note="Still in Balance to collect" />
          {p.opening.capital.map((c) => (
            <Row key={c.name} label={`Capital — ${c.name}`} value={rupees(c.net)} note={`Put in ${rupees(c.total)} · taken out ${rupees(c.withdrawn)} (up to ${fmtDate(p.dayBefore)})`} />
          ))}
        </section>

        <section>
          <h3 className="mb-1 font-semibold">4. Not SUXUS (never counted)</h3>
          {p.others.map((o) => (
            <Row key={o.key} label={o.label} value={`${o.entries} entries`} note={o.key === "krishnankutty" ? `Still to receive ${rupees(o.toReceive)}` : undefined} />
          ))}
          <p className="mt-1 text-xs text-muted-foreground">
            Mark entries on the <Link href="/before-opening" className="underline">Before opening</Link> page. Customers, measurements and fabric stock do not change.
          </p>
        </section>

        {p.since && (
          <section>
            <h3 className="mb-1 font-semibold">
              5. Summary from {fmtDate(p.since.from)} to {fmtDate(p.since.to)}
            </h3>
            <Row label="Income" value={rupees(p.since.income)} />
            <Row label="Running expenses" value={rupees(p.since.expenses)} />
            <Row label="Surplus" value={rupees(p.since.surplus)} />
            <Row label="Cash book (in − out)" value={rupees(p.since.cash)} />
          </section>
        )}

        <div className="flex flex-wrap items-center gap-2 border-t pt-4">
          <Button variant="gold" onClick={onConfirm} disabled={busy || same}>
            <CalendarCheck /> {same ? "This is already the opening date" : "Confirm opening date"}
          </Button>
          <span className="text-xs text-muted-foreground">You can change or clear it later.</span>
        </div>
      </CardContent>
    </Card>
  );
}
