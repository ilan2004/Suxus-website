import { Suspense } from "react";
import { requireUser } from "@/lib/auth";
import { FinanceProviders } from "@/finance/providers/FinanceProviders";

/* Finance — the statements and books screens ported from MERCON, reading the SUXUS books. Owner only. */
export default async function FinanceLayout({ children }: { children: React.ReactNode }) {
  await requireUser({ can: "money" });
  return (
    <FinanceProviders>
      <Suspense>{children}</Suspense>
    </FinanceProviders>
  );
}
