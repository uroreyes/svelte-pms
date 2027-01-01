CREATE TABLE "banner" (
	"property_id" uuid PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"headline" text DEFAULT '' NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"button_label" text DEFAULT '' NOT NULL,
	"image_id" uuid,
	"content_type" text,
	"bytes" "bytea",
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "banner_image_ck" CHECK (("banner"."image_id" IS NULL) = ("banner"."bytes" IS NULL) AND ("banner"."image_id" IS NULL) = ("banner"."content_type" IS NULL)),
	CONSTRAINT "banner_type_ck" CHECK ("banner"."content_type" IN ('image/jpeg', 'image/png', 'image/webp')),
	CONSTRAINT "banner_size_ck" CHECK (octet_length("banner"."bytes") <= 368640)
);
--> statement-breakpoint
ALTER TABLE "banner" ADD CONSTRAINT "banner_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;