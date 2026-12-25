CREATE TYPE "public"."payment_method" AS ENUM('cash', 'card', 'bkash', 'nagad', 'bank', 'cheque', 'other');--> statement-breakpoint
CREATE TABLE "supplier_payment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"purchase_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"method" "payment_method" NOT NULL,
	"paid_on" date NOT NULL,
	"reference" varchar(60),
	"note" varchar(300),
	"reverses_id" uuid,
	"group_id" uuid,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_payment_amount_sign" CHECK ("supplier_payment"."amount" <> 0 and ("supplier_payment"."reverses_id" is null) = ("supplier_payment"."amount" > 0)),
	CONSTRAINT "supplier_payment_reference_present" CHECK ("supplier_payment"."reference" is null or btrim("supplier_payment"."reference") <> '')
);
--> statement-breakpoint
ALTER TABLE "supplier_payment" ADD CONSTRAINT "supplier_payment_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payment" ADD CONSTRAINT "supplier_payment_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payment" ADD CONSTRAINT "supplier_payment_branch_fk" FOREIGN KEY ("branch_id","organization_id") REFERENCES "public"."branch"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payment" ADD CONSTRAINT "supplier_payment_supplier_fk" FOREIGN KEY ("supplier_id","organization_id") REFERENCES "public"."contact"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payment" ADD CONSTRAINT "supplier_payment_purchase_fk" FOREIGN KEY ("purchase_id","organization_id") REFERENCES "public"."purchase"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_payment" ADD CONSTRAINT "supplier_payment_reverses_fk" FOREIGN KEY ("reverses_id") REFERENCES "public"."supplier_payment"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "supplier_payment_purchase_idx" ON "supplier_payment" USING btree ("purchase_id");--> statement-breakpoint
CREATE INDEX "supplier_payment_supplier_idx" ON "supplier_payment" USING btree ("organization_id","supplier_id","paid_on");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_payment_reverses_uq" ON "supplier_payment" USING btree ("reverses_id") WHERE "supplier_payment"."reverses_id" is not null;--> statement-breakpoint
-- Supplier payments are posted records (D43): corrections are reversal rows, never edits.
CREATE FUNCTION pharmiqo_forbid_supplier_payment_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'supplier_payment is append-only (% blocked)', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER supplier_payment_no_update_delete
  BEFORE UPDATE OR DELETE ON "supplier_payment"
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_forbid_supplier_payment_mutation();
--> statement-breakpoint
CREATE TRIGGER supplier_payment_no_truncate
  BEFORE TRUNCATE ON "supplier_payment"
  FOR EACH STATEMENT EXECUTE FUNCTION pharmiqo_forbid_supplier_payment_mutation();
