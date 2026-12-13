# Finance screens (ported from MERCON)

The statements and books screens here are copied from MERCON's web dashboard
(`frontend/web-dashboard/src`, same folder layout: `pages/finance`, `components/finance`,
`components/ui`, `lib/finance` …) with only the changes needed to run inside SUXUS:

- imports: `@/…` → `@/finance/…`; `react-router-dom` → `shims/router.tsx` (Next App Router);
  `@mercon/shared-types` → `shims/shared-types.ts`; Radix → the `radix-ui` package.
- `lib/api.ts` replaces axios: every `api.get('/finance/reports/…')` call goes to the
  `financeApi` server action (`src/lib/actions/finance-api.ts`), which answers from the SUXUS
  books (`src/lib/accounting/ledger.ts`, shaped by `src/lib/accounting/mercon.ts`). Owner only.
- INR, Indian number grouping, Asia/Kolkata, Indian financial year (April–March) in the presets.
- SUXUS source types (fabric bill, order, purchase, cash book …) in `lib/finance/chips.tsx`;
  SUXUS words (debtors / creditors) in the balance sheet and P&L classifiers.

Routes: `src/app/(app)/finance/*` — the same paths as in MERCON (`/finance/profit-and-loss` …).
Ids: an account's id is its code, a journal entry's id is its key (`sale.12`, `journal.5`), a period
is a month (`2026-04`), a customer / supplier is its name.

Manual journal vouchers go Draft → Posted → Voided (migration 0044). Entries made from bills,
orders and the cash book are read-only here — change the bill and the books follow.

Bank & cash (migration 0044): a bank account is a cash-type ledger account (1000 Cash in hand,
1010 Bank / UPI, or any asset account you add); `bank_accounts` holds its bank name, A/c no,
IFSC, UPI ID and opening balance (posted Dr account / Cr 3900 Opening balance). A contra entry
(cash deposit, cash withdrawal, bank to bank) is a posted journal voucher numbered `CT-####`;
bank charges go Dr 6140 Bank charges. A reconciliation stores the statement date, the statement
balance and the ledger lines it cleared (`bank_reconciliations.cleared`, `"<entry key>|<code>"`).
Screens: `/finance/bank-accounts`, `/finance/contra`, `/finance/reconciliation`.
