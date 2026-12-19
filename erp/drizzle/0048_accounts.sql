ALTER TABLE "orders" ADD COLUMN "account" text DEFAULT 'suxus' NOT NULL;--> statement-breakpoint
ALTER TABLE "bulk_orders" ADD COLUMN "account" text DEFAULT 'suxus' NOT NULL;--> statement-breakpoint
ALTER TABLE "cash_book" ADD COLUMN "account" text DEFAULT 'suxus' NOT NULL;--> statement-breakpoint
ALTER TABLE "corporate_orders" ADD COLUMN "account" text DEFAULT 'suxus' NOT NULL;--> statement-breakpoint
ALTER TABLE "corporate_payments" ADD COLUMN "account" text DEFAULT 'suxus' NOT NULL;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "account" text DEFAULT 'suxus' NOT NULL;--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "account" text DEFAULT 'suxus' NOT NULL;--> statement-breakpoint
ALTER TABLE "tailor_wages" ADD COLUMN "account" text DEFAULT 'suxus' NOT NULL;--> statement-breakpoint
ALTER TABLE "wage_payments" ADD COLUMN "account" text DEFAULT 'suxus' NOT NULL;--> statement-breakpoint
-- Payments follow their order / bulk order / company order
CREATE OR REPLACE FUNCTION erp_payment_account() RETURNS trigger AS $$
BEGIN
  IF NEW.order_id IS NOT NULL THEN
    NEW.account := coalesce((SELECT account FROM orders WHERE id = NEW.order_id), 'suxus');
  ELSIF NEW.bulk_order_id IS NOT NULL THEN
    NEW.account := coalesce((SELECT account FROM bulk_orders WHERE id = NEW.bulk_order_id), 'suxus');
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER payments_account BEFORE INSERT OR UPDATE OF order_id, bulk_order_id ON payments FOR EACH ROW EXECUTE FUNCTION erp_payment_account();--> statement-breakpoint
CREATE OR REPLACE FUNCTION erp_corporate_payment_account() RETURNS trigger AS $$
BEGIN
  NEW.account := coalesce((SELECT account FROM corporate_orders WHERE id = NEW.corporate_order_id), 'suxus');
  RETURN NEW;
END $$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER corporate_payments_account BEFORE INSERT OR UPDATE OF corporate_order_id ON corporate_payments FOR EACH ROW EXECUTE FUNCTION erp_corporate_payment_account();--> statement-breakpoint
-- Automatic cash-book rows follow the entry they were posted from; manual rows keep their own account
CREATE OR REPLACE FUNCTION erp_cash_account() RETURNS trigger AS $$
DECLARE a text;
BEGIN
  a := CASE NEW.source
    WHEN 'sale' THEN (SELECT account FROM sales WHERE id = NEW.source_id)
    WHEN 'payment' THEN (SELECT account FROM payments WHERE id = NEW.source_id)
    WHEN 'corporate_payment' THEN (SELECT account FROM corporate_payments WHERE id = NEW.source_id)
    WHEN 'wage' THEN (SELECT account FROM tailor_wages WHERE id = NEW.source_id)
    WHEN 'wage_payment' THEN (SELECT account FROM wage_payments WHERE id = NEW.source_id)
    ELSE NULL END;
  IF a IS NOT NULL THEN NEW.account := a; END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER cash_book_account BEFORE INSERT OR UPDATE ON cash_book FOR EACH ROW EXECUTE FUNCTION erp_cash_account();--> statement-breakpoint
-- Changing an entry's account moves its payments and cash-book rows with it
CREATE OR REPLACE FUNCTION erp_account_cascade() RETURNS trigger AS $$
BEGIN
  IF TG_TABLE_NAME = 'orders' THEN
    UPDATE payments SET account = NEW.account WHERE order_id = NEW.id AND account <> NEW.account;
  ELSIF TG_TABLE_NAME = 'bulk_orders' THEN
    UPDATE payments SET account = NEW.account WHERE bulk_order_id = NEW.id AND account <> NEW.account;
  ELSIF TG_TABLE_NAME = 'corporate_orders' THEN
    UPDATE corporate_payments SET account = NEW.account WHERE corporate_order_id = NEW.id AND account <> NEW.account;
  END IF;
  UPDATE cash_book SET account = NEW.account
    WHERE account <> NEW.account AND source_id = NEW.id AND source = CASE TG_TABLE_NAME
      WHEN 'sales' THEN 'sale' WHEN 'payments' THEN 'payment' WHEN 'corporate_payments' THEN 'corporate_payment'
      WHEN 'tailor_wages' THEN 'wage' WHEN 'wage_payments' THEN 'wage_payment' ELSE '-' END;
  RETURN NULL;
END $$ LANGUAGE plpgsql;--> statement-breakpoint
CREATE TRIGGER sales_account_cascade AFTER UPDATE OF account ON sales FOR EACH ROW EXECUTE FUNCTION erp_account_cascade();--> statement-breakpoint
CREATE TRIGGER orders_account_cascade AFTER UPDATE OF account ON orders FOR EACH ROW EXECUTE FUNCTION erp_account_cascade();--> statement-breakpoint
CREATE TRIGGER bulk_orders_account_cascade AFTER UPDATE OF account ON bulk_orders FOR EACH ROW EXECUTE FUNCTION erp_account_cascade();--> statement-breakpoint
CREATE TRIGGER corporate_orders_account_cascade AFTER UPDATE OF account ON corporate_orders FOR EACH ROW EXECUTE FUNCTION erp_account_cascade();--> statement-breakpoint
CREATE TRIGGER payments_account_cascade AFTER UPDATE OF account ON payments FOR EACH ROW EXECUTE FUNCTION erp_account_cascade();--> statement-breakpoint
CREATE TRIGGER corporate_payments_account_cascade AFTER UPDATE OF account ON corporate_payments FOR EACH ROW EXECUTE FUNCTION erp_account_cascade();--> statement-breakpoint
CREATE TRIGGER tailor_wages_account_cascade AFTER UPDATE OF account ON tailor_wages FOR EACH ROW EXECUTE FUNCTION erp_account_cascade();--> statement-breakpoint
CREATE TRIGGER wage_payments_account_cascade AFTER UPDATE OF account ON wage_payments FOR EACH ROW EXECUTE FUNCTION erp_account_cascade();
