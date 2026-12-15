ALTER TYPE "public"."payment_method" ADD VALUE 'return_credit';--> statement-breakpoint
ALTER TYPE "public"."stock_movement_type" ADD VALUE 'purchase_return';--> statement-breakpoint
CREATE TABLE "purchase_return" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"purchase_id" uuid NOT NULL,
	"reference_no" varchar(30) NOT NULL,
	"return_date" date NOT NULL,
	"total" bigint NOT NULL,
	"note" varchar(500),
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_return_total_nonneg" CHECK ("purchase_return"."total" >= 0),
	CONSTRAINT "purchase_return_note_present" CHECK ("purchase_return"."note" is null or btrim("purchase_return"."note") <> '')
);
--> statement-breakpoint
CREATE TABLE "purchase_return_line" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"return_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"purchase_line_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"amount" bigint NOT NULL,
	CONSTRAINT "purchase_return_line_quantity_positive" CHECK ("purchase_return_line"."quantity" > 0),
	CONSTRAINT "purchase_return_line_amount_nonneg" CHECK ("purchase_return_line"."amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "purchase_return_settlement" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"return_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"method" "payment_method" NOT NULL,
	"paid_on" date NOT NULL,
	"reference" varchar(60),
	"note" varchar(300),
	"reverses_id" uuid,
	"supplier_payment_id" uuid,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_return_settlement_amount_sign" CHECK ("purchase_return_settlement"."amount" <> 0 and ("purchase_return_settlement"."reverses_id" is null) = ("purchase_return_settlement"."amount" > 0)),
	CONSTRAINT "purchase_return_settlement_adjustment" CHECK (("purchase_return_settlement"."method"::text = 'return_credit') = ("purchase_return_settlement"."supplier_payment_id" is not null)),
	CONSTRAINT "purchase_return_settlement_reference_present" CHECK ("purchase_return_settlement"."reference" is null or btrim("purchase_return_settlement"."reference") <> '')
);
--> statement-breakpoint
ALTER TABLE "purchase_return" ADD CONSTRAINT "purchase_return_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_return" ADD CONSTRAINT "purchase_return_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_return" ADD CONSTRAINT "purchase_return_branch_fk" FOREIGN KEY ("branch_id","organization_id") REFERENCES "public"."branch"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_return" ADD CONSTRAINT "purchase_return_supplier_fk" FOREIGN KEY ("supplier_id","organization_id") REFERENCES "public"."contact"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_return" ADD CONSTRAINT "purchase_return_purchase_fk" FOREIGN KEY ("purchase_id","organization_id") REFERENCES "public"."purchase"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_return_line" ADD CONSTRAINT "purchase_return_line_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_return_line" ADD CONSTRAINT "purchase_return_line_purchase_line_id_purchase_line_id_fk" FOREIGN KEY ("purchase_line_id") REFERENCES "public"."purchase_line"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_return_line" ADD CONSTRAINT "purchase_return_line_batch_fk" FOREIGN KEY ("batch_id","product_id") REFERENCES "public"."batch"("id","product_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_return_settlement" ADD CONSTRAINT "purchase_return_settlement_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_return_settlement" ADD CONSTRAINT "purchase_return_settlement_supplier_payment_id_supplier_payment_id_fk" FOREIGN KEY ("supplier_payment_id") REFERENCES "public"."supplier_payment"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_return_settlement" ADD CONSTRAINT "purchase_return_settlement_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_return_settlement" ADD CONSTRAINT "purchase_return_settlement_reverses_fk" FOREIGN KEY ("reverses_id") REFERENCES "public"."purchase_return_settlement"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_return_id_org_uq" ON "purchase_return" USING btree ("id","organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_return_org_reference_uq" ON "purchase_return" USING btree ("organization_id",lower("reference_no"));--> statement-breakpoint
CREATE INDEX "purchase_return_purchase_idx" ON "purchase_return" USING btree ("purchase_id");--> statement-breakpoint
CREATE INDEX "purchase_return_list_idx" ON "purchase_return" USING btree ("organization_id","branch_id","return_date");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_return_line_no_uq" ON "purchase_return_line" USING btree ("return_id","line_no");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_return_line_once_uq" ON "purchase_return_line" USING btree ("return_id","purchase_line_id");--> statement-breakpoint
CREATE INDEX "purchase_return_line_purchase_line_idx" ON "purchase_return_line" USING btree ("purchase_line_id");--> statement-breakpoint
CREATE INDEX "purchase_return_settlement_return_idx" ON "purchase_return_settlement" USING btree ("return_id");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_return_settlement_reverses_uq" ON "purchase_return_settlement" USING btree ("reverses_id") WHERE "purchase_return_settlement"."reverses_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_return_settlement_payment_uq" ON "purchase_return_settlement" USING btree ("supplier_payment_id") WHERE "purchase_return_settlement"."supplier_payment_id" is not null;--> statement-breakpoint
-- Moved after the unique index they reference (purchase_return_id_org_uq).
ALTER TABLE "purchase_return_line" ADD CONSTRAINT "purchase_return_line_return_fk" FOREIGN KEY ("return_id","organization_id") REFERENCES "public"."purchase_return"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_return_settlement" ADD CONSTRAINT "purchase_return_settlement_return_fk" FOREIGN KEY ("return_id","organization_id") REFERENCES "public"."purchase_return"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
-- Purchase returns are posted records (D47): the return, its lines and its settlements are never
-- changed. A wrong refund or adjustment is undone by a reversal row.
CREATE FUNCTION pharmiqo_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only (% blocked)', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER purchase_return_no_update_delete
  BEFORE UPDATE OR DELETE ON "purchase_return"
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_append_only();
--> statement-breakpoint
CREATE TRIGGER purchase_return_no_truncate
  BEFORE TRUNCATE ON "purchase_return"
  FOR EACH STATEMENT EXECUTE FUNCTION pharmiqo_append_only();
--> statement-breakpoint
CREATE TRIGGER purchase_return_line_no_update_delete
  BEFORE UPDATE OR DELETE ON "purchase_return_line"
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_append_only();
--> statement-breakpoint
CREATE TRIGGER purchase_return_line_no_truncate
  BEFORE TRUNCATE ON "purchase_return_line"
  FOR EACH STATEMENT EXECUTE FUNCTION pharmiqo_append_only();
--> statement-breakpoint
CREATE TRIGGER purchase_return_settlement_no_update_delete
  BEFORE UPDATE OR DELETE ON "purchase_return_settlement"
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_append_only();
--> statement-breakpoint
CREATE TRIGGER purchase_return_settlement_no_truncate
  BEFORE TRUNCATE ON "purchase_return_settlement"
  FOR EACH STATEMENT EXECUTE FUNCTION pharmiqo_append_only();
--> statement-breakpoint
-- At commit a return's total must equal the sum of its lines, so a line can never be added to a
-- return that is already posted.
CREATE FUNCTION pharmiqo_purchase_return_total_matches() RETURNS trigger AS $$
DECLARE
  header bigint;
  lines bigint;
BEGIN
  SELECT total INTO header FROM purchase_return WHERE id = NEW.return_id;
  SELECT coalesce(sum(amount), 0) INTO lines FROM purchase_return_line WHERE return_id = NEW.return_id;
  IF header IS DISTINCT FROM lines THEN
    RAISE EXCEPTION 'purchase return % total % does not equal its lines %', NEW.return_id, header, lines
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER purchase_return_line_total_matches
  AFTER INSERT ON "purchase_return_line"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_purchase_return_total_matches();
