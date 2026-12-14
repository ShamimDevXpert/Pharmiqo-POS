CREATE TYPE "public"."register_status" AS ENUM('open', 'closed');--> statement-breakpoint
CREATE TABLE "cash_register" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"status" "register_status" DEFAULT 'open' NOT NULL,
	"opened_by" text NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"opening_cash" bigint NOT NULL,
	"opening_note" varchar(300),
	"closed_by" text,
	"closed_at" timestamp with time zone,
	"expected_cash" bigint,
	"counted_cash" bigint,
	"card_slips" integer,
	"cheques" integer,
	"closing_note" varchar(300),
	CONSTRAINT "cash_register_opening_cash_range" CHECK ("cash_register"."opening_cash" >= 0 and "cash_register"."opening_cash" <= 9999999999),
	CONSTRAINT "cash_register_closing_complete" CHECK (("cash_register"."status" = 'open' and "cash_register"."closed_at" is null and "cash_register"."closed_by" is null and "cash_register"."expected_cash" is null and "cash_register"."counted_cash" is null and "cash_register"."card_slips" is null and "cash_register"."cheques" is null and "cash_register"."closing_note" is null) or ("cash_register"."status" = 'closed' and "cash_register"."closed_at" is not null and "cash_register"."closed_by" is not null and "cash_register"."expected_cash" is not null and "cash_register"."counted_cash" is not null and "cash_register"."card_slips" is not null and "cash_register"."cheques" is not null)),
	CONSTRAINT "cash_register_closing_range" CHECK ("cash_register"."counted_cash" is null or ("cash_register"."counted_cash" >= 0 and "cash_register"."counted_cash" <= 9999999999 and "cash_register"."card_slips" between 0 and 9999 and "cash_register"."cheques" between 0 and 9999 and "cash_register"."closed_at" >= "cash_register"."opened_at")),
	CONSTRAINT "cash_register_notes_present" CHECK (("cash_register"."opening_note" is null or btrim("cash_register"."opening_note") <> '') and ("cash_register"."closing_note" is null or btrim("cash_register"."closing_note") <> ''))
);
--> statement-breakpoint
ALTER TABLE "cash_register" ADD CONSTRAINT "cash_register_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_register" ADD CONSTRAINT "cash_register_opened_by_user_id_fk" FOREIGN KEY ("opened_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_register" ADD CONSTRAINT "cash_register_closed_by_user_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_register" ADD CONSTRAINT "cash_register_branch_fk" FOREIGN KEY ("branch_id","organization_id") REFERENCES "public"."branch"("id","organization_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cash_register_id_org_uq" ON "cash_register" USING btree ("id","organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "cash_register_one_open_uq" ON "cash_register" USING btree ("organization_id","opened_by") WHERE "cash_register"."status" = 'open';--> statement-breakpoint
CREATE INDEX "cash_register_branch_idx" ON "cash_register" USING btree ("organization_id","branch_id","opened_at");--> statement-breakpoint
-- A register is a posted record (D56): opening figures never change, closing happens once,
-- and a closed register is never changed or removed.
CREATE FUNCTION pharmiqo_guard_cash_register() RETURNS trigger AS $$
BEGIN
  IF TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'cash_register rows are never removed (% blocked)', TG_OP
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF OLD.status = 'closed' THEN
    RAISE EXCEPTION 'a closed cash register is immutable'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.status <> 'closed' THEN
    RAISE EXCEPTION 'an open cash register can only be closed'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
     OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
     OR NEW.opened_by IS DISTINCT FROM OLD.opened_by
     OR NEW.opened_at IS DISTINCT FROM OLD.opened_at
     OR NEW.opening_cash IS DISTINCT FROM OLD.opening_cash
     OR NEW.opening_note IS DISTINCT FROM OLD.opening_note THEN
    RAISE EXCEPTION 'the opening figures of a cash register cannot be changed'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER cash_register_guard
  BEFORE UPDATE OR DELETE ON "cash_register"
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_guard_cash_register();
--> statement-breakpoint
CREATE TRIGGER cash_register_no_truncate
  BEFORE TRUNCATE ON "cash_register"
  FOR EACH STATEMENT EXECUTE FUNCTION pharmiqo_guard_cash_register();
