CREATE TYPE "public"."stock_hold_type" AS ENUM('sale_return', 'release', 'write_off');--> statement-breakpoint
CREATE TABLE "sale_return" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"sale_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"register_id" uuid NOT NULL,
	"ref_no" varchar(20) NOT NULL,
	"business_date" date NOT NULL,
	"total" bigint NOT NULL,
	"credit_amount" bigint NOT NULL,
	"refund_amount" bigint NOT NULL,
	"refund_method" "payment_method",
	"refund_reference" varchar(60),
	"note" varchar(300),
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sale_return_amounts" CHECK ("sale_return"."total" > 0 and "sale_return"."credit_amount" >= 0 and "sale_return"."refund_amount" >= 0 and "sale_return"."credit_amount" + "sale_return"."refund_amount" = "sale_return"."total"),
	CONSTRAINT "sale_return_refund_method" CHECK (("sale_return"."refund_amount" = 0 and "sale_return"."refund_method" is null) or ("sale_return"."refund_amount" > 0 and "sale_return"."refund_method" is not null and "sale_return"."refund_method"::text not in ('return_credit', 'advance'))),
	CONSTRAINT "sale_return_texts_present" CHECK (("sale_return"."note" is null or btrim("sale_return"."note") <> '') and ("sale_return"."refund_reference" is null or btrim("sale_return"."refund_reference") <> ''))
);
--> statement-breakpoint
CREATE TABLE "sale_return_line" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"sale_return_id" uuid NOT NULL,
	"sale_id" uuid NOT NULL,
	"sale_line_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"amount" bigint NOT NULL,
	CONSTRAINT "sale_return_line_quantity" CHECK ("sale_return_line"."quantity" > 0 and "sale_return_line"."amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "stock_hold" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"type" "stock_hold_type" NOT NULL,
	"quantity" integer NOT NULL,
	"sale_return_id" uuid,
	"business_date" date NOT NULL,
	"note" varchar(300),
	"actor_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_hold_shape" CHECK ("stock_hold"."quantity" <> 0 and (("stock_hold"."type" = 'sale_return' and "stock_hold"."quantity" > 0 and "stock_hold"."sale_return_id" is not null) or ("stock_hold"."type" <> 'sale_return' and "stock_hold"."quantity" < 0)))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "sale_return_id_org_uq" ON "sale_return" USING btree ("id","organization_id");--> statement-breakpoint
ALTER TABLE "sale_payment" DROP CONSTRAINT "sale_payment_method_money";--> statement-breakpoint
ALTER TABLE "sale_payment" ADD COLUMN "sale_return_id" uuid;--> statement-breakpoint
ALTER TABLE "sale_return" ADD CONSTRAINT "sale_return_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_return" ADD CONSTRAINT "sale_return_sale_fk" FOREIGN KEY ("sale_id","organization_id") REFERENCES "public"."sale"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_return" ADD CONSTRAINT "sale_return_branch_fk" FOREIGN KEY ("branch_id","organization_id") REFERENCES "public"."branch"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_return" ADD CONSTRAINT "sale_return_register_fk" FOREIGN KEY ("register_id","organization_id") REFERENCES "public"."cash_register"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_return_line" ADD CONSTRAINT "sale_return_line_return_fk" FOREIGN KEY ("sale_return_id","organization_id") REFERENCES "public"."sale_return"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_return_line" ADD CONSTRAINT "sale_return_line_sale_line_fk" FOREIGN KEY ("sale_line_id","sale_id") REFERENCES "public"."sale_line"("id","sale_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_return_line" ADD CONSTRAINT "sale_return_line_batch_fk" FOREIGN KEY ("batch_id","product_id") REFERENCES "public"."batch"("id","product_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_hold" ADD CONSTRAINT "stock_hold_actor_user_id_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_hold" ADD CONSTRAINT "stock_hold_branch_fk" FOREIGN KEY ("branch_id","organization_id") REFERENCES "public"."branch"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_hold" ADD CONSTRAINT "stock_hold_batch_fk" FOREIGN KEY ("batch_id","product_id") REFERENCES "public"."batch"("id","product_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_hold" ADD CONSTRAINT "stock_hold_return_fk" FOREIGN KEY ("sale_return_id","organization_id") REFERENCES "public"."sale_return"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sale_return_ref_uq" ON "sale_return" USING btree ("organization_id","ref_no");--> statement-breakpoint
CREATE INDEX "sale_return_sale_idx" ON "sale_return" USING btree ("sale_id");--> statement-breakpoint
CREATE INDEX "sale_return_register_idx" ON "sale_return" USING btree ("register_id");--> statement-breakpoint
CREATE INDEX "sale_return_line_return_idx" ON "sale_return_line" USING btree ("sale_return_id");--> statement-breakpoint
CREATE INDEX "sale_return_line_sale_line_idx" ON "sale_return_line" USING btree ("sale_line_id","batch_id");--> statement-breakpoint
CREATE INDEX "stock_hold_batch_idx" ON "stock_hold" USING btree ("batch_id","branch_id");--> statement-breakpoint
ALTER TABLE "sale_payment" ADD CONSTRAINT "sale_payment_sale_return_fk" FOREIGN KEY ("sale_return_id","organization_id") REFERENCES "public"."sale_return"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_payment" ADD CONSTRAINT "sale_payment_method_money" CHECK (("sale_payment"."method"::text = 'return_credit') = ("sale_payment"."sale_return_id" is not null));--> statement-breakpoint
-- D94, D97: returns and the quarantine ledger are records; they are never changed or removed.
CREATE TRIGGER sale_return_no_update_delete
  BEFORE UPDATE OR DELETE ON "sale_return"
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_append_only();
--> statement-breakpoint
CREATE TRIGGER sale_return_no_truncate
  BEFORE TRUNCATE ON "sale_return"
  FOR EACH STATEMENT EXECUTE FUNCTION pharmiqo_append_only();
--> statement-breakpoint
CREATE TRIGGER sale_return_line_no_update_delete
  BEFORE UPDATE OR DELETE ON "sale_return_line"
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_append_only();
--> statement-breakpoint
CREATE TRIGGER sale_return_line_no_truncate
  BEFORE TRUNCATE ON "sale_return_line"
  FOR EACH STATEMENT EXECUTE FUNCTION pharmiqo_append_only();
--> statement-breakpoint
CREATE TRIGGER stock_hold_no_update_delete
  BEFORE UPDATE OR DELETE ON "stock_hold"
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_append_only();
--> statement-breakpoint
CREATE TRIGGER stock_hold_no_truncate
  BEFORE TRUNCATE ON "stock_hold"
  FOR EACH STATEMENT EXECUTE FUNCTION pharmiqo_append_only();
--> statement-breakpoint
-- D94-D97: checked at commit for every return touched: its lines add up to its total and belong to
-- its sale; no lot of a sale line is returned beyond what it sold; the return's credit equals its
-- return_credit payment rows; and the quarantine of each lot it touched is not below zero.
CREATE FUNCTION pharmiqo_sale_return_consistent() RETURNS trigger AS $$
DECLARE
  rid uuid;
  ret record;
  line_sum bigint;
  stray integer;
  over integer;
  credited bigint;
  negative integer;
BEGIN
  IF TG_TABLE_NAME = 'sale_return' THEN rid := NEW.id; ELSE rid := NEW.sale_return_id; END IF;
  IF rid IS NULL THEN RETURN NULL; END IF;
  SELECT id, sale_id, branch_id, total, credit_amount INTO ret FROM sale_return WHERE id = rid;
  SELECT coalesce(sum(amount), 0) INTO line_sum FROM sale_return_line WHERE sale_return_id = rid;
  SELECT count(*) INTO stray FROM sale_return_line WHERE sale_return_id = rid AND sale_id <> ret.sale_id;
  IF line_sum <> ret.total OR stray > 0 OR NOT EXISTS (SELECT 1 FROM sale_return_line WHERE sale_return_id = rid) THEN
    RAISE EXCEPTION 'sale return % lines % do not match its total % (% of another sale)', rid, line_sum, ret.total, stray
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sale_return_lines_match';
  END IF;
  SELECT count(*) INTO over FROM (
    SELECT r.sale_line_id, r.batch_id, sum(r.quantity) returned
    FROM sale_return_line r
    WHERE r.sale_id = ret.sale_id
    GROUP BY r.sale_line_id, r.batch_id
  ) x
  WHERE x.returned > coalesce((SELECT sum(a.quantity) FROM sale_allocation a
                               WHERE a.sale_line_id = x.sale_line_id AND a.batch_id = x.batch_id), 0);
  IF over > 0 THEN
    RAISE EXCEPTION 'sale % has % lots returned beyond what they sold', ret.sale_id, over
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sale_return_not_over';
  END IF;
  SELECT coalesce(sum(amount), 0) INTO credited FROM sale_payment WHERE sale_return_id = rid;
  IF credited <> ret.credit_amount THEN
    RAISE EXCEPTION 'sale return % credits % but its credit amount is %', rid, credited, ret.credit_amount
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sale_return_credit_match';
  END IF;
  SELECT count(*) INTO negative FROM (
    SELECT h.branch_id, h.batch_id FROM stock_hold h
    WHERE h.branch_id = ret.branch_id
      AND h.batch_id IN (SELECT batch_id FROM sale_return_line WHERE sale_return_id = rid)
    GROUP BY h.branch_id, h.batch_id HAVING sum(h.quantity) < 0
  ) y;
  IF negative > 0 THEN
    RAISE EXCEPTION 'quarantine below zero after sale return %', rid
      USING ERRCODE = 'check_violation', CONSTRAINT = 'stock_hold_not_negative';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER sale_return_consistent
  AFTER INSERT ON "sale_return"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_sale_return_consistent();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER sale_return_line_consistent
  AFTER INSERT ON "sale_return_line"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_sale_return_consistent();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER sale_payment_return_consistent
  AFTER INSERT ON "sale_payment"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_sale_return_consistent();
--> statement-breakpoint
-- D97: quarantine of a lot at a location never goes below zero (release and write-off, M06.02).
CREATE FUNCTION pharmiqo_stock_hold_not_negative() RETURNS trigger AS $$
BEGIN
  IF (SELECT coalesce(sum(quantity), 0) FROM stock_hold
      WHERE branch_id = NEW.branch_id AND batch_id = NEW.batch_id) < 0 THEN
    RAISE EXCEPTION 'quarantine of batch % at % below zero', NEW.batch_id, NEW.branch_id
      USING ERRCODE = 'check_violation', CONSTRAINT = 'stock_hold_not_negative';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER stock_hold_not_negative
  AFTER INSERT ON "stock_hold"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_stock_hold_not_negative();
