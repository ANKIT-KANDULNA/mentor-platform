-- AlterTable: Fix isAvailable default to match schema (false)
ALTER TABLE "MentorProfile" ALTER COLUMN "isAvailable" SET DEFAULT false;

-- Update existing MentorProfile records to have consistent isAvailable values
-- Set all to false by default, mentors can opt-in to availability
UPDATE "MentorProfile" SET "isAvailable" = false WHERE "isAvailable" IS NULL;
