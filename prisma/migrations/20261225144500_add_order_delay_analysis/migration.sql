-- CreateEnum
CREATE TYPE "DelayReason" AS ENUM ('NONE', 'RESTAURANT_PREPARATION', 'RIDER_ASSIGNMENT', 'RIDER_PICKUP', 'DELIVERY_TRANSIT', 'SYSTEM_DISPATCH', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "DelayClassificationSource" AS ENUM ('AI', 'DETERMINISTIC_FALLBACK');

-- CreateTable
CREATE TABLE "order_delay_analyses" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "primaryReason" "DelayReason" NOT NULL,
    "contributingReasons" "DelayReason"[] DEFAULT ARRAY[]::"DelayReason"[],
    "delayMinutes" INTEGER NOT NULL,
    "confidence" DOUBLE PRECISION,
    "classificationSource" "DelayClassificationSource" NOT NULL DEFAULT 'AI',
    "metrics" JSONB NOT NULL,
    "evidence" JSONB NOT NULL,
    "modelDeployment" TEXT,
    "analyzedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "order_delay_analyses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "order_delay_analyses_orderId_key" ON "order_delay_analyses"("orderId");

-- CreateIndex
CREATE INDEX "order_delay_analyses_primaryReason_analyzedAt_idx" ON "order_delay_analyses"("primaryReason", "analyzedAt");

-- CreateIndex
CREATE INDEX "order_delay_analyses_delayMinutes_idx" ON "order_delay_analyses"("delayMinutes");

-- Enforce non-negative delay duration at the database level
ALTER TABLE "order_delay_analyses"
ADD CONSTRAINT "order_delay_analyses_delayMinutes_non_negative" CHECK ("delayMinutes" >= 0);

-- Enforce confidence bounds when present
ALTER TABLE "order_delay_analyses"
ADD CONSTRAINT "order_delay_analyses_confidence_bounds" CHECK ("confidence" IS NULL OR ("confidence" >= 0 AND "confidence" <= 1));

-- AddForeignKey
ALTER TABLE "order_delay_analyses" ADD CONSTRAINT "order_delay_analyses_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
