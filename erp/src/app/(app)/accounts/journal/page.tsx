import { requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { features } from "@/lib/db/features";
import { COMPUTED } from "@/lib/accounting/chart";
import { chartOfAccounts, journal } from "@/lib/accounting/ledger";
import { PageHeader } from "@/components/app/page-header";
import { PeriodPicker } from "@/components/app/period-picker";
import { periodWithOpening } from "@/lib/opening";
import { fmtDate, resolvePeriod } from "@/lib/utils";
import { PrintButton } from "../../reports/print-button";
import { BooksNav } from "../books-nav";
import { JournalList } from "../books-client";

export const metadata = { title: "Journal" };

export default async function JournalPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const user = await requireUser({ can: "money" });
  const { from, to, opening } = await periodWithOpening(await searchParams);
  const [{ entries, names }, chart, ready] = await Promise.all([journal(from, to), chartOfAccounts(), features().then((f) => f.accounting)]);
  const accounts = chart.filter((a) => a.active !== false && !COMPUTED.has(a.code)).map(({ code, name, kind, group }) => ({ code, name, kind, group }));
  return (
    <>
      <PageHeader
        title="Journal"
        ml="ജേണൽ (ഡേ ബുക്ക്)"
        description={`${fmtDate(from)} → ${fmtDate(to)} · every transaction as debit and credit. Automatic entries change at their bill / payment; journal vouchers (JV) are typed here.`}
        actions={<PrintButton />}
      />
      <BooksNav active="/accounts/journal" />
      <div className="no-print mb-4">
        <PeriodPicker from={from} to={to} opening={opening} />
      </div>
      <JournalList entries={entries} names={names} accounts={accounts} canEdit={can(user.role, "money")} ready={ready} />
    </>
  );
}
