ALTER TABLE "medications" ADD COLUMN "condition_id" uuid;--> statement-breakpoint
ALTER TABLE "pets" ADD COLUMN "passed_on" date;--> statement-breakpoint
ALTER TABLE "symptom_entries" ADD COLUMN "condition_id" uuid;