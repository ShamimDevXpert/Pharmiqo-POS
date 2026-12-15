CREATE TYPE "public"."discount_type" AS ENUM('none', 'fixed', 'percent');--> statement-breakpoint
CREATE TYPE "public"."purchase_status" AS ENUM('ordered', 'received');--> statement-breakpoint
ALTER TYPE "public"."stock_movement_type" ADD VALUE 'purchase';--> statement-breakpoint
CREATE TABLE "document_sequence" (
	"organization_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"year" integer NOT NULL,
	"last_number" integer NOT NULL,
	CONSTRAINT "document_sequence_pk" PRIMARY KEY("organization_id","kind","year"),
	CONSTRAINT "document_sequence_positive" CHECK ("document_sequence"."last_number" > 0)
);
--> statement-breakpoint
CREATE TABLE "purchase" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"reference_no" varchar(30) NOT NULL,
	"purchase_date" date NOT NULL,
	"status" "purchase_status" DEFAULT 'ordered' NOT NULL,
	"pay_term_value" integer,
	"pay_term_unit" "pay_term_unit",
	"discount_type" "discount_type" DEFAULT 'none' NOT NULL,
	"discount_value" bigint DEFAULT 0 NOT NULL,
	"subtotal" bigint NOT NULL,
	"discount_amount" bigint NOT NULL,
	"total" bigint NOT NULL,
	"note" varchar(500),
	"received_at" timestamp with time zone,
	"received_by" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchase_reference_present" CHECK (btrim("purchase"."reference_no") <> ''),
	CONSTRAINT "purchase_pay_term_pair" CHECK (("purchase"."pay_term_value" is null) = ("purchase"."pay_term_unit" is null) and ("purchase"."pay_term_value" is null or "purchase"."pay_term_value" between 1 and 3650)),
	CONSTRAINT "purchase_discount_value" CHECK (("purchase"."discount_type" = 'none' and "purchase"."discount_value" = 0) or ("purchase"."discount_type" = 'fixed' and "purchase"."discount_value" >= 0) or ("purchase"."discount_type" = 'percent' and "purchase"."discount_value" between 0 and 10000)),
	CONSTRAINT "purchase_totals" CHECK ("purchase"."subtotal" >= 0 and "purchase"."discount_amount" between 0 and "purchase"."subtotal" and "purchase"."total" = "purchase"."subtotal" - "purchase"."discount_amount"),
	CONSTRAINT "purchase_received_pair" CHECK (("purchase"."status" = 'received') = ("purchase"."received_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "purchase_line" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"purchase_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"product_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"pack_quantity" integer NOT NULL,
	"entered_quantity" integer NOT NULL,
	"quantity" integer NOT NULL,
	"unit_cost" bigint NOT NULL,
	"line_total" bigint NOT NULL,
	"lot_number" varchar(40),
	"expiry_date" date,
	"no_expiry" boolean DEFAULT false NOT NULL,
	"batch_id" uuid,
	CONSTRAINT "purchase_line_quantities" CHECK ("purchase_line"."line_no" > 0 and "purchase_line"."pack_quantity" between 1 and 100000 and "purchase_line"."entered_quantity" > 0 and "purchase_line"."quantity" = "purchase_line"."entered_quantity" * "purchase_line"."pack_quantity" and "purchase_line"."quantity" <= 1000000),
	CONSTRAINT "purchase_line_money" CHECK ("purchase_line"."unit_cost" >= 0 and "purchase_line"."line_total" = "purchase_line"."unit_cost" * "purchase_line"."entered_quantity"),
	CONSTRAINT "purchase_line_expiry" CHECK (not ("purchase_line"."no_expiry" and "purchase_line"."expiry_date" is not null)),
	CONSTRAINT "purchase_line_lot_present" CHECK ("purchase_line"."lot_number" is null or btrim("purchase_line"."lot_number") <> '')
);
--> statement-breakpoint
ALTER TABLE "document_sequence" ADD CONSTRAINT "document_sequence_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_received_by_user_id_fk" FOREIGN KEY ("received_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_branch_fk" FOREIGN KEY ("branch_id","organization_id") REFERENCES "public"."branch"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_supplier_fk" FOREIGN KEY ("supplier_id","organization_id") REFERENCES "public"."contact"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_line" ADD CONSTRAINT "purchase_line_product_fk" FOREIGN KEY ("product_id","organization_id") REFERENCES "public"."product"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_line" ADD CONSTRAINT "purchase_line_unit_fk" FOREIGN KEY ("unit_id","organization_id") REFERENCES "public"."unit"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_line" ADD CONSTRAINT "purchase_line_batch_fk" FOREIGN KEY ("batch_id","product_id") REFERENCES "public"."batch"("id","product_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_org_reference_uq" ON "purchase" USING btree ("organization_id",lower("reference_no"));--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_id_org_uq" ON "purchase" USING btree ("id","organization_id");--> statement-breakpoint
CREATE INDEX "purchase_org_date_idx" ON "purchase" USING btree ("organization_id","purchase_date");--> statement-breakpoint
CREATE INDEX "purchase_supplier_idx" ON "purchase" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX "purchase_branch_idx" ON "purchase" USING btree ("branch_id");--> statement-breakpoint
CREATE UNIQUE INDEX "purchase_line_no_uq" ON "purchase_line" USING btree ("purchase_id","line_no");--> statement-breakpoint
CREATE INDEX "purchase_line_product_idx" ON "purchase_line" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "purchase_line_unit_idx" ON "purchase_line" USING btree ("unit_id");--> statement-breakpoint
CREATE INDEX "purchase_line_batch_idx" ON "purchase_line" USING btree ("batch_id");--> statement-breakpoint
-- Moved after the unique index it references (purchase_id_org_uq).
ALTER TABLE "purchase_line" ADD CONSTRAINT "purchase_line_purchase_fk" FOREIGN KEY ("purchase_id","organization_id") REFERENCES "public"."purchase"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
-- A received purchase is a posted record (D39): neither it nor its lines can change again.
CREATE FUNCTION pharmiqo_forbid_received_purchase_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'received' THEN
    RAISE EXCEPTION 'purchase % is received and cannot be changed', OLD.id USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER purchase_received_immutable BEFORE UPDATE OR DELETE ON "purchase"
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_forbid_received_purchase_change();--> statement-breakpoint
CREATE FUNCTION pharmiqo_forbid_received_purchase_line_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  parent uuid := CASE WHEN TG_OP = 'INSERT' THEN NEW.purchase_id ELSE OLD.purchase_id END;
BEGIN
  IF EXISTS (SELECT 1 FROM purchase WHERE id = parent AND status = 'received') THEN
    RAISE EXCEPTION 'purchase % is received and its lines cannot be changed', parent USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER purchase_line_received_immutable BEFORE INSERT OR UPDATE OR DELETE ON "purchase_line"
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_forbid_received_purchase_line_change();
