-- AlterEnum
ALTER TYPE "CallStatus" ADD VALUE 'FAILED';

-- AlterTable
ALTER TABLE "CallLog" ADD COLUMN "connectedAt" TIMESTAMP(3);
