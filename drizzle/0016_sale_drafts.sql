CREATE TYPE "public"."sale_draft_kind" AS ENUM('draft', 'quotation', 'suspended');--> statement-breakpoint
CREATE TYPE "public"."sale_draft_status" AS ENUM('open', 'sold');--> statement-breakpoint
CREATE TABLE "sale_draft" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"kind" "sale_draft_kind" NOT NULL,
	"ref_no" varchar(30) NOT NULL,
	"status" "sale_draft_status" DEFAULT 'open' NOT NULL,
	"customer_id" uuid NOT NULL,
	"agent_id" uuid,
	"lines" jsonb NOT NULL,
	"discount_type" "discount_type" DEFAULT 'none' NOT NULL,
	"discount_value" bigint DEFAULT 0 NOT NULL,
	"items" integer NOT NULL,
	"total" bigint NOT NULL,
	"note" varchar(300),
	"staff_note" varchar(300),
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sale_id" uuid,
	CONSTRAINT "sale_draft_sold" CHECK (("sale_draft"."status" = 'sold') = ("sale_draft"."sale_id" is not null)),
	CONSTRAINT "sale_draft_lines" CHECK (jsonb_typeof("sale_draft"."lines") = 'array' and jsonb_array_length("sale_draft"."lines") between 1 and 100),
	CONSTRAINT "sale_draft_figures" CHECK ("sale_draft"."items" > 0 and "sale_draft"."total" >= 0),
	CONSTRAINT "sale_draft_discount_shape" CHECK (("sale_draft"."discount_type" = 'none' and "sale_draft"."discount_value" = 0) or ("sale_draft"."discount_type" = 'fixed' and "sale_draft"."discount_value" > 0) or ("sale_draft"."discount_type" = 'percent' and "sale_draft"."discount_value" between 1 and 10000)),
	CONSTRAINT "sale_draft_note_present" CHECK ("sale_draft"."note" is null or btrim("sale_draft"."note") <> ''),
	CONSTRAINT "sale_draft_staff_note_present" CHECK ("sale_draft"."staff_note" is null or btrim("sale_draft"."staff_note") <> '')
);
--> statement-breakpoint
ALTER TABLE "sale" ADD COLUMN "staff_note" varchar(300);--> statement-breakpoint
ALTER TABLE "sale_payment" ADD COLUMN "note" varchar(200);--> statement-breakpoint
ALTER TABLE "sale_draft" ADD CONSTRAINT "sale_draft_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_draft" ADD CONSTRAINT "sale_draft_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_draft" ADD CONSTRAINT "sale_draft_branch_fk" FOREIGN KEY ("branch_id","organization_id") REFERENCES "public"."branch"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_draft" ADD CONSTRAINT "sale_draft_customer_fk" FOREIGN KEY ("customer_id","organization_id") REFERENCES "public"."contact"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_draft" ADD CONSTRAINT "sale_draft_agent_fk" FOREIGN KEY ("agent_id","organization_id") REFERENCES "public"."commission_agent"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_draft" ADD CONSTRAINT "sale_draft_sale_fk" FOREIGN KEY ("sale_id","organization_id") REFERENCES "public"."sale"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "sale_draft_org_ref_uq" ON "sale_draft" USING btree ("organization_id","ref_no");--> statement-breakpoint
CREATE UNIQUE INDEX "sale_draft_sale_uq" ON "sale_draft" USING btree ("sale_id");--> statement-breakpoint
CREATE INDEX "sale_draft_branch_kind_idx" ON "sale_draft" USING btree ("organization_id","branch_id","kind","created_at");--> statement-breakpoint
CREATE INDEX "sale_draft_creator_idx" ON "sale_draft" USING btree ("created_by","kind","status");--> statement-breakpoint
ALTER TABLE "sale" ADD CONSTRAINT "sale_staff_note_present" CHECK ("sale"."staff_note" is null or btrim("sale"."staff_note") <> '');--> statement-breakpoint
ALTER TABLE "sale_payment" ADD CONSTRAINT "sale_payment_note_present" CHECK ("sale_payment"."note" is null or btrim("sale_payment"."note") <> '');--> statement-breakpoint
-- D80: a saved cart that became a sale is part of that sale's record: it is never changed or
-- removed again. An open one may be changed, marked sold once, or deleted.
CREATE FUNCTION pharmiqo_sale_draft_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'sold' THEN
    RAISE EXCEPTION 'sale_draft % has been sold and cannot be changed', OLD.ref_no
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.organization_id <> OLD.organization_id
      OR NEW.branch_id <> OLD.branch_id OR NEW.kind <> OLD.kind OR NEW.ref_no <> OLD.ref_no
      OR NEW.created_by <> OLD.created_by OR NEW.created_at <> OLD.created_at) THEN
    RAISE EXCEPTION 'sale_draft % keeps its business, location, kind, number and author', OLD.ref_no
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER sale_draft_frozen
  BEFORE UPDATE OR DELETE ON "sale_draft"
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_sale_draft_frozen();
