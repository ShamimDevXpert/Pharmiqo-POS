CREATE TABLE "business_setting" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"address" varchar(300),
	"phone" varchar(20),
	"email" varchar(254),
	"website" varchar(200),
	"tax_number" varchar(40),
	"license_no" varchar(60),
	"expiry_alert_days" integer DEFAULT 90 NOT NULL,
	"round_to" integer DEFAULT 0 NOT NULL,
	"default_tax_id" uuid,
	"default_label_layout" varchar(40) DEFAULT 'roll-38x25' NOT NULL,
	"field_labels" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_setting_alert_days" CHECK ("business_setting"."expiry_alert_days" between 1 and 730),
	CONSTRAINT "business_setting_round_to" CHECK ("business_setting"."round_to" in (0, 100, 500)),
	CONSTRAINT "business_setting_field_labels" CHECK (jsonb_typeof("business_setting"."field_labels") = 'object')
);
--> statement-breakpoint
CREATE TABLE "invoice_layout" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" varchar(60) NOT NULL,
	"header_text" varchar(200),
	"footer_text" varchar(300),
	"show_bangla" boolean DEFAULT true NOT NULL,
	"show_tax_number" boolean DEFAULT true NOT NULL,
	"show_license" boolean DEFAULT true NOT NULL,
	"show_customer_mobile" boolean DEFAULT true NOT NULL,
	"show_seller" boolean DEFAULT true NOT NULL,
	"show_lots" boolean DEFAULT true NOT NULL,
	"show_words" boolean DEFAULT true NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_layout_name_present" CHECK (btrim("invoice_layout"."name") <> '')
);
--> statement-breakpoint
CREATE TABLE "label_layout" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" varchar(60) NOT NULL,
	"kind" varchar(5) NOT NULL,
	"label_w" integer NOT NULL,
	"label_h" integer NOT NULL,
	"cols" integer DEFAULT 1 NOT NULL,
	"rows" integer DEFAULT 1 NOT NULL,
	"margin_top" integer DEFAULT 0 NOT NULL,
	"margin_left" integer DEFAULT 0 NOT NULL,
	"gap_x" integer DEFAULT 0 NOT NULL,
	"gap_y" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "label_layout_name_present" CHECK (btrim("label_layout"."name") <> ''),
	CONSTRAINT "label_layout_shape" CHECK ("label_layout"."label_w" between 200 and 2100 and "label_layout"."label_h" between 100 and 2970 and "label_layout"."margin_top" >= 0 and "label_layout"."margin_left" >= 0 and "label_layout"."gap_x" >= 0 and "label_layout"."gap_y" >= 0 and (("label_layout"."kind" = 'roll' and "label_layout"."cols" = 1 and "label_layout"."rows" = 1 and "label_layout"."margin_top" = 0 and "label_layout"."margin_left" = 0 and "label_layout"."gap_x" = 0 and "label_layout"."gap_y" = 0) or ("label_layout"."kind" = 'sheet' and "label_layout"."cols" between 1 and 10 and "label_layout"."rows" between 1 and 30 and "label_layout"."margin_left" + "label_layout"."cols" * "label_layout"."label_w" + ("label_layout"."cols" - 1) * "label_layout"."gap_x" <= 2100 and "label_layout"."margin_top" + "label_layout"."rows" * "label_layout"."label_h" + ("label_layout"."rows" - 1) * "label_layout"."gap_y" <= 2970)))
);
--> statement-breakpoint
CREATE TABLE "receipt_printer" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"name" varchar(60) NOT NULL,
	"paper" varchar(4) NOT NULL,
	"auto_print" boolean DEFAULT false NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "receipt_printer_name_present" CHECK (btrim("receipt_printer"."name") <> ''),
	CONSTRAINT "receipt_printer_paper" CHECK ("receipt_printer"."paper" in ('80mm', 'a4'))
);
--> statement-breakpoint
CREATE TABLE "tax_rate" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" varchar(60) NOT NULL,
	"rate_bp" integer NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tax_rate_name_present" CHECK (btrim("tax_rate"."name") <> ''),
	CONSTRAINT "tax_rate_range" CHECK ("tax_rate"."rate_bp" between 0 and 10000)
);
--> statement-breakpoint
ALTER TABLE "purchase" DROP CONSTRAINT "purchase_totals";--> statement-breakpoint
ALTER TABLE "sale" DROP CONSTRAINT "sale_totals";--> statement-breakpoint
ALTER TABLE "branch" ADD COLUMN "invoice_layout_id" uuid;--> statement-breakpoint
ALTER TABLE "contact" ADD COLUMN "custom_fields" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "product" ADD COLUMN "custom_fields" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase" ADD COLUMN "tax_rate_id" uuid;--> statement-breakpoint
ALTER TABLE "purchase" ADD COLUMN "tax_name" varchar(60);--> statement-breakpoint
ALTER TABLE "purchase" ADD COLUMN "tax_rate_bp" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase" ADD COLUMN "tax_amount" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase" ADD COLUMN "shipping_amount" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "purchase" ADD COLUMN "shipping_note" varchar(200);--> statement-breakpoint
ALTER TABLE "purchase" ADD COLUMN "round_off" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "sale" ADD COLUMN "tax_rate_id" uuid;--> statement-breakpoint
ALTER TABLE "sale" ADD COLUMN "tax_name" varchar(60);--> statement-breakpoint
ALTER TABLE "sale" ADD COLUMN "tax_rate_bp" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "sale" ADD COLUMN "tax_amount" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "sale" ADD COLUMN "shipping_amount" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "sale" ADD COLUMN "shipping_note" varchar(200);--> statement-breakpoint
ALTER TABLE "sale" ADD COLUMN "round_off" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "sale_draft" ADD COLUMN "tax_rate_id" uuid;--> statement-breakpoint
ALTER TABLE "sale_draft" ADD COLUMN "tax_name" varchar(60);--> statement-breakpoint
ALTER TABLE "sale_draft" ADD COLUMN "tax_rate_bp" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "sale_draft" ADD COLUMN "tax_amount" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "sale_draft" ADD COLUMN "shipping_amount" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "sale_draft" ADD COLUMN "shipping_note" varchar(200);--> statement-breakpoint
ALTER TABLE "sale_draft" ADD COLUMN "round_off" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "locale" varchar(5) DEFAULT 'en' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_layout_org_name_uq" ON "invoice_layout" USING btree ("organization_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_layout_id_org_uq" ON "invoice_layout" USING btree ("id","organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_layout_one_default_uq" ON "invoice_layout" USING btree ("organization_id") WHERE "invoice_layout"."is_default";--> statement-breakpoint
CREATE UNIQUE INDEX "label_layout_org_name_uq" ON "label_layout" USING btree ("organization_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "label_layout_id_org_uq" ON "label_layout" USING btree ("id","organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "receipt_printer_branch_name_uq" ON "receipt_printer" USING btree ("branch_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "receipt_printer_one_default_uq" ON "receipt_printer" USING btree ("branch_id") WHERE "receipt_printer"."is_default";--> statement-breakpoint
CREATE INDEX "receipt_printer_org_idx" ON "receipt_printer" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tax_rate_org_name_uq" ON "tax_rate" USING btree ("organization_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "tax_rate_id_org_uq" ON "tax_rate" USING btree ("id","organization_id");--> statement-breakpoint
ALTER TABLE "business_setting" ADD CONSTRAINT "business_setting_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_setting" ADD CONSTRAINT "business_setting_default_tax_fk" FOREIGN KEY ("default_tax_id","organization_id") REFERENCES "public"."tax_rate"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_layout" ADD CONSTRAINT "invoice_layout_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "label_layout" ADD CONSTRAINT "label_layout_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_printer" ADD CONSTRAINT "receipt_printer_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_printer" ADD CONSTRAINT "receipt_printer_branch_fk" FOREIGN KEY ("branch_id","organization_id") REFERENCES "public"."branch"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_rate" ADD CONSTRAINT "tax_rate_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch" ADD CONSTRAINT "branch_invoice_layout_fk" FOREIGN KEY ("invoice_layout_id","organization_id") REFERENCES "public"."invoice_layout"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_tax_rate_fk" FOREIGN KEY ("tax_rate_id","organization_id") REFERENCES "public"."tax_rate"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale" ADD CONSTRAINT "sale_tax_rate_fk" FOREIGN KEY ("tax_rate_id","organization_id") REFERENCES "public"."tax_rate"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_draft" ADD CONSTRAINT "sale_draft_tax_rate_fk" FOREIGN KEY ("tax_rate_id","organization_id") REFERENCES "public"."tax_rate"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_charges" CHECK ("purchase"."tax_rate_bp" between 0 and 10000 and "purchase"."tax_amount" >= 0 and ("purchase"."tax_rate_bp" > 0 or "purchase"."tax_amount" = 0) and "purchase"."shipping_amount" >= 0 and "purchase"."round_off" between -9999 and 9999 and ("purchase"."tax_rate_id" is null) = ("purchase"."tax_name" is null) and ("purchase"."tax_rate_id" is not null or "purchase"."tax_rate_bp" = 0) and ("purchase"."shipping_note" is null or btrim("purchase"."shipping_note") <> ''));--> statement-breakpoint
ALTER TABLE "purchase" ADD CONSTRAINT "purchase_totals" CHECK ("purchase"."subtotal" >= 0 and "purchase"."discount_amount" between 0 and "purchase"."subtotal" and "purchase"."total" >= 0 and "purchase"."total" = "purchase"."subtotal" - "purchase"."discount_amount" + "purchase"."tax_amount" + "purchase"."shipping_amount" + "purchase"."round_off");--> statement-breakpoint
ALTER TABLE "sale" ADD CONSTRAINT "sale_charges" CHECK ("sale"."tax_rate_bp" between 0 and 10000 and "sale"."tax_amount" >= 0 and ("sale"."tax_rate_bp" > 0 or "sale"."tax_amount" = 0) and "sale"."shipping_amount" >= 0 and "sale"."round_off" between -9999 and 9999 and ("sale"."tax_rate_id" is null) = ("sale"."tax_name" is null) and ("sale"."tax_rate_id" is not null or "sale"."tax_rate_bp" = 0) and ("sale"."shipping_note" is null or btrim("sale"."shipping_note") <> ''));--> statement-breakpoint
ALTER TABLE "sale" ADD CONSTRAINT "sale_totals" CHECK ("sale"."subtotal" >= 0 and "sale"."discount_amount" between 0 and "sale"."subtotal" and "sale"."total" >= 0 and "sale"."total" = "sale"."subtotal" - "sale"."discount_amount" + "sale"."tax_amount" + "sale"."shipping_amount" + "sale"."round_off");--> statement-breakpoint
ALTER TABLE "sale_draft" ADD CONSTRAINT "sale_draft_charges" CHECK ("sale_draft"."tax_rate_bp" between 0 and 10000 and "sale_draft"."tax_amount" >= 0 and ("sale_draft"."tax_rate_bp" > 0 or "sale_draft"."tax_amount" = 0) and "sale_draft"."shipping_amount" >= 0 and "sale_draft"."round_off" between -9999 and 9999 and ("sale_draft"."tax_rate_id" is null) = ("sale_draft"."tax_name" is null) and ("sale_draft"."tax_rate_id" is not null or "sale_draft"."tax_rate_bp" = 0) and ("sale_draft"."shipping_note" is null or btrim("sale_draft"."shipping_note") <> ''));--> statement-breakpoint
-- D99: every business has exactly one row of settings, made with it.
CREATE FUNCTION pharmiqo_business_setting_for_organization() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO business_setting (organization_id) VALUES (NEW.id) ON CONFLICT DO NOTHING;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER organization_has_settings
  AFTER INSERT ON "organization"
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_business_setting_for_organization();
--> statement-breakpoint
INSERT INTO business_setting (organization_id) SELECT id FROM organization ON CONFLICT DO NOTHING;
