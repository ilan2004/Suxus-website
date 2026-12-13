CREATE TABLE "bank_accounts" (
	"id" serial PRIMARY KEY NOT NULL,
	"account_code" text NOT NULL,
	"bank_name" text,
	"account_number" text,
	"ifsc" text,
	"upi" text,
	"is_cash" boolean DEFAULT false NOT NULL,
	"opening_balance" numeric(12, 2) DEFAULT 0 NOT NULL,
	"opening_date" date,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_accounts_account_code_unique" UNIQUE("account_code")
);
--> statement-breakpoint
CREATE TABLE "bank_reconciliations" (
	"id" serial PRIMARY KEY NOT NULL,
	"account_code" text NOT NULL,
	"statement_date" date NOT NULL,
	"statement_balance" numeric(12, 2) NOT NULL,
	"status" text DEFAULT 'Completed' NOT NULL,
	"cleared" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "journal_entries" ADD COLUMN "voucher_type" text DEFAULT 'JV' NOT NULL;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD COLUMN "reference" text;--> statement-breakpoint
-- As in 0002: the app connects as the owner role (bypasses RLS); RLS with no policies keeps these
-- tables off Supabase's public Data API. Covers the 0041 accounting tables too.
ALTER TABLE "accounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "journal_entries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "journal_lines" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bank_accounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bank_reconciliations" ENABLE ROW LEVEL SECURITY;
