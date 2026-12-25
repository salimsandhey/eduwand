-- The AI assistant intro tag on the tab bar is shown once per account.
ALTER TABLE "app_user" ADD COLUMN "has_seen_ai_intro" BOOLEAN NOT NULL DEFAULT false;
