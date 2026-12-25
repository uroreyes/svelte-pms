CREATE TYPE "public"."booking_payment_choice" AS ENUM('PAY_AT_HOTEL', 'BANK_TRANSFER');--> statement-breakpoint
ALTER TABLE "booking" ADD COLUMN "payment_choice" "booking_payment_choice" DEFAULT 'PAY_AT_HOTEL' NOT NULL;--> statement-breakpoint
ALTER TABLE "booking" ADD COLUMN "billing_name" text;--> statement-breakpoint
ALTER TABLE "booking" ADD COLUMN "billing_company" text;--> statement-breakpoint
ALTER TABLE "booking" ADD COLUMN "billing_address" text;--> statement-breakpoint
ALTER TABLE "booking" ADD COLUMN "billing_tax_id" text;--> statement-breakpoint
ALTER TABLE "property" ADD COLUMN "bank_transfer_details" text DEFAULT '' NOT NULL;