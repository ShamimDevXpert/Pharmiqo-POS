ALTER TYPE "public"."stock_movement_type" ADD VALUE 'sale';--> statement-breakpoint
CREATE TABLE "sale" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"register_id" uuid NOT NULL,
	"invoice_no" varchar(30) NOT NULL,
	"business_date" date NOT NULL,
	"sold_at" timestamp with time zone DEFAULT now() NOT NULL,
	"customer_id" uuid NOT NULL,
	"sold_by" text NOT NULL,
	"subtotal" bigint NOT NULL,
	"discount_type" "discount_type" DEFAULT 'none' NOT NULL,
	"discount_value" bigint DEFAULT 0 NOT NULL,
	"discount_amount" bigint DEFAULT 0 NOT NULL,
	"total" bigint NOT NULL,
	"cash_tendered" bigint,
	"change_given" bigint DEFAULT 0 NOT NULL,
	"note" varchar(300),
	CONSTRAINT "sale_totals" CHECK ("sale"."subtotal" >= 0 and "sale"."discount_amount" between 0 and "sale"."subtotal" and "sale"."total" = "sale"."subtotal" - "sale"."discount_amount"),
	CONSTRAINT "sale_discount_shape" CHECK (("sale"."discount_type" = 'none' and "sale"."discount_value" = 0 and "sale"."discount_amount" = 0) or ("sale"."discount_type" = 'fixed' and "sale"."discount_value" = "sale"."discount_amount") or ("sale"."discount_type" = 'percent' and "sale"."discount_value" between 0 and 10000)),
	CONSTRAINT "sale_change" CHECK ("sale"."change_given" >= 0 and ("sale"."cash_tendered" is null and "sale"."change_given" = 0 or "sale"."cash_tendered" >= "sale"."change_given")),
	CONSTRAINT "sale_note_present" CHECK ("sale"."note" is null or btrim("sale"."note") <> '')
);
--> statement-breakpoint
CREATE TABLE "sale_allocation" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"sale_id" uuid NOT NULL,
	"sale_line_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"unit_cost" bigint NOT NULL,
	CONSTRAINT "sale_allocation_quantity_positive" CHECK ("sale_allocation"."quantity" > 0),
	CONSTRAINT "sale_allocation_unit_cost_nonneg" CHECK ("sale_allocation"."unit_cost" >= 0)
);
--> statement-breakpoint
CREATE TABLE "sale_line" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"sale_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"product_id" uuid NOT NULL,
	"product_name" varchar(150) NOT NULL,
	"unit_name" varchar(60) NOT NULL,
	"entered_quantity" integer NOT NULL,
	"pack_quantity" integer NOT NULL,
	"quantity" integer NOT NULL,
	"list_price" bigint NOT NULL,
	"unit_price" bigint NOT NULL,
	"discount_type" "discount_type" DEFAULT 'none' NOT NULL,
	"discount_value" bigint DEFAULT 0 NOT NULL,
	"discount_amount" bigint DEFAULT 0 NOT NULL,
	"line_total" bigint NOT NULL,
	CONSTRAINT "sale_line_quantity" CHECK ("sale_line"."entered_quantity" > 0 and "sale_line"."pack_quantity" > 0 and "sale_line"."quantity" = "sale_line"."entered_quantity" * "sale_line"."pack_quantity" and "sale_line"."line_no" > 0),
	CONSTRAINT "sale_line_totals" CHECK ("sale_line"."unit_price" >= 0 and "sale_line"."list_price" >= 0 and "sale_line"."discount_amount" between 0 and "sale_line"."quantity" * "sale_line"."unit_price" and "sale_line"."line_total" = "sale_line"."quantity" * "sale_line"."unit_price" - "sale_line"."discount_amount"),
	CONSTRAINT "sale_line_discount_shape" CHECK (("sale_line"."discount_type" = 'none' and "sale_line"."discount_value" = 0 and "sale_line"."discount_amount" = 0) or ("sale_line"."discount_type" = 'fixed' and "sale_line"."discount_value" = "sale_line"."discount_amount") or ("sale_line"."discount_type" = 'percent' and "sale_line"."discount_value" between 0 and 10000))
);
--> statement-breakpoint
CREATE TABLE "sale_payment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"sale_id" uuid NOT NULL,
	"register_id" uuid NOT NULL,
	"method" "payment_method" NOT NULL,
	"amount" bigint NOT NULL,
	"paid_on" date NOT NULL,
	"reference" varchar(60),
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sale_payment_amount_positive" CHECK ("sale_payment"."amount" > 0),
	CONSTRAINT "sale_payment_method_money" CHECK ("sale_payment"."method"::text <> 'return_credit'),
	CONSTRAINT "sale_payment_reference_present" CHECK ("sale_payment"."reference" is null or btrim("sale_payment"."reference") <> '')
);
--> statement-breakpoint
-- Unique keys first: the foreign keys below point at them.
CREATE UNIQUE INDEX "sale_id_org_uq" ON "sale" USING btree ("id","organization_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "sale_line_id_sale_uq" ON "sale_line" USING btree ("id","sale_id");
--> statement-breakpoint
ALTER TABLE "sale" ADD CONSTRAINT "sale_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale" ADD CONSTRAINT "sale_sold_by_user_id_fk" FOREIGN KEY ("sold_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale" ADD CONSTRAINT "sale_branch_fk" FOREIGN KEY ("branch_id","organization_id") REFERENCES "public"."branch"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale" ADD CONSTRAINT "sale_register_fk" FOREIGN KEY ("register_id","organization_id") REFERENCES "public"."cash_register"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale" ADD CONSTRAINT "sale_customer_fk" FOREIGN KEY ("customer_id","organization_id") REFERENCES "public"."contact"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_allocation" ADD CONSTRAINT "sale_allocation_line_fk" FOREIGN KEY ("sale_line_id","sale_id") REFERENCES "public"."sale_line"("id","sale_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_allocation" ADD CONSTRAINT "sale_allocation_sale_fk" FOREIGN KEY ("sale_id","organization_id") REFERENCES "public"."sale"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_allocation" ADD CONSTRAINT "sale_allocation_batch_fk" FOREIGN KEY ("batch_id","product_id") REFERENCES "public"."batch"("id","product_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_line" ADD CONSTRAINT "sale_line_sale_fk" FOREIGN KEY ("sale_id","organization_id") REFERENCES "public"."sale"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_line" ADD CONSTRAINT "sale_line_product_fk" FOREIGN KEY ("product_id","organization_id") REFERENCES "public"."product"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_payment" ADD CONSTRAINT "sale_payment_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_payment" ADD CONSTRAINT "sale_payment_sale_fk" FOREIGN KEY ("sale_id","organization_id") REFERENCES "public"."sale"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_payment" ADD CONSTRAINT "sale_payment_register_fk" FOREIGN KEY ("register_id","organization_id") REFERENCES "public"."cash_register"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sale_org_invoice_uq" ON "sale" USING btree ("organization_id","invoice_no");--> statement-breakpoint
CREATE INDEX "sale_branch_date_idx" ON "sale" USING btree ("organization_id","branch_id","business_date");--> statement-breakpoint
CREATE INDEX "sale_register_idx" ON "sale" USING btree ("register_id");--> statement-breakpoint
CREATE INDEX "sale_customer_idx" ON "sale" USING btree ("organization_id","customer_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sale_allocation_line_batch_uq" ON "sale_allocation" USING btree ("sale_line_id","batch_id");--> statement-breakpoint
CREATE INDEX "sale_allocation_batch_idx" ON "sale_allocation" USING btree ("batch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sale_line_no_uq" ON "sale_line" USING btree ("sale_id","line_no");--> statement-breakpoint
CREATE INDEX "sale_line_product_idx" ON "sale_line" USING btree ("organization_id","product_id");--> statement-breakpoint
CREATE INDEX "sale_payment_sale_idx" ON "sale_payment" USING btree ("sale_id");--> statement-breakpoint
CREATE INDEX "sale_payment_register_idx" ON "sale_payment" USING btree ("register_id","method");--> statement-breakpoint
-- A posted sale is a record (D58): the sale, its lines, its lot allocations and its payments are
-- written once and never changed or removed.
CREATE TRIGGER sale_no_update_delete
  BEFORE UPDATE OR DELETE ON "sale"
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_append_only();
--> statement-breakpoint
CREATE TRIGGER sale_no_truncate
  BEFORE TRUNCATE ON "sale"
  FOR EACH STATEMENT EXECUTE FUNCTION pharmiqo_append_only();
--> statement-breakpoint
CREATE TRIGGER sale_line_no_update_delete
  BEFORE UPDATE OR DELETE ON "sale_line"
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_append_only();
--> statement-breakpoint
CREATE TRIGGER sale_line_no_truncate
  BEFORE TRUNCATE ON "sale_line"
  FOR EACH STATEMENT EXECUTE FUNCTION pharmiqo_append_only();
--> statement-breakpoint
CREATE TRIGGER sale_allocation_no_update_delete
  BEFORE UPDATE OR DELETE ON "sale_allocation"
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_append_only();
--> statement-breakpoint
CREATE TRIGGER sale_allocation_no_truncate
  BEFORE TRUNCATE ON "sale_allocation"
  FOR EACH STATEMENT EXECUTE FUNCTION pharmiqo_append_only();
--> statement-breakpoint
CREATE TRIGGER sale_payment_no_update_delete
  BEFORE UPDATE OR DELETE ON "sale_payment"
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_append_only();
--> statement-breakpoint
CREATE TRIGGER sale_payment_no_truncate
  BEFORE TRUNCATE ON "sale_payment"
  FOR EACH STATEMENT EXECUTE FUNCTION pharmiqo_append_only();
--> statement-breakpoint
-- Checked when the transaction commits, for every sale it touched: the sale has lines and its
-- subtotal is their sum; every line is fully allocated to batches of its own product; the
-- payments are not more than the total. So nothing can be added to a posted sale that would
-- make it disagree with itself.
CREATE FUNCTION pharmiqo_sale_consistent() RETURNS trigger AS $$
DECLARE
  sid uuid;
  header record;
  line_count integer;
  line_sum bigint;
  bad_lines integer;
  stray integer;
  paid bigint;
BEGIN
  IF TG_TABLE_NAME = 'sale' THEN sid := NEW.id; ELSE sid := NEW.sale_id; END IF;
  SELECT subtotal, total INTO header FROM sale WHERE id = sid;
  SELECT count(*), coalesce(sum(line_total), 0) INTO line_count, line_sum FROM sale_line WHERE sale_id = sid;
  IF line_count = 0 OR header.subtotal IS DISTINCT FROM line_sum THEN
    RAISE EXCEPTION 'sale % subtotal % does not equal its % lines %', sid, header.subtotal, line_count, line_sum
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sale_lines_match';
  END IF;
  SELECT count(*) INTO bad_lines FROM sale_line l
    WHERE l.sale_id = sid
      AND l.quantity IS DISTINCT FROM
        (SELECT coalesce(sum(a.quantity), 0) FROM sale_allocation a WHERE a.sale_line_id = l.id);
  SELECT count(*) INTO stray FROM sale_allocation a JOIN sale_line l ON l.id = a.sale_line_id
    WHERE a.sale_id = sid AND a.product_id <> l.product_id;
  IF bad_lines > 0 OR stray > 0 THEN
    RAISE EXCEPTION 'sale % has % lines not fully allocated and % allocations of another product', sid, bad_lines, stray
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sale_allocations_match';
  END IF;
  SELECT coalesce(sum(amount), 0) INTO paid FROM sale_payment WHERE sale_id = sid;
  IF paid > header.total THEN
    RAISE EXCEPTION 'sale % is paid % but its total is %', sid, paid, header.total
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sale_not_overpaid';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER sale_consistent
  AFTER INSERT ON "sale"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_sale_consistent();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER sale_line_consistent
  AFTER INSERT ON "sale_line"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_sale_consistent();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER sale_allocation_consistent
  AFTER INSERT ON "sale_allocation"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_sale_consistent();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER sale_payment_consistent
  AFTER INSERT ON "sale_payment"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_sale_consistent();
