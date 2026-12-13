import { CheckCircle2, TriangleAlert } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { A, capitalCode, drawingsCode } from "@/lib/accounting/chart";
import { balanceSheet, type BSLine } from "@/lib/accounting/ledger";
import { PageHeader } from "@/components/app/page-header";
import { fmtDate, rupees, today } from "@/lib/utils";
import { PrintButton } from "../../reports/print-button";
import { BooksNav, Line, Section, fyStart, ledgerHref } from "../books-nav";
import { AsOfPicker } from "../books-client";

export const metadata = { title: "Balance Sheet" };

export default async function BalanceSheetPage({ searchParams }: { searchParams: Promise<{ to?: string }> }) {
  await requireUser({ can: "money" });
  const sp = await searchParams;
  const to = sp.to && /^\d{4}-\d{2}-\d{2}$/.test(sp.to) ? sp.to : today();
  const bs = await balanceSheet(to);
  const from = fyStart(to);
  const lines = (ls: BSLine[]) =>
    ls.map((l) => (
      <Line
        key={l.account.code}
        label={l.account.name}
        ml={l.account.ml}
        value={rupees(l.amount)}
        href={l.account.code === A.stock ? "/fabrics" : ledgerHref(l.account.code, from, to)}
        note={l.amount < 0 ? "opposite side" : undefined}
      />
    ));
  const ok = bs.difference === 0;

  return (
    <div className="print:text-[11px]">
      <PageHeader title="Balance Sheet" ml="ബാലൻസ് ഷീറ്റ്" description={`As on ${fmtDate(to)} · what the business owns, what it owes, and the partners' capital.`} actions={<PrintButton />} />
      <BooksNav active="/accounts/balance-sheet" />
      <div className="no-print mb-4">
        <AsOfPicker to={to} />
      </div>

      <div className={`mb-4 flex items-center gap-2 rounded-lg border px-4 py-2 text-sm ${ok ? "border-success/40 bg-success/10" : "border-destructive/40 bg-destructive/10"}`}>
        {ok ? <CheckCircle2 className="size-4 text-success" /> : <TriangleAlert className="size-4 text-destructive" />}
        {ok ? `Assets ${rupees(bs.totals.assets)} = Liabilities + Capital ${rupees(bs.totals.both)} — the balance sheet tallies.` : `Out by ${rupees(bs.difference, true)}.`}
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <div className="grid content-start gap-5">
          <Section title="Capital" ml="മൂലധനം">
            {bs.capital.map((c) => (
              <div key={c.partner} className="break-inside-avoid">
                <Line label={`${c.partner} — capital`} value={rupees(c.introduced)} href={ledgerHref(capitalCode(c.partner), from, to)} />
                {c.drawings !== 0 && <Line label="Less: drawings" value={`−${rupees(c.drawings)}`} sub href={ledgerHref(drawingsCode(c.partner), from, to)} />}
                {c.drawings !== 0 && <Line label="Net" value={rupees(c.net)} sub />}
              </div>
            ))}
            {lines(bs.otherCapital)}
            <Line
              label={bs.profit >= 0 ? "Profit & loss account (profit to date)" : "Profit & loss account (loss to date)"}
              ml="ലാഭം / നഷ്ടം"
              value={rupees(bs.profit)}
              href={`/accounts/profit-loss?from=2020-01-01&to=${to}`}
            />
            <Line label="Total capital" value={rupees(bs.totals.capital)} total />
          </Section>

          <Section title="Liabilities" ml="ബാധ്യതകൾ">
            {bs.liabilities.length ? lines(bs.liabilities) : <Line label="Nothing owed" value="" muted />}
            <Line label="Total liabilities" value={rupees(bs.totals.liabilities)} total />
          </Section>

          <div className="flex items-baseline justify-between rounded-xl border-2 bg-card px-4 py-3">
            <span className="font-display font-semibold">Capital + liabilities</span>
            <span className="font-display text-xl font-semibold tabular-nums">{rupees(bs.totals.both)}</span>
          </div>
        </div>

        <div className="grid content-start gap-5">
          <Section title="Fixed assets" ml="സ്ഥിര ആസ്തി">
            {bs.fixed.length ? lines(bs.fixed) : <Line label="None" value="" muted />}
            <Line label="Total fixed assets" value={rupees(bs.totals.fixed)} total />
          </Section>
          <Section title="Current assets" ml="നിലവിലെ ആസ്തി">
            {lines(bs.current)}
            <Line label="Total current assets" value={rupees(bs.totals.current)} total />
          </Section>
          <div className="flex items-baseline justify-between rounded-xl border-2 bg-card px-4 py-3">
            <span className="font-display font-semibold">Total assets</span>
            <span className="font-display text-xl font-semibold tabular-nums">{rupees(bs.totals.assets)}</span>
          </div>
        </div>
      </div>

      <p className="mt-4 text-xs text-muted-foreground">
        Capital = setup spending, assets and fabric the partners brought in, and Capital Introduced in the cash book; drawings = Owner Withdrawal. Debtors are what customers
        and institutions still owe on their bills; creditors are supplier balances. “Suspense — to check” holds entries the books could not place (e.g. imported supplier
        payments with no “paid by”) — fix them at the source or move them with a journal entry. Depreciation is not worked out by itself: post it once a year with a journal
        entry (template “Depreciation”).
      </p>
    </div>
  );
}
