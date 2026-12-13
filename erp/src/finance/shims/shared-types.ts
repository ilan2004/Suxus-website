// Accounting types ported from MERCON packages/shared-types.
/* eslint-disable @typescript-eslint/no-explicit-any */
export type AccountType = 'Asset' | 'Liability' | 'Equity' | 'Revenue' | 'Expense';
export type CashFlowCategory = 'Operating' | 'Investing' | 'Financing';
export type PeriodStatus = 'Open' | 'Closed' | 'Locked';
export type JournalEntryStatus = 'Draft' | 'Posted' | 'Voided';
export type InvoiceStatus = 'Draft' | 'Issued' | 'PartiallyPaid' | 'Paid' | 'Void';
export type BillStatus = 'Draft' | 'Approved' | 'PartiallyPaid' | 'Paid' | 'Void';
// ─── Accounting / Finance Types ──────────────────────────────
export interface Account {
  id: string;
  account_code: string;
  name: string;
  account_type: AccountType;
  cash_flow_category?: CashFlowCategory | null;
  parentId?: string | null;
  parent?: Account | null;
  children?: Account[];
  description?: string | null;
  is_postable: boolean;
  current_balance?: number;
  total_debit?: number;
  total_credit?: number;
  journalLines?: JournalLine[];
  created_by?: string | null;
  updated_by?: string | null;
  deleted_by?: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
  isActive: boolean;
  version?: number;
}

export interface AccountingPeriod {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  status: PeriodStatus;
  journalEntries?: JournalEntry[];
  closed_by?: string | null;
  closed_at?: string | null;
  created_by?: string | null;
  updated_by?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface JournalEntry {
  id: string;
  ref_id?: string | null;
  entry_date: string;
  memo?: string | null;
  status: JournalEntryStatus;
  periodId: string;
  period?: AccountingPeriod;
  source_type: string;
  source_id?: string | null;
  reversalOfId?: string | null;
  reversalOf?: JournalEntry | null;
  reversedBy?: JournalEntry | null;
  lines?: JournalLine[];
  created_by?: string | null;
  posted_by?: string | null;
  posted_at?: string | null;
  createdAt: string;
  updatedAt: string;
  version?: number;
}

export interface JournalLine {
  id: string;
  journalEntryId: string;
  journalEntry?: JournalEntry;
  accountId: string;
  account?: Account;
  debit: number | string;
  credit: number | string;
  currency: string;
  description?: string | null;
  createdAt: string;
}

export interface Invoice {
  id: string;
  ref_id?: string | null;
  customerId: string;
  customer?: any;
  invoice_date: string;
  due_date?: string | null;
  status: InvoiceStatus;
  subtotal: number | string;
  tax_rate: number | string;
  tax_amount: number | string;
  total_amount: number | string;
  paid_amount: number | string;
  /** Taken off by credit notes; balance_due = total − paid − credited. */
  credited_amount?: number | string;
  balance_due: number | string;
  currency: string;
  lines?: InvoiceLine[];
  payments?: InvoicePayment[];
  trips?: any[];
  journalEntryId?: string | null;
  journalEntry?: JournalEntry | null;
  /** Shown on the printed invoice. */
  notes?: string | null;
  terms?: string | null;
  created_by?: string | null;
  updated_by?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface InvoiceLine {
  id: string;
  invoiceId: string;
  invoice?: Invoice;
  tripId?: string | null;
  trip?: any;
  /** The trip's extra charge this line bills (waiting, labour, extra stop…); null on the trip's own line. */
  tripChargeId?: string | null;
  description: string;
  quantity: number;
  rate: number | string;
  /** Percent; `amount` is net of it. */
  discount_pct?: number | string;
  amount: number | string;
  /** VAT on this line, percent (e.g. 15, or 0 for zero-rated). */
  tax_rate?: number | string;
  tax_amount?: number | string;
  createdAt: string;
}

export interface InvoicePayment {
  id: string;
  invoiceId: string;
  invoice?: Invoice;
  amount: number | string;
  payment_date: string;
  payment_method?: string | null;
  reference?: string | null;
  accountId: string;
  account?: Account;
  journalEntryId?: string | null;
  journalEntry?: JournalEntry | null;
  created_by?: string | null;
  createdAt: string;
}

export interface Bill {
  id: string;
  ref_id?: string | null;
  providerId?: string | null;
  provider?: any;
  payee_name?: string | null;
  bill_date: string;
  due_date?: string | null;
  status: BillStatus;
  subtotal: number | string;
  tax_amount: number | string;
  total_amount: number | string;
  paid_amount: number | string;
  /** Taken off by supplier credits (debit notes). */
  credited_amount?: number | string;
  balance_due: number | string;
  currency: string;
  /** The supplier's own invoice (scan / PDF). */
  attachment_url?: string | null;
  /** The supplier's invoice number. */
  supplier_ref?: string | null;
  lines?: BillLine[];
  payments?: BillPayment[];
  journalEntryId?: string | null;
  journalEntry?: JournalEntry | null;
  created_by?: string | null;
  updated_by?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BillLine {
  id: string;
  billId: string;
  bill?: Bill;
  source_type: string;
  source_id?: string | null;
  accountId?: string | null;
  account?: Account | null;
  description: string;
  amount: number | string;
  createdAt: string;
}

export interface BillPayment {
  id: string;
  billId: string;
  bill?: Bill;
  amount: number | string;
  payment_date: string;
  payment_method?: string | null;
  reference?: string | null;
  accountId: string;
  account?: Account;
  journalEntryId?: string | null;
  journalEntry?: JournalEntry | null;
  created_by?: string | null;
  createdAt: string;
}

export interface GLContraLine {
  account_id: string;
  account_code: string;
  name: string;
  amount: number;
}

export interface BalanceWithSide {
  signed: number;
  side: 'Dr' | 'Cr';
  net?: number;
}

export interface GeneralLedgerLineItem {
  line_id: string;
  journal_entry_id: string;
  journal_entry_status: 'Posted' | 'Voided';
  reversal_of_id?: string | null;
  reversed_by_id?: string | null;
  entry_date: string;
  ref_id: string | null;
  memo: string | null;
  description: string | null;
  source_type: string | null;
  source_id: string | null;
  debit: number;
  credit: number;
  running_balance: number;
  signed_balance: number;
  balance_side: 'Dr' | 'Cr';
  contra: GLContraLine[];
}

export interface GeneralLedgerData {
  account: {
    id: string;
    account_code: string;
    name: string;
    account_type: AccountType;
    parent_id?: string | null;
    parent_code?: string | null;
    parent_name?: string | null;
  } | null;
  opening_balance: number;
  opening_balance_side?: 'Dr' | 'Cr';
  page_opening_balance: number;
  page_opening_signed_balance: number;
  lines: GeneralLedgerLineItem[];
  closing_balance: number;
  closing_balance_side?: 'Dr' | 'Cr';
  total_debit: number;
  total_credit: number;
  count: number;
  pagination?: {
    page: number;
    per_page: number;
    total: number;
    total_pages: number;
  };
}

export interface GeneralLedgerSummaryItem {
  account_id: string;
  code: string;
  name: string;
  type: AccountType;
  parent_id?: string | null;
  parent_code?: string | null;
  parent_name?: string | null;
  opening: BalanceWithSide;
  period_debit: number;
  period_credit: number;
  closing: BalanceWithSide;
  line_count: number;
}

export interface GeneralLedgerSummaryData {
  items: GeneralLedgerSummaryItem[];
  total_debit: number;
  total_credit: number;
  is_balanced: boolean;
}

export interface GeneralLedgerMonthlyItem {
  month: string;
  debit: number;
  credit: number;
  closing: BalanceWithSide;
  count: number;
}

export interface GeneralLedgerMonthlyData {
  account_id: string;
  items: GeneralLedgerMonthlyItem[];
  total_debit: number;
  total_credit: number;
}

export interface AuditLog {
  id: string;
  userId?: string | null;
  user?: { id: string; name: string | null; username: string; role: string } | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  metadata?: Record<string, any> | null;
  createdAt: string;
}

// ─── Phase 4 Finance Types ──────────────────────────────────────────
export type ReconciliationStatus = 'Draft' | 'Completed';
export type AdvancePartyType = 'Customer' | 'Provider' | 'Employee';
export type AdvanceDirection = 'Received' | 'Paid';
export type AdvanceStatus = 'Open' | 'PartiallyApplied' | 'FullyApplied' | 'Void';

export interface BankAccount {
  id: string;
  accountId: string;
  account?: Account;
  bank_name?: string | null;
  account_number?: string | null;
  iban?: string | null;
  swift_code?: string | null;
  is_cash: boolean;
  opening_balance: number | string;
  opening_date?: string | null;
  currency: string;
  ledger_balance?: number;
  book_balance?: number;
  month_in?: number;
  month_out?: number;
  last_reconciled_at?: string | null;
  last_reconciled_balance?: number | null;
  unreconciled_count?: number;
  balance_series?: Array<{ date: string; balance: number }>;
  reconciliations?: BankReconciliation[];
  created_by?: string | null;
  updated_by?: string | null;
  deletedAt?: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BankTransactionRow {
  line_id: string;
  date: string;
  journal_entry: {
    id: string;
    ref_id: string;
    source_type: string | null;
    source_id: string | null;
    memo: string | null;
    status: string;
  };
  description: string | null;
  money_in: number;
  money_out: number;
  running_balance: number;
  reconciled: boolean;
  reconciliation_id: string | null;
}

export interface BankTransactionsResponse {
  opening_balance: number;
  closing_balance: number;
  rows: BankTransactionRow[];
  pagination: {
    page: number;
    per_page: number;
    total: number;
    total_pages: number;
  };
}

export interface BankBalanceHistoryPoint {
  date: string;
  balance: number;
  money_in: number;
  money_out: number;
}

export interface BankReconciliation {
  id: string;
  bankAccountId: string;
  bankAccount?: BankAccount;
  statement_date: string;
  statement_closing_balance: number | string;
  status: ReconciliationStatus;
  lines?: JournalLine[];
  _count?: { lines: number };
  reconciled_by?: string | null;
  reconciled_at?: string | null;
  createdAt: string;
}

export interface AdvanceParty {
  id: string;
  name: string;
  type: AdvancePartyType;
}

export interface Advance {
  id: string;
  ref_id?: string | null;
  party_type: AdvancePartyType;
  party_id?: string | null;
  party?: AdvanceParty | null;
  direction: AdvanceDirection;
  amount: number | string;
  applied_amount: number | string;
  remaining_amount: number | string;
  advance_date: string;
  status: AdvanceStatus;
  currency: string;
  memo?: string | null;
  accountId: string;
  account?: Account;
  journalEntryId?: string | null;
  journalEntry?: JournalEntry | null;
  applications?: AdvanceApplication[];
  created_by?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdvanceApplication {
  id: string;
  advanceId: string;
  advance?: Advance;
  invoiceId?: string | null;
  invoice?: Invoice | null;
  billId?: string | null;
  bill?: Bill | null;
  amount: number | string;
  applied_date: string;
  journalEntryId?: string | null;
  journalEntry?: JournalEntry | null;
  created_by?: string | null;
  createdAt: string;
}

export interface AccountClosingBalance {
  id: string;
  periodId: string;
  period?: AccountingPeriod;
  accountId: string;
  account?: Account;
  closing_debit_total: number | string;
  closing_credit_total: number | string;
  closing_balance: number | string;
  computed_at: string;
}

export interface TrialBalanceItem {
  account_code: string;
  name: string;
  account_type: string;
  debit: number;
  credit: number;
  balance: number;
}

export interface TrialBalanceReport {
  period_id?: string;
  period_name?: string;
  items: TrialBalanceItem[];
  total_debit: number;
  total_credit: number;
  is_balanced: boolean;
}

export interface ProfitAndLossReport {
  date_from?: string;
  date_to?: string;
  revenues: { account_code: string; name: string; amount: number }[];
  expenses: { account_code: string; name: string; amount: number }[];
  total_revenue: number;
  total_expense: number;
  net_profit: number;
}

export interface BalanceSheetReport {
  as_of?: string;
  using_snapshot: boolean;
  assets: { account_code: string; name: string; amount: number }[];
  liabilities: { account_code: string; name: string; amount: number }[];
  equity: { account_code: string; name: string; amount: number }[];
  total_assets: number;
  total_liabilities: number;
  total_equity: number;
  is_balanced: boolean;
}

