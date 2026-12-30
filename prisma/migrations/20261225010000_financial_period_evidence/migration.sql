CREATE TYPE "FinancialPeriodReviewStatus" AS ENUM ('UNCONFIRMED', 'RESOLVED_ORIGINAL');

ALTER TABLE "FinancialMetric"
ADD COLUMN "periodReviewStatus" "FinancialPeriodReviewStatus",
ADD COLUMN "periodEvidence" JSONB;
