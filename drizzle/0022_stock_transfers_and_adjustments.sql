CREATE TYPE "public"."stock_adjustment_direction" AS ENUM('increase', 'decrease');
--> statement-breakpoint
CREATE TYPE "public"."stock_adjustment_reason" AS ENUM('expired', 'damaged', 'lost', 'found', 'count', 'other');
--> statement-breakpoint
CREATE TYPE "public"."stock_adjustment_status" AS ENUM('pending', 'applied', 'rejected', 'withdrawn');
--> statement-breakpoint
CREATE TYPE "public"."stock_transfer_status" AS ENUM('pending', 'in_transit', 'received', 'cancelled');
--> statement-breakpoint
ALTER TYPE "public"."stock_movement_type" ADD VALUE 'transfer_out';
--> statement-breakpoint
ALTER TYPE "public"."stock_movement_type" ADD VALUE 'transfer_in';
--> statement-breakpoint
ALTER TYPE "public"."stock_movement_type" ADD VALUE 'transfer_return';
--> statement-breakpoint
ALTER TYPE "public"."stock_movement_type" ADD VALUE 'adjustment_in';
--> statement-breakpoint
ALTER TYPE "public"."stock_movement_type" ADD VALUE 'adjustment_out';
--> statement-breakpoint
CREATE TABLE "product_position" (
	"organization_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"rack" varchar(30),
	"row_name" varchar(30),
	"position" varchar(30),
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_position_pk" PRIMARY KEY("product_id","branch_id"),
	CONSTRAINT "product_position_present" CHECK (coalesce("product_position"."rack", "product_position"."row_name", "product_position"."position") is not null and ("product_position"."rack" is null or btrim("product_position"."rack") <> '') and ("product_position"."row_name" is null or btrim("product_position"."row_name") <> '') and ("product_position"."position" is null or btrim("product_position"."position") <> ''))
);
--> statement-breakpoint
CREATE TABLE "stock_adjustment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"ref_no" varchar(20) NOT NULL,
	"branch_id" uuid NOT NULL,
	"direction" "stock_adjustment_direction" NOT NULL,
	"reason" "stock_adjustment_reason" NOT NULL,
	"status" "stock_adjustment_status" DEFAULT 'pending' NOT NULL,
	"business_date" date NOT NULL,
	"note" varchar(300),
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_on" date,
	"decided_by" text,
	"decision_note" varchar(300),
	CONSTRAINT "stock_adjustment_reason_fits" CHECK ("stock_adjustment"."reason" in ('count', 'other') or ("stock_adjustment"."direction" = 'increase') = ("stock_adjustment"."reason" = 'found')),
	CONSTRAINT "stock_adjustment_other_explained" CHECK ("stock_adjustment"."reason" <> 'other' or "stock_adjustment"."note" is not null),
	CONSTRAINT "stock_adjustment_decided" CHECK (("stock_adjustment"."decided_on" is null) = ("stock_adjustment"."decided_by" is null) and ("stock_adjustment"."status" = 'pending') = ("stock_adjustment"."decided_on" is null) and ("stock_adjustment"."decision_note" is null or "stock_adjustment"."decided_on" is not null)),
	CONSTRAINT "stock_adjustment_texts_present" CHECK (("stock_adjustment"."note" is null or btrim("stock_adjustment"."note") <> '') and ("stock_adjustment"."decision_note" is null or btrim("stock_adjustment"."decision_note") <> ''))
);
--> statement-breakpoint
CREATE TABLE "stock_adjustment_line" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"adjustment_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"product_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	CONSTRAINT "stock_adjustment_line_quantity_positive" CHECK ("stock_adjustment_line"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "stock_transfer" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"ref_no" varchar(20) NOT NULL,
	"from_branch_id" uuid NOT NULL,
	"to_branch_id" uuid NOT NULL,
	"status" "stock_transfer_status" DEFAULT 'pending' NOT NULL,
	"business_date" date NOT NULL,
	"note" varchar(300),
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_on" date,
	"sent_by" text,
	"closed_on" date,
	"closed_by" text,
	"close_note" varchar(300),
	CONSTRAINT "stock_transfer_two_places" CHECK ("stock_transfer"."from_branch_id" <> "stock_transfer"."to_branch_id"),
	CONSTRAINT "stock_transfer_sent" CHECK (("stock_transfer"."sent_on" is null) = ("stock_transfer"."sent_by" is null) and ("stock_transfer"."status" <> 'pending' or "stock_transfer"."sent_on" is null) and ("stock_transfer"."status" not in ('in_transit', 'received') or "stock_transfer"."sent_on" is not null)),
	CONSTRAINT "stock_transfer_closed" CHECK (("stock_transfer"."closed_on" is null) = ("stock_transfer"."closed_by" is null) and ("stock_transfer"."status" in ('received', 'cancelled')) = ("stock_transfer"."closed_on" is not null) and ("stock_transfer"."close_note" is null or "stock_transfer"."closed_on" is not null)),
	CONSTRAINT "stock_transfer_texts_present" CHECK (("stock_transfer"."note" is null or btrim("stock_transfer"."note") <> '') and ("stock_transfer"."close_note" is null or btrim("stock_transfer"."close_note") <> ''))
);
--> statement-breakpoint
CREATE TABLE "stock_transfer_line" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"transfer_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"product_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"received_quantity" integer,
	CONSTRAINT "stock_transfer_line_quantity_positive" CHECK ("stock_transfer_line"."quantity" > 0),
	CONSTRAINT "stock_transfer_line_received_range" CHECK ("stock_transfer_line"."received_quantity" is null or "stock_transfer_line"."received_quantity" between 0 and "stock_transfer_line"."quantity")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "stock_adjustment_id_org_uq" ON "stock_adjustment" USING btree ("id","organization_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "stock_transfer_id_org_uq" ON "stock_transfer" USING btree ("id","organization_id");
--> statement-breakpoint
ALTER TABLE "stock_movement" ADD COLUMN "transfer_id" uuid;
--> statement-breakpoint
ALTER TABLE "stock_movement" ADD COLUMN "adjustment_id" uuid;
--> statement-breakpoint
ALTER TABLE "product_position" ADD CONSTRAINT "product_position_product_fk" FOREIGN KEY ("product_id","organization_id") REFERENCES "public"."product"("id","organization_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "product_position" ADD CONSTRAINT "product_position_branch_fk" FOREIGN KEY ("branch_id","organization_id") REFERENCES "public"."branch"("id","organization_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "stock_adjustment" ADD CONSTRAINT "stock_adjustment_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "stock_adjustment" ADD CONSTRAINT "stock_adjustment_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "stock_adjustment" ADD CONSTRAINT "stock_adjustment_decided_by_user_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "stock_adjustment" ADD CONSTRAINT "stock_adjustment_branch_fk" FOREIGN KEY ("branch_id","organization_id") REFERENCES "public"."branch"("id","organization_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "stock_adjustment_line" ADD CONSTRAINT "stock_adjustment_line_adjustment_fk" FOREIGN KEY ("adjustment_id","organization_id") REFERENCES "public"."stock_adjustment"("id","organization_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "stock_adjustment_line" ADD CONSTRAINT "stock_adjustment_line_batch_fk" FOREIGN KEY ("batch_id","product_id") REFERENCES "public"."batch"("id","product_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "stock_adjustment_line" ADD CONSTRAINT "stock_adjustment_line_batch_org_fk" FOREIGN KEY ("batch_id","organization_id") REFERENCES "public"."batch"("id","organization_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "stock_transfer" ADD CONSTRAINT "stock_transfer_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "stock_transfer" ADD CONSTRAINT "stock_transfer_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "stock_transfer" ADD CONSTRAINT "stock_transfer_sent_by_user_id_fk" FOREIGN KEY ("sent_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "stock_transfer" ADD CONSTRAINT "stock_transfer_closed_by_user_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "stock_transfer" ADD CONSTRAINT "stock_transfer_from_fk" FOREIGN KEY ("from_branch_id","organization_id") REFERENCES "public"."branch"("id","organization_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "stock_transfer" ADD CONSTRAINT "stock_transfer_to_fk" FOREIGN KEY ("to_branch_id","organization_id") REFERENCES "public"."branch"("id","organization_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "stock_transfer_line" ADD CONSTRAINT "stock_transfer_line_transfer_fk" FOREIGN KEY ("transfer_id","organization_id") REFERENCES "public"."stock_transfer"("id","organization_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "stock_transfer_line" ADD CONSTRAINT "stock_transfer_line_batch_fk" FOREIGN KEY ("batch_id","product_id") REFERENCES "public"."batch"("id","product_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "stock_transfer_line" ADD CONSTRAINT "stock_transfer_line_batch_org_fk" FOREIGN KEY ("batch_id","organization_id") REFERENCES "public"."batch"("id","organization_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "stock_adjustment_org_ref_uq" ON "stock_adjustment" USING btree ("organization_id","ref_no");
--> statement-breakpoint
CREATE INDEX "stock_adjustment_branch_idx" ON "stock_adjustment" USING btree ("branch_id","status");
--> statement-breakpoint
CREATE INDEX "stock_adjustment_date_idx" ON "stock_adjustment" USING btree ("organization_id","business_date");
--> statement-breakpoint
CREATE UNIQUE INDEX "stock_adjustment_line_no_uq" ON "stock_adjustment_line" USING btree ("adjustment_id","line_no");
--> statement-breakpoint
CREATE UNIQUE INDEX "stock_adjustment_line_batch_uq" ON "stock_adjustment_line" USING btree ("adjustment_id","batch_id");
--> statement-breakpoint
CREATE INDEX "stock_adjustment_line_product_idx" ON "stock_adjustment_line" USING btree ("product_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "stock_transfer_org_ref_uq" ON "stock_transfer" USING btree ("organization_id","ref_no");
--> statement-breakpoint
CREATE INDEX "stock_transfer_from_idx" ON "stock_transfer" USING btree ("from_branch_id","status");
--> statement-breakpoint
CREATE INDEX "stock_transfer_to_idx" ON "stock_transfer" USING btree ("to_branch_id","status");
--> statement-breakpoint
CREATE INDEX "stock_transfer_date_idx" ON "stock_transfer" USING btree ("organization_id","business_date");
--> statement-breakpoint
CREATE UNIQUE INDEX "stock_transfer_line_no_uq" ON "stock_transfer_line" USING btree ("transfer_id","line_no");
--> statement-breakpoint
CREATE UNIQUE INDEX "stock_transfer_line_batch_uq" ON "stock_transfer_line" USING btree ("transfer_id","batch_id");
--> statement-breakpoint
CREATE INDEX "stock_transfer_line_product_idx" ON "stock_transfer_line" USING btree ("product_id");
--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_transfer_fk" FOREIGN KEY ("transfer_id","organization_id") REFERENCES "public"."stock_transfer"("id","organization_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_adjustment_fk" FOREIGN KEY ("adjustment_id","organization_id") REFERENCES "public"."stock_adjustment"("id","organization_id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "stock_movement_transfer_idx" ON "stock_movement" USING btree ("transfer_id") WHERE "stock_movement"."transfer_id" is not null;
--> statement-breakpoint
CREATE INDEX "stock_movement_adjustment_idx" ON "stock_movement" USING btree ("adjustment_id") WHERE "stock_movement"."adjustment_id" is not null;
--> statement-breakpoint
ALTER TABLE "stock_movement" ADD CONSTRAINT "stock_movement_document" CHECK (("stock_movement"."type"::text like 'transfer%') = ("stock_movement"."transfer_id" is not null) and ("stock_movement"."type"::text like 'adjustment%') = ("stock_movement"."adjustment_id" is not null));
--> statement-breakpoint
-- D114: the states of a transfer follow each other, and what was sent is never rewritten.
CREATE FUNCTION pharmiqo_stock_transfer_steps() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'stock transfers are cancelled, not deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NOT ((OLD.status = 'pending' AND NEW.status IN ('pending', 'in_transit', 'cancelled'))
       OR (OLD.status = 'in_transit' AND NEW.status IN ('received', 'cancelled'))) THEN
    RAISE EXCEPTION 'stock transfer % cannot go from % to %', OLD.id, OLD.status, NEW.status
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF (NEW.id, NEW.organization_id, NEW.ref_no, NEW.from_branch_id, NEW.business_date, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.organization_id, OLD.ref_no, OLD.from_branch_id, OLD.business_date, OLD.created_by, OLD.created_at)
     OR NEW.version <= OLD.version
     OR (OLD.status <> 'pending' AND (NEW.to_branch_id, NEW.note, NEW.sent_on, NEW.sent_by)
        IS DISTINCT FROM (OLD.to_branch_id, OLD.note, OLD.sent_on, OLD.sent_by)) THEN
    RAISE EXCEPTION 'stock transfer % is fixed', OLD.id USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER stock_transfer_steps BEFORE UPDATE OR DELETE ON "stock_transfer"
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_stock_transfer_steps();
--> statement-breakpoint
-- Lines change only while the transfer is pending; on the way, only the received quantity is filled in.
CREATE FUNCTION pharmiqo_stock_transfer_line_steps() RETURNS trigger AS $$
DECLARE
  state text;
BEGIN
  SELECT status::text INTO state FROM stock_transfer
    WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.transfer_id ELSE NEW.transfer_id END;
  IF state = 'pending' AND (TG_OP = 'DELETE' OR NEW.received_quantity IS NULL) THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    IF TG_OP = 'INSERT' OR NEW.transfer_id = OLD.transfer_id THEN RETURN NEW; END IF;
  END IF;
  IF state = 'in_transit' AND TG_OP = 'UPDATE' AND OLD.received_quantity IS NULL
     AND NEW.received_quantity IS NOT NULL
     AND (NEW.id, NEW.organization_id, NEW.transfer_id, NEW.line_no, NEW.product_id, NEW.batch_id, NEW.quantity)
       IS NOT DISTINCT FROM
         (OLD.id, OLD.organization_id, OLD.transfer_id, OLD.line_no, OLD.product_id, OLD.batch_id, OLD.quantity) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'the lines of a stock transfer that is % are fixed', state
    USING ERRCODE = 'restrict_violation';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER stock_transfer_line_steps BEFORE INSERT OR UPDATE OR DELETE ON "stock_transfer_line"
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_stock_transfer_line_steps();
--> statement-breakpoint
-- D114: checked at commit. The ledger holds exactly what the state of the transfer says: sent units
-- left the first location, received units entered the second, cancelled units went back.
CREATE FUNCTION pharmiqo_stock_transfer_consistent() RETURNS trigger AS $$
DECLARE
  tid uuid;
  s record;
  wrong integer;
BEGIN
  IF TG_TABLE_NAME = 'stock_transfer' THEN tid := NEW.id; ELSE tid := NEW.transfer_id; END IF;
  IF tid IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO s FROM stock_transfer WHERE id = tid;
  IF NOT EXISTS (SELECT 1 FROM stock_transfer_line WHERE transfer_id = tid) THEN
    RAISE EXCEPTION 'stock transfer % has no lines', tid
      USING ERRCODE = 'check_violation', CONSTRAINT = 'stock_transfer_has_lines';
  END IF;
  SELECT count(*) INTO wrong FROM (
    SELECT batch_id, 'transfer_out' AS type, s.from_branch_id AS branch_id, -quantity AS quantity
      FROM stock_transfer_line WHERE transfer_id = tid AND s.sent_on IS NOT NULL
    UNION ALL
    SELECT batch_id, 'transfer_return', s.from_branch_id, quantity
      FROM stock_transfer_line WHERE transfer_id = tid AND s.sent_on IS NOT NULL AND s.status = 'cancelled'
    UNION ALL
    SELECT batch_id, 'transfer_in', s.to_branch_id, coalesce(received_quantity, -1)
      FROM stock_transfer_line WHERE transfer_id = tid AND s.status = 'received'
        AND received_quantity IS DISTINCT FROM 0
  ) want FULL JOIN (
    SELECT batch_id, type::text AS type, branch_id, sum(quantity) AS quantity
      FROM stock_movement WHERE transfer_id = tid GROUP BY 1, 2, 3
  ) got USING (batch_id, type, branch_id)
  WHERE want.quantity IS DISTINCT FROM got.quantity;
  IF wrong > 0 THEN
    RAISE EXCEPTION 'the stock moved for transfer % does not match its lines', tid
      USING ERRCODE = 'check_violation', CONSTRAINT = 'stock_transfer_matches_ledger';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER stock_transfer_consistent
  AFTER INSERT OR UPDATE ON "stock_transfer"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_stock_transfer_consistent();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER stock_movement_keeps_transfer
  AFTER INSERT ON "stock_movement"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.transfer_id IS NOT NULL)
  EXECUTE FUNCTION pharmiqo_stock_transfer_consistent();
--> statement-breakpoint
-- D117: an adjustment is decided once and never changes afterwards.
CREATE FUNCTION pharmiqo_stock_adjustment_steps() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'stock adjustments are never deleted' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status <> 'pending' OR NEW.version <= OLD.version
     OR (NEW.id, NEW.organization_id, NEW.ref_no, NEW.branch_id, NEW.business_date, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM
     (OLD.id, OLD.organization_id, OLD.ref_no, OLD.branch_id, OLD.business_date, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'stock adjustment % is fixed', OLD.id USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER stock_adjustment_steps BEFORE UPDATE OR DELETE ON "stock_adjustment"
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_stock_adjustment_steps();
--> statement-breakpoint
CREATE FUNCTION pharmiqo_stock_adjustment_line_steps() RETURNS trigger AS $$
DECLARE
  state text;
BEGIN
  SELECT status::text INTO state FROM stock_adjustment
    WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.adjustment_id ELSE NEW.adjustment_id END;
  IF state IS DISTINCT FROM 'pending' OR (TG_OP = 'UPDATE' AND NEW.adjustment_id <> OLD.adjustment_id) THEN
    RAISE EXCEPTION 'the lines of a stock adjustment that is % are fixed', state
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER stock_adjustment_line_steps BEFORE INSERT OR UPDATE OR DELETE ON "stock_adjustment_line"
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_stock_adjustment_line_steps();
--> statement-breakpoint
-- D117: checked at commit. Stock moved for an adjustment equals its lines once it is applied, and is
-- nothing before that.
CREATE FUNCTION pharmiqo_stock_adjustment_consistent() RETURNS trigger AS $$
DECLARE
  aid uuid;
  a record;
  wrong integer;
BEGIN
  IF TG_TABLE_NAME = 'stock_adjustment' THEN aid := NEW.id; ELSE aid := NEW.adjustment_id; END IF;
  IF aid IS NULL THEN RETURN NULL; END IF;
  SELECT * INTO a FROM stock_adjustment WHERE id = aid;
  IF NOT EXISTS (SELECT 1 FROM stock_adjustment_line WHERE adjustment_id = aid) THEN
    RAISE EXCEPTION 'stock adjustment % has no lines', aid
      USING ERRCODE = 'check_violation', CONSTRAINT = 'stock_adjustment_has_lines';
  END IF;
  SELECT count(*) INTO wrong FROM (
    SELECT batch_id, a.branch_id AS branch_id,
        CASE WHEN a.direction = 'increase' THEN 'adjustment_in' ELSE 'adjustment_out' END AS type,
        CASE WHEN a.direction = 'increase' THEN quantity ELSE -quantity END AS quantity
      FROM stock_adjustment_line WHERE adjustment_id = aid AND a.status = 'applied'
  ) want FULL JOIN (
    SELECT batch_id, type::text AS type, branch_id, sum(quantity) AS quantity
      FROM stock_movement WHERE adjustment_id = aid GROUP BY 1, 2, 3
  ) got USING (batch_id, type, branch_id)
  WHERE want.quantity IS DISTINCT FROM got.quantity;
  IF wrong > 0 THEN
    RAISE EXCEPTION 'the stock moved for adjustment % does not match its lines', aid
      USING ERRCODE = 'check_violation', CONSTRAINT = 'stock_adjustment_matches_ledger';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER stock_adjustment_consistent
  AFTER INSERT OR UPDATE ON "stock_adjustment"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION pharmiqo_stock_adjustment_consistent();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER stock_movement_keeps_adjustment
  AFTER INSERT ON "stock_movement"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.adjustment_id IS NOT NULL)
  EXECUTE FUNCTION pharmiqo_stock_adjustment_consistent();
--> statement-breakpoint
-- New permissions reach the Owner role by themselves; the Manager role gets its defaults here.
INSERT INTO role_permission (role_id, permission)
SELECT r.id, p.permission
FROM role r CROSS JOIN (VALUES ('transfers.view'), ('transfers.create'), ('transfers.receive'),
  ('adjustments.view'), ('adjustments.create'), ('adjustments.approve')) AS p(permission)
WHERE r.name = 'Manager'
ON CONFLICT DO NOTHING;
