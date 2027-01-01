ALTER TABLE "rate_plan" ALTER COLUMN "included_occupancy" SET DEFAULT 4;--> statement-breakpoint
ALTER TABLE "room_type" ALTER COLUMN "base_occupancy" SET DEFAULT 4;--> statement-breakpoint
ALTER TABLE "room_type" ALTER COLUMN "max_occupancy" SET DEFAULT 6;--> statement-breakpoint
ALTER TABLE "reservation_night" ADD COLUMN "base_cents" integer;--> statement-breakpoint
ALTER TABLE "reservation_night" ADD COLUMN "extra_adults" integer;--> statement-breakpoint
ALTER TABLE "reservation_night" ADD COLUMN "extra_adult_cents" integer;--> statement-breakpoint
ALTER TABLE "reservation_night" ADD COLUMN "extra_children" integer;--> statement-breakpoint
ALTER TABLE "reservation_night" ADD COLUMN "extra_child_cents" integer;--> statement-breakpoint
ALTER TABLE "room_type" ADD COLUMN "max_adults" integer;--> statement-breakpoint
ALTER TABLE "room_type" ADD COLUMN "max_children" integer;--> statement-breakpoint
ALTER TABLE "reservation_night" ADD CONSTRAINT "reservation_night_breakdown_ck" CHECK (num_nonnulls("reservation_night"."base_cents", "reservation_night"."extra_adults", "reservation_night"."extra_adult_cents", "reservation_night"."extra_children", "reservation_night"."extra_child_cents") IN (0, 5)
				AND ("reservation_night"."base_cents" IS NULL OR ("reservation_night"."base_cents" >= 0 AND "reservation_night"."extra_adults" >= 0 AND "reservation_night"."extra_adult_cents" >= 0 AND "reservation_night"."extra_children" >= 0 AND "reservation_night"."extra_child_cents" >= 0
					AND "reservation_night"."base_cents" + "reservation_night"."extra_adults" * "reservation_night"."extra_adult_cents" + "reservation_night"."extra_children" * "reservation_night"."extra_child_cents" = "reservation_night"."rate_cents")));--> statement-breakpoint
ALTER TABLE "room_type" ADD CONSTRAINT "room_type_caps_ck" CHECK (("room_type"."max_adults" IS NULL OR "room_type"."max_adults" BETWEEN 1 AND "room_type"."max_occupancy") AND ("room_type"."max_children" IS NULL OR "room_type"."max_children" BETWEEN 0 AND "room_type"."max_occupancy"));