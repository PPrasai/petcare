ALTER TABLE "user_preferences" DROP CONSTRAINT "user_preferences_theme_check";--> statement-breakpoint
ALTER TABLE "user_preferences" ALTER COLUMN "theme" SET DEFAULT 'time';--> statement-breakpoint
ALTER TABLE "user_preferences" ADD CONSTRAINT "user_preferences_theme_check" CHECK ("user_preferences"."theme" IN ('time','system','light','dawn','dusk','dark'));