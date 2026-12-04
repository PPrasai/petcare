CREATE TABLE "emergency_notes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"card_id" uuid NOT NULL,
	"author_user_id" text NOT NULL,
	"message" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "emergency_notes_message_check" CHECK (char_length("emergency_notes"."message") BETWEEN 1 AND 500)
);
--> statement-breakpoint
ALTER TABLE "emergency_replies" ADD COLUMN "hidden_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "emergency_notes" ADD CONSTRAINT "emergency_notes_card_id_emergency_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."emergency_cards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "emergency_notes_card_idx" ON "emergency_notes" USING btree ("card_id","at" DESC NULLS FIRST);