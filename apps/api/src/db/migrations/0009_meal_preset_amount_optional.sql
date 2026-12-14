ALTER TABLE "meal_presets" ALTER COLUMN "quantity" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "meal_presets" ALTER COLUMN "quantity_unit" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "meal_presets" ADD CONSTRAINT "meal_presets_amount_pair" CHECK (("meal_presets"."quantity" IS NULL) = ("meal_presets"."quantity_unit" IS NULL));