-- AlterTable
ALTER TABLE "MentorProfile" ADD COLUMN     "isPublished" BOOLEAN NOT NULL DEFAULT false,
ALTER COLUMN "isAvailable" SET DEFAULT false;

-- CreateIndex
CREATE INDEX "MentorProfile_isPublished_idx" ON "MentorProfile"("isPublished");
