-- CreateTable
CREATE TABLE "AnalysisSnapshot" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "analysisType" TEXT NOT NULL,
    "fingerprint" CHAR(64) NOT NULL,
    "inputFingerprint" CHAR(64) NOT NULL,
    "engineVersion" TEXT NOT NULL,
    "reportingBasis" "FinancialStatementBasis" NOT NULL,
    "inputReferences" JSONB NOT NULL,
    "result" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnalysisSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AnalysisSnapshot_fingerprint_key" ON "AnalysisSnapshot"("fingerprint");

-- CreateIndex
CREATE INDEX "AnalysisSnapshot_companyId_idx" ON "AnalysisSnapshot"("companyId");

-- AddForeignKey
ALTER TABLE "AnalysisSnapshot" ADD CONSTRAINT "AnalysisSnapshot_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
