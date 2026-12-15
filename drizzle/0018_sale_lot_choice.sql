ALTER TABLE "sale_line" ADD COLUMN "chosen_batch_id" uuid;--> statement-breakpoint
ALTER TABLE "sale_line" ADD COLUMN "lot_reason" varchar(200);--> statement-breakpoint
ALTER TABLE "sale_line" ADD CONSTRAINT "sale_line_chosen_batch_fk" FOREIGN KEY ("chosen_batch_id","product_id") REFERENCES "public"."batch"("id","product_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_line" ADD CONSTRAINT "sale_line_lot_reason" CHECK (("sale_line"."chosen_batch_id" is null and "sale_line"."lot_reason" is null) or ("sale_line"."chosen_batch_id" is not null and coalesce(char_length(btrim("sale_line"."lot_reason")), 0) >= 3));--> statement-breakpoint
-- D91: a line with a chosen lot is allocated from that lot only.
CREATE OR REPLACE FUNCTION pharmiqo_sale_consistent() RETURNS trigger AS $$
DECLARE
  sid uuid;
  header record;
  line_count integer;
  line_sum bigint;
  bad_lines integer;
  stray integer;
  paid bigint;
BEGIN
  IF TG_TABLE_NAME = 'sale' THEN sid := NEW.id; ELSE sid := NEW.sale_id; END IF;
  SELECT subtotal, total INTO header FROM sale WHERE id = sid;
  SELECT count(*), coalesce(sum(line_total), 0) INTO line_count, line_sum FROM sale_line WHERE sale_id = sid;
  IF line_count = 0 OR header.subtotal IS DISTINCT FROM line_sum THEN
    RAISE EXCEPTION 'sale % subtotal % does not equal its % lines %', sid, header.subtotal, line_count, line_sum
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sale_lines_match';
  END IF;
  SELECT count(*) INTO bad_lines FROM sale_line l
    WHERE l.sale_id = sid
      AND l.quantity IS DISTINCT FROM
        (SELECT coalesce(sum(a.quantity), 0) FROM sale_allocation a WHERE a.sale_line_id = l.id);
  SELECT count(*) INTO stray FROM sale_allocation a JOIN sale_line l ON l.id = a.sale_line_id
    WHERE a.sale_id = sid
      AND (a.product_id <> l.product_id
        OR (l.chosen_batch_id IS NOT NULL AND a.batch_id <> l.chosen_batch_id));
  IF bad_lines > 0 OR stray > 0 THEN
    RAISE EXCEPTION 'sale % has % lines not fully allocated and % allocations of another product or lot', sid, bad_lines, stray
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sale_allocations_match';
  END IF;
  SELECT coalesce(sum(amount), 0) INTO paid FROM sale_payment WHERE sale_id = sid;
  IF paid > header.total THEN
    RAISE EXCEPTION 'sale % is paid % but its total is %', sid, paid, header.total
      USING ERRCODE = 'check_violation', CONSTRAINT = 'sale_not_overpaid';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
