CREATE TYPE "public"."transfer_channel" AS ENUM('GCASH', 'BANK');--> statement-breakpoint
ALTER TYPE "public"."reservation_status" ADD VALUE 'PENDING';--> statement-breakpoint
CREATE TABLE "payment_qr" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"property_id" uuid NOT NULL,
	"channel" "transfer_channel" NOT NULL,
	"content_type" text NOT NULL,
	"bytes" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_qr_type_ck" CHECK ("payment_qr"."content_type" IN ('image/jpeg', 'image/png', 'image/webp')),
	CONSTRAINT "payment_qr_size_ck" CHECK (octet_length("payment_qr"."bytes") <= 368640)
);
--> statement-breakpoint
ALTER TABLE "booking" ADD COLUMN "transfer_channel" "transfer_channel";--> statement-breakpoint
ALTER TABLE "booking" ADD COLUMN "deposit_due_cents" integer;--> statement-breakpoint
ALTER TABLE "booking" ADD COLUMN "transfer_reference" text;--> statement-breakpoint
ALTER TABLE "property" ADD COLUMN "payment_email" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "payment_qr" ADD CONSTRAINT "payment_qr_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payment_qr_property_channel_uq" ON "payment_qr" USING btree ("property_id","channel");--> statement-breakpoint
CREATE UNIQUE INDEX "booking_transfer_reference_uq" ON "booking" USING btree ("property_id","transfer_reference") WHERE "booking"."transfer_reference" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "booking" ADD CONSTRAINT "booking_deposit_due_nn" CHECK ("booking"."deposit_due_cents" >= 0);