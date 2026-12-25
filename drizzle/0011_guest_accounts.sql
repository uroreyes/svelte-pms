CREATE TABLE "guest_account" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"property_id" uuid NOT NULL,
	"email" text NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"password_hash" text NOT NULL,
	"email_verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guest_account_email_lower" CHECK ("guest_account"."email" = lower("guest_account"."email"))
);
--> statement-breakpoint
CREATE TABLE "guest_session" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "guest_token" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guest_token_purpose_ck" CHECK ("guest_token"."purpose" IN ('VERIFY', 'RESET'))
);
--> statement-breakpoint
ALTER TABLE "booking" ADD COLUMN "guest_account_id" uuid;--> statement-breakpoint
ALTER TABLE "guest_account" ADD CONSTRAINT "guest_account_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guest_session" ADD CONSTRAINT "guest_session_account_id_guest_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."guest_account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guest_token" ADD CONSTRAINT "guest_token_account_id_guest_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."guest_account"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "guest_account_property_email_uq" ON "guest_account" USING btree ("property_id","email");--> statement-breakpoint
CREATE INDEX "guest_session_account_idx" ON "guest_session" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "guest_token_account_purpose_uq" ON "guest_token" USING btree ("account_id","purpose");--> statement-breakpoint
ALTER TABLE "booking" ADD CONSTRAINT "booking_guest_account_id_guest_account_id_fk" FOREIGN KEY ("guest_account_id") REFERENCES "public"."guest_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "booking_guest_account_idx" ON "booking" USING btree ("guest_account_id");