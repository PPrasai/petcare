CREATE TABLE "emergency_replies" (
	"id" uuid PRIMARY KEY NOT NULL,
	"card_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"message" text,
	"contact" text,
	"lat" numeric(7, 4),
	"lng" numeric(8, 4),
	"accuracy_m" integer,
	CONSTRAINT "emergency_replies_message_check" CHECK (char_length("emergency_replies"."message") BETWEEN 1 AND 500),
	CONSTRAINT "emergency_replies_contact_check" CHECK (char_length("emergency_replies"."contact") BETWEEN 1 AND 100),
	CONSTRAINT "emergency_replies_lat_check" CHECK ("emergency_replies"."lat" BETWEEN -90 AND 90),
	CONSTRAINT "emergency_replies_lng_check" CHECK ("emergency_replies"."lng" BETWEEN -180 AND 180),
	CONSTRAINT "emergency_replies_accuracy_m_check" CHECK ("emergency_replies"."accuracy_m" BETWEEN 0 AND 100000),
	CONSTRAINT "emergency_replies_location_pair_check" CHECK (("emergency_replies"."lat" IS NULL) = ("emergency_replies"."lng" IS NULL)),
	CONSTRAINT "emergency_replies_accuracy_needs_location_check" CHECK ("emergency_replies"."accuracy_m" IS NULL OR "emergency_replies"."lat" IS NOT NULL),
	CONSTRAINT "emergency_replies_something_check" CHECK ("emergency_replies"."message" IS NOT NULL OR "emergency_replies"."contact" IS NOT NULL OR "emergency_replies"."lat" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "emergency_scans" (
	"id" uuid PRIMARY KEY NOT NULL,
	"card_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"device" text NOT NULL,
	CONSTRAINT "emergency_scans_device_check" CHECK ("emergency_scans"."device" IN ('android','iphone','ipad','desktop','other'))
);
--> statement-breakpoint
ALTER TABLE "emergency_tokens" ADD COLUMN "token_ciphertext" "bytea";--> statement-breakpoint
ALTER TABLE "emergency_tokens" ADD COLUMN "scan_notified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "emergency_replies" ADD CONSTRAINT "emergency_replies_card_id_emergency_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."emergency_cards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emergency_scans" ADD CONSTRAINT "emergency_scans_card_id_emergency_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."emergency_cards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "emergency_replies_card_idx" ON "emergency_replies" USING btree ("card_id","at" DESC NULLS FIRST);--> statement-breakpoint
CREATE INDEX "emergency_scans_card_idx" ON "emergency_scans" USING btree ("card_id","at" DESC NULLS FIRST);--> statement-breakpoint
ALTER TABLE "emergency_tokens" ADD CONSTRAINT "emergency_tokens_token_ciphertext_check" CHECK (octet_length("emergency_tokens"."token_ciphertext") = 60);