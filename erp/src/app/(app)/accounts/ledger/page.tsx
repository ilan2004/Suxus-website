import Link from "next/link";
import { Link2 } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { A, KIND_LABEL, SOURCE_LABEL, debitNormal } from "@/lib/accounting/chart";
import { chartOfAccounts, ledger } from "@/lib/accounting/ledger";
import { PageHeader } from "@/components/app/page-header";
import { PeriodPicker } from "@/components/app/period-picker";
import { periodWithOpening } from "@/lib/opening";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fmtDate, rupees, today } from "@/lib/utils";
import { PrintButton } from "../../reports/print-button";
import { BooksNav, fyStart } from "../books-nav";
import { AccountPicker } from "../books-client";

export const metadata = { title: "Ledger" };

export default async function LedgerPage({ searchParams }: { searchParams: Promise<{ account?: string; from?: string; to?: string }> }) {
  await requireUser({ can: "money" });
  const sp = await searchParams;
  const period = await periodWithOpening(sp);
  // A ledger reads best for the whole financial year
  const from = sp.from ? period.from : (period.opening ?? fyStart(sp.to ? period.to : today()));
  const to = sp.to ? period.to : today();
  const chart = await chartOfAccounts();
  const code = sp.account ?? A.cash;
  const options = chart.map(({ code, name, kind, group }) => ({ code, name, kind, group }));
  const computed = code === A.stock || code === A.profitLoss;
  const L = computed ? null : await ledger(code, from, to);
  const side = (n: number, dn: boolean) => (n === 0 ? "" : (n > 0) === dn ? "Dr" : "Cr");
  const dn = L ? debitNormal(L.account.kind) : true;

  return (
    <>
      <PageHeader
        title={L ? L.account.name : "Ledger"}
        ml="ലെഡ്ജർ"
        description={L ? `${L.account.code.includes(":") ? "" : `${L.account.code} · `}${KIND_LABEL[L.account.kind]} · ${fmtDate(from)} → ${fmtDate(to)}` : undefined}
        actions={<PrintButton />}
      />
      <BooksNav active="/accounts/ledger" />
      <div className="no-print mb-4 grid gap-2">
        <AccountPicker accounts={options} value={code} />
        <PeriodPicker from={from} to={to} opening={period.opening} />
      </div>

      {computed ? (
        <p className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">
          {code === A.stock ? (
            <>
              Closing stock is not posted — it is the value of the fabric in stock on the date, worked out from{" "}
              <Link href="/fabrics" className="underline">
                Fabric Stock
              </Link>
              . See it in the{" "}
              <Link href="/accounts/profit-loss" className="underline">
                Profit &amp; Loss
              </Link>{" "}
              and the Balance Sheet.
            </>
          ) : (
            <>
              The profit &amp; loss account is the profit to date — see the{" "}
              <Link href="/accounts/profit-loss" className="underline">
                Profit &amp; Loss
              </Link>{" "}
              for how it is made.
            </>
          )}
        </p>
      ) : (
        L && (
          <div className="overflow-hidden rounded-xl border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Voucher</TableHead>
                  <TableHead>Particulars</TableHead>
                  <TableHead className="text-right">Debit ₹</TableHead>
                  <TableHead className="text-right">Credit ₹</TableHead>
                  <TableHead className="text-right">Balance</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableRow className="bg-muted/30">
                  <TableCell>{fmtDate(from)}</TableCell>
                  <TableCell />
                  <TableCell className="font-medium">Opening balance</TableCell>
                  <TableCell />
                  <TableCell />
                  <TableCell className="text-right font-medium tabular-nums">
                    {rupees(Math.abs(L.opening), true)} {side(L.opening, dn)}
                  </TableCell>
                </TableRow>
                {L.rows.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6} className="h-20 text-center text-muted-foreground">
                      No entries in this period.
                    </TableCell>
                  </TableRow>
                )}
                {L.rows.map((r) => (
                  <TableRow key={r.key}>
                    <TableCell className="whitespace-nowrap">{fmtDate(r.date)}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      {r.href ? (
                        <Link href={r.href} className="inline-flex items-center gap-1 hover:underline">
                          {r.ref} <Link2 className="no-print size-3 text-muted-foreground" />
                        </Link>
                      ) : (
                        <Link href={`/accounts/journal?from=${r.date}&to=${r.date}`} className="hover:underline">
                          {r.ref}
                        </Link>
                      )}
                      <div className="text-xs text-muted-foreground">{SOURCE_LABEL[r.source]}</div>
                    </TableCell>
                    <TableCell className="max-w-md whitespace-normal">
                      <div>{r.narration}</div>
                      {r.against && <div className="text-xs text-muted-foreground">against {r.against}</div>}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{r.debit ? rupees(r.debit, true) : ""}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.credit ? rupees(r.credit, true) : ""}</TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">
                      {rupees(Math.abs(r.balance), true)} {side(r.balance, dn)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={3}>Totals for the period ({L.rows.length} entries)</TableCell>
                  <TableCell className="text-right tabular-nums">{rupees(L.debit, true)}</TableCell>
                  <TableCell className="text-right tabular-nums">{rupees(L.credit, true)}</TableCell>
                  <TableCell />
                </TableRow>
                <TableRow>
                  <TableCell colSpan={5} className="font-semibold">
                    Closing balance on {fmtDate(to)}
                  </TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">
                    {rupees(Math.abs(L.closing), true)} {side(L.closing, dn)}
                  </TableCell>
                </TableRow>
              </TableFooter>
            </Table>
          </div>
        )
      )}
    </>
  );
}
