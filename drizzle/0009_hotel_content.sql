CREATE TABLE "photo" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"property_id" uuid NOT NULL,
	"room_type_id" uuid,
	"content_type" text NOT NULL,
	"bytes" "bytea" NOT NULL,
	"alt" text DEFAULT '' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "photo_type_ck" CHECK ("photo"."content_type" IN ('image/jpeg', 'image/png', 'image/webp')),
	CONSTRAINT "photo_size_ck" CHECK (octet_length("photo"."bytes") <= 368640)
);
--> statement-breakpoint
ALTER TABLE "property" ADD COLUMN "description" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "property" ADD COLUMN "facilities" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "property" ADD COLUMN "check_in_time" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "property" ADD COLUMN "check_out_time" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "property" ADD COLUMN "important_info" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "property" ADD COLUMN "child_policy" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "property" ADD COLUMN "extra_bed_policy" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "property" ADD COLUMN "pet_policy" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "property" ADD COLUMN "booking_terms" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "room_type" ADD COLUMN "description" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "room_type" ADD COLUMN "bed_type" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "room_type" ADD COLUMN "size_sqm" integer;--> statement-breakpoint
ALTER TABLE "photo" ADD CONSTRAINT "photo_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photo" ADD CONSTRAINT "photo_room_type_id_room_type_id_fk" FOREIGN KEY ("room_type_id") REFERENCES "public"."room_type"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "photo_gallery_idx" ON "photo" USING btree ("property_id","room_type_id","sort_order");--> statement-breakpoint
ALTER TABLE "room_type" ADD CONSTRAINT "room_type_size_ck" CHECK ("room_type"."size_sqm" IS NULL OR "room_type"."size_sqm" > 0);