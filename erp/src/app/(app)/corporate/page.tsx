import Link from "next/link";
import { Building, ClipboardList, Plus, Sparkles, Users } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { corporateList, pendingCollection } from "@/lib/corporate-queries";
import { PageHeader } from "@/components/app/page-header";
import { StatCard } from "@/components/app/stat-card";
import { StatusBadge } from "@/components/app/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fmtDate, rupees } from "@/lib/utils";
import { NotYet } from "./not-yet";

export const metadata = { title: "Corporate Orders" };

export default async function CorporatePage() {
  await requireUser();
  const rows = await corporateList();
  if (!rows) return <NotYet />;
  const pending = (await pendingCollection()) ?? [];
  const open = rows.filter((r) => r.status !== "Paid");
  return (
    <>
      <PageHeader
        title="Corporate Orders"
        ml="കോർപ്പറേറ്റ് ഓർഡർ"
        description="Each staff member is measured and collects his own uniform — one bill to the company."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline">
              <Link href="/corporate/embroidery">
                <Sparkles /> Embroidered pieces
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/corporate/pending">
                <ClipboardList /> Pending collection ({pending.length})
              </Link>
            </Button>
            <Button asChild size="lg" variant="gold">
              <Link href="/corporate/new">
                <Plus /> New corporate order
              </Link>
            </Button>
          </div>
        }
      />
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-3">
        <StatCard label="Open orders" ml="നടക്കുന്നത്" value={open.length} icon={Building} tone="gold" />
        <StatCard label="Ready, not collected" ml="കൊണ്ടുപോകാനുള്ളത്" value={pending.length} icon={Users} tone="warning" />
        <StatCard label="Balance from companies" ml="കിട്ടാനുള്ളത്" value={rupees(rows.reduce((s, r) => s + Math.max(0, r.balance), 0))} icon={Building} />
      </div>
      <div className="overflow-x-auto rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Order</TableHead>
              <TableHead>Company</TableHead>
              <TableHead>Item</TableHead>
              <TableHead className="text-right">Staff</TableHead>
              <TableHead className="text-right">Ready</TableHead>
              <TableHead>Delivery</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Total</TableHead>
              <TableHead className="text-right">Balance</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={9} className="py-10 text-center text-muted-foreground">
                  No corporate orders yet.
                </TableCell>
              </TableRow>
            )}
            {rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell>
                  <Link href={`/corporate/${r.id}`} className="font-medium underline-offset-2 hover:underline">
                    {r.orderNo}
                  </Link>
                  <div className="text-xs text-muted-foreground">{fmtDate(r.date)}</div>
                </TableCell>
                <TableCell>
                  <div className="font-medium">{r.companyName}</div>
                  {r.clientBrand && <div className="text-xs text-muted-foreground">for {r.clientBrand}</div>}
                </TableCell>
                <TableCell>
                  {r.item}
                  {r.fabricCode && <div className="text-xs text-muted-foreground">{r.fabricCode}</div>}
                </TableCell>
                <TableCell className="text-right tabular-nums">{r.staff}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {r.ready}
                  {r.pending > 0 && <div className="text-xs text-warning">{r.pending} to collect</div>}
                </TableCell>
                <TableCell>{fmtDate(r.deliveryDate) || "—"}</TableCell>
                <TableCell>
                  <StatusBadge status={r.status} />
                </TableCell>
                <TableCell className="text-right tabular-nums">{rupees(r.total)}</TableCell>
                <TableCell className="text-right tabular-nums">{rupees(r.balance)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
