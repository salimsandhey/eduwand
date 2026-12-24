-- Simpler admissions flow: next-follow-up date drives the Today list, calls are
-- logged with an outcome, visits get a real date, and the pipeline shrinks to
-- 7 stages (Visit done merges into Visit; approval is no longer a step).

-- AlterTable
ALTER TABLE "enquiry" ADD COLUMN "referred_by" TEXT,
ADD COLUMN "next_follow_up_at" TIMESTAMP(3),
ADD COLUMN "last_contacted_at" TIMESTAMP(3),
ADD COLUMN "visit_at" TIMESTAMP(3),
ADD COLUMN "visited_at" TIMESTAMP(3),
ADD COLUMN "interest_level" TEXT;

-- CreateTable
CREATE TABLE "enquiry_call_log" (
    "id" UUID NOT NULL,
    "enquiry_id" UUID NOT NULL,
    "user_id" UUID,
    "outcome" TEXT NOT NULL,
    "note" TEXT,
    "next_follow_up_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "enquiry_call_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "enquiry_call_log_enquiry_id_created_at_idx" ON "enquiry_call_log"("enquiry_id", "created_at");

-- CreateIndex
CREATE INDEX "enquiry_school_id_owner_user_id_next_follow_up_at_idx" ON "enquiry"("school_id", "owner_user_id", "next_follow_up_at");

-- AddForeignKey
ALTER TABLE "enquiry_call_log" ADD CONSTRAINT "enquiry_call_log_enquiry_id_fkey" FOREIGN KEY ("enquiry_id") REFERENCES "enquiry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enquiry_call_log" ADD CONSTRAINT "enquiry_call_log_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Data: "Visit done" merges into "Visit". Leads sitting there keep the fact
-- that they visited (visited_at) and get a history row explaining the move.
INSERT INTO "enquiry_stage_history" ("id", "enquiry_id", "from_status", "to_status", "changed_by_user_id", "changed_at")
SELECT gen_random_uuid(), "id", 'visit_done', 'visit_scheduled', NULL, CURRENT_TIMESTAMP
FROM "enquiry" WHERE "status" = 'visit_done';

UPDATE "enquiry" SET "status" = 'visit_scheduled', "visited_at" = "updated_at" WHERE "status" = 'visit_done';

DELETE FROM "pipeline_stage" WHERE "key" = 'visit_done';

-- Plain labels, only where the school kept the old default label.
UPDATE "pipeline_stage" SET "label" = 'Talking' WHERE "key" = 'contacted' AND "label" = 'Contacted';
UPDATE "pipeline_stage" SET "label" = 'Visit' WHERE "key" = 'visit_scheduled' AND "label" IN ('Visit scheduled', 'Visit Scheduled', 'Visit');
UPDATE "pipeline_stage" SET "label" = 'Applied' WHERE "key" = 'application' AND "label" = 'Application';
UPDATE "pipeline_stage" SET "label" = 'Offered' WHERE "key" = 'admitted' AND "label" = 'Admitted';
UPDATE "pipeline_stage" SET "label" = 'Joined' WHERE "key" = 'enrolled' AND "label" = 'Enrolled';

-- Close the gap left by visit_done in the default ordering.
UPDATE "pipeline_stage" SET "order" = "order" - 1
WHERE "key" IN ('application', 'admitted', 'enrolled', 'lost') AND "order" >= 5;

-- Every open lead needs a next step, or it never shows up on Today.
UPDATE "enquiry" SET "next_follow_up_at" = CURRENT_TIMESTAMP
WHERE "status" NOT IN ('lost', 'enrolled') AND "next_follow_up_at" IS NULL AND "duplicate_of_enquiry_id" IS NULL;
