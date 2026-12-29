import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { BEFORE_FROM, openingDate, otherAccounts } from "@/lib/opening";
import { getSetting } from "@/lib/settings";
import { PageHeader } from "@/components/app/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { addDays, fmtDate, rupees } from "@/lib/utils";
import { AssignTool } from "./assign-tool";

export const metadata = { title: "Before opening" };

export default async function BeforeOpeningPage() {
  await requireUser({ can: "money" });
  const [opening, others, lists] = await Promise.all([openingDate(), otherAccounts(), getSetting("lists")]);
  const lastDay = opening ? addDays(opening, -1) : null;

  return (
    <>
      <PageHeader
        title="Before opening"
        ml="തുടങ്ങും മുമ്പ്"
        description="Entries that are not SUXUS money — Krishnankutty (old business) and Sample — and SUXUS entries from before the opening date. Krishnankutty and Sample never count in SUXUS income, expenses, dues, profit or cash."
      />

      <div className="mb-5 flex flex-wrap items-center gap-2 text-sm">
        {opening ? (
          <>
            <span>
              Opening date <b>{fmtDate(opening)}</b>.
            </span>
            <Link href={`/reports?from=${BEFORE_FROM}&to=${lastDay}`} className="rounded-md border px-3 py-1.5 hover:bg-accent">
              SUXUS Summary before opening →
            </Link>
            <Link href={`/cash-book?from=${BEFORE_FROM}&to=${lastDay}`} className="rounded-md border px-3 py-1.5 hover:bg-accent">
              Cash book before opening →
            </Link>
            <Link href="/settings/opening" className="text-muted-foreground underline">
              change date
            </Link>
          </>
        ) : (
          <span className="text-muted-foreground">
            No opening date yet — <Link href="/settings/opening" className="underline">set it in Settings → Opening date</Link>.
          </span>
        )}
      </div>

      <div className="mb-6 grid gap-4 lg:grid-cols-2">
        {others.map((o) => (
          <Card key={o.key}>
            <CardHeader>
              <CardTitle>
                {o.label} <span className="ml">{o.ml}</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-1 text-sm">
              <Line label={`Fabric bills (${o.sales.count})`} value={o.sales.total} />
              <Line label={`Stitching orders (${o.orders.count})`} value={o.orders.total} />
              {o.orders.fabricFromCapital > 0 && <Line label="– of which SUXUS fabric, taken from his capital" value={o.orders.fabricFromCapital} />}
              {o.bulk.count > 0 && <Line label={`Bulk orders (${o.bulk.count})`} value={o.bulk.total} />}
              {o.corporate > 0 && <Line label={`Company orders`} raw={String(o.corporate)} />}
              <Line label="Payments received" value={o.received} />
              <Line label="Tailor wages (earned · paid)" raw={`${rupees(o.wages.earned)} · ${rupees(o.wages.paid)}`} />
              <Line label="Cash book (in · out)" raw={`${rupees(o.cash.in)} · ${rupees(o.cash.out)}`} />
              <div className="flex items-baseline justify-between border-t pt-2 font-semibold">
                <span>Still to receive</span>
                <span className="tabular-nums text-warning">{rupees(o.toReceiveTotal)}</span>
              </div>
              {o.toReceive.length > 0 && (
                <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto text-xs">
                  {o.toReceive.map((d) => (
                    <li key={`${d.kind}${d.id}`} className="flex justify-between gap-2 border-b py-1 last:border-0">
                      <Link href={d.kind === "order" ? `/orders/${d.id}` : d.kind === "bulk" ? `/bulk/${d.id}` : `/sales/${d.id}`} className="underline">
                        {d.no} · {d.name ?? "Walk-in"} · {fmtDate(d.date)}
                      </Link>
                      <span className="shrink-0 tabular-nums">
                        {rupees(d.balance)} <span className="text-muted-foreground">of {rupees(d.total)}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        ))}
      </div>

      <AssignTool opening={opening} partners={lists.partner.filter((p) => p !== "Business Account")} />
    </>
  );
}

function Line({ label, value, raw }: { label: string; value?: number; raw?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-muted-foreground">{label}</span>
      <span className="tabular-nums">{raw ?? rupees(value ?? 0)}</span>
    </div>
  );
}
