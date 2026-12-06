ALTER TABLE "medications" ADD COLUMN "condition_ids" uuid[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "medications" ADD COLUMN "symptom_ids" uuid[] DEFAULT '{}' NOT NULL;