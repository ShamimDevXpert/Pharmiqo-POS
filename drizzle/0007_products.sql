CREATE TYPE "public"."barcode_type" AS ENUM('c128', 'c39', 'ean13', 'ean8', 'upca');--> statement-breakpoint
CREATE TABLE "product" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" varchar(150) NOT NULL,
	"generic_name" varchar(150),
	"strength" varchar(60),
	"sku" varchar(40) NOT NULL,
	"barcode_type" "barcode_type" DEFAULT 'c128' NOT NULL,
	"unit_id" uuid NOT NULL,
	"category_id" uuid,
	"brand_id" uuid,
	"alert_quantity" integer,
	"purchase_price" bigint,
	"selling_price" bigint NOT NULL,
	"rack_location" varchar(60),
	"description" varchar(1000),
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_name_present" CHECK (btrim("product"."name") <> ''),
	CONSTRAINT "product_sku_present" CHECK (btrim("product"."sku") <> ''),
	CONSTRAINT "product_selling_price_positive" CHECK ("product"."selling_price" > 0),
	CONSTRAINT "product_purchase_price_nonneg" CHECK ("product"."purchase_price" is null or "product"."purchase_price" >= 0),
	CONSTRAINT "product_alert_quantity_nonneg" CHECK ("product"."alert_quantity" is null or "product"."alert_quantity" >= 0)
);
--> statement-breakpoint
CREATE TABLE "product_barcode" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"code" varchar(40) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_barcode_code_present" CHECK (btrim("product_barcode"."code") <> '')
);
--> statement-breakpoint
CREATE TABLE "product_pack" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_pack_quantity_range" CHECK ("product_pack"."quantity" between 2 and 100000)
);
--> statement-breakpoint
ALTER TABLE "product" ADD CONSTRAINT "product_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product" ADD CONSTRAINT "product_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product" ADD CONSTRAINT "product_unit_fk" FOREIGN KEY ("unit_id","organization_id") REFERENCES "public"."unit"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product" ADD CONSTRAINT "product_category_fk" FOREIGN KEY ("category_id","organization_id") REFERENCES "public"."category"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product" ADD CONSTRAINT "product_brand_fk" FOREIGN KEY ("brand_id","organization_id") REFERENCES "public"."brand"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_pack" ADD CONSTRAINT "product_pack_unit_fk" FOREIGN KEY ("unit_id","organization_id") REFERENCES "public"."unit"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "product_org_sku_uq" ON "product" USING btree ("organization_id",lower("sku"));--> statement-breakpoint
CREATE UNIQUE INDEX "product_id_org_uq" ON "product" USING btree ("id","organization_id");--> statement-breakpoint
CREATE INDEX "product_org_name_idx" ON "product" USING btree ("organization_id",lower("name"));--> statement-breakpoint
CREATE INDEX "product_unit_idx" ON "product" USING btree ("unit_id");--> statement-breakpoint
CREATE INDEX "product_category_idx" ON "product" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "product_brand_idx" ON "product" USING btree ("brand_id");--> statement-breakpoint
CREATE UNIQUE INDEX "product_barcode_org_code_uq" ON "product_barcode" USING btree ("organization_id",lower("code"));--> statement-breakpoint
CREATE INDEX "product_barcode_product_idx" ON "product_barcode" USING btree ("product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "product_pack_product_unit_uq" ON "product_pack" USING btree ("product_id","unit_id");--> statement-breakpoint
CREATE INDEX "product_pack_unit_idx" ON "product_pack" USING btree ("unit_id");--> statement-breakpoint
ALTER TABLE "product_barcode" ADD CONSTRAINT "product_barcode_product_fk" FOREIGN KEY ("product_id","organization_id") REFERENCES "public"."product"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_pack" ADD CONSTRAINT "product_pack_product_fk" FOREIGN KEY ("product_id","organization_id") REFERENCES "public"."product"("id","organization_id") ON DELETE cascade ON UPDATE no action;
