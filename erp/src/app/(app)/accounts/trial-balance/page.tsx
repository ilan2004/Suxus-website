import Link from "next/link";
import { CheckCircle2, TriangleAlert } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { GROUP_LABEL, KIND_LABEL, type AccountKind } from "@/lib/accounting/chart";
import { trialBalance } from "@/lib/accounting/ledger";
import { PageHeader } from "@/components/app/page-header";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { fmtDate, rupees, today } from "@/lib/utils";
import { PrintButton } from "../../reports/print-button";
import { BooksNav, fyStart, ledgerHref } from "../books-nav";
import { AsOfPicker } from "../books-client";

export const metadata = { title: "Trial Balance" };

const KINDS: AccountKind[] = ["asset", "liability", "equity", "income", "expense"];

export default async function TrialBalancePage({ searchParams }: { searchParams: Promise<{ to?: string }> }) {
  await requireUser({ can: "money" });
  const sp = await searchParams;
  const to = sp.to && /^\d{4}-\d{2}-\d{2}$/.test(sp.to) ? sp.to : today();
  const tb = await trialBalance(to);
  const balanced = tb.debit === tb.credit;
  return (
    <>
      <PageHeader title="Trial Balance" ml="ട്രയൽ ബാലൻസ്" description={`As on ${fmtDate(to)} · the balance of every account, all time to this date.`} actions={<PrintButton />} />
      <BooksNav active="/accounts/trial-balance" />
      <div className="no-print mb-4">
        <AsOfPicker to={to} />
      </div>

      <div className={`mb-4 flex items-center gap-2 rounded-lg border px-4 py-2 text-sm ${balanced ? "border-success/40 bg-success/10" : "border-destructive/40 bg-destructive/10"}`}>
        {balanced ? <CheckCircle2 className="size-4 text-success" /> : <TriangleAlert className="size-4 text-destructive" />}
        {balanced ? "Debit and credit agree — the books balance." : `Debit and credit differ by ${rupees(Math.abs(tb.debit - tb.credit), true)}.`}
      </div>

      <div className="overflow-hidden rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-20">Code</TableHead>
              <TableHead>Account</TableHead>
              <TableHead className="text-right">Debit ₹</TableHead>
              <TableHead className="text-right">Credit ₹</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {KINDS.map((k) => {
              const rows = tb.rows.filter((r) => r.account.kind === k);
              if (!rows.length) return null;
              return [
                <TableRow key={k} className="bg-muted/30 hover:bg-muted/30">
                  <TableCell colSpan={4} className="py-1.5 text-xs font-semibold tracking-wide uppercase">
                    {KIND_LABEL[k]}
                  </TableCell>
                </TableRow>,
                ...rows.map((r) => (
                  <TableRow key={r.account.code}>
                    <TableCell className="font-mono text-xs text-muted-foreground">{r.account.code.includes(":") ? "" : r.account.code}</TableCell>
                    <TableCell>
                      <Link href={ledgerHref(r.account.code, fyStart(to), to)} className="hover:underline">
                        {r.account.name}
                      </Link>
                      <span className="ml-2 text-xs text-muted-foreground">{GROUP_LABEL[r.account.group]}</span>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{r.debit ? rupees(r.debit, true) : ""}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.credit ? rupees(r.credit, true) : ""}</TableCell>
                  </TableRow>
                )),
              ];
            })}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell colSpan={2} className="font-semibold">
                TOTAL
              </TableCell>
              <TableCell className="text-right font-semibold tabular-nums">{rupees(tb.debit, true)}</TableCell>
              <TableCell className="text-right font-semibold tabular-nums">{rupees(tb.credit, true)}</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        Closing stock of fabric on {fmtDate(to)}: <strong>{rupees(tb.closingStock)}</strong> — not part of the trial balance; it is brought in by the Profit &amp; Loss and the
        Balance Sheet.
      </p>
    </>
  );
}
