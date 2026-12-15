CREATE TYPE "public"."contact_kind" AS ENUM('individual', 'business');--> statement-breakpoint
CREATE TYPE "public"."contact_type" AS ENUM('supplier', 'customer', 'both');--> statement-breakpoint
CREATE TYPE "public"."pay_term_unit" AS ENUM('days', 'months');--> statement-breakpoint
CREATE TABLE "contact" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"type" "contact_type" NOT NULL,
	"kind" "contact_kind" DEFAULT 'individual' NOT NULL,
	"code" varchar(30) NOT NULL,
	"prefix" varchar(16),
	"first_name" varchar(60),
	"middle_name" varchar(60),
	"last_name" varchar(60),
	"business_name" varchar(120),
	"mobile" varchar(20),
	"alternate_number" varchar(20),
	"email" varchar(254),
	"tax_number" varchar(40),
	"address" varchar(500),
	"pay_term_value" integer,
	"pay_term_unit" "pay_term_unit",
	"credit_limit" bigint,
	"customer_group_id" uuid,
	"is_active" boolean DEFAULT true NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "contact_name_by_kind" CHECK (("contact"."kind" = 'individual' and coalesce("contact"."first_name", '') <> '') or ("contact"."kind" = 'business' and coalesce("contact"."business_name", '') <> '')),
	CONSTRAINT "contact_mobile_required" CHECK ("contact"."is_default" or coalesce("contact"."mobile", '') <> ''),
	CONSTRAINT "contact_pay_term_pair" CHECK (("contact"."pay_term_value" is null) = ("contact"."pay_term_unit" is null) and ("contact"."pay_term_value" is null or "contact"."pay_term_value" between 1 and 3650)),
	CONSTRAINT "contact_customer_fields" CHECK ("contact"."type" <> 'supplier' or ("contact"."credit_limit" is null and "contact"."customer_group_id" is null)),
	CONSTRAINT "contact_credit_limit_nonneg" CHECK ("contact"."credit_limit" is null or "contact"."credit_limit" >= 0),
	CONSTRAINT "contact_default_is_customer" CHECK (not "contact"."is_default" or ("contact"."type" = 'customer' and "contact"."is_active"))
);
--> statement-breakpoint
CREATE TABLE "customer_group" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" varchar(60) NOT NULL,
	"discount_bp" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_group_discount_range" CHECK ("customer_group"."discount_bp" between 0 and 10000)
);
--> statement-breakpoint
ALTER TABLE "contact" ADD CONSTRAINT "contact_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact" ADD CONSTRAINT "contact_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_group" ADD CONSTRAINT "customer_group_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contact_org_type_idx" ON "contact" USING btree ("organization_id","type");--> statement-breakpoint
CREATE UNIQUE INDEX "contact_org_code_uq" ON "contact" USING btree ("organization_id",lower("code"));--> statement-breakpoint
CREATE UNIQUE INDEX "contact_id_org_uq" ON "contact" USING btree ("id","organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "contact_one_default_uq" ON "contact" USING btree ("organization_id") WHERE "contact"."is_default";--> statement-breakpoint
CREATE UNIQUE INDEX "customer_group_org_name_uq" ON "customer_group" USING btree ("organization_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "customer_group_id_org_uq" ON "customer_group" USING btree ("id","organization_id");--> statement-breakpoint
ALTER TABLE "contact" ADD CONSTRAINT "contact_customer_group_fk" FOREIGN KEY ("customer_group_id","organization_id") REFERENCES "public"."customer_group"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
-- Hand-added: the FK above needs customer_group_id_org_uq, so it runs after the indexes.
-- Back-fill one protected Walk-in Customer per existing organization (D26).
INSERT INTO "contact" ("organization_id", "type", "kind", "code", "first_name", "is_default")
SELECT o."id", 'customer', 'individual', 'WALK-IN', 'Walk-in Customer', true
FROM "organization" o
WHERE NOT EXISTS (SELECT 1 FROM "contact" c WHERE c."organization_id" = o."id" AND c."is_default");
