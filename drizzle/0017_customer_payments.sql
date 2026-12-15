ALTER TYPE "public"."payment_method" ADD VALUE 'advance';--> statement-breakpoint
CREATE TABLE "customer_payment" (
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
	CONSTRAINT "customer_payment_amount_positive" CHECK ("customer_payment"."amount" > 0),
	CONSTRAINT "customer_payment_method_money" CHECK ("customer_payment"."method"::text not in ('return_credit', 'advance')),
	CONSTRAINT "customer_payment_reference_present" CHECK ("customer_payment"."reference" is null or btrim("customer_payment"."reference") <> ''),
	CONSTRAINT "customer_payment_note_present" CHECK ("customer_payment"."note" is null or btrim("customer_payment"."note") <> '')
);
--> statement-breakpoint
ALTER TABLE "sale_payment" ADD COLUMN "customer_payment_id" uuid;--> statement-breakpoint
ALTER TABLE "customer_payment" ADD CONSTRAINT "customer_payment_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_payment" ADD CONSTRAINT "customer_payment_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_payment" ADD CONSTRAINT "customer_payment_branch_fk" FOREIGN KEY ("branch_id","organization_id") REFERENCES "public"."branch"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_payment" ADD CONSTRAINT "customer_payment_register_fk" FOREIGN KEY ("register_id","organization_id") REFERENCES "public"."cash_register"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_payment" ADD CONSTRAINT "customer_payment_customer_fk" FOREIGN KEY ("customer_id","organization_id") REFERENCES "public"."contact"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "customer_payment_ref_uq" ON "customer_payment" USING btree ("organization_id","ref_no");--> statement-breakpoint
CREATE UNIQUE INDEX "customer_payment_id_org_uq" ON "customer_payment" USING btree ("id","organization_id");--> statement-breakpoint
CREATE INDEX "customer_payment_customer_idx" ON "customer_payment" USING btree ("organization_id","customer_id","created_at");--> statement-breakpoint
CREATE INDEX "customer_payment_register_idx" ON "customer_payment" USING btree ("register_id","method");--> statement-breakpoint
ALTER TABLE "sale_payment" ADD CONSTRAINT "sale_payment_customer_payment_fk" FOREIGN KEY ("customer_payment_id","organization_id") REFERENCES "public"."customer_payment"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sale_payment_customer_payment_idx" ON "sale_payment" USING btree ("customer_payment_id");--> statement-breakpoint
ALTER TABLE "sale_payment" ADD CONSTRAINT "sale_payment_advance_has_source" CHECK ("sale_payment"."method"::text <> 'advance' or "sale_payment"."customer_payment_id" is not null);--> statement-breakpoint
-- D85: a customer payment is a record; it is never changed or removed.
CREATE TRIGGER customer_payment_no_update_delete
  BEFORE UPDATE OR DELETE ON "customer_payment"
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_append_only();
--> statement-breakpoint
CREATE TRIGGER customer_payment_no_truncate
  BEFORE TRUNCATE ON "customer_payment"
  FOR EACH STATEMENT EXECUTE FUNCTION pharmiqo_append_only();
--> statement-breakpoint
-- D90: checked when the transaction commits, for every customer payment it touched: what it paid
-- on sales is not more than its amount, and every sale it paid belongs to its own customer.
CREATE FUNCTION pharmiqo_customer_payment_consistent() RETURNS trigger AS $$
DECLARE
  pid uuid;
  receipt record;
  spent bigint;
  foreign_sales integer;
BEGIN
  IF TG_TABLE_NAME = 'customer_payment' THEN pid := NEW.id; ELSE pid := NEW.customer_payment_id; END IF;
  IF pid IS NULL THEN RETURN NULL; END IF;
  SELECT amount, customer_id INTO receipt FROM customer_payment WHERE id = pid;
  SELECT coalesce(sum(amount), 0) INTO spent FROM sale_payment WHERE customer_payment_id = pid;
  IF spent > receipt.amount THEN
    RAISE EXCEPTION 'customer payment % of % has paid % on sales', pid, receipt.amount, spent
      USING ERRCODE = 'check_violation', CONSTRAINT = 'customer_payment_not_overspent';
  END IF;
  SELECT count(*) INTO foreign_sales FROM sale_payment p JOIN sale s ON s.id = p.sale_id
    WHERE p.customer_payment_id = pid AND s.customer_id IS DISTINCT FROM receipt.customer_id;
  IF foreign_sales > 0 THEN
    RAISE EXCEPTION 'customer payment % paid % sales of another customer', pid, foreign_sales
      USING ERRCODE = 'check_violation', CONSTRAINT = 'customer_payment_own_sales';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER customer_payment_consistent
  AFTER INSERT ON "customer_payment"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_customer_payment_consistent();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER sale_payment_spends_customer_payment
  AFTER INSERT ON "sale_payment"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_customer_payment_consistent();
--> statement-breakpoint
ALTER TABLE "supplier_payment" ADD CONSTRAINT "supplier_payment_method_supplier" CHECK ("supplier_payment"."method"::text <> 'advance');
