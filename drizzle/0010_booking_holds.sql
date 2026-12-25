CREATE TABLE "booking_hold" (
	"id" uuid PRIMARY KEY NOT NULL,
	"property_id" uuid NOT NULL,
	"check_in" date NOT NULL,
	"check_out" date NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"client_hash" text DEFAULT '' NOT NULL,
	"request_hash" text,
	"result" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "booking_hold_dates_ck" CHECK ("booking_hold"."check_out" > "booking_hold"."check_in")
);
--> statement-breakpoint
CREATE TABLE "booking_hold_room" (
	"hold_id" uuid NOT NULL,
	"room_type_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	CONSTRAINT "booking_hold_room_hold_id_room_type_id_pk" PRIMARY KEY("hold_id","room_type_id"),
	CONSTRAINT "booking_hold_room_quantity_ck" CHECK ("booking_hold_room"."quantity" > 0)
);
--> statement-breakpoint
ALTER TABLE "property" ADD COLUMN "hold_minutes" integer DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE "booking_hold" ADD CONSTRAINT "booking_hold_property_id_property_id_fk" FOREIGN KEY ("property_id") REFERENCES "public"."property"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_hold_room" ADD CONSTRAINT "booking_hold_room_hold_id_booking_hold_id_fk" FOREIGN KEY ("hold_id") REFERENCES "public"."booking_hold"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_hold_room" ADD CONSTRAINT "booking_hold_room_room_type_id_room_type_id_fk" FOREIGN KEY ("room_type_id") REFERENCES "public"."room_type"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "booking_hold_property_expires_idx" ON "booking_hold" USING btree ("property_id","expires_at");--> statement-breakpoint
CREATE INDEX "booking_hold_room_type_idx" ON "booking_hold_room" USING btree ("room_type_id");--> statement-breakpoint
ALTER TABLE "property" ADD CONSTRAINT "property_hold_minutes_ck" CHECK ("property"."hold_minutes" BETWEEN 1 AND 60);