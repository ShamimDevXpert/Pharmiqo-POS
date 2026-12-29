CREATE TYPE "public"."opening_balance_side" AS ENUM('customer_due', 'supplier_due');--> statement-breakpoint
ALTER TYPE "public"."stock_movement_type" ADD VALUE 'return_release';--> statement-breakpoint
CREATE TABLE "advance_refund" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"register_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"ref_no" varchar(20) NOT NULL,
	"method" "payment_method" NOT NULL,
	"amount" bigint NOT NULL,
	"paid_on" date NOT NULL,
	"reference" varchar(60),
	"note" varchar(300),
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "advance_refund_amount_positive" CHECK ("advance_refund"."amount" > 0),
	CONSTRAINT "advance_refund_method_money" CHECK ("advance_refund"."method"::text not in ('return_credit', 'advance')),
	CONSTRAINT "advance_refund_texts_present" CHECK (("advance_refund"."reference" is null or btrim("advance_refund"."reference") <> '') and ("advance_refund"."note" is null or btrim("advance_refund"."note") <> ''))
);
--> statement-breakpoint
CREATE TABLE "advance_refund_source" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"advance_refund_id" uuid NOT NULL,
	"customer_payment_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	CONSTRAINT "advance_refund_source_positive" CHECK ("advance_refund_source"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "customer_payment_opening" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"customer_payment_id" uuid NOT NULL,
	"opening_balance_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_payment_opening_positive" CHECK ("customer_payment_opening"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "opening_balance" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"contact_id" uuid NOT NULL,
	"side" "opening_balance_side" NOT NULL,
	"ref_no" varchar(20) NOT NULL,
	"amount" bigint NOT NULL,
	"balance_date" date NOT NULL,
	"note" varchar(300),
	"reverses_id" uuid,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "opening_balance_amount_sign" CHECK ("opening_balance"."amount" <> 0 and ("opening_balance"."reverses_id" is null) = ("opening_balance"."amount" > 0)),
	CONSTRAINT "opening_balance_note_present" CHECK ("opening_balance"."note" is null or btrim("opening_balance"."note") <> '')
);
--> statement-breakpoint
CREATE UNIQUE INDEX "advance_refund_id_org_uq" ON "advance_refund" USING btree ("id","organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "opening_balance_id_org_uq" ON "opening_balance" USING btree ("id","organization_id");--> statement-breakpoint
ALTER TABLE "supplier_payment" ALTER COLUMN "purchase_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "supplier_payment" ADD COLUMN "opening_balance_id" uuid;--> statement-breakpoint
ALTER TABLE "supplier_payment" ADD COLUMN "register_id" uuid;--> statement-breakpoint
ALTER TABLE "advance_refund" ADD CONSTRAINT "advance_refund_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "advance_refund" ADD CONSTRAINT "advance_refund_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "advance_refund" ADD CONSTRAINT "advance_refund_branch_fk" FOREIGN KEY ("branch_id","organization_id") REFERENCES "public"."branch"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "advance_refund" ADD CONSTRAINT "advance_refund_register_fk" FOREIGN KEY ("register_id","organization_id") REFERENCES "public"."cash_register"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "advance_refund" ADD CONSTRAINT "advance_refund_customer_fk" FOREIGN KEY ("customer_id","organization_id") REFERENCES "public"."contact"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "advance_refund_source" ADD CONSTRAINT "advance_refund_source_refund_fk" FOREIGN KEY ("advance_refund_id","organization_id") REFERENCES "public"."advance_refund"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "advance_refund_source" ADD CONSTRAINT "advance_refund_source_payment_fk" FOREIGN KEY ("customer_payment_id","organization_id") REFERENCES "public"."customer_payment"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_payment_opening" ADD CONSTRAINT "customer_payment_opening_payment_fk" FOREIGN KEY ("customer_payment_id","organization_id") REFERENCES "public"."customer_payment"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_payment_opening" ADD CONSTRAINT "customer_payment_opening_balance_fk" FOREIGN KEY ("opening_balance_id","organization_id") REFERENCES "public"."opening_balance"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opening_balance" ADD CONSTRAINT "opening_balance_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opening_balance" ADD CONSTRAINT "opening_balance_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opening_balance" ADD CONSTRAINT "opening_balance_branch_fk" FOREIGN KEY ("branch_id","organization_id") REFERENCES "public"."branch"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opening_balance" ADD CONSTRAINT "opening_balance_contact_fk" FOREIGN KEY ("contact_id","organization_id") REFERENCES "public"."contact"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opening_balance" ADD CONSTRAINT "opening_balance_reverses_fk" FOREIGN KEY ("reverses_id") REFERENCES "public"."opening_balance"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "advance_refund_ref_uq" ON "advance_refund" USING btree ("organization_id","ref_no");--> statement-breakpoint
CREATE INDEX "advance_refund_customer_idx" ON "advance_refund" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE INDEX "advance_refund_register_idx" ON "advance_refund" USING btree ("register_id","method");--> statement-breakpoint
CREATE INDEX "advance_refund_source_refund_idx" ON "advance_refund_source" USING btree ("advance_refund_id");--> statement-breakpoint
CREATE INDEX "advance_refund_source_payment_idx" ON "advance_refund_source" USING btree ("customer_payment_id");--> statement-breakpoint
CREATE INDEX "customer_payment_opening_payment_idx" ON "customer_payment_opening" USING btree ("customer_payment_id");--> statement-breakpoint
CREATE INDEX "customer_payment_opening_balance_idx" ON "customer_payment_opening" USING btree ("opening_balance_id");--> statement-breakpoint
CREATE UNIQUE INDEX "opening_balance_ref_uq" ON "opening_balance" USING btree ("organization_id","ref_no");--> statement-breakpoint
CREATE UNIQUE INDEX "opening_balance_reverses_uq" ON "opening_balance" USING btree ("reverses_id") WHERE "opening_balance"."reverses_id" is not null;--> statement-breakpoint
CREATE INDEX "opening_balance_contact_idx" ON "opening_balance" USING btree ("contact_id","side","branch_id");--> statement-breakpoint
ALTER TABLE "supplier_payment" ADD CONSTRAINT "supplier_payment_opening_fk" FOREIGN KEY ("opening_balance_id","organization_id") REFERENCES "public"."opening_balance"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payment" ADD CONSTRAINT "supplier_payment_register_fk" FOREIGN KEY ("register_id","organization_id") REFERENCES "public"."cash_register"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "supplier_payment_opening_idx" ON "supplier_payment" USING btree ("opening_balance_id");--> statement-breakpoint
CREATE INDEX "supplier_payment_register_idx" ON "supplier_payment" USING btree ("register_id","method");--> statement-breakpoint
ALTER TABLE "supplier_payment" ADD CONSTRAINT "supplier_payment_target" CHECK (("supplier_payment"."purchase_id" is null) <> ("supplier_payment"."opening_balance_id" is null));--> statement-breakpoint
ALTER TABLE "supplier_payment" ADD CONSTRAINT "supplier_payment_credit_no_register" CHECK ("supplier_payment"."register_id" is null or "supplier_payment"."method"::text <> 'return_credit');--> statement-breakpoint
-- D110, D111: opening balances, what paid them, and advance refunds are records; they are never
-- changed or removed.
CREATE TRIGGER opening_balance_no_update_delete
  BEFORE UPDATE OR DELETE ON "opening_balance"
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_append_only();
--> statement-breakpoint
CREATE TRIGGER opening_balance_no_truncate
  BEFORE TRUNCATE ON "opening_balance"
  FOR EACH STATEMENT EXECUTE FUNCTION pharmiqo_append_only();
--> statement-breakpoint
CREATE TRIGGER customer_payment_opening_no_update_delete
  BEFORE UPDATE OR DELETE ON "customer_payment_opening"
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_append_only();
--> statement-breakpoint
CREATE TRIGGER customer_payment_opening_no_truncate
  BEFORE TRUNCATE ON "customer_payment_opening"
  FOR EACH STATEMENT EXECUTE FUNCTION pharmiqo_append_only();
--> statement-breakpoint
CREATE TRIGGER advance_refund_no_update_delete
  BEFORE UPDATE OR DELETE ON "advance_refund"
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_append_only();
--> statement-breakpoint
CREATE TRIGGER advance_refund_no_truncate
  BEFORE TRUNCATE ON "advance_refund"
  FOR EACH STATEMENT EXECUTE FUNCTION pharmiqo_append_only();
--> statement-breakpoint
CREATE TRIGGER advance_refund_source_no_update_delete
  BEFORE UPDATE OR DELETE ON "advance_refund_source"
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_append_only();
--> statement-breakpoint
CREATE TRIGGER advance_refund_source_no_truncate
  BEFORE TRUNCATE ON "advance_refund_source"
  FOR EACH STATEMENT EXECUTE FUNCTION pharmiqo_append_only();
--> statement-breakpoint
-- D90, D110, D111: checked at commit for every customer payment touched: what it paid on sales and
-- opening balances and what was given back of it is not more than its amount, all for its customer.
CREATE OR REPLACE FUNCTION pharmiqo_customer_payment_consistent() RETURNS trigger AS $$
DECLARE
  pid uuid;
  receipt record;
  spent bigint;
  strays integer;
BEGIN
  IF TG_TABLE_NAME = 'customer_payment' THEN pid := NEW.id; ELSE pid := NEW.customer_payment_id; END IF;
  IF pid IS NULL THEN RETURN NULL; END IF;
  SELECT amount, customer_id INTO receipt FROM customer_payment WHERE id = pid;
  SELECT coalesce((SELECT sum(amount) FROM sale_payment WHERE customer_payment_id = pid), 0)
       + coalesce((SELECT sum(amount) FROM customer_payment_opening WHERE customer_payment_id = pid), 0)
       + coalesce((SELECT sum(amount) FROM advance_refund_source WHERE customer_payment_id = pid), 0)
    INTO spent;
  IF spent > receipt.amount THEN
    RAISE EXCEPTION 'customer payment % of % has spent %', pid, receipt.amount, spent
      USING ERRCODE = 'check_violation', CONSTRAINT = 'customer_payment_not_overspent';
  END IF;
  SELECT (SELECT count(*) FROM sale_payment p JOIN sale s ON s.id = p.sale_id
            WHERE p.customer_payment_id = pid AND s.customer_id IS DISTINCT FROM receipt.customer_id)
       + (SELECT count(*) FROM customer_payment_opening p JOIN opening_balance o ON o.id = p.opening_balance_id
            WHERE p.customer_payment_id = pid
              AND (o.contact_id <> receipt.customer_id OR o.side <> 'customer_due' OR o.amount < 0))
       + (SELECT count(*) FROM advance_refund_source p JOIN advance_refund r ON r.id = p.advance_refund_id
            WHERE p.customer_payment_id = pid AND r.customer_id <> receipt.customer_id)
    INTO strays;
  IF strays > 0 THEN
    RAISE EXCEPTION 'customer payment % is used % times for another customer', pid, strays
      USING ERRCODE = 'check_violation', CONSTRAINT = 'customer_payment_own_sales';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER customer_payment_opening_spends
  AFTER INSERT ON "customer_payment_opening"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_customer_payment_consistent();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER advance_refund_source_spends
  AFTER INSERT ON "advance_refund_source"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_customer_payment_consistent();
--> statement-breakpoint
-- D111: an advance refund gives back exactly what its sources add up to.
CREATE FUNCTION pharmiqo_advance_refund_consistent() RETURNS trigger AS $$
DECLARE
  rid uuid;
  wanted bigint;
  given bigint;
BEGIN
  IF TG_TABLE_NAME = 'advance_refund' THEN rid := NEW.id; ELSE rid := NEW.advance_refund_id; END IF;
  SELECT amount INTO wanted FROM advance_refund WHERE id = rid;
  SELECT coalesce(sum(amount), 0) INTO given FROM advance_refund_source WHERE advance_refund_id = rid;
  IF wanted <> given THEN
    RAISE EXCEPTION 'advance refund % of % has sources of %', rid, wanted, given
      USING ERRCODE = 'check_violation', CONSTRAINT = 'advance_refund_sources_match';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER advance_refund_consistent
  AFTER INSERT ON "advance_refund"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_advance_refund_consistent();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER advance_refund_source_consistent
  AFTER INSERT ON "advance_refund_source"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_advance_refund_consistent();
--> statement-breakpoint
-- D110: checked at commit for every opening balance touched: it is reversed in full or not at all,
-- it is never paid beyond what stands, its payments are its contact's, and a contact has one
-- standing opening balance per side and location.
CREATE FUNCTION pharmiqo_opening_balance_consistent() RETURNS trigger AS $$
DECLARE
  oid uuid;
  o record;
  standing bigint;
  paid bigint;
  wrong integer;
BEGIN
  IF TG_TABLE_NAME = 'opening_balance' THEN oid := coalesce(NEW.reverses_id, NEW.id);
  ELSE oid := NEW.opening_balance_id; END IF;
  IF oid IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO o FROM opening_balance WHERE id = oid;
  SELECT count(*) INTO wrong FROM opening_balance r WHERE r.reverses_id = oid
    AND (r.amount <> -o.amount OR r.contact_id <> o.contact_id OR r.side <> o.side
         OR r.branch_id <> o.branch_id OR r.organization_id <> o.organization_id);
  IF wrong > 0 OR o.reverses_id IS NOT NULL THEN
    RAISE EXCEPTION 'opening balance % is not reversed by its exact opposite', oid
      USING ERRCODE = 'check_violation', CONSTRAINT = 'opening_balance_reversal_match';
  END IF;
  SELECT o.amount + coalesce(sum(r.amount), 0) INTO standing FROM opening_balance r WHERE r.reverses_id = oid;
  SELECT coalesce((SELECT sum(amount) FROM customer_payment_opening WHERE opening_balance_id = oid), 0)
       + coalesce((SELECT sum(amount) FROM supplier_payment WHERE opening_balance_id = oid), 0)
    INTO paid;
  IF paid > standing OR paid < 0 THEN
    RAISE EXCEPTION 'opening balance % stands at % but is paid %', oid, standing, paid
      USING ERRCODE = 'check_violation', CONSTRAINT = 'opening_balance_not_overpaid';
  END IF;
  SELECT count(*) INTO wrong FROM supplier_payment p WHERE p.opening_balance_id = oid
    AND (o.side <> 'supplier_due' OR p.supplier_id <> o.contact_id OR p.branch_id <> o.branch_id);
  IF wrong > 0 THEN
    RAISE EXCEPTION 'opening balance % is paid for another supplier', oid
      USING ERRCODE = 'check_violation', CONSTRAINT = 'opening_balance_own_payments';
  END IF;
  SELECT count(*) INTO wrong FROM opening_balance b
    WHERE b.contact_id = o.contact_id AND b.side = o.side AND b.branch_id = o.branch_id
      AND b.reverses_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM opening_balance r WHERE r.reverses_id = b.id);
  IF wrong > 1 THEN
    RAISE EXCEPTION 'contact % has % standing opening balances', o.contact_id, wrong
      USING ERRCODE = 'check_violation', CONSTRAINT = 'opening_balance_one_standing';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER opening_balance_keeps_opening_balance
  AFTER INSERT ON "opening_balance"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_opening_balance_consistent();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER customer_payment_opening_keeps_opening_balance
  AFTER INSERT ON "customer_payment_opening"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_opening_balance_consistent();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER supplier_payment_keeps_opening_balance
  AFTER INSERT ON "supplier_payment"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_opening_balance_consistent();
--> statement-breakpoint
-- New permissions reach the Owner role by themselves; the Manager role gets its defaults here.
INSERT INTO role_permission (role_id, permission)
SELECT r.id, p.permission
FROM role r CROSS JOIN (VALUES ('accounts.view'), ('accounts.manage'), ('stock.release')) AS p(permission)
WHERE r.name = 'Manager'
ON CONFLICT DO NOTHING;
