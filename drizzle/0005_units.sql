CREATE TABLE "unit" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" varchar(60) NOT NULL,
	"short_name" varchar(16) NOT NULL,
	"allow_decimal" boolean DEFAULT false NOT NULL,
	"base_unit_id" uuid,
	"base_multiplier" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "unit_base_pair" CHECK (("unit"."base_unit_id" is null) = ("unit"."base_multiplier" is null) and ("unit"."base_multiplier" is null or "unit"."base_multiplier" between 2 and 100000)),
	CONSTRAINT "unit_not_own_base" CHECK ("unit"."base_unit_id" is null or "unit"."base_unit_id" <> "unit"."id")
);
--> statement-breakpoint
ALTER TABLE "unit" ADD CONSTRAINT "unit_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "unit_org_name_uq" ON "unit" USING btree ("organization_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "unit_id_org_uq" ON "unit" USING btree ("id","organization_id");--> statement-breakpoint
CREATE INDEX "unit_base_idx" ON "unit" USING btree ("base_unit_id");--> statement-breakpoint
-- Hand-moved: this FK needs unit_id_org_uq, so it runs after the indexes.
ALTER TABLE "unit" ADD CONSTRAINT "unit_base_unit_fk" FOREIGN KEY ("base_unit_id","organization_id") REFERENCES "public"."unit"("id","organization_id") ON DELETE restrict ON UPDATE no action;
