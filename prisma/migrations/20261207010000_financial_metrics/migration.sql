BEGIN;

CREATE TYPE "FinancialMetricCode" AS ENUM (
  'REVENUE',
  'NET_INCOME',
  'TOTAL_ASSETS',
  'TOTAL_LIABILITIES',
  'OPERATING_CASH_FLOW'
);

CREATE TYPE "FinancialPeriodType" AS ENUM ('UNKNOWN', 'FY', 'H1', 'Q1', 'Q2', 'Q3', 'Q4');
CREATE TYPE "FinancialStatementType" AS ENUM ('INCOME', 'BALANCE', 'CASHFLOW');
CREATE TYPE "FinancialStatementBasis" AS ENUM ('CONSOLIDATED', 'STANDALONE');
CREATE TYPE "FinancialPeriodBasis" AS ENUM ('UNKNOWN', 'STANDALONE', 'YEAR_TO_DATE');
CREATE TYPE "FinancialFlowType" AS ENUM ('FLOW', 'STOCK');
CREATE TYPE "FinancialVerificationStatus" AS ENUM ('UNVERIFIED', 'VERIFIED');
CREATE TYPE "FinancialExtractionOrigin" AS ENUM ('PROVIDER_SUPPLIED', 'INDEPENDENT_PDF_EXTRACTION');
CREATE TYPE "FinancialProviderCheckStatus" AS ENUM ('UNVERIFIED', 'OK', 'FAIL');
CREATE TYPE "FinancialConsistencyStatus" AS ENUM ('NOT_CHECKED', 'PASSED', 'DISCREPANCY');

CREATE TABLE "FinancialMetric" (
  "id" UUID NOT NULL,
  "companyId" UUID NOT NULL,
  "sourceDocumentId" UUID,
  "metricCode" "FinancialMetricCode" NOT NULL,
  "value" DECIMAL(65,20) NOT NULL,
  "reportedValue" DECIMAL(65,20) NOT NULL,
  "currency" VARCHAR(3) NOT NULL,
  "reportedUnit" TEXT NOT NULL,
  "fiscalYear" INTEGER,
  "periodType" "FinancialPeriodType" NOT NULL,
  "periodLabel" TEXT NOT NULL,
  "periodStart" TIMESTAMP(3),
  "periodEnd" TIMESTAMP(3),
  "statementType" "FinancialStatementType" NOT NULL,
  "statementBasis" "FinancialStatementBasis" NOT NULL,
  "periodBasis" "FinancialPeriodBasis" NOT NULL,
  "flowType" "FinancialFlowType" NOT NULL,
  "cumulative" BOOLEAN,
  "verificationStatus" "FinancialVerificationStatus" NOT NULL DEFAULT 'UNVERIFIED',
  "extractionOrigin" "FinancialExtractionOrigin" NOT NULL,
  "providerCheckStatus" "FinancialProviderCheckStatus" NOT NULL DEFAULT 'UNVERIFIED',
  "consistencyStatus" "FinancialConsistencyStatus" NOT NULL DEFAULT 'NOT_CHECKED',
  "consistencyNote" TEXT,
  "sourcePageNumber" INTEGER,
  "sourceRow" TEXT,
  "providerSourceUrl" TEXT,
  "reportedAt" TIMESTAMP(3),
  "ingestionKey" TEXT NOT NULL,
  "restatesId" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "FinancialMetric_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "FinancialMetric_ingestionKey_key" ON "FinancialMetric"("ingestionKey");
CREATE INDEX "FinancialMetric_companyId_metricCode_fiscalYear_periodType_periodEnd_idx"
  ON "FinancialMetric"("companyId", "metricCode", "fiscalYear", "periodType", "periodEnd");
CREATE INDEX "FinancialMetric_companyId_statementType_statementBasis_periodEnd_idx"
  ON "FinancialMetric"("companyId", "statementType", "statementBasis", "periodEnd");
CREATE INDEX "FinancialMetric_companyId_sourceDocumentId_idx"
  ON "FinancialMetric"("companyId", "sourceDocumentId");
CREATE INDEX "FinancialMetric_restatesId_idx" ON "FinancialMetric"("restatesId");

ALTER TABLE "FinancialMetric"
  ADD CONSTRAINT "FinancialMetric_companyId_fkey"
  FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "FinancialMetric"
  ADD CONSTRAINT "FinancialMetric_sourceDocumentId_fkey"
  FOREIGN KEY ("sourceDocumentId") REFERENCES "SourceDocument"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "FinancialMetric"
  ADD CONSTRAINT "FinancialMetric_restatesId_fkey"
  FOREIGN KEY ("restatesId") REFERENCES "FinancialMetric"("id") ON DELETE SET NULL ON UPDATE CASCADE;

COMMIT;
