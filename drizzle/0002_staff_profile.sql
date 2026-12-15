ALTER TABLE "membership" ADD COLUMN "login_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "membership" ADD COLUMN "prefix" varchar(16);--> statement-breakpoint
ALTER TABLE "membership" ADD COLUMN "first_name" varchar(60) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "membership" ADD COLUMN "last_name" varchar(60);--> statement-breakpoint
ALTER TABLE "membership" ADD COLUMN "mobile" varchar(20);--> statement-breakpoint
ALTER TABLE "membership" ADD COLUMN "commission_bp" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "membership" ADD CONSTRAINT "membership_commission_range" CHECK ("membership"."commission_bp" between 0 and 10000);--> statement-breakpoint
-- Back-fill names for existing staff from the login display name (first word / rest).
UPDATE "membership" m SET
  "first_name" = left(split_part(u."name", ' ', 1), 60),
  "last_name" = nullif(left(btrim(substr(u."name", length(split_part(u."name", ' ', 1)) + 1)), 60), '')
FROM "user" u WHERE u."id" = m."user_id" AND m."first_name" = '';
