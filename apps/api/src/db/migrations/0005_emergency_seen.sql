CREATE TABLE "emergency_seen" (
	"card_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"seen_at" timestamp with time zone NOT NULL,
	CONSTRAINT "emergency_seen_card_id_user_id_pk" PRIMARY KEY("card_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "emergency_seen" ADD CONSTRAINT "emergency_seen_card_id_emergency_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."emergency_cards"("id") ON DELETE cascade ON UPDATE no action;