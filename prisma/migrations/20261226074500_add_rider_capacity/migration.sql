-- AlterTable
ALTER TABLE "rider_profiles"
ADD COLUMN "capacity" INTEGER NOT NULL DEFAULT 2;

-- Enforce positive rider capacity at the database level
ALTER TABLE "rider_profiles"
ADD CONSTRAINT "rider_profiles_capacity_positive" CHECK ("capacity" >= 1);
