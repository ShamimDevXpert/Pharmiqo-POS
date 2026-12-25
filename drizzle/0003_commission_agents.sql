CREATE TABLE "commission_agent" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"prefix" varchar(16),
	"first_name" varchar(60) NOT NULL,
	"last_name" varchar(60),
	"email" varchar(254),
	"mobile" varchar(20),
	"address" varchar(500),
	"commission_bp" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "commission_agent_commission_range" CHECK ("commission_agent"."commission_bp" between 0 and 10000)
);
--> statement-breakpoint
ALTER TABLE "commission_agent" ADD CONSTRAINT "commission_agent_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "commission_agent_org_idx" ON "commission_agent" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "commission_agent_id_org_uq" ON "commission_agent" USING btree ("id","organization_id");